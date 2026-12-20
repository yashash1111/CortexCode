import { NextRequest } from 'next/server';
import { generateAiResponseServer } from '@/lib/serverAiHelper';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const message = body.message || body.content || '';
    const history = body.history || [];
    const mode = body.mode || 'chat';

    if (!message || typeof message !== 'string' || message.trim() === '') {
      return new Response(JSON.stringify({ error: 'Message is required.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const fullResponse = await generateAiResponseServer(message.trim(), history, mode);

    // Stream SSE back to client at ultra-high speed
    const encoder = new TextEncoder();
    const words = fullResponse.split(' ');

    const stream = new ReadableStream({
      async start(controller) {
        const chunkSize = 2; // Stream 2 words per tick for ultra-fast, smooth rendering
        try {
          for (let i = 0; i < words.length; i += chunkSize) {
            if (req.signal.aborted) {
              try { controller.close(); } catch { /* closed */ }
              return;
            }
            const chunkWords = words.slice(i, i + chunkSize);
            const chunkStr = (i === 0 ? '' : ' ') + chunkWords.join(' ');
            const data = JSON.stringify({ content: chunkStr });
            controller.enqueue(encoder.encode(`event: token\ndata: ${data}\n\n`));
            await new Promise(r => setTimeout(r, 3));
          }
          controller.enqueue(encoder.encode('event: message_complete\ndata: {}\n\n'));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        } catch (streamErr) {
          const msg = streamErr instanceof Error ? streamErr.message : 'Stream interrupted';
          try {
            controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({ code: 'STREAM_ERROR', message: msg, retryable: true })}\n\n`));
            controller.close();
          } catch { /* already closed */ }
        }
      }
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
      }
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Stream failed';
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}
