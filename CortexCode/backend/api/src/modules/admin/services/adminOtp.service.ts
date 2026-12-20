import crypto from 'crypto';
import prisma from '../../../config/prisma';
import { EmailOutboxService } from '../../notifications/services/emailOutbox.service';
import { renderBrandedEmail } from '../../notifications/services/emailTemplates';
import { hmacSha256Hex } from '../../auth/services/authChallenge.service';

const OTP_EXPIRY_MINUTES = 10;
const OTP_COOLDOWN_SECONDS = 15;

export function hashOtpCode(code: string): string {
  return hmacSha256Hex('admin_otp', code.trim());
}

async function sendAdminEmail(to: string, subject: string, text: string, userId: string) {
  const rendered = renderBrandedEmail({
    subject,
    title: 'Super Admin Verification OTP',
    paragraphs: text.split('\n\n'),
  });
  const { job } = await EmailOutboxService.enqueue({
    eventId: `admin_otp_${crypto.randomUUID()}`,
    userId,
    to,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
    tags: [{ name: 'category', value: 'admin_otp' }],
    maxAttempts: 3,
  });

  const emailPromise = EmailOutboxService.processJobNow(job.id, { interactiveFast: true });
  void emailPromise.catch(() => {});

  const race = await Promise.race([
    emailPromise.then((res) => ({ settled: true as const, res })),
    new Promise<{ settled: false }>((resolve) => setTimeout(() => resolve({ settled: false }), 2500)),
  ]);

  if (race.settled && race.res?.success) {
    return { delivered: true, status: 'provider_accepted' as const, jobId: job.id };
  }
  if (race.settled && race.res && !race.res.success) {
    return { delivered: false, status: 'failed' as const, jobId: job.id };
  }
  return { delivered: false, status: 'queued' as const, jobId: job.id };
}

export class AdminOtpService {
  static async requestOtp(params: { userId: string; email: string; purpose: string }) {
    const recent = await prisma.adminOTPVerification.findFirst({
      where: { userId: params.userId, purpose: params.purpose },
      orderBy: { createdAt: 'desc' },
    });

    if (recent && Date.now() - recent.createdAt.getTime() < OTP_COOLDOWN_SECONDS * 1000) {
      const waitSec = Math.ceil((OTP_COOLDOWN_SECONDS * 1000 - (Date.now() - recent.createdAt.getTime())) / 1000);
      const err = new Error(`Please wait ${waitSec}s before requesting another OTP.`);
      (err as any).status = 429;
      throw err;
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const expiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000);

    // Invalidate all previous unused OTPs for this user & purpose before issuing a new one
    await prisma.$transaction([
      prisma.adminOTPVerification.updateMany({
        where: { userId: params.userId, purpose: params.purpose, usedAt: null },
        data: { usedAt: new Date() },
      }),
      prisma.adminOTPVerification.create({
        data: {
          userId: params.userId,
          purpose: params.purpose,
          codeHash: hashOtpCode(code),
          expiresAt,
        },
      }),
    ]);

    const emailOutcome = await sendAdminEmail(
      params.email,
      'CortexCode Super Admin Verification OTP',
      `Your 6-digit CortexCode verification code for "${params.purpose}" is: ${code}\n\nThis code expires in ${OTP_EXPIRY_MINUTES} minutes and replaces any previous code.`,
      params.userId
    );

    return {
      expiresAt: expiresAt.toISOString(),
      cooldownSeconds: OTP_COOLDOWN_SECONDS,
      expiryMinutes: OTP_EXPIRY_MINUTES,
      deliveredByEmail: emailOutcome.delivered,
      emailDelivery: emailOutcome.status,
      jobId: emailOutcome.jobId,
    };
  }

  static async invalidateOtps(userId: string, purpose?: string) {
    await prisma.adminOTPVerification.updateMany({
      where: {
        userId,
        usedAt: null,
        ...(purpose ? { purpose } : {}),
      },
      data: { usedAt: new Date() },
    });
  }

  static async verifyOtp(params: { userId: string; purpose: string; code: string }): Promise<boolean> {
    const cleanCode = (params.code || '').trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      return false;
    }

    const record = await prisma.adminOTPVerification.findFirst({
      where: {
        userId: params.userId,
        purpose: params.purpose,
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!record || record.attempts >= record.maxAttempts) {
      return false;
    }

    const incomingHash = hashOtpCode(cleanCode);
    const matches = crypto.timingSafeEqual(
      Buffer.from(record.codeHash, 'utf8'),
      Buffer.from(incomingHash, 'utf8')
    );

    if (!matches) {
      await prisma.adminOTPVerification.update({
        where: { id: record.id },
        data: { attempts: { increment: 1 } },
      });
      return false;
    }

    const claim = await prisma.adminOTPVerification.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    return claim.count === 1;
  }
}
