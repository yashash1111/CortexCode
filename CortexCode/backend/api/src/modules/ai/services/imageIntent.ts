export type ImageRequestIntent =
  | 'none'
  | 'generate_image'
  | 'image_and_code'
  | 'image_search';

const EXPLICIT_CODE_OR_PROMPT_RE =
  /\b(svg\s+code|html\s+code|css\s+code|canvas\s+code|python\s+(script|code)|matplotlib|pillow|pil\b|turtle|write\s+(a\s+)?(python|js|javascript|typescript|svg|html)\s+(script|code)|source\s+code|midjourney\s+prompt|stable\s+diffusion\s+prompt|dall-?e\s+prompt)\b/i;

const IMAGE_SEARCH_RE =
  /\b(find|search|look\s+up|fetch|show\s+me)\s+(real\s+|stock\s+)?(images?|photos?|pictures?)\s+(of|for|about)\b/i;

const IMAGE_GEN_ACTION_RE =
  /\b(generate|create|draw|make|design|render|paint|illustrate|sketch|produce)\b/i;

const VISUAL_ART_VERB_RE = /\b(draw|paint|sketch|illustrate)\b/i;

const IMAGE_NOUN_RE =
  /\b(image|picture|photo|photograph|illustration|artwork|banner|poster|logo|icon|avatar|portrait|wallpaper|landscape|diagram|character|anime|thumbnail|cover\s+art|flyer|badge|emblem)\b/i;

const CODE_REQUEST_RE = /\b(source\s+code|svg\s+code|python\s+code|html\s+code|code\s+separately)\b/i;

const CODE_ONLY_LEAD_RE =
  /\b(write|create|give\s+me|show\s+me|provide)\s+(a\s+|an\s+|the\s+)?(svg|python|html|css|canvas|javascript|js|typescript|ts)\s+(script|code)\s+(for|to)\b/i;

const IMAGE_AND_CODE_CONJUNCTION_RE =
  /\b(and\s+(give\s+me|provide|show|include|also)?\s*(its\s+|the\s+)?(source\s+)?code|with\s+(its\s+)?(source\s+)?code|code\s+separately)\b/i;

export function classifyImageIntent(prompt: string): ImageRequestIntent {
  const text = (prompt || '').trim();
  if (!text) return 'none';

  // Explicit image search ("Find images of ...")
  if (IMAGE_SEARCH_RE.test(text)) {
    return 'image_search';
  }

  const wantsCode = EXPLICIT_CODE_OR_PROMPT_RE.test(text);
  const wantsImage =
    (IMAGE_GEN_ACTION_RE.test(text) && IMAGE_NOUN_RE.test(text)) ||
    (!wantsCode && VISUAL_ART_VERB_RE.test(text));

  if (CODE_ONLY_LEAD_RE.test(text)) {
    return 'none';
  }

  if (wantsImage && (IMAGE_AND_CODE_CONJUNCTION_RE.test(text) || CODE_REQUEST_RE.test(text))) {
    return 'image_and_code';
  }

  // If user explicitly asks for SVG/Python/code/prompt without asking for a rendered image, keep as text/code
  if (wantsCode && !/\b(generate|create|draw|make)\s+(an?\s+)?(actual\s+)?image\b/i.test(text)) {
    return 'none';
  }

  if (wantsImage) {
    return 'generate_image';
  }

  return 'none';
}
