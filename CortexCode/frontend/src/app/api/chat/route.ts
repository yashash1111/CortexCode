import { NextRequest, NextResponse } from 'next/server';
import { AiProviderError, generateAiResponseServer, generateAiStreamServer } from '@/lib/serverAiHelper';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const message = body.message || body.content || '';
    const history = Array.isArray(body.history) ? body.history : [];
    const mode = typeof body.mode === 'string' ? body.mode : 'chat';
    const model = typeof body.model === 'string' ? body.model : undefined;
    const mediaParts = Array.isArray(body.mediaParts) ? body.mediaParts : [];
    const relevantMemories = Array.isArray(body.relevantMemories) ? body.relevantMemories : [];
    const stream = Boolean(body.stream);

    if (!message || typeof message !== 'string' || message.trim() === '') {
      return NextResponse.json({
        success: false,
        error: { code: 'INVALID_REQUEST', message: 'Message is required.' }
      }, { status: 400 });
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
      data: { content }
    });
  } catch (err: unknown) {
    if (err instanceof AiProviderError) {
      return NextResponse.json({
        success: false,
        error: { code: err.code, message: err.message }
      }, { status: err.status });
    }
    const message = err instanceof Error ? err.message : 'Failed to generate response';
    return NextResponse.json({
      success: false,
      error: { code: 'AI_SERVICE_ERROR', message }
    }, { status: 500 });
  }
}
