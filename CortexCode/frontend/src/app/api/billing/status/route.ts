import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';

function readVerifiedCookie(req: NextRequest) {
  const raw = req.cookies.get('cortexcode_verified_pro')?.value;
  const secret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!raw || !secret || !raw.includes('.')) return null;

  const [payloadB64, sig] = raw.split('.');
  if (!payloadB64 || !sig) return null;

  const expected = crypto.createHmac('sha256', secret).update(payloadB64).digest('hex');
  if (
    expected.length !== sig.length ||
    !crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(sig, 'utf8'))
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    const activeUntil = parsed?.entitlement?.activeUntil;
    if (activeUntil && new Date(activeUntil).getTime() <= Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const backendUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(`${backendUrl}/api/billing/status`, {
      headers: {
        cookie: req.headers.get('cookie') || '',
        authorization: req.headers.get('authorization') || '',
      },
      signal: controller.signal,
      cache: 'no-store',
    });
    clearTimeout(timer);
    if (res.ok) {
      const json = await res.json();
      return NextResponse.json(json);
    }
  } catch {
    // Express backend offline — check server-signed Razorpay verification cookie
  }

  const verified = readVerifiedCookie(req);
  if (verified?.entitlement?.isPro) {
    return NextResponse.json({
      success: true,
      data: verified,
    });
  }

  return NextResponse.json({
    success: true,
    data: {
      entitlement: {
        tier: 'free',
        isPro: false,
        planCode: 'free',
        activeUntil: null,
        features: {
          dailyAiMessages: 25,
          monthlyResumeAnalyses: 2,
          monthlyMockInterviews: 3,
          maxDocSizeMb: 5,
          advancedModels: false,
          githubDeepAudit: false,
          priorityProcessing: false,
          proAnalytics: false,
        },
      },
      subscription: null,
      payments: [],
    },
  });
}
