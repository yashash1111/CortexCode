import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const backendUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(`${backendUrl}/api/billing/cancel`, {
      method: 'POST',
      headers: {
        cookie: req.headers.get('cookie') || '',
        authorization: req.headers.get('authorization') || '',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.status !== 502 && res.status !== 503 && res.status !== 504) {
      const json = await res.json().catch(() => ({}));
      if (res.ok || res.status < 500) {
        return NextResponse.json(json, { status: res.status });
      }
    }
  } catch {
    // Express offline
  }

  const raw = req.cookies.get('cortexcode_verified_pro')?.value;
  const secret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!raw || !secret || !raw.includes('.')) {
    return NextResponse.json(
      { success: false, error: { message: 'No active Pro subscription found.' } },
      { status: 404 }
    );
  }

  const [payloadB64, sig] = raw.split('.');
  const expected = crypto.createHmac('sha256', secret).update(payloadB64).digest('hex');
  if (
    expected.length !== sig.length ||
    !crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(sig, 'utf8'))
  ) {
    return NextResponse.json({ success: false, error: { message: 'Invalid session.' } }, { status: 401 });
  }

  const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  if (parsed.subscription) {
    parsed.subscription.status = 'cancelled';
    parsed.subscription.autoRenew = false;
    parsed.subscription.cancelledAt = new Date().toISOString();
  }

  const nextB64 = Buffer.from(JSON.stringify(parsed), 'base64url' as BufferEncoding).toString('base64url');
  const nextSig = crypto.createHmac('sha256', secret).update(nextB64).digest('hex');

  const response = NextResponse.json({
    success: true,
    message: 'Subscription renewal cancelled.',
    data: { subscription: parsed.subscription },
  });
  response.cookies.set('cortexcode_verified_pro', `${nextB64}.${nextSig}`, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 365 * 24 * 60 * 60,
  });
  return response;
}
