import axios from 'axios';
import {
  AdapterCallParams,
  AdapterCallResult,
  ProviderAdapter,
  approxTokens,
  classifyProviderError,
  createLinkedAbortController,
  readChunkWithTimeouts,
} from './types';

export const openrouterAdapter: ProviderAdapter = {
  id: 'openrouter',

  async generate(params: AdapterCallParams): Promise<AdapterCallResult> {
    const body: Record<string, unknown> = {
      model: params.model,
      messages: params.messages,
      temperature: params.temperature,
      max_tokens: params.maxTokens,
    };
    if (params.responseFormat === 'json') {
      body.response_format = { type: 'json_object' };
    }

    const linked = createLinkedAbortController(params.signal, params.timeoutMs);
    try {
      const res = await axios.post('https://openrouter.ai/api/v1/chat/completions', body, {
        headers: {
          Authorization: `Bearer ${params.apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.CLIENT_URL || 'https://cortexcode.ai',
          'X-Title': 'CortexCode',
        },
        timeout: params.timeoutMs,
        signal: linked.signal,
      });

      const content = res.data?.choices?.[0]?.message?.content;
      if (!content || !content.trim()) {
        throw new Error(`OpenRouter returned empty content for ${params.model}`);
      }
      const usage = res.data?.usage;
      const usageEstimated = !usage || typeof usage.total_tokens !== 'number';
      const inputTokens = Number(usage?.prompt_tokens ?? approxTokens(params.messages.map((x) => x.content).join(' ')));
      const outputTokens = Number(usage?.completion_tokens ?? approxTokens(content));
      const totalTokens = Number(usage?.total_tokens ?? inputTokens + outputTokens);
      return { content: content.trim(), model: params.model, inputTokens, outputTokens, totalTokens, usageEstimated };
    } catch (err) {
      throw classifyProviderError('openrouter', err);
    } finally {
      linked.cleanup();
    }
  },

  async *stream(params: AdapterCallParams): AsyncGenerator<string, AdapterCallResult, unknown> {
    const connectTimeoutMs = Math.min(params.timeoutMs, 20_000);
    const idleTimeoutMs = params.idleTimeoutMs ?? Math.min(Math.max(params.timeoutMs, 15_000), 30_000);
    const overallTimeoutMs = params.overallTimeoutMs ?? Math.max(params.timeoutMs * 3, 90_000);
    const deadlineAtMs = Date.now() + overallTimeoutMs;

    const linked = createLinkedAbortController(params.signal);
    const connectTimer = setTimeout(() => {
      if (!linked.controller.signal.aborted) {
        const err = new Error(`OpenRouter connect timeout after ${connectTimeoutMs}ms`) as Error & { code?: string };
        err.code = 'ETIMEDOUT';
        linked.controller.abort(err);
      }
    }, connectTimeoutMs);

    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    try {
      const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.CLIENT_URL || 'https://cortexcode.ai',
          'X-Title': 'CortexCode',
        },
        body: JSON.stringify({
          model: params.model,
          messages: params.messages,
          temperature: params.temperature,
          max_tokens: params.maxTokens,
          stream: true,
        }),
        signal: linked.signal,
      });
      clearTimeout(connectTimer);

      if (!resp.ok || !resp.body) {
        const errBody = await resp.text().catch(() => '');
        throw classifyProviderError('openrouter', {
          response: { status: resp.status, data: { message: errBody || `HTTP ${resp.status}` } },
        });
      }

      reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let fullText = '';

      const parseSseLine = (rawLine: string): string => {
        const trimmed = rawLine.trim();
        if (!trimmed.startsWith('data:')) return '';
        const dataStr = trimmed.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') return '';
        try {
          const parsed = JSON.parse(dataStr);
          return typeof parsed?.choices?.[0]?.delta?.content === 'string' ? parsed.choices[0].delta.content : '';
        } catch {
          return '';
        }
      };

      while (true) {
        const { done, value } = await readChunkWithTimeouts(reader, {
          provider: 'openrouter',
          idleTimeoutMs,
          deadlineAtMs,
          signal: params.signal,
          onAbort: () => {
            if (!linked.controller.signal.aborted) linked.controller.abort();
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

      const inputTokens = approxTokens(params.messages.map((x) => x.content).join(' '));
      const outputTokens = approxTokens(fullText);
      return {
        content: fullText,
        model: params.model,
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        usageEstimated: true,
      };
    } catch (err) {
      throw classifyProviderError('openrouter', err);
    } finally {
      clearTimeout(connectTimer);
      if (!linked.controller.signal.aborted) linked.controller.abort();
      linked.cleanup();
      if (reader) {
        await reader.cancel().catch(() => {});
        try {
          reader.releaseLock();
        } catch {
          // already released
        }
      }
    }
  },

  async validateConnection(apiKey: string, _model: string, timeoutMs: number) {
    const start = Date.now();
    try {
      const res = await axios.get('https://openrouter.ai/api/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
        timeout: Math.min(timeoutMs, 10_000),
      });
      return { ok: res.status === 200, latencyMs: Date.now() - start };
    } catch (err) {
      const norm = classifyProviderError('openrouter', err);
      return { ok: false, latencyMs: Date.now() - start, error: norm.message };
    }
  },
};
