/**
 * Centralized Server AI Helper for Next.js App Router API routes.
 * 1. Routes through the CortexCode Express backend AI Gateway when available.
 * 2. Calls configured direct LLM providers (Gemini, Groq, OpenRouter) using server-side env keys.
 * 3. Surfaces explicit, sanitized provider errors instead of fabricating hardcoded responses.
 */

let backendOfflineUntil = 0;

function isBackendKnownOffline(): boolean {
  return Date.now() < backendOfflineUntil;
}

function markBackendOffline(): void {
  backendOfflineUntil = Date.now() + 60_000;
}

export class AiProviderError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number = 502, code: string = 'AI_PROVIDER_ERROR') {
    super(message);
    this.name = 'AiProviderError';
    this.status = status;
    this.code = code;
  }
}

export type ChatHistoryItem = { role?: string; content?: string };

const GEMINI_FAST_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'] as const;

export function buildGeminiContents(history: ChatHistoryItem[], prompt: string) {
  const normalized: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

  for (const item of history.slice(-30)) {
    if (!item || typeof item.content !== 'string') continue;
    const text = item.content.trim();
    if (!text) continue;
    if (item.role !== 'user' && item.role !== 'assistant' && item.role !== 'model') continue;

    const role: 'user' | 'model' = item.role === 'assistant' || item.role === 'model' ? 'model' : 'user';

    // Gemini multi-turn requires starting with 'user' and alternating user/model
    if (normalized.length === 0 && role === 'model') continue;

    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === role) {
      prev.parts[0].text += `\n\n${text}`;
    } else {
      normalized.push({ role, parts: [{ text }] });
    }
  }

  const prev = normalized[normalized.length - 1];
  if (prev && prev.role === 'user') {
    prev.parts[0].text += `\n\n${prompt}`;
  } else {
    normalized.push({ role: 'user', parts: [{ text: prompt }] });
  }

  return normalized;
}

export function buildSystemPrompt(mode: string = 'chat'): string {
  const normalizedMode = (mode || 'chat').toLowerCase().trim();
  const base =
    `You are CortexCode AI, a genuine, intelligent conversational AI assistant, software engineering partner, technical project analyst, debugger, code reviewer, and interview preparation coach.\n` +
    `Understand the user's actual intent and respond directly and helpfully:\n` +
    `- For casual greetings, identity questions ("What's your name?"), or general knowledge questions, respond naturally and accurately without forcing code-review or programming templates.\n` +
    `- For interview preparation requests, provide structured, practical preparation advice and ask clarifying questions about target role, tech stack, or timeline when helpful.\n` +
    `- For programming, debugging, or technical explanations, provide accurate explanations and complete, runnable code in the requested language.\n` +
    `- For code review requests, inspect the code actually provided in the conversation or ask the user to share the relevant files/snippets—never fabricate repository inspections, file reads, or test results.\n` +
    `- Preserve and use conversation history across turns for follow-up questions.\n` +
    `- Format responses cleanly using Markdown headings, lists, bold text, and fenced code blocks where appropriate.`;

  switch (normalizedMode) {
    case 'debug':
      return `${base}\n\nActive mode: DEBUG — Focus on diagnosing errors, root causes, minimal fixes, and verification steps for the provided code/logs.`;
    case 'explain':
      return `${base}\n\nActive mode: EXPLAIN — Teach concepts clearly with intuition, step-by-step breakdowns, and concrete examples.`;
    case 'notes':
      return `${base}\n\nActive mode: NOTES — Produce clear, well-structured study/revision notes.`;
    case 'review':
      return `${base}\n\nActive mode: REVIEW — Focus on correctness, security, performance, and maintainability of code shared by the user.`;
    case 'chat':
    default:
      return base;
  }
}

function buildFastGeminiConfig(model: string): Record<string, unknown> {
  const config: Record<string, unknown> = { maxOutputTokens: 2048 };
  if (model.includes('gemini-3')) {
    config.thinkingConfig = { thinkingLevel: 'minimal' };
  } else if (model.includes('2.5')) {
    config.thinkingConfig = { thinkingBudget: 0 };
  }
  return config;
}

function extractGeminiText(data: unknown): string {
  const candidate = (data as { candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }> })
    ?.candidates?.[0];
  const parts = candidate?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text as string)
    .join('');
}

function classifyHttpFailure(providerName: string, status: number, bodyText: string): AiProviderError {
  const lower = bodyText.toLowerCase();
  if (status === 401 || status === 403 || lower.includes('api_key_invalid') || lower.includes('invalid api key')) {
    return new AiProviderError(
      `${providerName} API key is invalid or unauthorized. Please check your server API key configuration.`,
      401,
      'INVALID_API_KEY'
    );
  }
  if (status === 429 || lower.includes('rate limit') || lower.includes('quota')) {
    return new AiProviderError(
      `${providerName} rate limit or quota exceeded. Please wait a moment and try again.`,
      429,
      'RATE_LIMITED'
    );
  }
  if (status >= 500) {
    return new AiProviderError(
      `${providerName} service is temporarily unavailable (HTTP ${status}). Please try again shortly.`,
      503,
      'PROVIDER_UNAVAILABLE'
    );
  }
  return new AiProviderError(
    `${providerName} request failed (HTTP ${status}).`,
    status >= 400 && status < 500 ? status : 502,
    'PROVIDER_REQUEST_FAILED'
  );
}

function hasAnyProviderKey(): boolean {
  return Boolean(
    process.env.GEMINI_API_KEY?.trim() ||
      process.env.GROQ_API_KEY?.trim() ||
      process.env.OPENROUTER_API_KEY?.trim()
  );
}

async function tryDirectProviderCall(
  prompt: string,
  history: ChatHistoryItem[],
  mode: string
): Promise<string> {
  if (!hasAnyProviderKey()) {
    throw new AiProviderError(
      'No AI provider API key is configured on the server (GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY).',
      503,
      'MISSING_API_KEY'
    );
  }

  let lastError: AiProviderError | null = null;
  const systemPrompt = buildSystemPrompt(mode);

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    const contents = buildGeminiContents(history, prompt);
    for (const model of GEMINI_FAST_MODELS) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(12000),
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              generationConfig: buildFastGeminiConfig(model),
              contents,
            }),
          }
        );

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          lastError = classifyHttpFailure('Gemini', res.status, errText);
          if (lastError.status === 401 || lastError.status === 429) {
            break;
          }
          continue;
        }

        let data: unknown;
        try {
          data = await res.json();
        } catch {
          lastError = new AiProviderError('Gemini returned a malformed JSON response.', 502, 'MALFORMED_RESPONSE');
          continue;
        }

        const text = extractGeminiText(data).trim();
        if (!text) {
          lastError = new AiProviderError('Gemini returned an empty response.', 502, 'EMPTY_RESPONSE');
          continue;
        }
        return text;
      } catch (err: unknown) {
        if (err instanceof AiProviderError) {
          lastError = err;
        } else if ((err as { name?: string })?.name === 'TimeoutError' || (err as { name?: string })?.name === 'AbortError') {
          lastError = new AiProviderError('Gemini request timed out. Please try again.', 504, 'PROVIDER_TIMEOUT');
        } else {
          lastError = new AiProviderError('Network error while contacting Gemini API.', 502, 'NETWORK_ERROR');
        }
      }
    }
  }

  const groqKey = process.env.GROQ_API_KEY?.trim();
  if (groqKey) {
    try {
      const messages = [
        { role: 'system', content: systemPrompt },
        ...history
          .slice(-16)
          .filter((m) => m && typeof m.content === 'string' && m.content.trim())
          .map((m) => ({ role: m.role === 'assistant' || m.role === 'model' ? 'assistant' : 'user', content: m.content!.trim() })),
        { role: 'user', content: prompt },
      ];
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${groqKey}`,
        },
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({ model: 'llama-3.3-70b-versatile', messages }),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        lastError = classifyHttpFailure('Groq', res.status, errText);
      } else {
        const data = await res.json().catch(() => null);
        const text = (data as { choices?: Array<{ message?: { content?: string } }> } | null)?.choices?.[0]?.message?.content?.trim();
        if (text) return text;
        lastError = new AiProviderError('Groq returned an empty or malformed response.', 502, 'EMPTY_RESPONSE');
      }
    } catch (err: unknown) {
      if ((err as { name?: string })?.name === 'TimeoutError' || (err as { name?: string })?.name === 'AbortError') {
        lastError = new AiProviderError('Groq request timed out. Please try again.', 504, 'PROVIDER_TIMEOUT');
      } else {
        lastError = new AiProviderError('Network error while contacting Groq API.', 502, 'NETWORK_ERROR');
      }
    }
  }

  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  if (openRouterKey) {
    try {
      const messages = [
        { role: 'system', content: systemPrompt },
        ...history
          .slice(-16)
          .filter((m) => m && typeof m.content === 'string' && m.content.trim())
          .map((m) => ({ role: m.role === 'assistant' || m.role === 'model' ? 'assistant' : 'user', content: m.content!.trim() })),
        { role: 'user', content: prompt },
      ];
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openRouterKey}`,
        },
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({ model: 'openai/gpt-4o-mini', messages }),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        lastError = classifyHttpFailure('OpenRouter', res.status, errText);
      } else {
        const data = await res.json().catch(() => null);
        const text = (data as { choices?: Array<{ message?: { content?: string } }> } | null)?.choices?.[0]?.message?.content?.trim();
        if (text) return text;
        lastError = new AiProviderError('OpenRouter returned an empty or malformed response.', 502, 'EMPTY_RESPONSE');
      }
    } catch (err: unknown) {
      if ((err as { name?: string })?.name === 'TimeoutError' || (err as { name?: string })?.name === 'AbortError') {
        lastError = new AiProviderError('OpenRouter request timed out. Please try again.', 504, 'PROVIDER_TIMEOUT');
      } else {
        lastError = new AiProviderError('Network error while contacting OpenRouter API.', 502, 'NETWORK_ERROR');
      }
    }
  }

  throw lastError || new AiProviderError('AI provider failed to generate a response.', 502, 'AI_PROVIDER_ERROR');
}

export async function generateAiResponseServer(
  prompt: string,
  history: ChatHistoryItem[] = [],
  mode: string = 'chat'
): Promise<string> {
  const backendUrl =
    process.env.API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    'http://localhost:3001';

  if (!isBackendKnownOffline()) {
    try {
      const res = await fetch(`${backendUrl}/api/demo/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(1200),
        body: JSON.stringify({
          message: prompt,
          history,
          mode,
        }),
      });

      const payload = await res.json().catch(() => ({}));
      if (res.ok && payload?.success && typeof payload?.data?.content === 'string' && payload.data.content.trim()) {
        return payload.data.content;
      }
      if (res.status >= 500) {
        markBackendOffline();
      }
    } catch {
      markBackendOffline();
    }
  }

  return await tryDirectProviderCall(prompt, history, mode);
}

/**
 * Streams AI tokens as an SSE ReadableStream (`data: {"content":"..."}\n\n`).
 * Uses Gemini `streamGenerateContent?alt=sse` for instant first-token latency,
 * and emits real errors if the provider fails rather than returning fake fallback text.
 */
export async function generateAiStreamServer(
  prompt: string,
  history: ChatHistoryItem[] = [],
  mode: string = 'chat'
): Promise<ReadableStream<Uint8Array>> {
  const encoder = new TextEncoder();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const systemPrompt = buildSystemPrompt(mode);

  if (geminiKey) {
    const contents = buildGeminiContents(history, prompt);

    for (const model of GEMINI_FAST_MODELS) {
      try {
        const upstream = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(geminiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(12000),
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              generationConfig: buildFastGeminiConfig(model),
              contents,
            }),
          }
        );

        if (upstream.ok && upstream.body) {
          const reader = upstream.body.getReader();
          const decoder = new TextDecoder('utf-8');

          return new ReadableStream<Uint8Array>({
            async start(controller) {
              let buffer = '';
              let emittedChars = 0;
              try {
                while (true) {
                  const { value, done } = await reader.read();
                  if (done) break;
                  buffer += decoder.decode(value, { stream: true });
                  const lines = buffer.split('\n');
                  buffer = lines.pop() || '';

                  for (const line of lines) {
                    const trimmed = line.trim();
                    if (!trimmed.startsWith('data: ')) continue;
                    const dataStr = trimmed.slice(6).trim();
                    if (!dataStr || dataStr === '[DONE]') continue;
                    try {
                      const parsed = JSON.parse(dataStr);
                      const text = extractGeminiText(parsed);
                      if (text) {
                        emittedChars += text.length;
                        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ content: text })}\n\n`));
                      }
                    } catch { /* ignore partial JSON chunk */ }
                  }
                }
                if (buffer.trim().startsWith('data: ')) {
                  const dataStr = buffer.trim().slice(6).trim();
                  if (dataStr && dataStr !== '[DONE]') {
                    try {
                      const parsed = JSON.parse(dataStr);
                      const text = extractGeminiText(parsed);
                      if (text) {
                        emittedChars += text.length;
                        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ content: text })}\n\n`));
                      }
                    } catch { /* ignore */ }
                  }
                }
                if (emittedChars === 0) {
                  controller.enqueue(
                    encoder.encode(`data: ${JSON.stringify({ error: 'AI provider returned an empty response.' })}\n\n`)
                  );
                }
                controller.enqueue(encoder.encode('data: [DONE]\n\n'));
              } catch (streamErr: unknown) {
                const msg =
                  (streamErr as { name?: string })?.name === 'TimeoutError'
                    ? 'AI response timed out.'
                    : 'AI stream was interrupted.';
                controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: msg })}\n\n`));
              } finally {
                controller.close();
              }
            },
          });
        }
      } catch {
        // try next model or fall through to non-streaming provider call
      }
    }
  }

  // Fallback to non-streaming direct/backend provider call (still throws AiProviderError on failure!)
  const reply = await generateAiResponseServer(prompt, history, mode);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ content: reply })}\n\n`));
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
}
