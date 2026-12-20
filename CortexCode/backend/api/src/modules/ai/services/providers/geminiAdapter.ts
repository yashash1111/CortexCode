import axios from 'axios';
import {
  AdapterCallParams,
  AdapterCallResult,
  AdapterMessage,
  ProviderAdapter,
  approxTokens,
  classifyProviderError,
  createLinkedAbortController,
  readChunkWithTimeouts,
} from './types';

function buildGeminiPayload(
  messages: AdapterMessage[],
  temperature: number,
  maxTokens: number,
  responseFormat: 'text' | 'json',
  modelName?: string
) {
  const systemText = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const contents: { role: string; parts: { text: string }[] }[] = [];
  for (const m of messages.filter((m) => m.role !== 'system')) {
    const role = m.role === 'assistant' ? 'model' : 'user';
    if (contents.length > 0 && contents[contents.length - 1].role === role) {
      contents[contents.length - 1].parts.push({ text: m.content });
    } else {
      contents.push({ role, parts: [{ text: m.content }] });
    }
  }
  if (contents.length === 0) contents.push({ role: 'user', parts: [{ text: 'Hello' }] });

  const generationConfig: Record<string, unknown> = { temperature, maxOutputTokens: maxTokens };
  if (responseFormat === 'json') {
    generationConfig.responseMimeType = 'application/json';
  } else if (modelName && modelName.includes('gemini-3') && !modelName.includes('pro')) {
    generationConfig.thinkingConfig = { thinkingLevel: 'minimal' };
  } else if (modelName && modelName.includes('2.5') && !modelName.includes('pro')) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  return {
    ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
    contents,
    generationConfig,
  };
}

export const geminiAdapter: ProviderAdapter = {
  id: 'gemini',

  async generate(params: AdapterCallParams): Promise<AdapterCallResult> {
    const isOAuth = params.apiKey.startsWith('ya29.');
    const candidateModels = Array.from(
      new Set([params.model, 'gemini-2.5-flash', 'gemini-flash-latest'].filter(Boolean))
    );
    let lastErr: unknown;

    for (const modelName of candidateModels) {
      const payload = buildGeminiPayload(params.messages, params.temperature, params.maxTokens, params.responseFormat, modelName);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (isOAuth) {
        headers['Authorization'] = `Bearer ${params.apiKey}`;
      } else {
        headers['x-goog-api-key'] = params.apiKey;
      }

      const linked = createLinkedAbortController(params.signal, params.timeoutMs);
      try {
        const res = await axios.post(url, payload, { headers, timeout: params.timeoutMs, signal: linked.signal });
        const parts = res.data?.candidates?.[0]?.content?.parts as Array<{ text?: string; thought?: boolean }> | undefined;
        const text = Array.isArray(parts)
          ? parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('')
          : '';
        if (!text || !text.trim()) {
          throw new Error(`Gemini returned empty content for ${modelName}`);
        }
        const meta = res.data?.usageMetadata;
        const usageEstimated = !meta || typeof meta.totalTokenCount !== 'number';
        const inputTokens = Number(meta?.promptTokenCount ?? approxTokens(params.messages.map((x) => x.content).join(' ')));
        const outputTokens = Number(meta?.candidatesTokenCount ?? approxTokens(text));
        const totalTokens = Number(meta?.totalTokenCount ?? inputTokens + outputTokens);
        return {
          content: text.trim(),
          model: modelName,
          inputTokens,
          outputTokens,
          totalTokens,
          usageEstimated,
        };
      } catch (err) {
        const classified = classifyProviderError('gemini', err);
        lastErr = classified;
        if (classified.kind === 'auth_error' || classified.kind === 'bad_request' || classified.kind === 'cancelled') {
          throw classified;
        }
      } finally {
        linked.cleanup();
      }
    }
    throw lastErr;
  },

  async *stream(params: AdapterCallParams): AsyncGenerator<string, AdapterCallResult, unknown> {
    const candidateModels = Array.from(
      new Set([params.model, 'gemini-2.5-flash', 'gemini-flash-latest'].filter(Boolean))
    );
    const connectTimeoutMs = Math.min(params.timeoutMs, 20_000);
    const idleTimeoutMs = params.idleTimeoutMs ?? Math.min(Math.max(params.timeoutMs, 15_000), 30_000);
    const overallTimeoutMs = params.overallTimeoutMs ?? Math.max(params.timeoutMs * 3, 90_000);
    const deadlineAtMs = Date.now() + overallTimeoutMs;

    let resp: globalThis.Response | null = null;
    let activeModel = params.model;
    let activeLinked: ReturnType<typeof createLinkedAbortController> | null = null;
    let lastErr: unknown;

    for (const modelName of candidateModels) {
      if (params.signal?.aborted) {
        throw classifyProviderError('gemini', new Error('Stream aborted by client'));
      }
      const payload = buildGeminiPayload(params.messages, params.temperature, params.maxTokens, params.responseFormat, modelName);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:streamGenerateContent?alt=sse`;
      const linked = createLinkedAbortController(params.signal);
      const connectTimer = setTimeout(() => {
        if (!linked.controller.signal.aborted) {
          const err = new Error(`Gemini connect timeout after ${connectTimeoutMs}ms`) as Error & { code?: string };
          err.code = 'ETIMEDOUT';
          linked.controller.abort(err);
        }
      }, connectTimeoutMs);

      try {
        const isOAuthToken = params.apiKey.startsWith('ya29.');
        const candidateResp = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(isOAuthToken
              ? { Authorization: `Bearer ${params.apiKey}` }
              : { 'x-goog-api-key': params.apiKey }),
          },
          body: JSON.stringify(payload),
          signal: linked.signal,
        });
        clearTimeout(connectTimer);

        if (candidateResp.ok && candidateResp.body) {
          resp = candidateResp;
          activeModel = modelName;
          activeLinked = linked;
          break;
        }
        const errBody = await candidateResp.text().catch(() => '');
        linked.cleanup();
        const classified = classifyProviderError('gemini', {
          response: { status: candidateResp.status, data: { message: errBody || `HTTP ${candidateResp.status}` } },
        });
        lastErr = classified;
        if (classified.kind === 'auth_error' || classified.kind === 'bad_request' || classified.kind === 'cancelled') {
          throw classified;
        }
      } catch (err) {
        clearTimeout(connectTimer);
        linked.cleanup();
        const classified = classifyProviderError('gemini', err);
        lastErr = classified;
        if (classified.kind === 'auth_error' || classified.kind === 'bad_request' || classified.kind === 'cancelled') {
          throw classified;
        }
      }
    }

    if (!resp || !resp.body || !activeLinked) {
      throw lastErr || new Error('Gemini streaming failed across candidate models');
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let fullText = '';
    let inputTokens = approxTokens(params.messages.map((x) => x.content).join(' '));
    let outputTokens = 0;

    const parseSseLine = (rawLine: string): string => {
      const trimmed = rawLine.trim();
      if (!trimmed.startsWith('data:')) return '';
      const dataStr = trimmed.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]') return '';
      try {
        const parsed = JSON.parse(dataStr);
        if (parsed?.usageMetadata) {
          inputTokens = Number(parsed.usageMetadata.promptTokenCount ?? inputTokens);
          outputTokens = Number(parsed.usageMetadata.candidatesTokenCount ?? approxTokens(fullText));
        }
        const parts = parsed?.candidates?.[0]?.content?.parts as Array<{ text?: string; thought?: boolean }> | undefined;
        return Array.isArray(parts)
          ? parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('')
          : '';
      } catch {
        return '';
      }
    };

    try {
      while (true) {
        const { done, value } = await readChunkWithTimeouts(reader, {
          provider: 'gemini',
          idleTimeoutMs,
          deadlineAtMs,
          signal: params.signal,
          onAbort: () => {
            if (!activeLinked?.controller.signal.aborted) {
              activeLinked?.controller.abort();
            }
          },
        });
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const delta = parseSseLine(line);
          if (delta) {
            fullText += delta;
            yield delta;
          }
        }
      }

      // Flush final TextDecoder state and process any remaining buffered SSE line
      buffer += decoder.decode();
      if (buffer.trim()) {
        for (const line of buffer.split('\n')) {
          const delta = parseSseLine(line);
          if (delta) {
            fullText += delta;
            yield delta;
          }
        }
      }

      if (!outputTokens) outputTokens = approxTokens(fullText);
      return {
        content: fullText,
        model: activeModel,
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        usageEstimated: false,
      };
    } catch (err) {
      throw classifyProviderError('gemini', err);
    } finally {
      if (!activeLinked.controller.signal.aborted) {
        activeLinked.controller.abort();
      }
      activeLinked.cleanup();
      await reader.cancel().catch(() => {});
      try {
        reader.releaseLock();
      } catch {
        // already released
      }
    }
  },

  async validateConnection(apiKey: string, model: string, timeoutMs: number) {
    const start = Date.now();
    try {
      const res = await axios.get(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}`,
        {
          headers: apiKey.startsWith('ya29.')
            ? { Authorization: `Bearer ${apiKey}` }
            : { 'x-goog-api-key': apiKey },
          timeout: Math.min(timeoutMs, 10_000),
        }
      );
      return { ok: res.status === 200, latencyMs: Date.now() - start };
    } catch (err) {
      const norm = classifyProviderError('gemini', err);
      return { ok: false, latencyMs: Date.now() - start, error: norm.message };
    }
  },
};
