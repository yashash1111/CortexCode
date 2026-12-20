import { NextRequest, NextResponse } from 'next/server';
import { AiProviderError, generateAiResponseServer, generateAiStreamServer } from '@/lib/serverAiHelper';

function getExpressBackendUrl(): string {
  const raw =
    process.env.BACKEND_API_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    'http://localhost:3001';
  return raw.replace(/\/+$/, '').replace(/\/api$/, '');
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const message = body.message || body.content || '';
    const history = Array.isArray(body.history) ? body.history : [];
    const mode = typeof body.mode === 'string' ? body.mode : 'chat';
    const model = typeof body.model === 'string' ? body.model : undefined;
    const provider = typeof body.provider === 'string' ? body.provider : undefined;
    const feature = typeof body.feature === 'string' ? body.feature : 'chat';
    const requestId = typeof body.requestId === 'string' ? body.requestId : undefined;
    const conversationId = typeof body.conversationId === 'string' ? body.conversationId : undefined;
    const mediaParts = Array.isArray(body.mediaParts) ? body.mediaParts : [];
    const relevantMemories = Array.isArray(body.relevantMemories) ? body.relevantMemories : [];
    const stream = Boolean(body.stream);

    if (!message || typeof message !== 'string' || message.trim() === '') {
      return NextResponse.json(
        {
          success: false,
          error: { code: 'INVALID_REQUEST', message: 'Message is required.' },
        },
        { status: 400 }
      );
    }

    // Canonical server-side routing: proxy authenticated requests through Express AIGateway
    // so every genuine AI call is recorded in PostgreSQL UsageLog with real-time Socket.IO events.
    const authHeader = req.headers.get('authorization');
    const cookieHeader = req.headers.get('cookie');
    const hasAuth = Boolean(authHeader || (cookieHeader && cookieHeader.includes('access_token')));

    if (hasAuth && mediaParts.length === 0) {
      const targetPath = stream ? '/api/chat/stream' : '/api/chat';
      const upstreamHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (authHeader) upstreamHeaders['Authorization'] = authHeader;
      if (cookieHeader) upstreamHeaders['Cookie'] = cookieHeader;

      try {
        const upstreamRes = await fetch(`${getExpressBackendUrl()}${targetPath}`, {
          method: 'POST',
          headers: upstreamHeaders,
          signal: req.signal,
          body: JSON.stringify({
            message: message.trim(),
            history,
            mode,
            model,
            provider,
            feature,
            requestId,
            conversationId,
          }),
        });

        if (stream && upstreamRes.ok && upstreamRes.body) {
          return new Response(upstreamRes.body, {
            status: upstreamRes.status,
            headers: {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache, no-transform',
              Connection: 'keep-alive',
              'X-Accel-Buffering': 'no',
            },
          });
        }

        const upstreamText = await upstreamRes.text();
        return new Response(upstreamText, {
          status: upstreamRes.status,
          headers: { 'Content-Type': 'application/json' },
        });
      } catch (proxyErr) {
        console.warn('[Next /api/chat] Express gateway unreachable, falling back:', proxyErr);
      }
    }

    if (stream) {
      const sseStream = await generateAiStreamServer(
        message.trim(),
        history,
        mode,
        mediaParts,
        relevantMemories,
        model
      );
      return new Response(sseStream, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        },
      });
    }

    const content = await generateAiResponseServer(
      message.trim(),
      history,
      mode,
      mediaParts,
      relevantMemories,
      model
    );

    return NextResponse.json({
      success: true,
      data: { content },
    });
  } catch (err: unknown) {
    if (err instanceof AiProviderError) {
      return NextResponse.json(
        {
          success: false,
          error: { code: err.code, message: err.message },
        },
        { status: err.status }
      );
    }
    const message = err instanceof Error ? err.message : 'Failed to generate response';
    return NextResponse.json(
      {
        success: false,
        error: { code: 'AI_SERVICE_ERROR', message },
      },
      { status: 500 }
    );
  }
}
