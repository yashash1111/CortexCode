import crypto from 'crypto';
import type { Prisma } from '@prisma/client';
import prisma from '../../../config/prisma';
import { emitRealtimeEvent } from '../../realtime/socket.service';
import { EmailDispatcherService, EmailDispatchResult } from './emailDispatcher.service';

export interface EnqueueEmailJobInput {
  eventId: string;
  notificationId?: string;
  userId?: string;
  supportTicketId?: string;
  supportTicketCode?: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  tags?: Array<{ name: string; value: string }>;
  attachments?: Array<{ filename: string; content: Buffer; contentType?: string }>;
  maxAttempts?: number;
}

const INSTANCE_ID = `api_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
const STALE_LOCK_MS = 2 * 60 * 1000;
const POLL_INTERVAL_MS = 5000;

let workerTimer: NodeJS.Timeout | null = null;
let workerBusy = false;

export class EmailOutboxService {
  /**
   * Persists an email job to PostgreSQL BEFORE acknowledging it.
   * Deduplicates by `eventId` and reconciles SupportTicket status if already processed.
   */
  static async enqueue(input: EnqueueEmailJobInput): Promise<{
    job: {
      id: string;
      eventId: string;
      status: string;
      provider: string | null;
      providerMessageId: string | null;
      lastError: string | null;
    };
    deduplicated: boolean;
  }> {
    const existing = await prisma.emailOutboxJob.findUnique({
      where: { eventId: input.eventId },
      select: {
        id: true,
        eventId: true,
        status: true,
        provider: true,
        providerMessageId: true,
        lastError: true,
      },
    });

    if (existing) {
      if (input.supportTicketId) {
        await this.reconcileSupportTicketStatus(input.supportTicketId, existing.status, existing.lastError);
      }
      return { job: existing, deduplicated: true };
    }

    const serializedAttachments =
      input.attachments && input.attachments.length > 0
        ? input.attachments.map((att) => ({
            filename: att.filename,
            contentBase64: att.content.toString('base64'),
            contentType: att.contentType,
          }))
        : undefined;

    try {
      const created = await prisma.emailOutboxJob.create({
        data: {
          eventId: input.eventId,
          notificationId: input.notificationId || null,
          userId: input.userId || null,
          supportTicketId: input.supportTicketId || null,
          to: input.to,
          subject: input.subject,
          html: input.html,
          text: input.text,
          replyTo: input.replyTo || null,
          tags: (input.tags || []) as Prisma.InputJsonValue,
          attachments: serializedAttachments as unknown as Prisma.InputJsonValue | undefined,
          status: 'queued',
          maxAttempts: input.maxAttempts ?? 5,
          nextAttemptAt: new Date(),
        },
        select: {
          id: true,
          eventId: true,
          status: true,
          provider: true,
          providerMessageId: true,
          lastError: true,
        },
      });

      if (input.supportTicketId) {
        await prisma.supportTicket
          .update({
            where: { id: input.supportTicketId },
            data: { emailDeliveryStatus: 'queued', lastEmailError: null },
          })
          .catch(() => {});
      }

      return { job: created, deduplicated: false };
    } catch (err: any) {
      if (err?.code === 'P2002') {
        const dup = await prisma.emailOutboxJob.findUnique({
          where: { eventId: input.eventId },
          select: {
            id: true,
            eventId: true,
            status: true,
            provider: true,
            providerMessageId: true,
            lastError: true,
          },
        });
        if (dup) {
          if (input.supportTicketId) {
            await this.reconcileSupportTicketStatus(input.supportTicketId, dup.status, dup.lastError);
          }
          return { job: dup, deduplicated: true };
        }
      }
      throw err;
    }
  }

  static async reconcileSupportTicketStatus(
    ticketId: string,
    outboxStatus: string,
    lastError?: string | null
  ) {
    const mapped =
      outboxStatus === 'dead_letter'
        ? 'failed'
        : outboxStatus;
    await prisma.supportTicket
      .update({
        where: { id: ticketId },
        data: {
          emailDeliveryStatus: mapped,
          ...(mapped === 'provider_accepted' || mapped === 'delivered'
            ? { lastEmailSentAt: new Date(), lastEmailError: null }
            : {}),
          ...(mapped === 'failed' || mapped === 'bounced'
            ? { lastEmailError: (lastError || 'Email delivery failed').slice(0, 300) }
            : {}),
        },
      })
      .catch(() => {});
  }

  /**
   * Claims and executes a single outbox job immediately.
   * Safe against concurrent workers via atomic `updateMany`.
   */
  static async processJobNow(
    jobId: string,
    opts?: { interactiveFast?: boolean }
  ): Promise<EmailDispatchResult | null> {
    const now = new Date();
    const claim = await prisma.emailOutboxJob.updateMany({
      where: {
        id: jobId,
        status: 'queued',
      },
      data: {
        status: 'processing',
        lockedAt: now,
        lockedBy: INSTANCE_ID,
      },
    });

    if (claim.count !== 1) {
      return null;
    }

    const job = await prisma.emailOutboxJob.findUnique({ where: { id: jobId } });
    if (!job) return null;

    const rawAttachments = Array.isArray(job.attachments)
      ? (job.attachments as Array<{ filename: string; contentBase64: string; contentType?: string }>)
      : [];
    const attachments = rawAttachments.map((a) => ({
      filename: a.filename,
      content: Buffer.from(a.contentBase64, 'base64'),
      contentType: a.contentType,
    }));

    const tags = Array.isArray(job.tags)
      ? (job.tags as Array<{ name: string; value: string }>)
      : undefined;

    let res: EmailDispatchResult;
    try {
      res = await EmailDispatcherService.sendEmail({
        eventId: job.eventId,
        notificationId: job.notificationId || undefined,
        userId: job.userId || undefined,
        to: job.to,
        subject: job.subject,
        html: job.html,
        text: job.text,
        replyTo: job.replyTo || undefined,
        tags,
        attachments: attachments.length > 0 ? attachments : undefined,
        interactiveFast: opts?.interactiveFast,
      });
    } catch (err: any) {
      res = {
        success: false,
        provider: 'smtp',
        error: err?.message || 'Unexpected outbox dispatch error',
      };
    }

    const nextAttempts = job.attempts + 1;
    const isNonRetryable =
      res.provider === 'unconfigured' ||
      String(res.error || '').includes('onboarding@resend.dev');

    if (res.success) {
      await prisma.emailOutboxJob
        .update({
          where: { id: job.id },
          data: {
            status: 'provider_accepted',
            provider: res.provider,
            providerMessageId: res.providerMessageId || null,
            attempts: nextAttempts,
            sentAt: new Date(),
            lastError: null,
            lockedAt: null,
            lockedBy: null,
          },
        })
        .catch(() => {});

      if (job.notificationId) {
        await prisma.notification
          .update({
            where: { id: job.notificationId },
            data: { emailStatus: 'provider_accepted' },
          })
          .catch(() => {});
      }

      if (job.supportTicketId) {
        await this.reconcileSupportTicketStatus(job.supportTicketId, 'provider_accepted', null);
        emitRealtimeEvent({
          eventId: `${job.eventId}_email_status`,
          type: 'support_ticket',
          action: 'email_delivery_updated',
          entityType: 'support_ticket',
          entityId: job.supportTicketId,
          userId: job.userId || undefined,
          title: 'Support Email Accepted by Provider',
          summary: `Provider accepted email for ticket`,
          data: {
            ticketId: job.supportTicketId,
            emailDeliveryStatus: 'provider_accepted',
            providerMessageId: res.providerMessageId || null,
          },
        });
      }
      return res;
    }

    const exhausted = isNonRetryable || nextAttempts >= job.maxAttempts;
    const errText = String(res.error || 'Email delivery failed').slice(0, 500);
    const backoffMs = Math.min(300_000, 5000 * Math.pow(2, Math.max(0, nextAttempts - 1)));

    await prisma.emailOutboxJob
      .update({
        where: { id: job.id },
        data: {
          status: exhausted ? 'dead_letter' : 'queued',
          provider: res.provider,
          attempts: nextAttempts,
          nextAttemptAt: exhausted ? job.nextAttemptAt : new Date(Date.now() + backoffMs),
          lastError: errText,
          lockedAt: null,
          lockedBy: null,
        },
      })
      .catch(() => {});

    if (exhausted && job.notificationId) {
      await prisma.notification
        .update({
          where: { id: job.notificationId },
          data: { emailStatus: 'failed' },
        })
        .catch(() => {});
    }

    if (exhausted && job.supportTicketId) {
      await this.reconcileSupportTicketStatus(job.supportTicketId, 'failed', errText);
      emitRealtimeEvent({
        eventId: `${job.eventId}_email_status`,
        type: 'support_ticket',
        action: 'email_delivery_updated',
        entityType: 'support_ticket',
        entityId: job.supportTicketId,
        userId: job.userId || undefined,
        title: 'Support Email Failed',
        summary: errText,
        data: {
          ticketId: job.supportTicketId,
          emailDeliveryStatus: 'failed',
        },
      });
    }

    return res;
  }

  /**
   * Recovers jobs left in `processing` if the server crashed or restarted mid-dispatch.
   */
  static async recoverStaleJobs(): Promise<number> {
    const staleBefore = new Date(Date.now() - STALE_LOCK_MS);
    const res = await prisma.emailOutboxJob
      .updateMany({
        where: {
          status: 'processing',
          lockedAt: { lt: staleBefore },
        },
        data: {
          status: 'queued',
          lockedAt: null,
          lockedBy: null,
          nextAttemptAt: new Date(),
        },
      })
      .catch(() => ({ count: 0 }));
    if (res.count > 0) {
      console.warn(`[EmailOutbox] Recovered ${res.count} stale interrupted email job(s) after restart.`);
    }
    return res.count;
  }

  static async processPendingBatch(limit = 10): Promise<number> {
    if (workerBusy) return 0;
    workerBusy = true;
    let processed = 0;
    try {
      const dueJobs = await prisma.emailOutboxJob.findMany({
        where: {
          status: 'queued',
          nextAttemptAt: { lte: new Date() },
        },
        orderBy: { nextAttemptAt: 'asc' },
        take: limit,
        select: { id: true },
      });
      for (const job of dueJobs) {
        await this.processJobNow(job.id);
        processed += 1;
      }
    } catch (err: any) {
      console.error('[EmailOutbox] Worker batch error:', err?.message || err);
    } finally {
      workerBusy = false;
    }
    return processed;
  }

  static startWorker(): void {
    if (workerTimer) return;
    void this.recoverStaleJobs().then(() => this.processPendingBatch());
    workerTimer = setInterval(() => {
      void this.recoverStaleJobs().then(() => this.processPendingBatch());
    }, POLL_INTERVAL_MS);
    if (typeof workerTimer.unref === 'function') {
      workerTimer.unref();
    }
    console.log(`[EmailOutbox] Durable email outbox worker started (interval=${POLL_INTERVAL_MS}ms).`);
  }

  static stopWorker(): void {
    if (workerTimer) {
      clearInterval(workerTimer);
      workerTimer = null;
    }
  }

  static async retryFailedJob(jobId: string): Promise<{
    ok: boolean;
    jobId: string;
    status: string;
    error?: string;
  }> {
    const job = await prisma.emailOutboxJob.findUnique({ where: { id: jobId } });
    if (!job) {
      return { ok: false, jobId, status: 'not_found', error: 'Outbox job not found.' };
    }
    if (job.status === 'provider_accepted' || job.status === 'delivered') {
      return { ok: false, jobId, status: job.status, error: 'Job already accepted/delivered; skipping duplicate send.' };
    }
    await prisma.emailOutboxJob.update({
      where: { id: job.id },
      data: {
        status: 'queued',
        attempts: 0,
        nextAttemptAt: new Date(),
        lockedAt: null,
        lockedBy: null,
        lastError: null,
      },
    });
    const res = await this.processJobNow(job.id, { interactiveFast: true });
    return {
      ok: Boolean(res?.success),
      jobId: job.id,
      status: res?.success ? 'provider_accepted' : 'failed',
      error: res?.success ? undefined : res?.error || 'Retry dispatch failed',
    };
  }

  static async getQueueHealth() {
    const [grouped, recentFailures, recentEvents, lastSuccess, allRecentForWorkflows] = await Promise.all([
      prisma.emailOutboxJob.groupBy({
        by: ['status'],
        _count: { id: true },
      }),
      prisma.emailOutboxJob.findMany({
        where: { status: { in: ['failed', 'dead_letter', 'bounced'] } },
        orderBy: { updatedAt: 'desc' },
        take: 15,
        select: {
          id: true,
          eventId: true,
          supportTicketId: true,
          to: true,
          status: true,
          provider: true,
          providerMessageId: true,
          attempts: true,
          maxAttempts: true,
          lastError: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.emailOutboxJob.findMany({
        orderBy: { updatedAt: 'desc' },
        take: 20,
        select: {
          id: true,
          eventId: true,
          supportTicketId: true,
          to: true,
          status: true,
          provider: true,
          providerMessageId: true,
          attempts: true,
          lastError: true,
          sentAt: true,
          deliveredAt: true,
          updatedAt: true,
        },
      }),
      prisma.emailOutboxJob.findFirst({
        where: { status: { in: ['delivered', 'provider_accepted'] } },
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          eventId: true,
          to: true,
          status: true,
          provider: true,
          providerMessageId: true,
          sentAt: true,
          deliveredAt: true,
        },
      }),
      prisma.emailOutboxJob.findMany({
        orderBy: { createdAt: 'desc' },
        take: 500,
        select: { eventId: true, status: true },
      }),
    ]);

    const counts: Record<string, number> = {
      queued: 0,
      processing: 0,
      provider_accepted: 0,
      delivered: 0,
      bounced: 0,
      failed: 0,
      dead_letter: 0,
    };
    for (const row of grouped) {
      counts[row.status] = row._count.id;
    }

    const workflows: Record<string, { total: number; acceptedOrDelivered: number; failed: number; queued: number }> = {
      welcome: { total: 0, acceptedOrDelivered: 0, failed: 0, queued: 0 },
      login_security: { total: 0, acceptedOrDelivered: 0, failed: 0, queued: 0 },
      resume: { total: 0, acceptedOrDelivered: 0, failed: 0, queued: 0 },
      secondary_admin: { total: 0, acceptedOrDelivered: 0, failed: 0, queued: 0 },
      forgot_password: { total: 0, acceptedOrDelivered: 0, failed: 0, queued: 0 },
      support: { total: 0, acceptedOrDelivered: 0, failed: 0, queued: 0 },
    };

    for (const item of allRecentForWorkflows) {
      const eid = item.eventId || '';
      const bucketKey = eid.startsWith('auth_welcome_')
        ? 'welcome'
        : eid.startsWith('admin_login_otp_') || eid.startsWith('oauth_2fa_') || eid.startsWith('login_')
          ? 'login_security'
          : eid.startsWith('resume_')
            ? 'resume'
            : eid.startsWith('admin_invite_') || eid.startsWith('admin_created_') || eid.startsWith('admin_otp_') || eid.startsWith('admin_pw_reset_')
              ? 'secondary_admin'
              : eid.startsWith('pwd_reset_')
                ? 'forgot_password'
                : eid.startsWith('support_')
                  ? 'support'
                  : null;
      if (!bucketKey) continue;
      const b = workflows[bucketKey];
      b.total += 1;
      if (item.status === 'delivered' || item.status === 'provider_accepted') b.acceptedOrDelivered += 1;
      else if (item.status === 'failed' || item.status === 'dead_letter' || item.status === 'bounced') b.failed += 1;
      else b.queued += 1;
    }

    return {
      workerRunning: Boolean(workerTimer),
      counts,
      workflows,
      lastSuccessfulDelivery: lastSuccess,
      recentFailures,
      recentEvents,
    };
  }
}
