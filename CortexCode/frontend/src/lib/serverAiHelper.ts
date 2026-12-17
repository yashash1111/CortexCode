import { resolveModelDefinition, type ModelDefinition } from './modelRegistry';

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

function buildOpenAICompatibleMessages(
  systemPrompt: string,
  history: ChatHistoryItem[],
  prompt: string,
  mediaParts: MediaPart[] = []
) {
  const normalizedHistory = history
    .slice(-20)
    .filter((m) => m && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({
      role: m.role === 'assistant' || m.role === 'model' ? 'assistant' : 'user',
      content: m.content!.trim(),
    }));

  const imageParts = mediaParts.filter((m) => m.mimeType.startsWith('image/') && m.data);
  const userContent =
    imageParts.length > 0
      ? [
          { type: 'text', text: prompt },
          ...imageParts.map((img) => ({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType};base64,${img.data}` },
          })),
        ]
      : prompt;

  return [{ role: 'system', content: systemPrompt }, ...normalizedHistory, { role: 'user', content: userContent }];
}

async function callStrictSelectedModel(
  modelDef: ModelDefinition,
  prompt: string,
  history: ChatHistoryItem[],
  mode: string,
  mediaParts: MediaPart[],
  relevantMemories: MemoryContextItem[]
): Promise<string> {
  const apiKey = process.env[modelDef.envKey]?.trim();
  if (!apiKey) {
    throw new AiProviderError(
      `${modelDef.shortName} (${modelDef.providerName}) is unavailable because ${modelDef.envKey} is not configured on the server. Please select an available model such as Gemini Pro.`,
      503,
      'MISSING_API_KEY'
    );
  }

  const systemPrompt = buildSystemPrompt(mode, relevantMemories);

  if (modelDef.provider === 'openai' || modelDef.provider === 'deepseek') {
    const endpoint =
      modelDef.provider === 'openai'
        ? 'https://api.openai.com/v1/chat/completions'
        : 'https://api.deepseek.com/chat/completions';
    const messages = buildOpenAICompatibleMessages(
      systemPrompt,
      history,
      prompt,
      modelDef.provider === 'openai' ? mediaParts : []
    );

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        model: modelDef.apiModel,
        messages,
        max_tokens: modelDef.maxTokens,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw classifyHttpFailure(modelDef.providerName, res.status, errText);
    }

    const data = await res.json().catch(() => null);
    const text = (data as { choices?: Array<{ message?: { content?: string } }> } | null)?.choices?.[0]?.message?.content?.trim();
    if (!text) {
      throw new AiProviderError(`${modelDef.providerName} returned an empty response.`, 502, 'EMPTY_RESPONSE');
    }
    return text;
  }

  if (modelDef.provider === 'anthropic') {
    const messages = history
      .slice(-20)
      .filter((m) => m && typeof m.content === 'string' && m.content.trim())
      .map((m) => ({
        role: m.role === 'assistant' || m.role === 'model' ? 'assistant' : 'user',
        content: m.content!.trim(),
      }));
    const imageParts = mediaParts.filter((m) => m.mimeType.startsWith('image/') && m.data);
    const userContent =
      imageParts.length > 0
        ? [
            ...imageParts.map((img) => ({
              type: 'image',
              source: { type: 'base64', media_type: img.mimeType, data: img.data },
            })),
            { type: 'text', text: prompt },
          ]
        : prompt;
    messages.push({ role: 'user', content: userContent as unknown as string });

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        model: modelDef.apiModel,
        system: systemPrompt,
        max_tokens: modelDef.maxTokens,
        messages,
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw classifyHttpFailure('Anthropic', res.status, errText);
    }

    const data = (await res.json().catch(() => null)) as {
      content?: Array<{ type?: string; text?: string }>;
    } | null;
    const text = data?.content?.filter((c) => c.type === 'text' && c.text).map((c) => c.text).join('').trim();
    if (!text) {
      throw new AiProviderError('Anthropic returned an empty response.', 502, 'EMPTY_RESPONSE');
    }
    return text;
  }

  // Google Gemini strict path
  const contents = buildGeminiContents(history, prompt, mediaParts);
  const candidates = [modelDef.apiModel, ...(modelDef.fallbackApiModel ? [modelDef.fallbackApiModel] : [])];
  let lastError: AiProviderError | null = null;
  for (const m of candidates) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(12000),
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            generationConfig: buildFastGeminiConfig(m),
            contents,
          }),
        }
      );
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        lastError = classifyHttpFailure('Google Gemini', res.status, errText);
        if (lastError.status === 401 || lastError.status === 429) break;
        continue;
      }
      const data = await res.json().catch(() => null);
      if (!data) {
        lastError = new AiProviderError('Google Gemini returned malformed JSON.', 502, 'MALFORMED_RESPONSE');
        continue;
      }
      const text = extractGeminiText(data).trim();
      if (!text) {
        lastError = new AiProviderError('Google Gemini returned an empty response.', 502, 'EMPTY_RESPONSE');
        continue;
      }
      return text;
    } catch (err: unknown) {
      lastError =
        err instanceof AiProviderError
          ? err
          : (err as { name?: string })?.name === 'TimeoutError'
            ? new AiProviderError('Google Gemini request timed out.', 504, 'PROVIDER_TIMEOUT')
            : new AiProviderError('Network error while contacting Google Gemini.', 502, 'NETWORK_ERROR');
    }
  }
  throw lastError || new AiProviderError('Google Gemini failed to respond.', 502, 'AI_PROVIDER_ERROR');
}

export async function generateAiResponseServer(
  prompt: string,
  history: ChatHistoryItem[] = [],
  mode: string = 'chat',
  mediaParts: MediaPart[] = [],
  relevantMemories: MemoryContextItem[] = [],
  selectedModel?: string
): Promise<string> {
  if (selectedModel) {
    const modelDef = resolveModelDefinition(selectedModel);
    return await callStrictSelectedModel(modelDef, prompt, history, mode, mediaParts, relevantMemories);
  }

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
function streamOpenAICompatible(
  endpoint: string,
  apiKey: string,
  modelName: string,
  providerLabel: string,
  messages: unknown[],
  maxTokens: number
): Promise<ReadableStream<Uint8Array>> {
  const encoder = new TextEncoder();
  return fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ model: modelName, messages, max_tokens: maxTokens, stream: true }),
  }).then(async (upstream) => {
    if (!upstream.ok || !upstream.body) {
      const errText = await upstream.text().catch(() => '');
      throw classifyHttpFailure(providerLabel, upstream.status, errText);
    }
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
              if (!trimmed.startsWith('data:')) continue;
              const dataStr = trimmed.slice(5).trim();
              if (!dataStr || dataStr === '[DONE]') continue;
              try {
                const parsed = JSON.parse(dataStr) as {
                  choices?: Array<{ delta?: { content?: string; reasoning_content?: string } }>;
                };
                const delta = parsed?.choices?.[0]?.delta?.content || '';
                if (delta) {
                  emittedChars += delta.length;
                  controller.enqueue(encoder.encode(`data: ${JSON.stringify({ content: delta })}\n\n`));
                }
              } catch { /* ignore partial chunk */ }
            }
          }
          if (emittedChars === 0) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: `${providerLabel} returned an empty response.` })}\n\n`));
          }
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        } catch {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: `${providerLabel} stream interrupted.` })}\n\n`));
        } finally {
          controller.close();
        }
      },
    });
  });
}

export async function generateAiStreamServer(
  prompt: string,
  history: ChatHistoryItem[] = [],
  mode: string = 'chat',
  mediaParts: MediaPart[] = [],
  relevantMemories: MemoryContextItem[] = [],
  selectedModel?: string
): Promise<ReadableStream<Uint8Array>> {
  const encoder = new TextEncoder();
  const systemPrompt = buildSystemPrompt(mode, relevantMemories);

  if (selectedModel) {
    const modelDef = resolveModelDefinition(selectedModel);
    const apiKey = process.env[modelDef.envKey]?.trim();
    if (!apiKey) {
      throw new AiProviderError(
        `${modelDef.shortName} (${modelDef.providerName}) is unavailable because ${modelDef.envKey} is not configured on the server. Please select an available model such as Gemini Pro.`,
        503,
        'MISSING_API_KEY'
      );
    }

    if (modelDef.provider === 'openai' || modelDef.provider === 'deepseek') {
      const endpoint =
        modelDef.provider === 'openai'
          ? 'https://api.openai.com/v1/chat/completions'
          : 'https://api.deepseek.com/chat/completions';
      const messages = buildOpenAICompatibleMessages(
        systemPrompt,
        history,
        prompt,
        modelDef.provider === 'openai' ? mediaParts : []
      );
      return await streamOpenAICompatible(
        endpoint,
        apiKey,
        modelDef.apiModel,
        modelDef.providerName,
        messages,
        modelDef.maxTokens
      );
    }

    if (modelDef.provider === 'anthropic') {
      const reply = await callStrictSelectedModel(modelDef, prompt, history, mode, mediaParts, relevantMemories);
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ content: reply })}\n\n`));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      });
    }
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();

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
