export interface ReferenceImageCandidate {
  imageUrl: string;
  sourceUrl: string;
  title: string;
  provider: string;
  role: 'visual_reference';
  score: number;
}

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const WATERMARKED_STOCK_PATTERN =
  /shutterstock|gettyimages|istockphoto|depositphotos|dreamstime|alamy|123rf|vecteezy|stockcake/i;

function scoreCandidate(candidate: Omit<ReferenceImageCandidate, 'score'>, query: string, wantsLogo: boolean): number {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  const haystack = `${candidate.title} ${candidate.imageUrl} ${candidate.sourceUrl}`.toLowerCase();

  let score = 0;
  for (const tok of tokens) {
    if (haystack.includes(tok)) score += 12;
  }

  const lowerUrl = candidate.imageUrl.toLowerCase();
  if (/\.(jpe?g|png|webp)(\?|$)/i.test(lowerUrl)) score += 6;
  if (/\.svg(\?|$)/i.test(lowerUrl) && !wantsLogo) score -= 12;
  if (/thumb|icon|avatar|placeholder|sprite|logo_small/i.test(lowerUrl) && !wantsLogo) score -= 8;
  if (WATERMARKED_STOCK_PATTERN.test(lowerUrl)) score -= 25;
  if (candidate.provider === 'Wikimedia Commons' || candidate.provider === 'Wikipedia') score += 5;

  return score;
}

async function searchWikimediaCommons(query: string): Promise<Array<Omit<ReferenceImageCandidate, 'score'>>> {
  try {
    const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(
      query
    )}&gsrlimit=6&prop=imageinfo&iiprop=url|mime&iiurlwidth=1024&format=json`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'CortexCode/1.0 (https://github.com/yashash1111/CortexCode)' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as any;
    const pages = Object.values(json?.query?.pages || {}) as Array<any>;
    const out: Array<Omit<ReferenceImageCandidate, 'score'>> = [];
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      if (!info?.url || !(info.mime || '').startsWith('image/')) continue;
      out.push({
        imageUrl: info.thumburl || info.url,
        sourceUrl: info.descriptionurl || info.url,
        title: String(p.title || query).replace(/^File:/, ''),
        provider: 'Wikimedia Commons',
        role: 'visual_reference',
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchWikipediaImages(query: string): Promise<Array<Omit<ReferenceImageCandidate, 'score'>>> {
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
      query
    )}&gsrlimit=5&prop=pageimages|info&piprop=original|thumbnail&pithumbsize=1024&inprop=url&format=json`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'CortexCode/1.0 (https://github.com/yashash1111/CortexCode)' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as any;
    const pages = Object.values(json?.query?.pages || {}) as Array<any>;
    const out: Array<Omit<ReferenceImageCandidate, 'score'>> = [];
    for (const p of pages) {
      const src = p.thumbnail?.source || p.original?.source;
      if (!src) continue;
      out.push({
        imageUrl: src,
        sourceUrl: p.fullurl || src,
        title: String(p.title || query),
        provider: 'Wikipedia',
        role: 'visual_reference',
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchBingImages(query: string): Promise<Array<Omit<ReferenceImageCandidate, 'score'>>> {
  try {
    const url = `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&form=HDRSC2&first=1`;
    const res = await fetch(url, {
      headers: { 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const matches = [...html.matchAll(/murl&quot;:&quot;(https?:\/\/[^&]+?)&quot;.*?t&quot;:&quot;([^&]*?)&quot;/g)];
    return matches.slice(0, 8).map((m) => ({
      imageUrl: m[1].replace(/&amp;/g, '&'),
      sourceUrl: m[1].replace(/&amp;/g, '&'),
      title: m[2] || query,
      provider: 'Bing Images',
      role: 'visual_reference',
    }));
  } catch {
    return [];
  }
}

export async function fetchImageBytesAsBase64(
  url: string
): Promise<{ data: string; mimeType: string; dataUrl: string } | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const mimeType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!mimeType.startsWith('image/')) return null;
    const buf = await res.arrayBuffer();
    if (buf.byteLength < 4096 || buf.byteLength > 8 * 1024 * 1024) return null;
    const data = Buffer.from(buf).toString('base64');
    return { data, mimeType, dataUrl: `data:${mimeType};base64,${data}` };
  } catch {
    return null;
  }
}

export async function retrieveRankedReferenceImages(
  query: string,
  opts: { excludeUrls?: string[]; maxResults?: number } = {}
): Promise<ReferenceImageCandidate[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];

  const exclude = new Set((opts.excludeUrls || []).map((u) => u.trim()));
  const wantsLogo = /\b(logo|icon|emblem|badge|svg)\b/i.test(cleanQuery);

  const [commons, wiki, bing] = await Promise.all([
    searchWikimediaCommons(cleanQuery),
    searchWikipediaImages(cleanQuery),
    searchBingImages(cleanQuery),
  ]);

  const seen = new Set<string>();
  const ranked = [...commons, ...wiki, ...bing]
    .filter((c) => {
      if (!c.imageUrl || seen.has(c.imageUrl) || exclude.has(c.imageUrl)) return false;
      if (WATERMARKED_STOCK_PATTERN.test(c.imageUrl)) return false;
      seen.add(c.imageUrl);
      return true;
    })
    .map((c) => ({ ...c, score: scoreCandidate(c, cleanQuery, wantsLogo) }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score);

  return ranked.slice(0, opts.maxResults || 4);
}
