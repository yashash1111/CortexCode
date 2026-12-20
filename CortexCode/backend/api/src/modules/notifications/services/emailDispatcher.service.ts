import crypto from 'crypto';
import dns from 'dns';
import net from 'net';
import nodemailer from 'nodemailer';
import type { Prisma } from '@prisma/client';
import prisma from '../../../config/prisma';

dns.setDefaultResultOrder('ipv4first');
if (typeof net.setDefaultAutoSelectFamily === 'function') {
  net.setDefaultAutoSelectFamily(false);
}

const ipv4Cache = new Map<string, { ip: string; expiresAt: number }>();

/**
 * Resolve a hostname strictly to an IPv4 address so Nodemailer's internal
 * `shared.resolveHostname` (which otherwise calls `resolve6` and randomly
 * selects/falls back to IPv6) never attempts an IPv6 socket connection.
 */
export async function resolveIpv4Host(hostname: string): Promise<string> {
  const trimmed = hostname.trim();
  if (!trimmed || net.isIPv4(trimmed)) {
    return trimmed;
  }

  const cached = ipv4Cache.get(trimmed);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.ip;
  }

  try {
    const v4Addresses = await dns.promises.resolve4(trimmed);
    if (v4Addresses.length > 0 && net.isIPv4(v4Addresses[0])) {
      ipv4Cache.set(trimmed, { ip: v4Addresses[0], expiresAt: Date.now() + 5 * 60 * 1000 });
      return v4Addresses[0];
    }
  } catch {
    // Fall through to dns.lookup with family: 4
  }

  const lookedUp = await dns.promises.lookup(trimmed, { family: 4 });
  if (lookedUp?.address && net.isIPv4(lookedUp.address)) {
    ipv4Cache.set(trimmed, { ip: lookedUp.address, expiresAt: Date.now() + 5 * 60 * 1000 });
    return lookedUp.address;
  }

  throw new Error(`Unable to resolve IPv4 address for SMTP host ${trimmed}`);
}

const ipv4OnlyLookup = (
  hostname: string,
  options: dns.LookupOneOptions | dns.LookupAllOptions,
  callback: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void,
) => {
  if (options && (options as dns.LookupAllOptions).all) {
    dns.lookup(hostname, { ...options, family: 4, all: true }, callback as any);
    return;
  }
  dns.lookup(hostname, { ...options, family: 4, all: false }, callback as any);
};

export interface EmailDispatchInput {
  eventId: string;
  notificationId?: string;
  userId?: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  attachments?: Array<{ filename: string; content: Buffer; contentType?: string }>;
  tags?: Array<{ name: string; value: string }>;
  interactiveFast?: boolean;
}

export interface EmailDispatchResult {
  success: boolean;
  provider: 'brevo_api' | 'resend_api' | 'resend_smtp' | 'smtp' | 'unconfigured';
  providerMessageId?: string;
  skippedDuplicate?: boolean;
  error?: string;
}

const EMAIL_STATUS_RANK: Record<string, number> = {
  queued: 0,
  processing: 1,
  sent: 2,
  provider_accepted: 2,
  delayed: 2,
  delivered: 3,
  bounced: 4,
  complained: 4,
  failed: 4,
  dead_letter: 4,
};

export function extractEmailDomain(fromHeader: string): string | null {
  const angleMatch = fromHeader.match(/<([^>]+)>/);
  const addr = (angleMatch ? angleMatch[1] : fromHeader).trim().toLowerCase();
  const atIdx = addr.lastIndexOf('@');
  if (atIdx < 1 || atIdx === addr.length - 1) return null;
  return addr.slice(atIdx + 1).replace(/[>\s'"]/g, '') || null;
}

export function shouldTransitionEmailStatus(currentStatus: string | null | undefined, nextStatus: string): boolean {
  const curRank = EMAIL_STATUS_RANK[String(currentStatus || '').toLowerCase()] ?? 0;
  const nextRank = EMAIL_STATUS_RANK[String(nextStatus || '').toLowerCase()] ?? 0;
  return nextRank >= curRank;
}

export function getEmailProviderConfig() {
  const brevoApiKey = (process.env.BREVO_API_KEY || '').trim();
  const brevoFrom = (process.env.BREVO_FROM_EMAIL || process.env.EMAIL_FROM || process.env.SMTP_FROM || '').trim();
  const resendApiKey = (process.env.RESEND_API_KEY || process.env.EMAIL_PROVIDER_API_KEY || '').trim();
  const smtpHost = (process.env.SMTP_HOST || '').trim();
  const smtpUser = (process.env.SMTP_USER || '').trim();
  const smtpPass = (process.env.SMTP_PASS || process.env.SMTP_PASSWORD || '').trim();
  const gmailUser = (process.env.GMAIL_USER || '').trim();
  const gmailPass = (process.env.GMAIL_APP_PASSWORD || '').trim();
  const preferredTransport = (process.env.EMAIL_TRANSPORT || 'auto').trim().toLowerCase();
  const resendSmtpPass = (
    process.env.RESEND_SMTP_PASS ||
    (smtpHost === 'smtp.resend.com' ? smtpPass : '')
  ).trim();
  const resendFrom = (process.env.RESEND_FROM_EMAIL || process.env.EMAIL_FROM || '').trim();
  const smtpFrom = (
    process.env.SMTP_FROM ||
    process.env.EMAIL_FROM ||
    (smtpUser.includes('@') ? `CortexCode <${smtpUser}>` : '')
  ).trim();
  const gmailFrom = (
    process.env.EMAIL_FROM ||
    process.env.SMTP_FROM ||
    (gmailUser ? `CortexCode <${gmailUser}>` : '')
  ).trim();
  const from = (brevoFrom || resendFrom || smtpFrom || gmailFrom).trim();
  const webhookSecret = (process.env.RESEND_WEBHOOK_SECRET || '').trim();

  return {
    brevoApiKey,
    brevoFrom,
    resendApiKey,
    resendSmtpPass,
    smtpHost,
    smtpUser,
    smtpPass,
    gmailUser,
    gmailPass,
    preferredTransport,
    resendFrom,
    smtpFrom,
    gmailFrom,
    from,
    webhookSecret,
    brevoApiConfigured: Boolean(brevoApiKey && brevoFrom),
    resendApiConfigured: Boolean(resendApiKey),
    resendSmtpConfigured: Boolean(resendSmtpPass && (smtpHost === 'smtp.resend.com' || preferredTransport === 'resend_smtp')),
    customSmtpConfigured: Boolean(smtpHost && smtpUser && smtpPass && smtpHost !== 'smtp.resend.com'),
    gmailSmtpConfigured: Boolean(gmailUser && gmailPass),
    webhookConfigured: Boolean(webhookSecret),
  };
}

let smtpTransporter: nodemailer.Transporter | null = null;
let smtpTransporterKey = '';

async function createIpv4SmtpTransport(opts: {
  hostname: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
}): Promise<nodemailer.Transporter> {
  const ipv4Host = await resolveIpv4Host(opts.hostname);
  return nodemailer.createTransport({
    host: ipv4Host,
    port: opts.port,
    secure: opts.secure,
    family: 4,
    autoSelectFamily: false,
    lookup: ipv4OnlyLookup,
    servername: opts.hostname,
    tls: { servername: opts.hostname },
    pool: true,
    maxConnections: 5,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 7000,
    auth: {
      user: opts.user,
      pass: opts.pass,
    },
  } as any);
}

function computeSmtpCacheKey(params: {
  provider: string;
  hostname: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}): string {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        provider: params.provider,
        hostname: params.hostname,
        port: params.port,
        secure: params.secure,
        user: params.user,
        pass: params.pass,
        from: params.from,
      })
    )
    .digest('hex')
    .slice(0, 24);
}

async function getOrRecreateSmtpTransporter(params: {
  provider: 'resend_smtp' | 'smtp';
  hostname: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}): Promise<{
  transporter: nodemailer.Transporter;
  provider: 'resend_smtp' | 'smtp';
  hostname: string;
  port: number;
  user: string;
  pass: string;
}> {
  const key = computeSmtpCacheKey(params);
  if (!smtpTransporter || smtpTransporterKey !== key) {
    if (smtpTransporter) {
      try {
        smtpTransporter.close();
      } catch {
        /* ignore close errors */
      }
      smtpTransporter = null;
    }
    smtpTransporter = await createIpv4SmtpTransport({
      hostname: params.hostname,
      port: params.port,
      secure: params.secure,
      user: params.user,
      pass: params.pass,
    });
    smtpTransporterKey = key;
  }
  return {
    transporter: smtpTransporter,
    provider: params.provider,
    hostname: params.hostname,
    port: params.port,
    user: params.user,
    pass: params.pass,
  };
}

async function getSmtpTransporter(
  overridePort?: number,
  excludeResendSmtp: boolean = false,
  preferredTransport: string = 'auto'
): Promise<{
  transporter: nodemailer.Transporter;
  provider: 'resend_smtp' | 'smtp';
  hostname: string;
  port: number;
  user: string;
  pass: string;
} | null> {
  const cfg = getEmailProviderConfig();

  if (preferredTransport === 'gmail') {
    if (!cfg.gmailSmtpConfigured) return null;
    const port = overridePort ?? 465;
    return getOrRecreateSmtpTransporter({
      provider: 'smtp',
      hostname: 'smtp.gmail.com',
      port,
      secure: port === 465,
      user: cfg.gmailUser,
      pass: cfg.gmailPass,
      from: cfg.gmailFrom || cfg.from,
    });
  }

  if (preferredTransport === 'smtp') {
    if (!cfg.customSmtpConfigured) return null;
    const port = overridePort ?? Number(process.env.SMTP_PORT || 587);
    return getOrRecreateSmtpTransporter({
      provider: 'smtp',
      hostname: cfg.smtpHost,
      port,
      secure: port === 465 || process.env.SMTP_SECURE === 'true',
      user: cfg.smtpUser,
      pass: cfg.smtpPass,
      from: cfg.smtpFrom || cfg.from,
    });
  }

  if (preferredTransport === 'resend_smtp') {
    if (!cfg.resendSmtpConfigured) return null;
    const port = overridePort ?? Number(process.env.RESEND_SMTP_PORT || process.env.SMTP_PORT || 465);
    return getOrRecreateSmtpTransporter({
      provider: 'resend_smtp',
      hostname: 'smtp.resend.com',
      port,
      secure: port === 465,
      user: 'resend',
      pass: cfg.resendSmtpPass,
      from: cfg.resendFrom || cfg.from,
    });
  }

  // Auto SMTP selection: Resend SMTP only when explicitly configured and not excluded
  if (!excludeResendSmtp && cfg.resendSmtpConfigured) {
    const port = overridePort ?? Number(process.env.RESEND_SMTP_PORT || process.env.SMTP_PORT || 465);
    return getOrRecreateSmtpTransporter({
      provider: 'resend_smtp',
      hostname: 'smtp.resend.com',
      port,
      secure: port === 465,
      user: 'resend',
      pass: cfg.resendSmtpPass,
      from: cfg.resendFrom || cfg.from,
    });
  }

  if (cfg.customSmtpConfigured) {
    const port = overridePort ?? Number(process.env.SMTP_PORT || 587);
    return getOrRecreateSmtpTransporter({
      provider: 'smtp',
      hostname: cfg.smtpHost,
      port,
      secure: port === 465 || process.env.SMTP_SECURE === 'true',
      user: cfg.smtpUser,
      pass: cfg.smtpPass,
      from: cfg.smtpFrom || cfg.from,
    });
  }

  if (cfg.gmailSmtpConfigured) {
    const port = overridePort ?? 465;
    return getOrRecreateSmtpTransporter({
      provider: 'smtp',
      hostname: 'smtp.gmail.com',
      port,
      secure: port === 465,
      user: cfg.gmailUser,
      pass: cfg.gmailPass,
      from: cfg.gmailFrom || cfg.from,
    });
  }

  return null;
}

export function isStagingEmailRecipientAllowed(recipient: string): boolean {
  const isStaging =
    process.env.IS_STAGING === 'true' ||
    (process.env.APP_ENV || '').trim().toLowerCase() === 'staging' ||
    (process.env.ENVIRONMENT || '').trim().toLowerCase() === 'staging';
  if (!isStaging) return true;

  const email = (recipient || '').trim().toLowerCase();
  if (!email) return false;
  if (email.endsWith('@cortexcode.test') || email.endsWith('@example.com') || email.includes('+staging@')) {
    return true;
  }
  const allowlist = (process.env.STAGING_EMAIL_ALLOWLIST || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return allowlist.includes(email);
}

export class EmailDispatcherService {
  private static readonly MAX_RETRIES = 3;

  private static isRetryableHttp(status: number): boolean {
    return status === 429 || status >= 500;
  }

  private static async sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  private static resolveSmtpFrom(
    cfg: ReturnType<typeof getEmailProviderConfig>,
    hostname: string,
    user?: string
  ): string {
    if (hostname === 'smtp.resend.com') {
      return cfg.resendFrom || cfg.smtpFrom || cfg.from;
    }
    if (hostname === 'smtp.gmail.com') {
      if (cfg.gmailFrom && !cfg.gmailFrom.toLowerCase().includes('onboarding@resend.dev')) {
        return cfg.gmailFrom;
      }
      if (user && user.includes('@')) {
        return `CortexCode <${user}>`;
      }
    }
    if (cfg.smtpFrom && !cfg.smtpFrom.toLowerCase().includes('onboarding@resend.dev')) {
      return cfg.smtpFrom;
    }
    if (user && user.includes('@')) {
      return `CortexCode <${user}>`;
    }
    return cfg.from;
  }

  private static async sendViaSmtpWithFallback(
    input: EmailDispatchInput,
    cfg: ReturnType<typeof getEmailProviderConfig>,
    smtp: NonNullable<Awaited<ReturnType<typeof getSmtpTransporter>>>
  ): Promise<EmailDispatchResult> {
    const fromAddr = this.resolveSmtpFrom(cfg, smtp.hostname, smtp.user);
    if (!fromAddr || fromAddr.toLowerCase().includes('onboarding@resend.dev')) {
      const errMsg = `Invalid SMTP sender address "${fromAddr || '(empty)'}" for ${smtp.hostname}. Set SMTP_FROM or GMAIL_USER.`;
      await this.recordAttempt(input, smtp.provider, 'failed', undefined, errMsg);
      return { success: false, provider: smtp.provider, error: errMsg };
    }
    let lastSmtpResult: EmailDispatchResult = {
      success: false,
      provider: smtp.provider,
      error: 'SMTP delivery failed',
    };
    const maxAttempts = input.interactiveFast ? 1 : this.MAX_RETRIES;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      lastSmtpResult = await this.sendViaSmtp(input, fromAddr, smtp.transporter, smtp.provider);
      if (lastSmtpResult.success) return lastSmtpResult;
      if (attempt < maxAttempts) {
        await this.sleep(400 * Math.pow(2, attempt - 1));
      }
    }

    // If port 587 or 465 failed on Gmail/Resend SMTP, try the alternate port over IPv4
    const altPort = smtp.port === 587 ? 465 : smtp.port === 465 ? 587 : null;
    if (altPort && (smtp.hostname === 'smtp.gmail.com' || smtp.hostname === 'smtp.resend.com')) {
      console.warn(`[EmailDispatcher] Port ${smtp.port} failed for ${smtp.hostname}; retrying over port ${altPort} (IPv4)`);
      const altSmtp = await getSmtpTransporter(altPort, smtp.provider === 'smtp').catch(() => null);
      if (altSmtp) {
        const altRes = await this.sendViaSmtp(input, fromAddr, altSmtp.transporter, altSmtp.provider);
        if (altRes.success) return altRes;
        lastSmtpResult = altRes;
      }
    }

    return lastSmtpResult;
  }

  /**
   * Dispatches an email using EITHER Resend HTTP API OR Nodemailer SMTP (never both for the same eventId),
   * with automatic retries on transient failures and structured server-side logging.
   */
  static async sendEmail(input: EmailDispatchInput): Promise<EmailDispatchResult> {
    if (!isStagingEmailRecipientAllowed(input.to)) {
      return {
        success: false,
        provider: 'smtp',
        error: 'Blocked outbound email in staging: recipient is not in staging allowlist.',
      };
    }
    const cfg = getEmailProviderConfig();

    // Idempotency guard: never send the same eventId twice through email
    const existingLog = await prisma.notificationDeliveryLog.findUnique({
      where: { eventId_channel: { eventId: input.eventId, channel: 'email' } },
    });

    if (existingLog && (existingLog.status === 'sent' || existingLog.status === 'delivered')) {
      return {
        success: true,
        provider: (existingLog.provider as EmailDispatchResult['provider']) || 'resend_api',
        providerMessageId: existingLog.providerMessageId || undefined,
        skippedDuplicate: true,
      };
    }

    const hasNonResendSmtp = cfg.customSmtpConfigured || cfg.gmailSmtpConfigured;
    const resendSender = cfg.resendFrom || cfg.from;
    const isResendSandboxFrom = !resendSender || resendSender.toLowerCase().includes('onboarding@resend.dev');
    const resendReady = cfg.resendApiConfigured && !isResendSandboxFrom;

    // Respect explicit EMAIL_TRANSPORT selection first
    const wantsBrevoOnly = cfg.preferredTransport === 'brevo' || cfg.preferredTransport === 'brevo_api';
    const wantsResendOnly = cfg.preferredTransport === 'resend' || cfg.preferredTransport === 'resend_api';
    const wantsSmtpOnly =
      cfg.preferredTransport === 'smtp' ||
      cfg.preferredTransport === 'gmail' ||
      cfg.preferredTransport === 'resend_smtp';

    if (wantsBrevoOnly) {
      if (!cfg.brevoApiConfigured) {
        const errMsg = 'EMAIL_TRANSPORT=brevo requires BREVO_API_KEY and BREVO_FROM_EMAIL (or EMAIL_FROM).';
        await this.recordAttempt(input, 'brevo_api', 'failed', undefined, errMsg);
        return { success: false, provider: 'brevo_api', error: errMsg };
      }
      return this.sendViaBrevoApi(input, cfg.brevoFrom, cfg.brevoApiKey);
    }

    if (!wantsResendOnly && !wantsSmtpOnly && cfg.brevoApiConfigured) {
      const brevoRes = await this.sendViaBrevoApi(input, cfg.brevoFrom, cfg.brevoApiKey);
      if (brevoRes.success) return brevoRes;
      console.warn(`[EmailDispatcher] Brevo API failed in auto mode (${brevoRes.error}); checking other configured providers.`);
    }

    if (wantsResendOnly && !resendReady) {
      const errMsg = !cfg.resendApiConfigured
        ? 'EMAIL_TRANSPORT=resend requires RESEND_API_KEY.'
        : 'Resend cannot deliver to real users from onboarding@resend.dev. Set a verified domain in RESEND_FROM_EMAIL.';
      await this.recordAttempt(input, 'resend_api', 'failed', undefined, errMsg);
      return { success: false, provider: 'resend_api', error: errMsg };
    }

    const useResendApi = !wantsSmtpOnly && resendReady;
    const maxAttempts = input.interactiveFast ? 1 : this.MAX_RETRIES;

    if (useResendApi) {
      let lastResult: EmailDispatchResult = {
        success: false,
        provider: 'resend_api',
        error: 'Resend API request failed',
      };

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const res = await this.sendViaResendApi(input, resendSender, cfg.resendApiKey, attempt);
        lastResult = res;
        if (res.success) return res;

        const isDomainSandboxBlock =
          res.error?.includes('You can only send testing emails to your own email address') ||
          res.error?.includes('domain is not verified');
        if (isDomainSandboxBlock) {
          console.warn(
            `[EmailDispatcher] Resend sender (${resendSender}) rejected recipient ${input.to}: ${res.error}`
          );
          break;
        }

        if (attempt < maxAttempts) {
          const backoffMs = 400 * Math.pow(2, attempt - 1);
          console.warn(
            `[EmailDispatcher] Retrying Resend API (attempt ${attempt + 1}/${maxAttempts}) for ${input.to} in ${backoffMs}ms`
          );
          await this.sleep(backoffMs);
        }
      }

      // If Resend API rejects and EMAIL_TRANSPORT is auto, fall back to custom/Gmail SMTP if configured
      if (!wantsResendOnly && hasNonResendSmtp) {
        const fallbackSmtp = await getSmtpTransporter(undefined, true).catch((err) => {
          console.error('[EmailDispatcher] Failed to initialize fallback SMTP transport:', err?.message || err);
          return null;
        });
        if (fallbackSmtp && fallbackSmtp.provider === 'smtp') {
          console.info(`[EmailDispatcher] Falling back to ${fallbackSmtp.provider} (${fallbackSmtp.hostname}:${fallbackSmtp.port}) for ${input.to}`);
          return this.sendViaSmtpWithFallback(input, cfg, fallbackSmtp);
        }
      }
      return lastResult;
    }

    const smtp = await getSmtpTransporter(
      undefined,
      cfg.preferredTransport !== 'resend_smtp',
      cfg.preferredTransport
    ).catch((err) => {
      console.error('[EmailDispatcher] Failed to initialize SMTP transport:', err?.message || err);
      return null;
    });
    if (smtp) {
      return this.sendViaSmtpWithFallback(input, cfg, smtp);
    }

    const unconfiguredMsg =
      cfg.resendApiConfigured && isResendSandboxFrom
        ? 'Resend sender is unverified (onboarding@resend.dev sandbox). Set a verified domain in RESEND_FROM_EMAIL or configure GMAIL_USER/GMAIL_APP_PASSWORD or SMTP_HOST/SMTP_USER/SMTP_PASS.'
        : 'No verified email provider configured (set RESEND_API_KEY + verified RESEND_FROM_EMAIL, or GMAIL_USER/GMAIL_APP_PASSWORD, or SMTP_* credentials).';

    await prisma.notificationDeliveryLog.upsert({
      where: { eventId_channel: { eventId: input.eventId, channel: 'email' } },
      update: {
        status: 'failed',
        attempts: { increment: 1 },
        errorMessage: unconfiguredMsg,
      },
      create: {
        eventId: input.eventId,
        notificationId: input.notificationId,
        userId: input.userId,
        channel: 'email',
        provider: 'unconfigured',
        recipient: input.to,
        status: 'failed',
        errorMessage: unconfiguredMsg,
      },
    });

    return {
      success: false,
      provider: 'unconfigured',
      error: unconfiguredMsg,
    };
  }

  private static parseSenderHeader(fromHeader: string): { name: string; email: string } {
    const match = fromHeader.match(/^(.*?)<([^>]+)>$/);
    if (match) {
      return {
        name: match[1].trim().replace(/^["']|["']$/g, '') || 'CortexCode',
        email: match[2].trim(),
      };
    }
    return { name: 'CortexCode', email: fromHeader.trim() };
  }

  private static async sendViaBrevoApi(
    input: EmailDispatchInput,
    from: string,
    apiKey: string
  ): Promise<EmailDispatchResult> {
    try {
      const sender = this.parseSenderHeader(from);
      const body: Record<string, unknown> = {
        sender,
        to: [{ email: input.to }],
        subject: input.subject,
        htmlContent: input.html,
        textContent: input.text,
        headers: { 'X-Entity-Ref-ID': input.eventId },
      };
      if (input.replyTo) {
        body.replyTo = this.parseSenderHeader(input.replyTo);
      }
      if (input.attachments && input.attachments.length > 0) {
        body.attachment = input.attachments.map((att) => ({
          name: att.filename,
          content: att.content.toString('base64'),
        }));
      }

      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'api-key': apiKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(input.interactiveFast ? 6000 : 10000),
      });

      const data = (await res.json().catch(() => ({}))) as { messageId?: string; message?: string; code?: string };
      if (!res.ok || !data.messageId) {
        const errMsg = data.message || `Brevo API returned HTTP ${res.status}`;
        await this.recordAttempt(input, 'brevo_api', 'failed', undefined, errMsg);
        console.error(`[EmailDispatcher] Brevo API failed to=${input.to}: ${errMsg}`);
        return { success: false, provider: 'brevo_api', error: errMsg };
      }

      await this.recordAttempt(input, 'brevo_api', 'sent', data.messageId);
      console.info(`[EmailDispatcher] Sent via brevo_api id=${data.messageId} to=${input.to}`);
      return { success: true, provider: 'brevo_api', providerMessageId: data.messageId };
    } catch (err: any) {
      const errMsg = err?.message || 'Brevo API request failed';
      await this.recordAttempt(input, 'brevo_api', 'failed', undefined, errMsg);
      console.error(`[EmailDispatcher] Brevo API exception to=${input.to}: ${errMsg}`);
      return { success: false, provider: 'brevo_api', error: errMsg };
    }
  }

  private static async sendViaResendApi(
    input: EmailDispatchInput,
    from: string,
    apiKey: string,
    attempt: number = 1
  ): Promise<EmailDispatchResult> {
    try {
      const body: Record<string, unknown> = {
        from,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
      };
      if (input.replyTo) body.reply_to = input.replyTo;
      if (input.tags && input.tags.length > 0) body.tags = input.tags;
      if (input.attachments && input.attachments.length > 0) {
        body.attachments = input.attachments.map((att) => ({
          filename: att.filename,
          content: att.content.toString('base64'),
        }));
      }

      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'Idempotency-Key': input.eventId,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(input.interactiveFast ? 6000 : 10000),
      });

      const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
      if (!res.ok || !data.id) {
        const errMsg = data.message || `Resend API returned HTTP ${res.status}`;
        await this.recordAttempt(input, 'resend_api', 'failed', undefined, errMsg);
        console.error(`[EmailDispatcher] Resend API failed (attempt ${attempt}) to=${input.to}: ${errMsg}`);
        return { success: false, provider: 'resend_api', error: errMsg };
      }

      await this.recordAttempt(input, 'resend_api', 'sent', data.id);
      console.info(`[EmailDispatcher] Sent via resend_api id=${data.id} to=${input.to}`);
      return { success: true, provider: 'resend_api', providerMessageId: data.id };
    } catch (err: any) {
      const errMsg = err?.message || 'Resend API request failed';
      await this.recordAttempt(input, 'resend_api', 'failed', undefined, errMsg);
      console.error(`[EmailDispatcher] Resend API exception (attempt ${attempt}) to=${input.to}: ${errMsg}`);
      return { success: false, provider: 'resend_api', error: errMsg };
    }
  }

  private static async sendViaSmtp(
    input: EmailDispatchInput,
    from: string,
    transporter: nodemailer.Transporter,
    provider: 'resend_smtp' | 'smtp'
  ): Promise<EmailDispatchResult> {
    try {
      const info = await transporter.sendMail({
        from,
        to: input.to,
        subject: input.subject,
        html: input.html,
        text: input.text,
        replyTo: input.replyTo,
        attachments: input.attachments?.map((a) => ({
          filename: a.filename,
          content: a.content,
          contentType: a.contentType,
        })),
        headers: {
          'X-Entity-Ref-ID': input.eventId,
        },
      });

      await this.recordAttempt(input, provider, 'sent', info.messageId);
      return { success: true, provider, providerMessageId: info.messageId };
    } catch (err: any) {
      const errMsg = err?.message || 'SMTP delivery failed';
      console.error(`[EmailDispatcher] SMTP delivery failed provider=${provider} to=${input.to}: ${errMsg}`);
      await this.recordAttempt(input, provider, 'failed', undefined, errMsg);
      return { success: false, provider, error: errMsg };
    }
  }

  private static async recordAttempt(
    input: EmailDispatchInput,
    provider: string,
    status: string,
    providerMessageId?: string,
    errorMessage?: string
  ) {
    await prisma.notificationDeliveryLog.upsert({
      where: { eventId_channel: { eventId: input.eventId, channel: 'email' } },
      update: {
        provider,
        status,
        providerMessageId: providerMessageId || undefined,
        errorMessage: errorMessage || null,
        attempts: { increment: 1 },
      },
      create: {
        eventId: input.eventId,
        notificationId: input.notificationId,
        userId: input.userId,
        channel: 'email',
        provider,
        providerMessageId: providerMessageId || null,
        recipient: input.to,
        status,
        errorMessage: errorMessage || null,
      },
    });

    if (input.notificationId) {
      await prisma.notification
        .update({
          where: { id: input.notificationId },
          data: { emailStatus: status },
        })
        .catch(() => {});
    }
  }

  /**
   * Verifies Resend / Svix webhook HMAC-SHA256 signatures.
   */
  static verifyResendWebhookSignature(
    rawBody: Buffer | string,
    headers: {
      svixId?: string;
      svixTimestamp?: string;
      svixSignature?: string;
    },
    secret: string
  ): boolean {
    if (!secret || !headers.svixId || !headers.svixTimestamp || !headers.svixSignature) {
      return false;
    }

    const ts = Number(headers.svixTimestamp);
    if (!Number.isFinite(ts)) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSec - ts) > 300) {
      return false;
    }

    const cleanSecret = secret.startsWith('whsec_') ? secret.slice(6) : secret;
    const secretBytes = Buffer.from(cleanSecret, 'base64');
    const bodyString = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
    const signedContent = `${headers.svixId}.${headers.svixTimestamp}.${bodyString}`;
    const expectedSig = crypto.createHmac('sha256', secretBytes).update(signedContent).digest('base64');

    const signatures = headers.svixSignature.split(' ').map((part) => part.split(',')[1]).filter(Boolean);
    return signatures.some((sig) => {
      try {
        const a = Buffer.from(sig, 'utf8');
        const b = Buffer.from(expectedSig, 'utf8');
        return a.length === b.length && crypto.timingSafeEqual(a, b);
      } catch {
        return false;
      }
    });
  }

  static async processResendWebhookEvent(svixId: string, payload: Record<string, any>) {
    const eventType = String(payload.type || '');
    const emailData = (payload.data || {}) as Record<string, any>;
    const emailId = emailData.email_id ? String(emailData.email_id) : null;
    const recipient = Array.isArray(emailData.to) && emailData.to[0] ? String(emailData.to[0]) : null;

    // Idempotent webhook storage
    const existing = await prisma.resendWebhookEvent.findUnique({ where: { svixId } });
    if (existing) {
      return { duplicate: true, eventType };
    }

    await prisma.resendWebhookEvent.create({
      data: {
        svixId,
        eventType,
        emailId,
        recipient,
        payload: payload as Prisma.InputJsonValue,
      },
    });

    const statusMap: Record<string, string> = {
      'email.sent': 'sent',
      'email.delivered': 'delivered',
      'email.bounced': 'bounced',
      'email.delivery_delayed': 'delayed',
      'email.complained': 'complained',
      'email.failed': 'failed',
    };

    const mappedStatus = statusMap[eventType];
    if (mappedStatus && emailId) {
      const logs = await prisma.notificationDeliveryLog.findMany({
        where: { providerMessageId: emailId, channel: 'email' },
        select: { id: true, notificationId: true },
      });

      if (logs.length > 0) {
        const reason =
          (emailData.bounce as Record<string, any> | undefined)?.message ||
          (emailData.failed as Record<string, any> | undefined)?.reason ||
          null;

        await prisma.notificationDeliveryLog.updateMany({
          where: { providerMessageId: emailId, channel: 'email' },
          data: {
            status: mappedStatus,
            ...(reason ? { errorMessage: String(reason) } : {}),
          },
        });

        const notificationIds = logs.map((l) => l.notificationId).filter(Boolean) as string[];
        if (notificationIds.length > 0) {
          await prisma.notification.updateMany({
            where: { id: { in: notificationIds } },
            data: { emailStatus: mappedStatus },
          });
        }

        // Reconcile durable EmailOutboxJob and SupportTicket from verified provider delivery events
        // Guard against out-of-order webhooks downgrading terminal/higher-precedence states
        const outboxJobs = await prisma.emailOutboxJob
          .findMany({
            where: { providerMessageId: emailId },
            select: { id: true, status: true, supportTicketId: true },
          })
          .catch(() => []);

        const eligibleJobs = outboxJobs.filter((j) => shouldTransitionEmailStatus(j.status, mappedStatus));
        if (eligibleJobs.length > 0) {
          const eligibleIds = eligibleJobs.map((j) => j.id);
          await prisma.emailOutboxJob
            .updateMany({
              where: { id: { in: eligibleIds } },
              data: {
                status: mappedStatus,
                ...(mappedStatus === 'delivered' ? { deliveredAt: new Date() } : {}),
                ...(reason ? { lastError: String(reason) } : {}),
              },
            })
            .catch(() => {});

          const ticketIds = eligibleJobs.map((j) => j.supportTicketId).filter(Boolean) as string[];
          if (ticketIds.length > 0) {
            await prisma.supportTicket
              .updateMany({
                where: { id: { in: ticketIds } },
                data: {
                  emailDeliveryStatus: mappedStatus,
                  ...(mappedStatus === 'delivered' ? { lastEmailSentAt: new Date(), lastEmailError: null } : {}),
                  ...(reason ? { lastEmailError: String(reason).slice(0, 300) } : {}),
                },
              })
              .catch(() => {});
          }
        }
      }
    }

    return { duplicate: false, eventType, mappedStatus };
  }

  /**
   * Non-secret live connectivity & configuration diagnostics for Render/production troubleshooting.
   * Tests IPv4 DNS resolution, SMTP port 465/587 handshake & auth, and Resend API reachability.
   */
  static async diagnoseConnectivity(): Promise<{
    config: {
      selectedProvider: string;
      senderDomain: string | null;
      senderDomainVerified: boolean | null;
      brevoApiConfigured: boolean;
      resendApiConfigured: boolean;
      resendSandboxSender: boolean;
      gmailSmtpConfigured: boolean;
      customSmtpConfigured: boolean;
      preferredTransport: string;
      webhookConfigured: boolean;
    };
    checks: Array<{
      name: string;
      ok: boolean;
      detail: string;
      latencyMs: number;
    }>;
  }> {
    const cfg = getEmailProviderConfig();
    const resendSender = cfg.resendFrom || cfg.from;
    const isResendSandbox = !resendSender || resendSender.toLowerCase().includes('onboarding@resend.dev');
    const resendSenderDomain = extractEmailDomain(resendSender);
    const activeSenderDomain =
      cfg.preferredTransport === 'brevo' || cfg.preferredTransport === 'brevo_api'
        ? extractEmailDomain(cfg.brevoFrom)
        : cfg.preferredTransport === 'gmail'
          ? extractEmailDomain(cfg.gmailFrom)
          : cfg.preferredTransport === 'smtp'
            ? extractEmailDomain(cfg.smtpFrom)
            : cfg.brevoApiConfigured
              ? extractEmailDomain(cfg.brevoFrom)
              : resendSenderDomain || extractEmailDomain(cfg.smtpFrom) || extractEmailDomain(cfg.gmailFrom);
    const selectedProvider =
      cfg.preferredTransport !== 'auto'
        ? cfg.preferredTransport
        : cfg.brevoApiConfigured
          ? 'brevo_api'
          : cfg.resendApiConfigured && !isResendSandbox
            ? 'resend_api'
            : cfg.customSmtpConfigured
              ? 'smtp'
              : cfg.gmailSmtpConfigured
                ? 'gmail'
                : 'unconfigured';

    let senderDomainVerified: boolean | null = null;
    const checks: Array<{ name: string; ok: boolean; detail: string; latencyMs: number }> = [];

    if (cfg.brevoApiConfigured) {
      const start = Date.now();
      try {
        const res = await fetch('https://api.brevo.com/v3/account', {
          method: 'GET',
          headers: { Accept: 'application/json', 'api-key': cfg.brevoApiKey },
          signal: AbortSignal.timeout(5000),
        });
        const data = (await res.json().catch(() => ({}))) as { email?: string; message?: string };
        if (res.ok) {
          checks.push({
            name: 'brevo_api',
            ok: true,
            detail: `Brevo HTTPS API authenticated (account domain: ${extractEmailDomain(data.email || '') || 'verified'})`,
            latencyMs: Date.now() - start,
          });
        } else {
          checks.push({
            name: 'brevo_api',
            ok: false,
            detail: data.message || `HTTP ${res.status}`,
            latencyMs: Date.now() - start,
          });
        }
      } catch (err: any) {
        checks.push({
          name: 'brevo_api',
          ok: false,
          detail: err?.message || 'Brevo API unreachable',
          latencyMs: Date.now() - start,
        });
      }
    }

    if (cfg.resendApiConfigured) {
      const start = Date.now();
      try {
        const res = await fetch('https://api.resend.com/domains', {
          method: 'GET',
          headers: { Authorization: `Bearer ${cfg.resendApiKey}` },
          signal: AbortSignal.timeout(5000),
        });
        const data = (await res.json().catch(() => ({}))) as { data?: Array<{ name?: string; status?: string }>; message?: string };
        if (res.ok) {
          const verifiedDomains = (data.data || [])
            .filter((d) => d.status === 'verified' && d.name)
            .map((d) => String(d.name).toLowerCase());
          const exactVerified = Boolean(
            resendSenderDomain &&
              !isResendSandbox &&
              verifiedDomains.some((d) => resendSenderDomain === d || resendSenderDomain.endsWith(`.${d}`))
          );
          senderDomainVerified = exactVerified;
          checks.push({
            name: 'resend_api',
            ok: exactVerified,
            detail: isResendSandbox
              ? `Resend API reachable, but sender is onboarding@resend.dev (sandbox). Verified domains: ${verifiedDomains.join(', ') || 'none'}`
              : exactVerified
                ? `Resend API reachable; configured sender domain (${resendSenderDomain}) is verified.`
                : `Resend API reachable, but configured sender domain (${resendSenderDomain || 'unset'}) is NOT in verified domains (${verifiedDomains.join(', ') || 'none'}).`,
            latencyMs: Date.now() - start,
          });
        } else {
          senderDomainVerified = false;
          checks.push({
            name: 'resend_api',
            ok: false,
            detail: data.message || `HTTP ${res.status}`,
            latencyMs: Date.now() - start,
          });
        }
      } catch (err: any) {
        senderDomainVerified = false;
        checks.push({
          name: 'resend_api',
          ok: false,
          detail: err?.message || 'Resend API unreachable',
          latencyMs: Date.now() - start,
        });
      }
    }

    if (cfg.customSmtpConfigured || cfg.gmailSmtpConfigured) {
      const hostname = cfg.customSmtpConfigured ? cfg.smtpHost : 'smtp.gmail.com';
      const user = cfg.customSmtpConfigured ? cfg.smtpUser : cfg.gmailUser;
      const pass = cfg.customSmtpConfigured ? cfg.smtpPass : cfg.gmailPass;
      for (const port of [465, 587]) {
        const start = Date.now();
        try {
          const transport = await createIpv4SmtpTransport({
            hostname,
            port,
            secure: port === 465,
            user,
            pass,
          });
          await transport.verify();
          checks.push({
            name: `smtp_${port}`,
            ok: true,
            detail: `${hostname}:${port} IPv4 TLS/auth handshake verified (handshake only; run send-test to verify delivery)`,
            latencyMs: Date.now() - start,
          });
        } catch (err: any) {
          checks.push({
            name: `smtp_${port}`,
            ok: false,
            detail: `${hostname}:${port} failed: ${err?.message || 'unknown error'}`,
            latencyMs: Date.now() - start,
          });
        }
      }
    }

    return {
      config: {
        selectedProvider,
        senderDomain: activeSenderDomain,
        senderDomainVerified,
        brevoApiConfigured: cfg.brevoApiConfigured,
        resendApiConfigured: cfg.resendApiConfigured,
        resendSandboxSender: isResendSandbox,
        gmailSmtpConfigured: cfg.gmailSmtpConfigured,
        customSmtpConfigured: cfg.customSmtpConfigured,
        preferredTransport: cfg.preferredTransport,
        webhookConfigured: cfg.webhookConfigured,
      },
      checks,
    };
  }

  /**
   * Sends a uniquely identified real diagnostic email to an explicitly authorized recipient
   * and returns provider acceptance + message ID + NotificationDeliveryLog tracking ID.
   */
  static async sendDiagnosticEmail(to: string, requestedByUserId: string) {
    const eventId = `diag_test_${crypto.randomUUID()}`;
    const timestamp = new Date().toISOString();
    const res = await this.sendEmail({
      eventId,
      userId: requestedByUserId,
      to,
      subject: `CortexCode Email Delivery Diagnostic (${eventId.slice(0, 18)})`,
      html: `<div style="font-family:sans-serif;padding:20px;"><h2>CortexCode Production Email Diagnostic</h2><p>Event ID: <code>${eventId}</code></p><p>Timestamp: ${timestamp}</p><p>If you received this message, outbound email delivery is working end-to-end.</p></div>`,
      text: `CortexCode Production Email Diagnostic\nEvent ID: ${eventId}\nTimestamp: ${timestamp}\n`,
      tags: [{ name: 'category', value: 'diagnostic_test' }],
    });
    return {
      eventId,
      recipient: to,
      success: res.success,
      provider: res.provider,
      providerMessageId: res.providerMessageId || null,
      deliveryStatus: res.success ? 'provider_accepted' : 'failed',
      error: res.error || null,
    };
  }
}
