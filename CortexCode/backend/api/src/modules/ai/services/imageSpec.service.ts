import { getProviderCredentials } from './aiConfig';

export type ImageIntentMode = 'generate' | 'edit' | 'reference_search';

export interface ImageSpecification {
  originalPrompt: string;
  intent: ImageIntentMode;
  subject: string;
  objects: string[];
  environment: string;
  composition: string;
  style: string;
  colors: string[];
  constraints: string[];
  needsRealWorldReference: boolean;
  searchQuery: string | null;
  needsClarification: boolean;
  clarificationQuestion?: string;
  compiledPrompt: string;
}

const COLOR_WORDS = [
  'red', 'crimson', 'scarlet', 'blue', 'navy', 'cobalt', 'cyan', 'teal', 'turquoise',
  'green', 'emerald', 'olive', 'lime', 'yellow', 'gold', 'amber', 'orange', 'purple',
  'violet', 'magenta', 'pink', 'black', 'white', 'silver', 'gray', 'grey', 'brown',
  'beige', 'ivory', 'pastel', 'monochrome', 'neon',
];

const VAGUE_ONLY_PATTERNS = [
  /^(generate|create|make|draw|render|design|paint|show)\s+(an?\s+)?(image|picture|photo|pic|art|drawing|illustration|something|anything)\.?$/i,
  /^(image|picture|photo|pic|art|something|anything)\.?$/i,
];

export function detectImageIntent(
  prompt: string,
  hasAttachedOrPreviousImage: boolean
): ImageIntentMode {
  const trimmed = prompt.trim();
  const isExplicitSearch =
    /\b(find|search|look\s+up|fetch|show\s+me\s+(a\s+)?(real|actual)?\s*(photo|picture|image))\b/i.test(trimmed) &&
    !/\b(generate|create|draw|design|render|paint|illustrate|edit|change|replace|remove|add|make)\b/i.test(trimmed) &&
    !hasAttachedOrPreviousImage;

  if (isExplicitSearch) return 'reference_search';

  const isEditLanguage =
    hasAttachedOrPreviousImage &&
    (/\b(edit|change|modify|replace|remove|delete|add|turn|make\s+(it|the)|swap|recolor|background|style\s+of|same\s+but|keep\s+the)\b/i.test(
      trimmed
    ) ||
      trimmed.split(/\s+/).length <= 18);

  if (isEditLanguage) return 'edit';
  return 'generate';
}

export function parsePromptDeterministically(
  rawPrompt: string,
  opts: { hasReferenceImages?: boolean; previousSpec?: Partial<ImageSpecification> | null } = {}
): ImageSpecification {
  const trimmed = rawPrompt.trim();
  const hasRef = Boolean(opts.hasReferenceImages);
  const intent = detectImageIntent(trimmed, hasRef);

  if (!trimmed || VAGUE_ONLY_PATTERNS.some((re) => re.test(trimmed))) {
    return {
      originalPrompt: trimmed,
      intent,
      subject: '',
      objects: [],
      environment: '',
      composition: '',
      style: '',
      colors: [],
      constraints: [],
      needsRealWorldReference: false,
      searchQuery: null,
      needsClarification: true,
      clarificationQuestion:
        'What specific subject, scene, style, and colors would you like in this image?',
      compiledPrompt: trimmed,
    };
  }

  const lower = trimmed.toLowerCase();
  const colors = COLOR_WORDS.filter((c) => new RegExp(`\\b${c}\\b`, 'i').test(lower));

  const styleMatches = trimmed.match(
    /\b(photorealistic|realistic|cinematic|anime|manga|watercolor|oil painting|pixel art|3d render|isometric|minimalist|vector|flat design|cyberpunk|sketch|line art|studio photography|macro)\b/gi
  );
  const style = styleMatches ? Array.from(new Set(styleMatches.map((s) => s.toLowerCase()))).join(', ') : '';

  const constraints: string[] = [];
  const noMatches = trimmed.matchAll(/\b(no|without|avoid|exclude)\s+([^,.;]+)/gi);
  for (const m of noMatches) {
    constraints.push(`Exclude ${m[2].trim()}`);
  }
  const exactMatches = trimmed.matchAll(/\b(exactly\s+\d+\s+[^,.;]+|\bonly\s+[^,.;]+)/gi);
  for (const m of exactMatches) {
    constraints.push(m[0].trim());
  }

  const cleanedSubject = trimmed
    .replace(
      /^(please\s+)?(can\s+you\s+)?(generate|create|draw|make|design|render|paint|illustrate|find|search|look\s+up|fetch|show\s+me)\s+(an?\s+|the\s+)?(image|photo|picture|pic|illustration|artwork)\s+(of|for|showing)?\s*/i,
      ''
    )
    .trim();

  const subject = cleanedSubject || trimmed;
  const needsRealWorldReference =
    intent === 'reference_search' ||
    /\b(eiffel tower|taj mahal|golden gate|statue of liberty|mount everest|iphone|macbook|tesla|ferrari|logo|flag of|landmark|real[- ]world)\b/i.test(
      trimmed
    );

  const compiledParts: string[] = [
    intent === 'edit'
      ? `Edit the provided image strictly following these instructions while preserving all unmentioned subjects, identity, and details: ${trimmed}`
      : `Generate an image faithfully matching every requirement in the user's request: ${trimmed}`,
  ];
  if (colors.length > 0) compiledParts.push(`Required colors: ${colors.join(', ')}.`);
  if (style) compiledParts.push(`Style: ${style}.`);
  if (constraints.length > 0) compiledParts.push(`Strict constraints: ${constraints.join('; ')}.`);

  return {
    originalPrompt: trimmed,
    intent,
    subject,
    objects: [],
    environment: '',
    composition: '',
    style,
    colors,
    constraints,
    needsRealWorldReference,
    searchQuery: needsRealWorldReference ? subject : null,
    needsClarification: false,
    compiledPrompt: compiledParts.join(' '),
  };
}

export async function buildImageSpecification(
  rawPrompt: string,
  opts: { hasReferenceImages?: boolean; previousSpec?: Partial<ImageSpecification> | null } = {}
): Promise<ImageSpecification> {
  const baseline = parsePromptDeterministically(rawPrompt, opts);
  if (baseline.needsClarification || baseline.intent === 'reference_search') {
    return baseline;
  }

  const creds = getProviderCredentials('gemini');
  const geminiKey = creds.apiKey?.trim();
  if (!geminiKey) {
    return baseline;
  }

  try {
    const sysPrompt = `Convert the user's image request into a strict JSON specification.
Rules:
- Preserve EVERY explicit subject, object count, color, text, style, and negative constraint from the user's prompt.
- NEVER invent extra subjects, characters, or unrelated details not implied by the user's prompt.
- If intent is "edit", focus on what should change and preserve everything else.
- Set needsRealWorldReference=true ONLY when the prompt names a specific real-world landmark, product, brand, logo, or identifiable real place/person.
Return ONLY valid JSON with keys:
{"subject":string,"objects":string[],"environment":string,"composition":string,"style":string,"colors":string[],"constraints":string[],"needsRealWorldReference":boolean,"searchQuery":string|null}`;

    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
        geminiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(7000),
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: `${sysPrompt}\n\nIntent: ${baseline.intent}\nUser prompt: ${rawPrompt}` }],
            },
          ],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.1,
          },
        }),
      }
    );

    if (!resp.ok) return baseline;
    const json = (await resp.json()) as any;
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return baseline;

    const parsed = JSON.parse(text) as Partial<ImageSpecification>;
    const subject = typeof parsed.subject === 'string' && parsed.subject.trim() ? parsed.subject.trim() : baseline.subject;
    const objects = Array.isArray(parsed.objects) ? parsed.objects.map(String).filter(Boolean) : baseline.objects;
    const environment = typeof parsed.environment === 'string' ? parsed.environment.trim() : '';
    const composition = typeof parsed.composition === 'string' ? parsed.composition.trim() : '';
    const style = typeof parsed.style === 'string' && parsed.style.trim() ? parsed.style.trim() : baseline.style;
    const colors = Array.from(
      new Set([...(Array.isArray(parsed.colors) ? parsed.colors.map(String) : []), ...baseline.colors])
    ).filter(Boolean);
    const constraints = Array.from(
      new Set([...(Array.isArray(parsed.constraints) ? parsed.constraints.map(String) : []), ...baseline.constraints])
    ).filter(Boolean);
    const needsRealWorldReference = Boolean(parsed.needsRealWorldReference || baseline.needsRealWorldReference);
    const searchQuery =
      needsRealWorldReference && typeof parsed.searchQuery === 'string' && parsed.searchQuery.trim()
        ? parsed.searchQuery.trim()
        : baseline.searchQuery;

    const compiledLines = [
      baseline.intent === 'edit'
        ? `Edit the attached image according to this exact instruction, preserving identity, layout, and all unmentioned details: "${rawPrompt.trim()}".`
        : `Generate an accurate image matching the exact user instruction: "${rawPrompt.trim()}".`,
      `Primary subject: ${subject}.`,
      objects.length > 0 ? `Required objects: ${objects.join(', ')}.` : '',
      environment ? `Environment/Setting: ${environment}.` : '',
      composition ? `Composition: ${composition}.` : '',
      style ? `Visual style: ${style}.` : '',
      colors.length > 0 ? `Exact colors required: ${colors.join(', ')}.` : '',
      constraints.length > 0 ? `Mandatory constraints: ${constraints.join('; ')}.` : '',
    ].filter(Boolean);

    return {
      ...baseline,
      subject,
      objects,
      environment,
      composition,
      style,
      colors,
      constraints,
      needsRealWorldReference,
      searchQuery,
      compiledPrompt: compiledLines.join(' '),
    };
  } catch {
    return baseline;
  }
}
