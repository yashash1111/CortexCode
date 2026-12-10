import crypto from 'crypto';
import nodemailer from 'nodemailer';
import prisma from '../../../config/prisma';

const OTP_EXPIRY_MINUTES = 10;
const OTP_COOLDOWN_SECONDS = 60;

export function hashOtpCode(code: string): string {
  return crypto.createHash('sha256').update(code.trim()).digest('hex');
}

async function sendAdminEmail(to: string, subject: string, text: string) {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  if (!host || !user || !pass) {
    console.info(`[AdminMailer] SMTP not configured; email "${subject}" prepared for ${to}`);
    return false;
  }

  const transporter = nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    auth: { user, pass },
  });

  await transporter.sendMail({
    from: process.env.SMTP_FROM || user,
    to,
    subject,
    text,
  });
  return true;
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

    await prisma.adminOTPVerification.create({
      data: {
        userId: params.userId,
        purpose: params.purpose,
        codeHash: hashOtpCode(code),
        expiresAt,
      },
    });

    const delivered = await sendAdminEmail(
      params.email,
      'CortexCode Super Admin Verification OTP',
      `Your 6-digit CortexCode verification code for "${params.purpose}" is: ${code}\n\nThis code expires in ${OTP_EXPIRY_MINUTES} minutes and can only be used once.`
    );

    return {
      expiresAt: expiresAt.toISOString(),
      deliveredByEmail: delivered,
    };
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

    await prisma.adminOTPVerification.update({
      where: { id: record.id },
      data: { usedAt: new Date() },
    });
    return true;
  }
}
