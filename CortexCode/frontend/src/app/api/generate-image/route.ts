import { NextRequest, NextResponse } from 'next/server';

function resolveBackendUrl(): string {
  const defaultUrl =
    process.env.VERCEL === '1'
      ? 'https://cortexcode-api-8t3c.onrender.com'
      : 'http://localhost:3001';
  const raw = (process.env.NEXT_PUBLIC_API_URL || defaultUrl)
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\/+$/, '');
  return raw.startsWith('http://') || raw.startsWith('https://') ? raw : `https://${raw}`;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const rawPrompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';

    if (!rawPrompt) {
      return NextResponse.json(
        { success: false, error: { message: 'Image prompt or search query is required.' } },
        { status: 400 }
      );
    }

    const backendUrl = resolveBackendUrl();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    const cookie = req.headers.get('cookie');
    if (cookie) headers.cookie = cookie;
    const auth = req.headers.get('authorization');
    if (auth) headers.authorization = auth;

    const backendRes = await fetch(`${backendUrl}/api/images/generate`, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(55_000),
      body: JSON.stringify({
        prompt: rawPrompt,
        mode: body?.mode,
        workspaceId: body?.workspaceId,
        referenceImages: Array.isArray(body?.referenceImages) ? body.referenceImages : undefined,
        previousSpec: body?.previousSpec || null,
        excludeUrls: Array.isArray(body?.excludeUrls) ? body.excludeUrls : undefined,
      }),
    });

    const json = (await backendRes.json().catch(() => ({}))) as {
      success?: boolean;
      error?: { message?: string };
      data?: {
        dataUrl?: string;
        url?: string;
        model?: string;
        width?: number;
        height?: number;
        prompt?: string;
        mimeType?: string;
        caption?: string;
        provider?: string;
        isGenerated?: boolean;
        needsClarification?: boolean;
        clarificationQuestion?: string;
        spec?: unknown;
        references?: Array<{ sourceUrl?: string; [key: string]: unknown }>;
        verification?: unknown;
      };
    };
    if (!backendRes.ok || !json?.success) {
      return NextResponse.json(
        {
          success: false,
          error: {
            message: json?.error?.message || `Image generation failed (HTTP ${backendRes.status}).`,
          },
        },
        { status: backendRes.status || 502 }
      );
    }

    const d = json.data || {};
    const imageUrl = d.dataUrl || d.url || '';

    return NextResponse.json({
      success: true,
      data: {
        imageUrl,
        mimeType: d.mimeType || 'image/png',
        title: d.caption || rawPrompt,
        caption: d.caption,
        query: rawPrompt,
        provider: d.provider,
        model: d.model,
        isGenerated: Boolean(d.isGenerated),
        needsClarification: Boolean(d.needsClarification),
        clarificationQuestion: d.clarificationQuestion,
        spec: d.spec,
        references: d.references || [],
        verification: d.verification || null,
        sourceUrl: d.references?.[0]?.sourceUrl,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Image generation request failed.';
    return NextResponse.json(
      { success: false, error: { message } },
      { status: 500 }
    );
  }
}
