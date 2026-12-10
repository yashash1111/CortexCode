import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';

function signBillingPayload(payloadBase64: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payloadBase64).digest('hex');
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const backendUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

  // Forward to Express backend when online
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const res = await fetch(`${backendUrl}/api/billing/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: req.headers.get('cookie') || '',
        authorization: req.headers.get('authorization') || '',
      },
      body: rawBody,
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
    // Express backend offline; verify directly against Razorpay API
  }

  try {
    const body = JSON.parse(rawBody || '{}') as {
      razorpay_order_id?: string;
      razorpay_payment_id?: string;
      razorpay_signature?: string;
    };

    const orderId = body.razorpay_order_id?.trim() || '';
    const paymentId = body.razorpay_payment_id?.trim() || '';
    const signature = body.razorpay_signature?.trim() || '';

    if (!orderId || !paymentId || !signature) {
      return NextResponse.json(
        { success: false, error: { message: 'Missing Razorpay verification parameters.' } },
        { status: 400 }
      );
    }

    const keyId = process.env.RAZORPAY_KEY_ID?.trim();
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
    if (!keyId || !keySecret) {
      return NextResponse.json(
        { success: false, error: { message: 'Razorpay credentials not configured on server.' } },
        { status: 503 }
      );
    }

    // 1. Verify HMAC-SHA256 signature
    const expectedSig = crypto
      .createHmac('sha256', keySecret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    const sigMatches =
      expectedSig.length === signature.length &&
      crypto.timingSafeEqual(Buffer.from(expectedSig, 'utf8'), Buffer.from(signature, 'utf8'));

    if (!sigMatches) {
      return NextResponse.json(
        { success: false, error: { message: 'Invalid Razorpay signature. Pro was not activated.' } },
        { status: 400 }
      );
    }

    // 2. Authoritative fetch from Razorpay Payments API
    const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
    const rzpRes = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
      headers: { Authorization: authHeader },
      cache: 'no-store',
    });

    const payment = await rzpRes.json().catch(() => ({}));
    if (!rzpRes.ok || payment?.order_id !== orderId || payment?.status !== 'captured') {
      return NextResponse.json(
        {
          success: false,
          error: {
            message: `Payment is "${payment?.status || 'unverified'}" at Razorpay. Pro remains inactive.`,
          },
        },
        { status: 402 }
      );
    }

    const planCode = payment?.notes?.planCode === 'pro_yearly' || Number(payment?.amount) >= 400000
      ? 'pro_yearly'
      : 'pro_monthly';
    const days = planCode === 'pro_yearly' ? 365 : 30;
    const nowIso = new Date().toISOString();
    const activeUntil = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

    const verifiedState = {
      entitlement: {
        tier: 'pro' as const,
        isPro: true,
        planCode,
        activeUntil,
      },
      subscription: {
        id: `sub_${paymentId}`,
        status: 'active',
        startsAt: nowIso,
        expiresAt: activeUntil,
        autoRenew: false,
        plan: {
          code: planCode,
          name: planCode === 'pro_yearly' ? 'CortexCode Pro Yearly' : 'CortexCode Pro Monthly',
        },
      },
      payments: [
        {
          id: `pay_${paymentId}`,
          razorpayOrderId: orderId,
          razorpayPaymentId: paymentId,
          amount: Number(payment.amount),
          currency: String(payment.currency || 'INR'),
          method: payment.method ? String(payment.method) : null,
          status: 'captured',
          createdAt: nowIso,
          plan: {
            code: planCode,
            name: planCode === 'pro_yearly' ? 'CortexCode Pro Yearly' : 'CortexCode Pro Monthly',
          },
        },
      ],
    };

    const payloadB64 = Buffer.from(JSON.stringify(verifiedState), 'utf8').toString('base64url');
    const sig = signBillingPayload(payloadB64, keySecret);
    const cookieVal = `${payloadB64}.${sig}`;

    const response = NextResponse.json({
      success: true,
      data: verifiedState,
    });

    response.cookies.set('cortexcode_verified_pro', cookieVal, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: days * 24 * 60 * 60,
    });

    return response;
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: { message: err instanceof Error ? err.message : 'Verification failed.' } },
      { status: 500 }
    );
  }
}
