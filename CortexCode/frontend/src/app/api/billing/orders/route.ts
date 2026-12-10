import { NextRequest, NextResponse } from 'next/server';

const PLAN_PRICES: Record<string, { name: string; amount: number; billingPeriodDays: number }> = {
  pro_monthly: { name: 'CortexCode Pro Monthly', amount: 49900, billingPeriodDays: 30 },
  pro_yearly: { name: 'CortexCode Pro Yearly', amount: 479000, billingPeriodDays: 365 },
};

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const backendUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

  // Forward to Express backend when online
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const res = await fetch(`${backendUrl}/api/billing/orders`, {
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
    // Express backend offline; proceed directly with Razorpay Orders API
  }

  try {
    const body = JSON.parse(rawBody || '{}') as { planCode?: string };
    const planCode = body.planCode || '';
    const plan = PLAN_PRICES[planCode];
    if (!plan) {
      return NextResponse.json(
        { success: false, error: { message: 'Invalid subscription plan selected.' } },
        { status: 400 }
      );
    }

    const keyId = process.env.RAZORPAY_KEY_ID?.trim();
    const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
    if (!keyId || !keySecret) {
      return NextResponse.json(
        {
          success: false,
          error: { message: 'RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are not configured.' },
        },
        { status: 503 }
      );
    }

    const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
    const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: plan.amount,
        currency: 'INR',
        receipt: `cc_order_${Date.now()}`,
        notes: { planCode },
      }),
    });

    const rzpJson = await rzpRes.json().catch(() => ({}));
    if (!rzpRes.ok || !rzpJson?.id) {
      return NextResponse.json(
        {
          success: false,
          error: {
            message: rzpJson?.error?.description || 'Failed to create Razorpay order.',
          },
        },
        { status: rzpRes.status >= 400 ? rzpRes.status : 502 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          orderId: rzpJson.id,
          amount: plan.amount,
          currency: 'INR',
          keyId,
          mode: keyId.startsWith('rzp_live_') ? 'live' : 'test',
          plan: {
            code: planCode,
            name: plan.name,
            billingPeriodDays: plan.billingPeriodDays,
          },
        },
      },
      { status: 201 }
    );
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: { message: err instanceof Error ? err.message : 'Order creation failed.' } },
      { status: 500 }
    );
  }
}
