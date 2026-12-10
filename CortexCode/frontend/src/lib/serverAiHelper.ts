/**
 * Centralized Server AI Helper for Next.js App Router API routes.
 * 1. Routes through the CortexCode Express backend AI Gateway when available.
 * 2. Falls back to direct Gemini / Groq / OpenRouter API if keys are set in env.
 * 3. Falls back to an intelligent local offline response when no backend/key is active.
 */

let backendOfflineUntil = 0;

function isBackendKnownOffline(): boolean {
  return Date.now() < backendOfflineUntil;
}

function markBackendOffline(): void {
  backendOfflineUntil = Date.now() + 60_000;
}

function generateOfflineDemoResponse(prompt: string, mode: string): string {
  const cleanPrompt = prompt.trim();
  const lower = cleanPrompt.toLowerCase();

  // Conversational greetings
  if (/^(hi+|hello+|hey+|yo|hola|namaste|good\s+(morning|afternoon|evening)|how\s+are\s+you)\b[!.,?\s]*$/i.test(lower)) {
    return [
      `Hey! 👋 I'm **CortexCode AI**. How can I help with your codebase today?`,
      ``,
      `You can ask me to:`,
      `- **Explain or trace** functions, APIs, and architecture`,
      `- **Audit & fix bugs** (security issues, runtime errors, type mismatches)`,
      `- **Review PRs & diffs** or generate clean TypeScript / Python snippets`,
    ].join('\n');
  }

  // Thanks / acknowledgements
  if (/^(thanks|thank\s+you|thx|ok+|okay|cool|great|nice)[!.,?\s]*$/i.test(lower)) {
    return `Anytime! Let me know what you'd like to work on next.`;
  }

  const modeLabel = mode ? mode.toUpperCase() : 'CHAT';

  if (mode === 'debug' || /bug|error|fix|exception|crash|security|sql|xss/i.test(cleanPrompt)) {
    return [
      `### [${modeLabel}] Code & Security Analysis`,
      ``,
      `For **"${cleanPrompt.slice(0, 140)}${cleanPrompt.length > 140 ? '…' : ''}"**:`,
      ``,
      `- **Root-Cause Check:** Verify null/undefined guards, async error boundaries (\`try/catch\`), and input validation at API boundaries.`,
      `- **Security & Reliability:** Prefer parameterized queries (e.g. \`prisma.$queryRaw\`) and strict schema validation (\`zod\`) over string concatenation.`,
      `- **Next Step:** Paste the relevant snippet or stack trace and I can walk through a targeted fix.`,
    ].join('\n');
  }

  if (mode === 'pr' || /pr|pull request|diff|review/i.test(cleanPrompt)) {
    return [
      `### [${modeLabel}] Pull Request Review Summary`,
      ``,
      `For **"${cleanPrompt.slice(0, 140)}${cleanPrompt.length > 140 ? '…' : ''}"**:`,
      ``,
      `- **Code Quality:** Check for duplicated logic, unhandled promise rejections, and missing TypeScript types.`,
      `- **Performance & Safety:** Ensure expensive loops/queries are bounded and secrets are never exposed in client bundles.`,
    ].join('\n');
  }

  return [
    `### CortexCode AI (${modeLabel})`,
    ``,
    `Here is a structured approach for **"${cleanPrompt.slice(0, 160)}${cleanPrompt.length > 160 ? '…' : ''}"**:`,
    ``,
    `1. **Inspect the target module** and confirm input/output types and edge cases.`,
    `2. **Implement cleanly** using existing project helpers and minimal, focused diffs.`,
    `3. **Verify** with \`npx tsc --noEmit\` and targeted tests.`,
    ``,
    `Share a file path or code snippet if you want a concrete implementation.`,
  ].join('\n');
}

type ChatHistoryItem = { role?: string; content: string };

function buildGeminiContents(history: ChatHistoryItem[], prompt: string) {
  const normalized: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

  for (const item of history.slice(-30)) {
    const text = (item.content || '').trim();
    if (!text) continue;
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

const SYSTEM_PROMPT_TEMPLATE = (mode: string) =>
  `You are CortexCode AI (${mode} mode), a sharp, helpful AI developer assistant. ` +
  `Remember and use all details from the conversation history above (names, code, files, previous answers, and user context). ` +
  `Format your responses with clean structure: use clear headings (## or ###), bullet points (- ), numbered lists (1. ), bold key terms (**term**), and fenced code blocks (\`\`\`lang). Avoid raw LaTeX math delimiters or stray symbols.`;

function buildFastGeminiConfig(model: string): Record<string, unknown> {
  const config: Record<string, unknown> = { maxOutputTokens: 2048 };
  if (model.includes('2.5') || model.includes('3.5')) {
    config.thinkingConfig = { thinkingBudget: 0 };
  } else if (model.includes('gemini-3')) {
    config.thinkingConfig = { thinkingLevel: 'minimal' };
  }
  return config;
}

async function tryDirectProviderCall(
  prompt: string,
  history: ChatHistoryItem[],
  mode: string
): Promise<string | null> {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    const contents = buildGeminiContents(history, prompt);
    for (const model of ['gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemini-2.0-flash']) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(8000),
            body: JSON.stringify({
              systemInstruction: {
                parts: [{ text: SYSTEM_PROMPT_TEMPLATE(mode) }],
              },
              generationConfig: buildFastGeminiConfig(model),
              contents,
            }),
          }
        );
        if (res.ok) {
          const data = await res.json();
          const parts = data?.candidates?.[0]?.content?.parts as Array<{ text?: string; thought?: boolean }> | undefined;
          const text = parts
            ?.filter((p) => !p.thought && typeof p.text === 'string')
            .map((p) => p.text)
            .join('');
          if (text) return text;
        }
      } catch { /* try next model */ }
    }
  }

  const groqKey = process.env.GROQ_API_KEY?.trim();
  if (groqKey) {
    try {
      const messages = [
        { role: 'system', content: `You are CortexCode AI (${mode} mode). Be concise, accurate, and helpful.` },
        ...history.slice(-8).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
        { role: 'user', content: prompt },
      ];
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${groqKey}`,
        },
        body: JSON.stringify({ model: 'llama-3.3-70b-versatile', messages }),
      });
      if (res.ok) {
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content;
        if (text) return text;
      }
    } catch { /* fall through */ }
  }

  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  if (openRouterKey) {
    try {
      const messages = [
        { role: 'system', content: `You are CortexCode AI (${mode} mode). Be concise, accurate, and helpful.` },
        ...history.slice(-8).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
        { role: 'user', content: prompt },
      ];
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openRouterKey}`,
        },
        body: JSON.stringify({ model: 'openai/gpt-4o-mini', messages }),
      });
      if (res.ok) {
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content;
        if (text) return text;
      }
    } catch { /* fall through */ }
  }

  return null;
}

export async function generateAiResponseServer(
  prompt: string,
  history: Array<{ role?: string; content: string }> = [],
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
        signal: AbortSignal.timeout(400),
        body: JSON.stringify({
          message: prompt,
          history,
          mode,
        }),
      });

      const payload = await res.json().catch(() => ({}));
      if (res.ok && payload?.success && payload?.data?.content) {
        return payload.data.content;
      }
      if (res.status >= 500) {
        markBackendOffline();
      }
    } catch {
      markBackendOffline();
    }
  }

  const directReply = await tryDirectProviderCall(prompt, history, mode);
  if (directReply) return directReply;

  return generateOfflineDemoResponse(prompt, mode);
}

/**
 * Streams AI tokens as an SSE ReadableStream (`data: {"content":"..."}\n\n`).
 * Uses Gemini `streamGenerateContent?alt=sse` for instant first-token latency.
 */
export async function generateAiStreamServer(
  prompt: string,
  history: Array<{ role?: string; content: string }> = [],
  mode: string = 'chat'
): Promise<ReadableStream<Uint8Array>> {
  const encoder = new TextEncoder();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();

  if (geminiKey) {
    const contents = buildGeminiContents(history, prompt);

    for (const model of ['gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemini-2.0-flash']) {
      try {
        const upstream = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(geminiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(10000),
            body: JSON.stringify({
              systemInstruction: {
                parts: [{ text: SYSTEM_PROMPT_TEMPLATE(mode) }],
              },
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
                      const parts = parsed?.candidates?.[0]?.content?.parts as Array<{ text?: string; thought?: boolean }> | undefined;
                      const text = parts
                        ?.filter((p) => !p.thought && typeof p.text === 'string')
                        .map((p) => p.text)
                        .join('');
                      if (text) {
                        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ content: text })}\n\n`));
                      }
                    } catch { /* ignore partial chunk */ }
                  }
                }
                if (buffer.trim().startsWith('data: ')) {
                  const dataStr = buffer.trim().slice(6).trim();
                  if (dataStr && dataStr !== '[DONE]') {
                    try {
                      const parsed = JSON.parse(dataStr);
                      const parts = parsed?.candidates?.[0]?.content?.parts as Array<{ text?: string; thought?: boolean }> | undefined;
                      const text = parts
                        ?.filter((p) => !p.thought && typeof p.text === 'string')
                        .map((p) => p.text)
                        .join('');
                      if (text) {
                        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ content: text })}\n\n`));
                      }
                    } catch { /* ignore */ }
                  }
                }
                controller.enqueue(encoder.encode('data: [DONE]\n\n'));
              } catch {
                // ignore stream interruption
              } finally {
                controller.close();
              }
            },
          });
        }
      } catch {
        // try next fast model
      }
    }
  }

  const fallbackText = await generateAiResponseServer(prompt, history, mode);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ content: fallbackText })}\n\n`));
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
}
