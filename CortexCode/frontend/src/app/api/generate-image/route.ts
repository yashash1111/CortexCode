import { NextRequest, NextResponse } from 'next/server';

interface ExternalImageCandidate {
  imageUrl: string;
  sourceUrl: string;
  title: string;
  provider: string;
  model: string;
  score?: number;
}

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function cleanImageSearchQuery(rawPrompt: string): string {
  let q = rawPrompt.trim();
  q = q.replace(
    /^(please\s+)?(can\s+you\s+)?(generate|create|draw|make|design|render|paint|illustrate|find|search|look\s+up|fetch|show\s+me|get|give\s+me)\s+/i,
    ''
  );
  q = q.replace(/^(an?\s+|the\s+|real\s+|stock\s+|fresh\s+creative\s+variation\s+of:?\s*)/i, '');
  q = q.replace(
    /^(images?|photos?|pictures?|pics?|illustrations?|artworks?|wallpapers?|logos?)\s+(of|for|about)\s+/i,
    ''
  );
  q = q.replace(/\s+(images?|photos?|pictures?|pics?)$/i, '');
  return q.trim() || rawPrompt.trim();
}

function scoreCandidate(candidate: ExternalImageCandidate, query: string, wantsLogoOrIcon: boolean): number {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  const haystack = `${candidate.title} ${candidate.imageUrl} ${candidate.sourceUrl}`.toLowerCase();

  let score = 0;
  for (const tok of tokens) {
    if (haystack.includes(tok)) score += 10;
  }

  const lowerUrl = candidate.imageUrl.toLowerCase();
  if (/\.(jpe?g|png|webp)(\?|$)/i.test(lowerUrl)) score += 5;
  if (/\.svg(\?|$)/i.test(lowerUrl) && !wantsLogoOrIcon) score -= 8;
  if (candidate.provider === 'Bing Images') score += 4;
  if (candidate.provider === 'Web Image Search') score += 3;
  if (/thumb|icon|avatar|placeholder|sprite|logo_small/i.test(lowerUrl) && !wantsLogoOrIcon) score -= 4;
  if (/shutterstock|gettyimages|istockphoto|depositphotos|dreamstime|alamy|123rf|vecteezy/i.test(lowerUrl)) score -= 15;

  return score;
}

async function fetchAsDataUrl(url: string): Promise<{ dataUrl: string; mimeType: string } | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return null;
    const rawType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!rawType.startsWith('image/')) return null;

    const buf = await res.arrayBuffer();
    if (buf.byteLength < 4096 || buf.byteLength > 8 * 1024 * 1024) return null;

    const base64 = Buffer.from(buf).toString('base64');
    return {
      dataUrl: `data:${rawType};base64,${base64}`,
      mimeType: rawType,
    };
  } catch {
    return null;
  }
}

async function searchBingImages(query: string): Promise<ExternalImageCandidate[]> {
  try {
    const url = `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&form=HDRSC2&first=1`;
    const res = await fetch(url, {
      headers: { 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return [];
    const html = await res.text();

    const matches = [...html.matchAll(/murl&quot;:&quot;(https?:\/\/[^&]+?)&quot;.*?t&quot;:&quot;([^&]*?)&quot;/g)];
    const fallbackMatches =
      matches.length > 0
        ? matches.map((m) => ({ url: m[1], title: m[2] || query }))
        : [...html.matchAll(/murl&quot;:&quot;(https?:\/\/[^&]+?)&quot;/g)].map((m) => ({
            url: m[1],
            title: query,
          }));

    return fallbackMatches.slice(0, 10).map((item) => ({
      imageUrl: item.url.replace(/&amp;/g, '&'),
      sourceUrl: item.url.replace(/&amp;/g, '&'),
      title: item.title,
      provider: 'Bing Images',
      model: 'External Web Search',
    }));
  } catch {
    return [];
  }
}

async function searchDuckDuckGoImages(query: string): Promise<ExternalImageCandidate[]> {
  try {
    const pageRes = await fetch(
      `https://duckduckgo.com/?q=${encodeURIComponent(query)}&iax=images&ia=images`,
      {
        headers: { 'User-Agent': BROWSER_UA },
        signal: AbortSignal.timeout(3500),
      }
    );
    if (!pageRes.ok) return [];
    const html = await pageRes.text();
    const vqdMatch = html.match(/vqd=['"]([^'"]+)['"]|vqd=([0-9-]+)/);
    const vqd = vqdMatch?.[1] || vqdMatch?.[2];
    if (!vqd) return [];

    const apiRes = await fetch(
      `https://duckduckgo.com/i.js?l=us-en&o=json&q=${encodeURIComponent(query)}&vqd=${encodeURIComponent(vqd)}&f=,,,,,&p=1`,
      {
        headers: {
          'User-Agent': BROWSER_UA,
          Referer: 'https://duckduckgo.com/',
        },
        signal: AbortSignal.timeout(3500),
      }
    );
    if (!apiRes.ok) return [];
    const json = (await apiRes.json()) as {
      results?: Array<{ image?: string; thumbnail?: string; url?: string; title?: string }>;
    };

    return (json.results || [])
      .slice(0, 8)
      .filter((r) => Boolean(r.image || r.thumbnail))
      .map((r) => ({
        imageUrl: r.image || r.thumbnail!,
        sourceUrl: r.url || r.image || '',
        title: r.title || query,
        provider: 'Web Image Search',
        model: 'DuckDuckGo Images',
      }));
  } catch {
    return [];
  }
}

async function searchWikimediaCommons(query: string): Promise<ExternalImageCandidate[]> {
  try {
    const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(
      query
    )}&gsrlimit=6&prop=imageinfo&iiprop=url|mime&iiurlwidth=800&format=json`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'CortexCode/1.0 (https://github.com/yashash1111/CortexCode)' },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return [];

    const json = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            imageinfo?: Array<{ url?: string; thumburl?: string; descriptionurl?: string; mime?: string }>;
          }
        >;
      };
    };

    const pages = Object.values(json?.query?.pages || {});
    const out: ExternalImageCandidate[] = [];
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      if (!info?.url || !(info.mime || '').startsWith('image/')) continue;
      out.push({
        imageUrl: info.thumburl || info.url,
        sourceUrl: info.descriptionurl || info.url,
        title: (p.title || query).replace(/^File:/, ''),
        provider: 'Wikimedia Commons',
        model: 'External Media Search',
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function searchWikipediaImages(query: string): Promise<ExternalImageCandidate[]> {
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
      query
    )}&gsrlimit=5&prop=pageimages|info&piprop=original|thumbnail&pithumbsize=800&inprop=url&format=json`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'CortexCode/1.0 (https://github.com/yashash1111/CortexCode)' },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return [];

    const json = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            fullurl?: string;
            original?: { source?: string };
            thumbnail?: { source?: string };
          }
        >;
      };
    };

    const pages = Object.values(json?.query?.pages || {});
    const out: ExternalImageCandidate[] = [];
    for (const p of pages) {
      const src = p.thumbnail?.source || p.original?.source;
      if (!src) continue;
      out.push({
        imageUrl: src,
        sourceUrl: p.fullurl || src,
        title: p.title || query,
        provider: 'Wikipedia',
        model: 'External Media Search',
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function generateWithGeminiImage(
  prompt: string,
  referenceImages: Array<{ mimeType: string; data: string }> = []
): Promise<{ imageUrl: string; mimeType: string; model: string; caption?: string } | null> {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (!geminiKey) return null;

  const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [
    {
      text:
        referenceImages.length > 0
          ? `Generate or edit an image based on the attached reference image(s) and these exact instructions: ${prompt}`
          : `Generate a high-quality, accurate image matching this prompt: ${prompt}`,
    },
    ...referenceImages
      .filter((r) => r && r.mimeType && r.data)
      .slice(0, 3)
      .map((r) => ({ inlineData: { mimeType: r.mimeType, data: r.data } })),
  ];

  for (const model of ['gemini-3.1-flash-image-preview', 'gemini-2.5-flash-image']) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(15000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: {
              responseModalities: ['TEXT', 'IMAGE'],
            },
          }),
        }
      );
      if (!res.ok) continue;
      const json = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              text?: string;
              inlineData?: { mimeType?: string; data?: string };
              inline_data?: { mime_type?: string; data?: string };
            }>;
          };
        }>;
      };
      const outParts = json?.candidates?.[0]?.content?.parts || [];
      const imgPart = outParts.find((p) => p.inlineData?.data || p.inline_data?.data);
      const b64 = imgPart?.inlineData?.data || imgPart?.inline_data?.data;
      const mime = imgPart?.inlineData?.mimeType || imgPart?.inline_data?.mime_type || 'image/png';
      const caption = outParts.find((p) => typeof p.text === 'string')?.text;
      if (b64) {
        return {
          imageUrl: `data:${mime};base64,${b64}`,
          mimeType: mime,
          model,
          caption,
        };
      }
    } catch {
      // try next image model
    }
  }
  return null;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const rawPrompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
    const mode = typeof body?.mode === 'string' ? body.mode : '';
    const referenceImages = Array.isArray(body?.referenceImages) ? body.referenceImages : [];
    const excludeUrls = Array.isArray(body?.excludeUrls)
      ? new Set<string>(body.excludeUrls.filter((u: unknown): u is string => typeof u === 'string'))
      : new Set<string>();

    if (!rawPrompt) {
      return NextResponse.json(
        { success: false, error: { message: 'Image prompt or search query is required.' } },
        { status: 400 }
      );
    }

    const isExplicitSearch =
      /\b(find|search|look\s+up|fetch|show\s+me)\b/i.test(rawPrompt) &&
      !/\b(generate|create|draw|design|render|paint|illustrate|variation)\b/i.test(rawPrompt) &&
      referenceImages.length === 0 &&
      mode !== 'image';

    if (!isExplicitSearch) {
      const generatedImg = await generateWithGeminiImage(rawPrompt, referenceImages);
      if (generatedImg) {
        return NextResponse.json({
          success: true,
          data: {
            imageUrl: generatedImg.imageUrl,
            mimeType: generatedImg.mimeType,
            title: rawPrompt,
            caption: generatedImg.caption,
            query: rawPrompt,
            provider: 'Google Gemini Image',
            model: generatedImg.model,
            isGenerated: true,
          },
        });
      }
    }

    const searchQuery = cleanImageSearchQuery(rawPrompt);
    const wantsLogoOrIcon = /\b(logo|icon|emblem|badge|svg)\b/i.test(rawPrompt);

    // Search external real-image sources in parallel
    const [bingResults, ddgResults, commonsResults, wikiResults] = await Promise.all([
      searchBingImages(searchQuery),
      searchDuckDuckGoImages(searchQuery),
      searchWikimediaCommons(searchQuery),
      searchWikipediaImages(searchQuery),
    ]);

    const seen = new Set<string>();
    const candidates = [...bingResults, ...ddgResults, ...commonsResults, ...wikiResults]
      .filter((c) => {
        if (seen.has(c.imageUrl) || excludeUrls.has(c.imageUrl)) return false;
        seen.add(c.imageUrl);
        return true;
      })
      .map((c) => ({ ...c, score: scoreCandidate(c, searchQuery, wantsLogoOrIcon) }))
      .sort((a, b) => (b.score || 0) - (a.score || 0));

    for (let i = 0; i < Math.min(candidates.length, 6); i += 3) {
      const batch = candidates.slice(i, i + 3);
      const results = await Promise.all(
        batch.map(async (candidate) => ({
          candidate,
          fetched: await fetchAsDataUrl(candidate.imageUrl),
        }))
      );
      const hit = results.find((r) => r.fetched !== null);
      if (hit && hit.fetched) {
        return NextResponse.json({
          success: true,
          data: {
            imageUrl: hit.fetched.dataUrl,
            mimeType: hit.fetched.mimeType,
            sourceUrl: hit.candidate.sourceUrl,
            originalUrl: hit.candidate.imageUrl,
            title: hit.candidate.title,
            query: searchQuery,
            provider: hit.candidate.provider,
            model: hit.candidate.model,
          },
        });
      }
    }

    // Fallback to AI image generation only if no external image exists for the prompt
    const seed = Math.floor(Math.random() * 1_000_000);
    const pollinationsUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(searchQuery)}?width=768&height=768&nologo=true&seed=${seed}`;
    const generated = await fetchAsDataUrl(pollinationsUrl);
    if (generated) {
      return NextResponse.json({
        success: true,
        data: {
          imageUrl: generated.dataUrl,
          mimeType: generated.mimeType,
          sourceUrl: pollinationsUrl,
          originalUrl: pollinationsUrl,
          title: searchQuery,
          query: searchQuery,
          provider: 'CortexCode Image Studio',
          model: 'flux',
        },
      });
    }

    return NextResponse.json(
      {
        success: false,
        error: { message: `No images found for "${searchQuery}". Try a more specific search term.` },
      },
      { status: 404 }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'External image search failed.';
    return NextResponse.json(
      { success: false, error: { message } },
      { status: 500 }
    );
  }
}
