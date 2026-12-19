function normalizeAiServiceUrl(raw?: string): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return 'http://localhost:8000';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

export interface AIWorkerHealthDetail {
  healthy: boolean;
  reachable: boolean;
  authenticated: boolean;
  latencyMs: number | null;
  version: string | null;
  providers: Record<string, boolean>;
  lastSuccessAt: string | null;
  error?: string;
}

let lastWorkerSuccessAt: string | null = null;
let cachedWorkerHealth: { detail: AIWorkerHealthDetail; expiresAt: number } | null = null;

export class AIClient {
  private static readonly BASE_URL = normalizeAiServiceUrl(process.env.AI_SERVICE_URL);
  private static readonly TOKEN = (process.env.AI_SERVICE_TOKEN || '').trim();

  private static assertTokenConfigured(): string {
    if (!this.TOKEN || this.TOKEN === 'internal-service-token') {
      const err: any = new Error('AI_SERVICE_TOKEN is not configured or uses a forbidden placeholder.');
      err.status = 503;
      throw err;
    }
    return this.TOKEN;
  }

  private static getHeaders(requestId?: string) {
    const token = this.assertTokenConfigured();
    return {
      'Content-Type': 'application/json',
      'X-AI-Service-Token': token,
      ...(requestId ? { 'X-Request-ID': requestId } : {}),
    };
  }

  static async healthDetailed(): Promise<AIWorkerHealthDetail> {
    const startedAt = Date.now();
    try {
      if (!this.TOKEN || this.TOKEN === 'internal-service-token') {
        const healthRes = await fetch(`${this.BASE_URL}/health`, { signal: AbortSignal.timeout(2500) }).catch(() => null);
        return {
          healthy: false,
          reachable: Boolean(healthRes?.ok),
          authenticated: false,
          latencyMs: healthRes ? Date.now() - startedAt : null,
          version: null,
          providers: {},
          lastSuccessAt: null,
          error: 'AI_SERVICE_TOKEN is not configured',
        };
      }
      const [healthOutcome, authOutcome] = await Promise.all([
        fetch(`${this.BASE_URL}/health`, { signal: AbortSignal.timeout(2500) }).catch((e) => e),
        fetch(`${this.BASE_URL}/secure-ping`, {
          headers: this.getHeaders(),
          signal: AbortSignal.timeout(2500),
        }).catch((e) => e),
      ]);

      const response = healthOutcome instanceof Response ? healthOutcome : null;
      if (!response || !response.ok) {
        return {
          healthy: false,
          reachable: false,
          authenticated: false,
          latencyMs: null,
          version: null,
          providers: {},
          lastSuccessAt: lastWorkerSuccessAt,
          error: response
            ? `Worker /health returned HTTP ${response.status}`
            : (healthOutcome as Error)?.message || 'AI Worker unreachable',
        };
      }

      const healthData = (await response.json().catch(() => ({}))) as {
        version?: string;
        providers?: Record<string, boolean>;
      };

      const authRes = authOutcome instanceof Response ? authOutcome : null;
      const authenticated = Boolean(authRes && authRes.ok);
      const latencyMs = Date.now() - startedAt;

      if (authenticated) {
        lastWorkerSuccessAt = new Date().toISOString();
      }

      return {
        healthy: authenticated,
        reachable: true,
        authenticated,
        latencyMs,
        version: healthData.version || null,
        providers: healthData.providers || {},
        lastSuccessAt: lastWorkerSuccessAt,
        ...(authenticated ? {} : { error: 'Worker reachable but X-AI-Service-Token authentication failed' }),
      };
    } catch (err: any) {
      return {
        healthy: false,
        reachable: false,
        authenticated: false,
        latencyMs: null,
        version: null,
        providers: {},
        lastSuccessAt: lastWorkerSuccessAt,
        error: err?.message || 'AI Worker health check failed',
      };
    }
  }

  static async health(): Promise<boolean> {
    const now = Date.now();
    if (cachedWorkerHealth && cachedWorkerHealth.expiresAt > now) {
      return cachedWorkerHealth.detail.healthy;
    }
    const detail = await this.healthDetailed();
    cachedWorkerHealth = { detail, expiresAt: now + 15_000 };
    return detail.healthy;
  }

  static async embed(inputs: string[], dimensions = 1536) {
    const response = await fetch(`${this.BASE_URL}/ai/embed`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ inputs, dimensions }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`AI Service embed failed (${response.status}): ${detail.slice(0, 200)}`);
    }
    return response.json();
  }

  static async chat(
    messages: any[],
    stream = false,
    options?: {
      model?: string;
      responseFormat?: 'text' | 'json';
      requestId?: string;
      signal?: AbortSignal;
      timeoutMs?: number;
    }
  ) {
    const signal =
      options?.signal ??
      (stream ? undefined : AbortSignal.timeout(options?.timeoutMs ?? 45_000));
    const response = await fetch(`${this.BASE_URL}/ai/chat`, {
      method: 'POST',
      headers: this.getHeaders(options?.requestId),
      body: JSON.stringify({
        messages,
        stream,
        model: options?.model,
        response_format: options?.responseFormat,
      }),
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`AI Service chat failed (${response.status}): ${detail.slice(0, 200)}`);
    }
    return stream ? response.body : response.json();
  }

  static async parseAndChunkDocument(params: {
    fileType: 'pdf' | 'markdown';
    sourcePath: string;
    contentBase64?: string;
    text?: string;
    chunkSize?: number;
    chunkOverlap?: number;
  }) {
    const response = await fetch(`${this.BASE_URL}/ai/docs/parse-and-chunk`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({
        file_type: params.fileType,
        source_path: params.sourcePath,
        content_base64: params.contentBase64,
        text: params.text,
        chunk_size: params.chunkSize ?? 1200,
        chunk_overlap: params.chunkOverlap ?? 180,
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`Document parse failed (${response.status}): ${detail.slice(0, 300)}`);
    }
    return response.json();
  }

  static async parseAndChunkCode(params: {
    filePath: string;
    content: string;
    language?: string;
    maxChunkChars?: number;
  }) {
    const response = await fetch(`${this.BASE_URL}/ai/code/parse-and-chunk`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({
        file_path: params.filePath,
        content: params.content,
        language: params.language,
        max_chunk_chars: params.maxChunkChars ?? 2000,
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`Code parse failed (${response.status}): ${detail.slice(0, 300)}`);
    }
    return response.json();
  }
}
