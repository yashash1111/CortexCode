import crypto from 'crypto';
import prisma from '../../../config/prisma';

export type AuthChallengePurpose =
  | 'ADMIN_LOGIN_OTP'
  | 'PASSWORD_RESET'
  | 'OAUTH_2FA_OTP'
  | 'INTERVIEWER_ONE_CLICK_LOGIN';

export const OTP_VALIDITY_SECONDS = 30;
export const OTP_VALIDITY_MS = OTP_VALIDITY_SECONDS * 1000;
export const PASSWORD_RESET_OTP_VALIDITY_SECONDS = 300; // 5 minutes for password reset email OTP
export const PASSWORD_RESET_OTP_VALIDITY_MS = PASSWORD_RESET_OTP_VALIDITY_SECONDS * 1000;
const RESET_LINK_VALIDITY_MS = 15 * 60 * 1000; // 15 minutes for email link token, while OTP is strictly 30s
const VERIFIED_RESET_GRACE_MS = 5 * 60 * 1000; // 5 minutes to submit new password after 30s OTP is verified
const DEFAULT_MAX_ATTEMPTS = 5;

export function getOtpHmacSecretStatus(): { configured: boolean; strong: boolean } {
  const secret = (process.env.OTP_HMAC_SECRET || '').trim();
  return {
    configured: Boolean(secret),
    strong: secret.length >= 32,
  };
}

function getOtpHmacSecret(): string {
  const secret = (process.env.OTP_HMAC_SECRET || '').trim();
  if (secret) {
    if (process.env.NODE_ENV === 'production' && secret.length < 32) {
      const err: any = new Error('OTP verification service is misconfigured (OTP_HMAC_SECRET must be at least 32 characters).');
      err.status = 503;
      throw err;
    }
    return secret;
  }
  if (process.env.NODE_ENV === 'production') {
    const err: any = new Error('OTP verification service is not configured on the server (missing OTP_HMAC_SECRET).');
    err.status = 503;
    throw err;
  }
  return 'dev-only-otp-hmac-secret-do-not-use-in-prod';
}

export function hmacSha256Hex(scope: string, value: string): string {
  return crypto
    .createHmac('sha256', getOtpHmacSecret())
    .update(`${scope}:${value}`)
    .digest('hex');
}

export function generateCryptographicOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function generateOpaqueChallengeToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

export function maskEmail(email: string): string {
  const trimmed = email.trim();
  const [local, domain] = trimmed.split('@');
  if (!local || !domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

export function validatePasswordStrength(password: string): { valid: boolean; message?: string } {
  if (typeof password !== 'string' || password.length < 8) {
    return { valid: false, message: 'Password must be at least 8 characters long.' };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, message: 'Password must include at least one uppercase letter.' };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, message: 'Password must include at least one lowercase letter.' };
  }
  if (!/[0-9]/.test(password)) {
    return { valid: false, message: 'Password must include at least one number.' };
  }
  return { valid: true };
}

export class AuthChallengeService {
  static async issueChallenge(params: {
    userId?: string | null;
    email: string;
    purpose: AuthChallengePurpose;
    ipAddress?: string | null;
    includeResetToken?: boolean;
  }) {
    const normalizedEmail = params.email.trim().toLowerCase();
    const now = new Date();
    const validitySeconds =
      params.purpose === 'PASSWORD_RESET'
        ? PASSWORD_RESET_OTP_VALIDITY_SECONDS
        : OTP_VALIDITY_SECONDS;
    const expiresAt = new Date(now.getTime() + validitySeconds * 1000);

    const otpCode = generateCryptographicOtp();
    const challengeToken = generateOpaqueChallengeToken();
    const resetToken = params.includeResetToken ? generateOpaqueChallengeToken() : null;

    // Compute HMAC hashes before mutating DB so missing OTP_HMAC_SECRET fails closed without touching prior challenges
    const challengeTokenHash = hmacSha256Hex('challenge', challengeToken);
    const otpHash = hmacSha256Hex(`otp:${params.purpose}:${normalizedEmail}`, otpCode);
    const resetTokenHash = resetToken ? hmacSha256Hex('reset', resetToken) : null;

    // Atomically invalidate any prior unconsumed challenges and create the new one
    const created = await prisma.$transaction(async (tx) => {
      await tx.authChallenge.updateMany({
        where: {
          email: normalizedEmail,
          purpose: params.purpose,
          consumedAt: null,
          invalidatedAt: null,
        },
        data: { invalidatedAt: now },
      });

      return tx.authChallenge.create({
        data: {
          userId: params.userId || null,
          email: normalizedEmail,
          purpose: params.purpose,
          challengeTokenHash,
          otpHash,
          resetTokenHash,
          attempts: 0,
          maxAttempts: DEFAULT_MAX_ATTEMPTS,
          expiresAt,
          ipAddress: params.ipAddress || null,
        },
      });
    });

    return {
      challengeId: created.id,
      challengeToken,
      otpCode,
      resetToken,
      expiresAt,
      expiresInSeconds: validitySeconds,
      emailMasked: maskEmail(normalizedEmail),
    };
  }

  static async findActiveAdminChallenge(challengeToken: string) {
    const trimmed = (challengeToken || '').trim();
    if (!trimmed) return null;
    return prisma.authChallenge.findUnique({
      where: { challengeTokenHash: hmacSha256Hex('challenge', trimmed) },
    });
  }

  static async verifyAdminLoginOtp(params: {
    challengeToken: string;
    otp: string;
  }) {
    return this.verifyLoginOtp({ ...params, purpose: 'ADMIN_LOGIN_OTP' });
  }

  static async verifyLoginOtp(params: {
    challengeToken: string;
    otp: string;
    purpose: 'ADMIN_LOGIN_OTP' | 'OAUTH_2FA_OTP';
  }): Promise<
    | { ok: true; userId: string; email: string; challengeId: string }
    | { ok: false; status: number; code: string; message: string; email?: string; userId?: string | null }
  > {
    const trimmedToken = (params.challengeToken || '').trim();
    const trimmedOtp = (params.otp || '').trim();
    if (!trimmedToken || !/^\d{6}$/.test(trimmedOtp)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_INPUT',
        message: 'A valid challenge token and 6-digit OTP code are required.',
      };
    }

    const challenge = await prisma.authChallenge.findUnique({
      where: { challengeTokenHash: hmacSha256Hex('challenge', trimmedToken) },
    });

    if (!challenge || challenge.purpose !== params.purpose) {
      return {
        ok: false,
        status: 401,
        code: 'CHALLENGE_NOT_FOUND',
        message: 'Login verification challenge is invalid. Please sign in again.',
      };
    }

    if (challenge.invalidatedAt || challenge.consumedAt) {
      return {
        ok: false,
        status: 401,
        code: 'CHALLENGE_USED',
        message: 'This verification code has already been used or superseded. Please request a new code.',
        email: challenge.email,
        userId: challenge.userId,
      };
    }

    const now = new Date();
    if (challenge.expiresAt <= now) {
      return {
        ok: false,
        status: 401,
        code: 'OTP_EXPIRED',
        message: 'The 30-second verification code has expired. Click Resend Email to get a new code.',
        email: challenge.email,
        userId: challenge.userId,
      };
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      await prisma.authChallenge.update({
        where: { id: challenge.id },
        data: { invalidatedAt: now },
      });
      return {
        ok: false,
        status: 429,
        code: 'MAX_ATTEMPTS',
        message: 'Maximum OTP attempts exceeded. Please request a new verification code.',
        email: challenge.email,
        userId: challenge.userId,
      };
    }

    const candidateHash = hmacSha256Hex(`otp:${params.purpose}:${challenge.email}`, trimmedOtp);
    if (!timingSafeEqualHex(candidateHash, challenge.otpHash)) {
      const inc = await prisma.authChallenge.updateMany({
        where: { id: challenge.id, attempts: { lt: challenge.maxAttempts }, invalidatedAt: null },
        data: { attempts: { increment: 1 } },
      });
      const updatedAttempts = inc.count === 1 ? challenge.attempts + 1 : challenge.maxAttempts;
      const remaining = Math.max(0, challenge.maxAttempts - updatedAttempts);
      if (remaining === 0) {
        await prisma.authChallenge.updateMany({
          where: { id: challenge.id, invalidatedAt: null },
          data: { invalidatedAt: now },
        });
      }
      return {
        ok: false,
        status: remaining === 0 ? 429 : 401,
        code: remaining === 0 ? 'MAX_ATTEMPTS' : 'INVALID_OTP',
        message:
          remaining > 0
            ? `Invalid 6-digit OTP code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
            : 'Maximum OTP attempts exceeded. Please request a new verification code.',
        email: challenge.email,
        userId: challenge.userId,
      };
    }

    // Atomic single-use consumption preventing concurrent replay races
    const consumed = await prisma.authChallenge.updateMany({
      where: {
        id: challenge.id,
        consumedAt: null,
        invalidatedAt: null,
        expiresAt: { gt: now },
      },
      data: {
        verifiedAt: now,
        consumedAt: now,
      },
    });

    if (consumed.count !== 1 || !challenge.userId) {
      return {
        ok: false,
        status: 401,
        code: 'CHALLENGE_RACE',
        message: 'Verification code was already consumed or expired. Please request a new code.',
        email: challenge.email,
        userId: challenge.userId,
      };
    }

    return {
      ok: true,
      userId: challenge.userId,
      email: challenge.email,
      challengeId: challenge.id,
    };
  }

  static async verifyPasswordResetOtp(params: {
    email: string;
    otp: string;
  }): Promise<{ ok: true; challengeId: string } | { ok: false; status: number; code: string; message: string }> {
    const normalizedEmail = (params.email || '').trim().toLowerCase();
    const trimmedOtp = (params.otp || '').trim();
    if (!normalizedEmail || !/^\d{6}$/.test(trimmedOtp)) {
      return { ok: false, status: 400, code: 'INVALID_INPUT', message: 'Valid email and 6-digit OTP are required.' };
    }

    const challenge = await prisma.authChallenge.findFirst({
      where: {
        email: normalizedEmail,
        purpose: 'PASSWORD_RESET',
        consumedAt: null,
        invalidatedAt: null,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!challenge) {
      return {
        ok: false,
        status: 400,
        code: 'OTP_NOT_FOUND',
        message: 'No active verification code found. Please request a new code.',
      };
    }

    const now = new Date();
    if (challenge.expiresAt <= now) {
      return {
        ok: false,
        status: 400,
        code: 'OTP_EXPIRED',
        message: 'Verification code has expired (30s limit). Please click Resend Email.',
      };
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      await prisma.authChallenge.update({
        where: { id: challenge.id },
        data: { invalidatedAt: now },
      });
      return {
        ok: false,
        status: 429,
        code: 'MAX_ATTEMPTS',
        message: 'Too many invalid attempts. Please request a new code.',
      };
    }

    const candidateHash = hmacSha256Hex(`otp:PASSWORD_RESET:${normalizedEmail}`, trimmedOtp);
    if (!timingSafeEqualHex(candidateHash, challenge.otpHash)) {
      const inc = await prisma.authChallenge.updateMany({
        where: { id: challenge.id, attempts: { lt: challenge.maxAttempts }, invalidatedAt: null },
        data: { attempts: { increment: 1 } },
      });
      const updatedAttempts = inc.count === 1 ? challenge.attempts + 1 : challenge.maxAttempts;
      const remaining = Math.max(0, challenge.maxAttempts - updatedAttempts);
      if (remaining === 0) {
        await prisma.authChallenge.updateMany({
          where: { id: challenge.id, invalidatedAt: null },
          data: { invalidatedAt: now },
        });
      }
      return {
        ok: false,
        status: remaining === 0 ? 429 : 400,
        code: remaining === 0 ? 'MAX_ATTEMPTS' : 'INVALID_OTP',
        message:
          remaining > 0
            ? `Invalid 6-digit verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
            : 'Too many invalid attempts. Please request a new code.',
      };
    }

    const marked = await prisma.authChallenge.updateMany({
      where: {
        id: challenge.id,
        consumedAt: null,
        invalidatedAt: null,
        expiresAt: { gt: now },
      },
      data: { verifiedAt: now },
    });
    if (marked.count !== 1) {
      return {
        ok: false,
        status: 400,
        code: 'OTP_EXPIRED',
        message: 'Verification code is no longer valid. Please request a new code.',
      };
    }

    return { ok: true, challengeId: challenge.id };
  }

  static async consumePasswordReset(params: {
    token?: string;
    email?: string;
    otp?: string;
  }): Promise<{ ok: true; email: string; userId: string | null } | { ok: false; status: number; message: string }> {
    const now = new Date();

    if (params.token && params.token.trim()) {
      const tokenHash = hmacSha256Hex('reset', params.token.trim());
      const challenge = await prisma.authChallenge.findUnique({
        where: { resetTokenHash: tokenHash },
      });

      if (
        !challenge ||
        challenge.purpose !== 'PASSWORD_RESET' ||
        challenge.consumedAt ||
        challenge.invalidatedAt ||
        challenge.createdAt.getTime() + RESET_LINK_VALIDITY_MS <= now.getTime()
      ) {
        return {
          ok: false,
          status: 400,
          message: 'Invalid or expired password reset link. Please request a new reset.',
        };
      }

      const consumed = await prisma.authChallenge.updateMany({
        where: { id: challenge.id, consumedAt: null, invalidatedAt: null },
        data: { consumedAt: now, verifiedAt: challenge.verifiedAt || now },
      });

      if (consumed.count !== 1) {
        return { ok: false, status: 400, message: 'This password reset link has already been used.' };
      }

      return { ok: true, email: challenge.email, userId: challenge.userId };
    }

    const normalizedEmail = (params.email || '').trim().toLowerCase();
    const trimmedOtp = (params.otp || '').trim();
    if (!normalizedEmail || !/^\d{6}$/.test(trimmedOtp)) {
      return { ok: false, status: 400, message: 'Email and 6-digit OTP are required.' };
    }

    const challenge = await prisma.authChallenge.findFirst({
      where: {
        email: normalizedEmail,
        purpose: 'PASSWORD_RESET',
        consumedAt: null,
        invalidatedAt: null,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!challenge) {
      return { ok: false, status: 400, message: 'Invalid or expired verification code.' };
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      return { ok: false, status: 429, message: 'Too many invalid attempts. Please request a new code.' };
    }

    // Must either be within the 30s OTP window, OR already verified within the 5-min reset grace window
    const withinOtpWindow = challenge.expiresAt > now;
    const withinVerifiedGrace =
      challenge.verifiedAt !== null &&
      challenge.verifiedAt.getTime() + VERIFIED_RESET_GRACE_MS > now.getTime();

    if (!withinOtpWindow && !withinVerifiedGrace) {
      return {
        ok: false,
        status: 400,
        message: 'Verification code has expired. Please request a new code.',
      };
    }

    if (!timingSafeEqualHex(hmacSha256Hex(`otp:PASSWORD_RESET:${normalizedEmail}`, trimmedOtp), challenge.otpHash)) {
      const inc = await prisma.authChallenge.updateMany({
        where: { id: challenge.id, attempts: { lt: challenge.maxAttempts }, invalidatedAt: null },
        data: { attempts: { increment: 1 } },
      });
      const updatedAttempts = inc.count === 1 ? challenge.attempts + 1 : challenge.maxAttempts;
      if (updatedAttempts >= challenge.maxAttempts) {
        await prisma.authChallenge.updateMany({
          where: { id: challenge.id, invalidatedAt: null },
          data: { invalidatedAt: now },
        });
        return { ok: false, status: 429, message: 'Too many invalid attempts. Please request a new code.' };
      }
      return { ok: false, status: 400, message: 'Invalid 6-digit verification code.' };
    }

    const consumed = await prisma.authChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null, invalidatedAt: null },
      data: { consumedAt: now, verifiedAt: challenge.verifiedAt || now },
    });

    if (consumed.count !== 1) {
      return { ok: false, status: 400, message: 'This verification code has already been used.' };
    }

    return { ok: true, email: challenge.email, userId: challenge.userId };
  }

  /**
   * Issue a single-use, time-limited (10-minute) one-click login token for an authorized interviewer.
   * Invalidates any prior unconsumed interviewer login challenges for the same user/email.
   */
  static async issueOneClickInterviewerChallenge(params: {
    userId: string;
    email: string;
    ipAddress?: string | null;
    ttlMs?: number;
  }): Promise<{
    challengeId: string;
    token: string;
    expiresAt: Date;
  }> {
    const normalizedEmail = params.email.trim().toLowerCase();
    const token = generateOpaqueChallengeToken();
    const challengeTokenHash = hmacSha256Hex('interviewer_login', token);
    // Placeholder OTP hash — one-click login verifies the opaque challengeTokenHash, never an OTP
    const otpHash = hmacSha256Hex(`otp:INTERVIEWER_ONE_CLICK_LOGIN:${normalizedEmail}`, generateOpaqueChallengeToken());
    const now = new Date();
    const ttlMs = params.ttlMs ?? 10 * 60 * 1000;
    const expiresAt = new Date(now.getTime() + ttlMs);

    await prisma.authChallenge.updateMany({
      where: {
        email: normalizedEmail,
        purpose: 'INTERVIEWER_ONE_CLICK_LOGIN',
        consumedAt: null,
        invalidatedAt: null,
      },
      data: { invalidatedAt: now },
    });

    const created = await prisma.authChallenge.create({
      data: {
        userId: params.userId,
        email: normalizedEmail,
        purpose: 'INTERVIEWER_ONE_CLICK_LOGIN',
        challengeTokenHash,
        otpHash,
        maxAttempts: 1,
        attempts: 0,
        expiresAt,
        ipAddress: params.ipAddress ?? null,
      },
    });

    return {
      challengeId: created.id,
      token,
      expiresAt,
    };
  }

  /**
   * Atomically verify and consume a single-use one-click interviewer login token.
   */
  static async verifyAndConsumeOneClickInterviewerChallenge(rawToken: string): Promise<
    | { ok: true; challengeId: string; email: string; userId: string | null }
    | { ok: false; status: number; code: string; message: string }
  > {
    const trimmed = String(rawToken || '').trim();
    if (trimmed.length < 32) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_TOKEN',
        message: 'Invalid or malformed one-click login link.',
      };
    }

    const challengeTokenHash = hmacSha256Hex('interviewer_login', trimmed);
    const challenge = await prisma.authChallenge.findFirst({
      where: {
        purpose: 'INTERVIEWER_ONE_CLICK_LOGIN',
        challengeTokenHash,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!challenge) {
      return {
        ok: false,
        status: 401,
        code: 'TOKEN_INVALID',
        message: 'One-click login link is invalid or has already been replaced.',
      };
    }

    if (challenge.invalidatedAt || challenge.consumedAt) {
      return {
        ok: false,
        status: 401,
        code: 'TOKEN_USED',
        message: 'This one-click login link has already been used or revoked. Please request a new link.',
      };
    }

    const now = new Date();
    if (challenge.expiresAt <= now) {
      await prisma.authChallenge.updateMany({
        where: { id: challenge.id, invalidatedAt: null },
        data: { invalidatedAt: now },
      });
      return {
        ok: false,
        status: 401,
        code: 'TOKEN_EXPIRED',
        message: 'This one-click login link has expired. Please request a new link.',
      };
    }

    const consumed = await prisma.authChallenge.updateMany({
      where: {
        id: challenge.id,
        consumedAt: null,
        invalidatedAt: null,
        expiresAt: { gt: now },
      },
      data: {
        consumedAt: now,
        attempts: { increment: 1 },
      },
    });

    if (consumed.count !== 1) {
      return {
        ok: false,
        status: 401,
        code: 'TOKEN_USED',
        message: 'This one-click login link has already been used. Please request a new link.',
      };
    }

    return {
      ok: true,
      challengeId: challenge.id,
      email: challenge.email,
      userId: challenge.userId,
    };
  }
}
