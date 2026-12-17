import { NextRequest, NextResponse } from 'next/server';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ paymentId: string }> }
) {
  const { paymentId } = await context.params;
  const backendUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
  try {
    const res = await fetch(
      `${backendUrl}/api/billing/invoices/${encodeURIComponent(paymentId)}/pdf`,
      {
        headers: {
          cookie: req.headers.get('cookie') || '',
          authorization: req.headers.get('authorization') || '',
        },
        signal: AbortSignal.timeout(8000),
        cache: 'no-store',
      }
    );

    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      return NextResponse.json(
        json?.error ? json : { success: false, error: { message: 'Unable to download receipt PDF.' } },
        { status: res.status }
      );
    }

    const pdfBytes = await res.arrayBuffer();
    return new NextResponse(pdfBytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition':
          res.headers.get('content-disposition') || `attachment; filename="CortexCode-Receipt-${paymentId.slice(0, 8)}.pdf"`,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return NextResponse.json(
      { success: false, error: { message: 'Backend API unavailable for PDF receipt download.' } },
      { status: 503 }
    );
  }
}
