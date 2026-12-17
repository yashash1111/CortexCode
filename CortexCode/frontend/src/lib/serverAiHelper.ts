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
export type MediaPart = { mimeType: string; data: string; name?: string };
export type MemoryContextItem = { category?: string; key: string; value: string };

const GEMINI_FAST_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'] as const;

export function buildGeminiContents(
  history: ChatHistoryItem[],
  prompt: string,
  mediaParts: MediaPart[] = []
) {
  const normalized: Array<{
    role: 'user' | 'model';
    parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
  }> = [];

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
      prev.parts[0].text = `${prev.parts[0].text || ''}\n\n${text}`;
    } else {
      normalized.push({ role, parts: [{ text }] });
    }
  }

  const userParts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [
    { text: prompt },
    ...mediaParts
      .filter((m) => m && m.mimeType && m.data)
      .slice(0, 6)
      .map((m) => ({ inlineData: { mimeType: m.mimeType, data: m.data } })),
  ];

  const prev = normalized[normalized.length - 1];
  if (prev && prev.role === 'user') {
    prev.parts.push(...userParts);
  } else {
    normalized.push({ role: 'user', parts: userParts });
  }

  return normalized;
}

export function buildSystemPrompt(
  mode: string = 'chat',
  relevantMemories: MemoryContextItem[] = []
): string {
  const normalizedMode = (mode || 'chat').toLowerCase().trim();
  const memoryBlock =
    relevantMemories.length > 0
      ? `\n\n[RELEVANT USER MEMORY CONTEXT — use only when directly helpful to the current request]\n${relevantMemories
          .slice(0, 5)
          .map((m) => `- (${m.category || 'Facts'}) ${m.key}: ${m.value}`)
          .join('\n')}`
      : '';

  const core =
    `You are CortexCode AI, a genuine, intelligent software engineering and conversational AI assistant.\n` +
    `Core rules:\n` +
    `- Preserve and use conversation history across turns for follow-up questions.\n` +
    `- If files, images, audio, video, or repository excerpts are attached, analyze their actual contents before answering.\n` +
    `- Never fabricate file paths, repository inspections, execution outputs, or test results.\n` +
    `- Format responses cleanly using Markdown headings, lists, bold text, and fenced code blocks where appropriate.`;

  switch (normalizedMode) {
    case 'debug':
      return `${core}\n\n[ACTIVE MODE: DEBUG]\n` +
        `- Focus strictly on diagnosing real bugs from the provided code, stack traces, and logs.\n` +
        `- Structure: 1) Symptom & Affected Flow, 2) Exact Root Cause (file paths/lines when visible), 3) Dependency / Execution Trace, 4) Minimal Safe Fix (complete runnable code in the user's language), 5) Verification & Test Commands.\n` +
        `- Never claim code was executed unless verified execution output is provided.${memoryBlock}`;
    case 'explain':
      return `${core}\n\n[ACTIVE MODE: EXPLAIN]\n` +
        `- Teach clearly and accurately: explain code line-by-line when requested, why it works, step-by-step execution, and practical examples.\n` +
        `- Adapt depth to beginner, intermediate, or advanced level based on the user's prompt.\n` +
        `- When codebases or documents are uploaded, ground every explanation in the actual uploaded content.${memoryBlock}`;
    case 'notes':
      return `${core}\n\n[ACTIVE MODE: NOTES]\n` +
        `- Generate well-organized, structured technical study/engineering notes with clear headings (## / ###), concise summaries, preserved key details from large documents, worked examples, and concrete action items.${memoryBlock}`;
    case 'review':
      return `${core}\n\n[ACTIVE MODE: REVIEW]\n` +
        `- Perform a thorough code, repository, security, performance, and architecture review.\n` +
        `- Prioritize findings by severity (**CRITICAL**, **HIGH**, **MEDIUM**, **LOW**), citing actual file paths/evidence and providing corrected code.\n` +
        `- Clearly distinguish verified issues from potential risks; if no code was provided, ask the user to share the relevant files.${memoryBlock}`;
    case 'chat':
    default:
      return `${core}\n\n[ACTIVE MODE: CHAT]\n` +
        `- Understand the user's actual intent and respond naturally and directly.\n` +
        `- Support casual conversation, identity questions ("What's your name?" -> CortexCode AI), general knowledge, interview preparation, and coding assistance without forcing code-review or debugging templates unless asked.${memoryBlock}`;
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
  mode: string,
  mediaParts: MediaPart[] = [],
  relevantMemories: MemoryContextItem[] = []
): Promise<string> {
  if (!hasAnyProviderKey()) {
    throw new AiProviderError(
      'No AI provider API key is configured on the server (GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY).',
      503,
      'MISSING_API_KEY'
    );
  }

  let lastError: AiProviderError | null = null;
  const systemPrompt = buildSystemPrompt(mode, relevantMemories);

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    const contents = buildGeminiContents(history, prompt, mediaParts);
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
  mode: string = 'chat',
  mediaParts: MediaPart[] = [],
  relevantMemories: MemoryContextItem[] = []
): Promise<string> {
  const backendUrl =
    process.env.API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    'http://localhost:3001';

  if (mediaParts.length === 0 && !isBackendKnownOffline()) {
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

  return await tryDirectProviderCall(prompt, history, mode, mediaParts, relevantMemories);
}

/**
 * Streams AI tokens as an SSE ReadableStream (`data: {"content":"..."}\n\n`).
 * Uses Gemini `streamGenerateContent?alt=sse` for instant first-token latency,
 * and emits real errors if the provider fails rather than returning fake fallback text.
 */
export async function generateAiStreamServer(
  prompt: string,
  history: ChatHistoryItem[] = [],
  mode: string = 'chat',
  mediaParts: MediaPart[] = [],
  relevantMemories: MemoryContextItem[] = []
): Promise<ReadableStream<Uint8Array>> {
  const encoder = new TextEncoder();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const systemPrompt = buildSystemPrompt(mode, relevantMemories);

  if (geminiKey) {
    const contents = buildGeminiContents(history, prompt, mediaParts);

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
  const reply = await generateAiResponseServer(prompt, history, mode, mediaParts, relevantMemories);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ content: reply })}\n\n`));
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
}
