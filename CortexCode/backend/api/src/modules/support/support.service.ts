import crypto from 'crypto';
import path from 'path';
import prisma from '../../config/prisma';
import { emitRealtimeEvent } from '../realtime/socket.service';
import { NotificationService } from '../notifications/services/notification.service';
import { EmailOutboxService } from '../notifications/services/emailOutbox.service';
import { buildSupportTicketEmail } from '../notifications/services/emailTemplates';
import {
  buildSignedAttachmentUrl,
  savePrivateSupportFile,
  validateSupportFiles,
} from './supportAttachment.service';
import type { AdminAuthContext } from '../admin/services/adminHierarchy';

export const SUPPORT_CATEGORIES = [
  'account_login',
  'technical_error',
  'billing',
  'ai_features',
  'coding_assessment',
  'bug',
  'feature_request',
  'other',
  // Legacy aliases kept for backward compatibility
  'error',
  'account',
] as const;

export const SUPPORT_CATEGORY_LABELS: Record<string, string> = {
  account_login: 'Account / Login Issues',
  technical_error: 'Technical Errors',
  billing: 'Billing & Payments',
  ai_features: 'AI Features',
  coding_assessment: 'Coding / Assessment Issues',
  bug: 'Bug Reports',
  feature_request: 'Feature Requests',
  other: 'Other',
  error: 'Technical Errors',
  account: 'Account / Login Issues',
};

export const SUPPORT_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export const SUPPORT_STATUSES = ['open', 'in_progress', 'pending', 'waiting_for_user', 'resolved', 'reopened'] as const;

async function dispatchSupportUserNotification(params: {
  ticketId: string;
  ticketCode: string;
  userId: string;
  eventId: string;
  title: string;
  content: string;
  link: string;
  metadata?: Record<string, unknown>;
  email: NonNullable<Parameters<typeof NotificationService.notify>[0]['email']>;
}) {
  await prisma.supportTicket
    .update({
      where: { id: params.ticketId },
      data: { emailDeliveryStatus: 'queued', lastEmailError: null },
    })
    .catch(() => {});

  try {
    const notifyRes = await NotificationService.notify({
      userId: params.userId,
      eventId: params.eventId,
      type: 'system',
      category: 'system',
      critical: true,
      channels: { inApp: true, email: true, push: true },
      title: params.title,
      content: params.content,
      link: params.link,
      metadata: params.metadata,
      email: params.email,
    });

    if (!notifyRes) {
      await prisma.supportTicket
        .update({
          where: { id: params.ticketId },
          data: {
            emailDeliveryStatus: 'failed',
            lastEmailError: 'Ticket owner account not found or deleted.',
          },
        })
        .catch(() => {});
      return;
    }

    if (notifyRes.deduplicated) {
      const existingOutbox = await prisma.emailOutboxJob
        .findUnique({
          where: { eventId: params.eventId },
          select: { status: true, lastError: true },
        })
        .catch(() => null);
      if (existingOutbox) {
        await EmailOutboxService.reconcileSupportTicketStatus(
          params.ticketId,
          existingOutbox.status,
          existingOutbox.lastError
        );
      }
      return;
    }

    const deliveryPromise = notifyRes.emailDeliveryPromise;
    if (!deliveryPromise) {
      return;
    }

    void deliveryPromise
      .then(async (emailRes) => {
        if (!emailRes || emailRes.skippedDuplicate) return;
        if (emailRes.success) {
          await prisma.supportTicket
            .update({
              where: { id: params.ticketId },
              data: { emailDeliveryStatus: 'provider_accepted', lastEmailSentAt: new Date(), lastEmailError: null },
            })
            .catch(() => {});
        } else {
          const errText = String(emailRes.error || 'Email delivery failed').slice(0, 300);
          console.error(
            `[SupportEmail] Delivery failed for ticket ${params.ticketCode} (${params.ticketId}) via ${emailRes.provider}: ${errText}`
          );
          await prisma.supportTicket
            .update({
              where: { id: params.ticketId },
              data: { emailDeliveryStatus: 'failed', lastEmailError: errText },
            })
            .catch(() => {});
        }
        emitRealtimeEvent({
          eventId: `${params.eventId}_email_status`,
          type: 'support_ticket',
          action: 'email_delivery_updated',
          entityType: 'support_ticket',
          entityId: params.ticketId,
          userId: params.userId,
          title: `Support Email ${emailRes.success ? 'Accepted by Provider' : 'Failed'}`,
          summary: emailRes.success
            ? `Provider accepted email for ${params.ticketCode}`
            : `Email delivery failed for ${params.ticketCode}`,
          data: {
            ticketId: params.ticketId,
            ticketCode: params.ticketCode,
            emailDeliveryStatus: emailRes.success ? 'provider_accepted' : 'failed',
          },
        });
      })
      .catch((emailErr: any) => {
        const errText = String(emailErr?.message || 'Notification dispatch failed').slice(0, 300);
        console.error(`[SupportEmail] Unexpected error for ticket ${params.ticketCode}:`, errText);
        return prisma.supportTicket
          .update({
            where: { id: params.ticketId },
            data: { emailDeliveryStatus: 'failed', lastEmailError: errText },
          })
          .catch(() => {});
      });
  } catch (err: any) {
    const errText = String(err?.message || 'Notification dispatch failed').slice(0, 300);
    console.error(`[SupportEmail] Failed to enqueue notification for ticket ${params.ticketCode}:`, errText);
    await prisma.supportTicket
      .update({
        where: { id: params.ticketId },
        data: { emailDeliveryStatus: 'failed', lastEmailError: errText },
      })
      .catch(() => {});
  }
}

export const DEFAULT_RESOLUTION_DAYS = 3;
export const ETA_DISCLAIMER =
  'Estimated resolution target: 3 calendar days from submission (not a guaranteed deadline). We will notify you if this target changes.';

export function computeDefaultResolutionEta(createdAt: Date = new Date()): Date {
  return new Date(createdAt.getTime() + DEFAULT_RESOLUTION_DAYS * 24 * 60 * 60 * 1000);
}

export function normalizeTimezone(rawTz?: string | null): string {
  const candidate = (rawTz || '').trim();
  if (!candidate) return 'UTC';
  try {
    Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return 'UTC';
  }
}

export function formatDateTimeInTimezone(date: Date, rawTz?: string | null): string {
  const timeZone = normalizeTimezone(rawTz);
  try {
    return new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
      timeZone,
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];
export type SupportPriority = (typeof SUPPORT_PRIORITIES)[number];
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

const MAIN_ADMIN_EMAIL = 'yashashyashash1@gmail.com';

function sanitizeText(value: string, maxLen = 4000): string {
  return value.replace(/\u0000/g, '').trim().slice(0, maxLen);
}

function generateTicketCode(): string {
  const num = crypto.randomInt(100000, 999999);
  return `CC-SUP-${num}`;
}

async function getNotifiableAdminUsers(): Promise<Array<{ id: string; name: string; email: string }>> {
  const admins = await prisma.user.findMany({
    where: {
      emailVerified: true,
      accountStatus: 'active',
      OR: [
        { email: { equals: MAIN_ADMIN_EMAIL, mode: 'insensitive' } },
        {
          role: { in: ['SUPER_ADMIN', 'ADMIN'] },
          adminRole: { is: { status: 'active' } },
        },
      ],
    },
    select: { id: true, name: true, email: true },
  });
  return admins;
}

function attachSignedUrlsToMessages<
  T extends {
    attachments: Array<{
      id: string;
      fileName: string;
      originalFileName?: string | null;
      mimeType: string;
      sizeBytes: number;
      createdAt: Date;
      storagePath?: string;
    }>;
  },
>(messages: T[], viewerUserId: string) {
  return messages.map((m) => ({
    ...m,
    attachments: m.attachments.map((att) => {
      const signed = buildSignedAttachmentUrl(att.id, viewerUserId);
      return {
        id: att.id,
        fileName: att.originalFileName || att.fileName,
        mimeType: att.mimeType,
        sizeBytes: att.sizeBytes,
        createdAt: att.createdAt,
        previewUrl: signed.previewUrl,
        downloadUrl: signed.downloadUrl,
        expiresAt: signed.expiresAt,
      };
    }),
  }));
}

async function createSupportAttachmentWithFallback(params: {
  ticketId: string;
  messageId: string;
  uploaderId: string;
  file: Express.Multer.File;
  saved: Awaited<ReturnType<typeof savePrivateSupportFile>>;
}) {
  const { ticketId, messageId, uploaderId, file, saved } = params;
  const baseData = {
    ticketId,
    messageId,
    uploaderId,
    fileName: saved.safeFileName,
    mimeType: file.mimetype || 'application/octet-stream',
    sizeBytes: file.size,
    storagePath: saved.storagePath,
    sha256: saved.sha256,
  };
  const selectFields = {
    id: true,
    fileName: true,
    mimeType: true,
    sizeBytes: true,
    createdAt: true,
  };
  try {
    return await prisma.supportTicketAttachment.create({
      data: {
        ...baseData,
        originalFileName: saved.originalFileName,
        fileData: saved.fileData,
      },
      select: selectFields,
    });
  } catch (err: any) {
    if (err?.code !== 'P2022') throw err;
    const diskRel = saved.storagePath.replace(/^db:\/\/support\//, '');
    const diskPath = path.resolve(process.cwd(), 'uploads', 'support', diskRel);
    return await prisma.supportTicketAttachment.create({
      data: {
        ...baseData,
        storagePath: diskPath,
      },
      select: selectFields,
    });
  }
}

export class SupportService {
  static async createTicket(
    userId: string,
    input: {
      subject: string;
      category?: string;
      customReason?: string;
      timezone?: string;
      priority?: string;
      message: string;
    },
    files: Express.Multer.File[] = []
  ) {
    const subject = sanitizeText(input.subject || '', 180);
    const body = sanitizeText(input.message || '', 5000);
    const customReason = input.customReason ? sanitizeText(input.customReason, 180) : null;
    if (subject.length < 3) {
      const err = new Error('Subject must be at least 3 characters.');
      (err as any).status = 400;
      throw err;
    }
    if (body.length < 5) {
      const err = new Error('Please describe your issue (at least 5 characters).');
      (err as any).status = 400;
      throw err;
    }

    const fileCheck = validateSupportFiles(files);
    if (!fileCheck.valid) {
      const err = new Error(fileCheck.reason);
      (err as any).status = 400;
      throw err;
    }

    const category: SupportCategory = SUPPORT_CATEGORIES.includes(input.category as SupportCategory)
      ? (input.category as SupportCategory)
      : 'bug';
    if (category === 'other' && (!customReason || customReason.length < 3)) {
      const err = new Error('Please specify your custom support reason (at least 3 characters).');
      (err as any).status = 400;
      throw err;
    }

    const priority: SupportPriority = SUPPORT_PRIORITIES.includes(input.priority as SupportPriority)
      ? (input.priority as SupportPriority)
      : 'medium';
    const timezone = normalizeTimezone(input.timezone);
    const submittedAt = new Date();
    const expectedResolutionAt = computeDefaultResolutionEta(submittedAt);

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true },
    });
    if (!user) {
      const err = new Error('Authenticated user not found.');
      (err as any).status = 404;
      throw err;
    }

    // Generate unique ticket code
    let ticketCode = generateTicketCode();
    for (let i = 0; i < 5; i++) {
      const exists = await prisma.supportTicket.findUnique({ where: { ticketCode }, select: { id: true } });
      if (!exists) break;
      ticketCode = generateTicketCode();
    }

    // Create ticket, initial message, and initial status history atomically first
    const created = await prisma.$transaction(async (tx) => {
      const ticket = await tx.supportTicket.create({
        data: {
          ticketCode,
          userId,
          subject,
          category,
          customReason,
          priority,
          status: 'open',
          timezone,
          expectedResolutionAt,
          emailDeliveryStatus: 'pending',
          userUnreadCount: 0,
          adminUnreadCount: 1,
          lastMessageAt: submittedAt,
          createdAt: submittedAt,
        },
      });

      const msg = await tx.supportTicketMessage.create({
        data: {
          ticketId: ticket.id,
          senderId: userId,
          senderRole: 'user',
          body,
          isReadByUser: true,
          isReadByAdmin: false,
        },
      });

      await tx.supportTicketStatusHistory.create({
        data: {
          ticketId: ticket.id,
          changedById: userId,
          changedByRole: 'user',
          fromStatus: null,
          toStatus: 'open',
          note: 'Ticket created by user',
        },
      });

      return { ticket, msg };
    });

    // Save private attachments and link to persisted message
    const savedAttachments = [];
    for (const file of files) {
      const saved = await savePrivateSupportFile(created.ticket.id, file);
      const att = await createSupportAttachmentWithFallback({
        ticketId: created.ticket.id,
        messageId: created.msg.id,
        uploaderId: userId,
        file,
        saved,
      });
      savedAttachments.push(att);
    }

    // Post-commit real-time Socket.IO event
    emitRealtimeEvent({
      eventId: `support_created_${created.ticket.id}`,
      type: 'support_ticket',
      action: 'ticket_created',
      entityType: 'support_ticket',
      entityId: created.ticket.id,
      userId,
      title: `New Support Ticket ${created.ticket.ticketCode}`,
      summary: `${user.name} (${category}) — ${subject.slice(0, 90)}`,
      data: {
        ticketId: created.ticket.id,
        ticketCode: created.ticket.ticketCode,
        category,
        priority,
        status: 'open',
        attachmentCount: savedAttachments.length,
      },
    });

    const categoryLabel = SUPPORT_CATEGORY_LABELS[category] || category.replace(/_/g, ' ');
    const submittedAtText = formatDateTimeInTimezone(created.ticket.createdAt, timezone);
    const expectedResolutionText = formatDateTimeInTimezone(expectedResolutionAt, timezone);

    // Post-commit in-app + Resend email notifications (User confirmation + Admin alert)
    void NotificationService.notify({
      userId: user.id,
      eventId: `support_user_created_${created.ticket.id}`,
      type: 'system',
      category: 'system',
      critical: true,
      title: `Support Ticket Received (${created.ticket.ticketCode})`,
      content: `We received your request "${subject}". Estimated resolution target: ${expectedResolutionText}.`,
      link: `/support?ticket=${created.ticket.id}`,
      email: buildSupportTicketEmail({
        recipientName: user.name,
        subject: `[${created.ticket.ticketCode}] Support Request Received — ${subject}`,
        title: 'Support Request Received',
        message: `Thank you for contacting CortexCode Support. Our support team has received your request and logged it under ticket ${created.ticket.ticketCode}.`,
        ticketCode: created.ticket.ticketCode,
        ticketSubject: subject,
        categoryLabel,
        customReason,
        issueDescription: body,
        status: 'open',
        priority,
        submittedAtText,
        expectedResolutionText,
        etaDisclaimer: ETA_DISCLAIMER,
        ctaLabel: 'View Support Ticket',
        ctaPath: `/support?ticket=${created.ticket.id}`,
      }),
    })
      .then((res) => {
        const status = res?.notification?.emailStatus;
        const deliveryStatus =
          status === 'sent' ? 'sent' : status === 'queued' ? 'queued' : 'failed';
        return prisma.supportTicket.update({
          where: { id: created.ticket.id },
          data:
            deliveryStatus === 'failed'
              ? { emailDeliveryStatus: 'failed', lastEmailError: 'Email provider unavailable or delivery failed' }
              : { emailDeliveryStatus: deliveryStatus, lastEmailSentAt: new Date(), lastEmailError: null },
        });
      })
      .catch((err) =>
        prisma.supportTicket
          .update({
            where: { id: created.ticket.id },
            data: {
              emailDeliveryStatus: 'failed',
              lastEmailError: String(err?.message || 'Email dispatch error').slice(0, 240),
            },
          })
          .catch(() => {})
      );

    void getNotifiableAdminUsers()
      .then((admins) =>
        Promise.all(
          admins.map((admin) =>
            NotificationService.notify({
              userId: admin.id,
              eventId: `support_admin_new_${created.ticket.id}_${admin.id}`,
              type: 'system',
              category: 'admin',
              title: `New Ticket ${created.ticket.ticketCode}`,
              content: `${user.name} (${user.email}) reported: ${subject}`,
              link: `/admin?tab=support&ticket=${created.ticket.id}`,
              email: buildSupportTicketEmail({
                recipientName: admin.name,
                subject: `[Admin] New Ticket ${created.ticket.ticketCode}: ${subject}`,
                title: 'New User Support Ticket',
                message: `${user.name} (${user.email}) submitted a new ${priority.toUpperCase()} priority ${category.replace(/_/g, ' ')} ticket: "${body.slice(0, 260)}"`,
                ticketCode: created.ticket.ticketCode,
                ticketSubject: subject,
                status: 'open',
                priority,
                ctaLabel: 'Open in Admin Support',
                ctaPath: `/admin?tab=support&ticket=${created.ticket.id}`,
              }),
            }).catch(() => {})
          )
        )
      )
      .catch(() => {});

    return this.getUserTicketDetail(userId, created.ticket.id);
  }

  static async listUserTickets(
    userId: string,
    params: { status?: string; search?: string } = {}
  ) {
    const where: any = { userId };
    if (params.status && params.status !== 'all') {
      where.status = params.status;
    }
    if (params.search && params.search.trim()) {
      const q = params.search.trim();
      where.OR = [
        { ticketCode: { contains: q, mode: 'insensitive' } },
        { subject: { contains: q, mode: 'insensitive' } },
      ];
    }

    const tickets = await prisma.supportTicket.findMany({
      where,
      orderBy: { lastMessageAt: 'desc' },
      include: {
        _count: { select: { messages: true, attachments: true } },
        assignedAdmin: { select: { id: true, name: true } },
      },
      take: 100,
    });

    const totalUnread = tickets.reduce((acc, t) => acc + (t.userUnreadCount || 0), 0);
    const sanitizedTickets = tickets.map(({ internalNotes: _internalNotes, ...rest }) => rest);
    return { tickets: sanitizedTickets, totalUnread };
  }

  static async getUserTicketDetail(userId: string, ticketId: string) {
    const ticket = await prisma.supportTicket.findFirst({
      where: { id: ticketId, userId },
      include: {
        user: { select: { id: true, name: true, email: true, avatarUrl: true } },
        assignedAdmin: { select: { id: true, name: true, email: true } },
        messages: {
          orderBy: { createdAt: 'asc' },
          include: {
            sender: { select: { id: true, name: true, email: true, avatarUrl: true } },
            attachments: {
              select: {
                id: true,
                fileName: true,
                mimeType: true,
                sizeBytes: true,
                createdAt: true,
              },
            },
          },
        },
        statusHistory: {
          orderBy: { createdAt: 'desc' },
          include: {
            changedBy: { select: { id: true, name: true } },
          },
        },
      },
    });

    if (!ticket) return null;

    if (ticket.userUnreadCount > 0) {
      await prisma.$transaction([
        prisma.supportTicket.update({
          where: { id: ticket.id },
          data: { userUnreadCount: 0 },
        }),
        prisma.supportTicketMessage.updateMany({
          where: { ticketId: ticket.id, isReadByUser: false },
          data: { isReadByUser: true },
        }),
      ]);
      ticket.userUnreadCount = 0;
    }

    const { internalNotes: _internalNotes, ...safeTicket } = ticket;
    return {
      ...safeTicket,
      messages: attachSignedUrlsToMessages(ticket.messages, userId),
    };
  }

  static async addUserMessage(
    userId: string,
    ticketId: string,
    bodyRaw: string,
    files: Express.Multer.File[] = []
  ) {
    const body = sanitizeText(bodyRaw || '', 5000);
    if (!body && files.length === 0) {
      const err = new Error('Please enter a message or attach at least one file.');
      (err as any).status = 400;
      throw err;
    }
    const fileCheck = validateSupportFiles(files);
    if (!fileCheck.valid) {
      const err = new Error(fileCheck.reason);
      (err as any).status = 400;
      throw err;
    }

    const ticket = await prisma.supportTicket.findFirst({
      where: { id: ticketId, userId },
      include: { user: { select: { id: true, name: true, email: true } } },
    });
    if (!ticket) {
      const err = new Error('Support ticket not found or access denied.');
      (err as any).status = 404;
      throw err;
    }
    if (ticket.status === 'resolved') {
      const err = new Error('This ticket has been resolved and is now closed. Please create a new support ticket if you need further assistance.');
      (err as any).status = 409;
      throw err;
    }

    const nextStatus = ticket.status === 'waiting_for_user' ? 'open' : ticket.status;
    const msg = await prisma.$transaction(async (tx) => {
      const lockedCheck = await tx.supportTicket.updateMany({
        where: { id: ticket.id, status: { not: 'resolved' } },
        data: {
          status: nextStatus,
          adminUnreadCount: { increment: 1 },
          lastMessageAt: new Date(),
        },
      });
      if (lockedCheck.count !== 1) {
        const err = new Error('This ticket has been resolved and is now closed.');
        (err as any).status = 409;
        throw err;
      }

      const createdMsg = await tx.supportTicketMessage.create({
        data: {
          ticketId: ticket.id,
          senderId: userId,
          senderRole: 'user',
          body: body || '(Attachment uploaded)',
          isReadByUser: true,
          isReadByAdmin: false,
        },
      });

      if (nextStatus !== ticket.status) {
        await tx.supportTicketStatusHistory.create({
          data: {
            ticketId: ticket.id,
            changedById: userId,
            changedByRole: 'user',
            fromStatus: ticket.status,
            toStatus: nextStatus,
            note: 'User replied to ticket',
          },
        });
      }

      return createdMsg;
    });

    for (const file of files) {
      const saved = await savePrivateSupportFile(ticket.id, file);
      await createSupportAttachmentWithFallback({
        ticketId: ticket.id,
        messageId: msg.id,
        uploaderId: userId,
        file,
        saved,
      });
    }

    emitRealtimeEvent({
      eventId: `support_msg_${msg.id}`,
      type: 'support_ticket',
      action: 'user_message',
      entityType: 'support_ticket',
      entityId: ticket.id,
      userId,
      title: `User Reply on ${ticket.ticketCode}`,
      summary: `${ticket.user?.name || 'User'}: ${(body || 'Sent attachment').slice(0, 100)}`,
      data: {
        ticketId: ticket.id,
        ticketCode: ticket.ticketCode,
        messageId: msg.id,
        senderRole: 'user',
        status: nextStatus,
      },
    });

    void getNotifiableAdminUsers()
      .then((admins) =>
        Promise.all(
          admins.map((admin) =>
            NotificationService.notify({
              userId: admin.id,
              eventId: `support_admin_msg_${msg.id}_${admin.id}`,
              type: 'system',
              category: 'admin',
              title: `Reply on ${ticket.ticketCode}`,
              content: `${ticket.user?.name || 'User'} replied on "${ticket.subject}".`,
              link: `/admin?tab=support&ticket=${ticket.id}`,
              email: buildSupportTicketEmail({
                recipientName: admin.name,
                subject: `[Admin] New Reply on ${ticket.ticketCode} — ${ticket.subject}`,
                title: 'New User Reply',
                message: `${ticket.user?.name || 'User'} (${ticket.user?.email || 'deleted-account'}) sent a new message: "${(body || 'Sent file attachment(s)').slice(0, 260)}"`,
                ticketCode: ticket.ticketCode,
                ticketSubject: ticket.subject,
                status: nextStatus,
                priority: ticket.priority,
                ctaLabel: 'Reply in Admin Support',
                ctaPath: `/admin?tab=support&ticket=${ticket.id}`,
              }),
            }).catch(() => {})
          )
        )
      )
      .catch(() => {});

    return this.getUserTicketDetail(userId, ticket.id);
  }

  static async updateUserTicketStatus(
    userId: string,
    ticketId: string,
    nextStatus: 'resolved' | 'reopened',
    note?: string
  ) {
    const ticket = await prisma.supportTicket.findFirst({
      where: { id: ticketId, userId },
      include: { user: { select: { id: true, name: true, email: true } } },
    });
    if (!ticket) {
      const err = new Error('Support ticket not found or access denied.');
      (err as any).status = 404;
      throw err;
    }
    if (ticket.status === 'resolved') {
      const err = new Error('This ticket has been resolved and is now closed. Resolved tickets cannot be reopened or modified.');
      (err as any).status = 409;
      throw err;
    }
    if (ticket.status === nextStatus) {
      return this.getUserTicketDetail(userId, ticket.id);
    }

    const cleanNote = note ? sanitizeText(note, 300) : undefined;
    const auditLogId = await prisma.$transaction(async (tx) => {
      const updated = await tx.supportTicket.updateMany({
        where: { id: ticket.id, status: { not: 'resolved' } },
        data: {
          status: nextStatus,
          resolvedAt: nextStatus === 'resolved' ? new Date() : null,
          adminUnreadCount: { increment: 1 },
          lastMessageAt: new Date(),
        },
      });
      if (updated.count !== 1) {
        const err = new Error('This ticket has been resolved and is now closed.');
        (err as any).status = 409;
        throw err;
      }
      await tx.supportTicketStatusHistory.create({
        data: {
          ticketId: ticket.id,
          changedById: userId,
          changedByRole: 'user',
          fromStatus: ticket.status,
          toStatus: nextStatus,
          note: cleanNote || (nextStatus === 'resolved' ? 'Marked resolved by user' : 'Reopened by user'),
        },
      });
    });

    emitRealtimeEvent({
      eventId: `support_status_${ticket.id}_${nextStatus}_${Date.now()}`,
      type: 'support_ticket',
      action: nextStatus === 'resolved' ? 'ticket_resolved' : 'ticket_reopened',
      entityType: 'support_ticket',
      entityId: ticket.id,
      userId,
      title: `Ticket ${ticket.ticketCode} ${nextStatus === 'resolved' ? 'Resolved' : 'Reopened'}`,
      summary: `${ticket.user?.name || 'User'} marked "${ticket.subject}" as ${nextStatus}`,
      data: {
        ticketId: ticket.id,
        ticketCode: ticket.ticketCode,
        fromStatus: ticket.status,
        toStatus: nextStatus,
      },
    });

    void getNotifiableAdminUsers()
      .then((admins) =>
        Promise.all(
          admins.map((admin) =>
            NotificationService.notify({
              userId: admin.id,
              eventId: `support_admin_status_${ticket.id}_${nextStatus}_${Date.now()}_${admin.id}`,
              type: 'system',
              category: 'admin',
              title: `Ticket ${ticket.ticketCode} ${nextStatus === 'resolved' ? 'Resolved' : 'Reopened'}`,
              content: `${ticket.user?.name || 'User'} changed ticket status to ${nextStatus}.`,
              link: `/admin?tab=support&ticket=${ticket.id}`,
              email: buildSupportTicketEmail({
                recipientName: admin.name,
                subject: `[Admin] Ticket ${ticket.ticketCode} ${nextStatus.toUpperCase()} — ${ticket.subject}`,
                title: `Ticket ${nextStatus === 'resolved' ? 'Resolved' : 'Reopened'} by User`,
                message: `${ticket.user?.name || 'User'} (${ticket.user?.email || 'deleted-account'}) changed the ticket status from ${ticket.status} to ${nextStatus}.${cleanNote ? ` Note: ${cleanNote}` : ''}`,
                ticketCode: ticket.ticketCode,
                ticketSubject: ticket.subject,
                status: nextStatus,
                priority: ticket.priority,
                ctaLabel: 'Review Ticket',
                ctaPath: `/admin?tab=support&ticket=${ticket.id}`,
              }),
            }).catch(() => {})
          )
        )
      )
      .catch(() => {});

    return this.getUserTicketDetail(userId, ticket.id);
  }

  static async listAdminTickets(params: {
    search?: string;
    status?: string;
    priority?: string;
    category?: string;
    sortBy?: 'lastMessageAt' | 'createdAt' | 'priority' | 'status';
    sortOrder?: 'asc' | 'desc';
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, Number(params.page || 1));
    const limit = Math.min(50, Math.max(1, Number(params.limit || 20)));
    const skip = (page - 1) * limit;

    const where: any = {};
    if (params.status && params.status !== 'all') where.status = params.status;
    if (params.priority && params.priority !== 'all') where.priority = params.priority;
    if (params.category && params.category !== 'all') where.category = params.category;
    if (params.search && params.search.trim()) {
      const q = params.search.trim();
      where.OR = [
        { ticketCode: { contains: q, mode: 'insensitive' } },
        { subject: { contains: q, mode: 'insensitive' } },
        { userId: { contains: q, mode: 'insensitive' } },
        { user: { name: { contains: q, mode: 'insensitive' } } },
        { user: { email: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const orderField =
      params.sortBy && ['lastMessageAt', 'createdAt', 'priority', 'status'].includes(params.sortBy)
        ? params.sortBy
        : 'lastMessageAt';
    const orderDir = params.sortOrder === 'asc' ? 'asc' : 'desc';

    const [total, tickets, statusGroups, unreadAgg, assignableAdmins] = await Promise.all([
      prisma.supportTicket.count({ where }),
      prisma.supportTicket.findMany({
        where,
        orderBy: { [orderField]: orderDir },
        skip,
        take: limit,
        include: {
          user: { select: { id: true, name: true, email: true, avatarUrl: true } },
          assignedAdmin: { select: { id: true, name: true, email: true } },
          _count: { select: { messages: true, attachments: true } },
        },
      }),
      prisma.supportTicket.groupBy({
        by: ['status'],
        _count: { id: true },
      }),
      prisma.supportTicket.aggregate({
        _sum: { adminUnreadCount: true },
      }),
      getNotifiableAdminUsers(),
    ]);

    const statusCounts: Record<string, number> = {
      open: 0,
      in_progress: 0,
      waiting_for_user: 0,
      resolved: 0,
      reopened: 0,
    };
    for (const g of statusGroups) {
      statusCounts[g.status] = g._count.id;
    }

    return {
      tickets,
      total,
      page,
      limit,
      summary: {
        totalTickets: Object.values(statusCounts).reduce((a, b) => a + b, 0),
        openCount: statusCounts.open + statusCounts.reopened,
        inProgressCount: statusCounts.in_progress,
        waitingCount: statusCounts.waiting_for_user,
        resolvedCount: statusCounts.resolved,
        totalUnreadAdmin: unreadAgg._sum.adminUnreadCount || 0,
      },
      assignableAdmins,
    };
  }

  static async getAdminTicketDetail(adminUserId: string, ticketId: string) {
    const ticket = await prisma.supportTicket.findUnique({
      where: { id: ticketId },
      include: {
        user: { select: { id: true, name: true, email: true, avatarUrl: true, createdAt: true } },
        assignedAdmin: { select: { id: true, name: true, email: true } },
        messages: {
          orderBy: { createdAt: 'asc' },
          include: {
            sender: { select: { id: true, name: true, email: true, avatarUrl: true } },
            attachments: {
              select: {
                id: true,
                fileName: true,
                mimeType: true,
                sizeBytes: true,
                createdAt: true,
              },
            },
          },
        },
        statusHistory: {
          orderBy: { createdAt: 'desc' },
          include: {
            changedBy: { select: { id: true, name: true, email: true } },
          },
        },
      },
    });

    if (!ticket) return null;

    if (ticket.adminUnreadCount > 0) {
      await prisma.$transaction([
        prisma.supportTicket.update({
          where: { id: ticket.id },
          data: { adminUnreadCount: 0 },
        }),
        prisma.supportTicketMessage.updateMany({
          where: { ticketId: ticket.id, isReadByAdmin: false },
          data: { isReadByAdmin: true },
        }),
      ]);
      ticket.adminUnreadCount = 0;

      emitRealtimeEvent({
        eventId: `support_admin_read_${ticket.id}_${Date.now()}`,
        type: 'support_ticket',
        action: 'admin_read',
        entityType: 'support_ticket',
        entityId: ticket.id,
        data: { ticketId: ticket.id, ticketCode: ticket.ticketCode },
      });
    }

    return {
      ...ticket,
      messages: attachSignedUrlsToMessages(ticket.messages, adminUserId),
    };
  }

  static async getAdminUnreadCount(): Promise<number> {
    const agg = await prisma.supportTicket.aggregate({
      _sum: { adminUnreadCount: true },
    });
    return Number(agg._sum?.adminUnreadCount || 0);
  }

  static async addAdminReply(
    adminCtx: AdminAuthContext,
    ticketId: string,
    bodyRaw: string,
    files: Express.Multer.File[] = [],
    nextStatusRaw?: string,
    ipAddress?: string
  ) {
    const body = sanitizeText(bodyRaw || '', 5000);
    if (!body && files.length === 0) {
      const err = new Error('Please enter a reply or attach at least one file.');
      (err as any).status = 400;
      throw err;
    }
    const fileCheck = validateSupportFiles(files);
    if (!fileCheck.valid) {
      const err = new Error(fileCheck.reason);
      (err as any).status = 400;
      throw err;
    }

    const ticket = await prisma.supportTicket.findUnique({
      where: { id: ticketId },
      include: { user: { select: { id: true, name: true, email: true } } },
    });
    if (!ticket) {
      const err = new Error('Support ticket not found.');
      (err as any).status = 404;
      throw err;
    }

    if (ticket.status === 'resolved') {
      const err = new Error('This ticket has been resolved and is now closed. Resolved tickets cannot be modified.');
      (err as any).status = 409;
      throw err;
    }

    const nextStatus: SupportStatus =
      nextStatusRaw && SUPPORT_STATUSES.includes(nextStatusRaw as SupportStatus)
        ? (nextStatusRaw as SupportStatus)
        : ticket.status === 'open' || ticket.status === 'reopened'
          ? 'in_progress'
          : (ticket.status as SupportStatus);

    const msg = await prisma.$transaction(async (tx) => {
      const lockedCheck = await tx.supportTicket.updateMany({
        where: { id: ticket.id, status: { not: 'resolved' } },
        data: {
          status: nextStatus,
          assignedAdminId: ticket.assignedAdminId || adminCtx.userId,
          resolvedAt: nextStatus === 'resolved' ? new Date() : ticket.resolvedAt,
          userUnreadCount: { increment: 1 },
          adminUnreadCount: 0,
          lastMessageAt: new Date(),
        },
      });
      if (lockedCheck.count !== 1) {
        const err = new Error('This ticket has been resolved and is now closed.');
        (err as any).status = 409;
        throw err;
      }

      const createdMsg = await tx.supportTicketMessage.create({
        data: {
          ticketId: ticket.id,
          senderId: adminCtx.userId,
          senderRole: 'admin',
          body: body || '(Attachment uploaded)',
          isReadByUser: false,
          isReadByAdmin: true,
        },
      });

      if (nextStatus !== ticket.status) {
        await tx.supportTicketStatusHistory.create({
          data: {
            ticketId: ticket.id,
            changedById: adminCtx.userId,
            changedByRole: 'admin',
            fromStatus: ticket.status,
            toStatus: nextStatus,
            note: 'Status updated alongside admin reply',
          },
        });
      }

      await tx.adminAuditLog.create({
        data: {
          actorId: adminCtx.userId,
          actorEmail: adminCtx.email,
          actorLevel: adminCtx.level,
          action: 'SUPPORT_TICKET_REPLY',
          targetType: 'support_ticket',
          targetId: ticket.id,
          outcome: 'success',
          ipAddress: ipAddress || null,
          metadata: { ticketCode: ticket.ticketCode, nextStatus, attachmentCount: files.length },
        },
      });

      return createdMsg;
    });

    const savedAttachments: Array<{ id: string; fileName: string }> = [];
    for (const file of files) {
      const saved = await savePrivateSupportFile(ticket.id, file);
      const att = await createSupportAttachmentWithFallback({
        ticketId: ticket.id,
        messageId: msg.id,
        uploaderId: adminCtx.userId,
        file,
        saved,
      });
      savedAttachments.push({ id: att.id, fileName: saved.originalFileName || att.fileName });
    }

    emitRealtimeEvent({
      eventId: `support_admin_reply_${msg.id}`,
      type: 'support_ticket',
      action: 'admin_reply',
      entityType: 'support_ticket',
      entityId: ticket.id,
      userId: ticket.userId || undefined,
      title: `Support Reply on ${ticket.ticketCode}`,
      summary: `Admin replied on "${ticket.subject}"`,
      data: {
        ticketId: ticket.id,
        ticketCode: ticket.ticketCode,
        messageId: msg.id,
        senderRole: 'admin',
        status: nextStatus,
      },
    });

    if (ticket.user) {
      const appBaseUrl = (process.env.CLIENT_URL || process.env.FRONTEND_URL || 'https://cortexcode-frontend.vercel.app').replace(/\/+$/, '');
      const attachmentLinks = savedAttachments.map((att) => {
        const signed = buildSignedAttachmentUrl(att.id, ticket.user!.id, 86400);
        return {
          fileName: att.fileName,
          url: `${appBaseUrl}${signed.downloadUrl}`,
        };
      });
      const replyTimestampText = new Date().toLocaleString('en-US', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: ticket.timezone || 'UTC',
      });
      const statusChanged = nextStatus !== ticket.status;
      const statusLabel = nextStatus.replace(/_/g, ' ').toUpperCase();
      const prevStatusLabel = ticket.status.replace(/_/g, ' ').toUpperCase();
      const baseBody = body || 'CortexCode Support attached supporting files for your request.';
      const combinedMessage = statusChanged
        ? `${baseBody}\n\nTicket Status Updated: ${prevStatusLabel} → ${statusLabel}`
        : baseBody;
      const emailTitle = statusChanged
        ? nextStatus === 'resolved'
          ? 'Support Reply & Ticket Resolved'
          : 'New Support Reply & Status Update'
        : 'New Support Reply';
      const emailSubject = statusChanged
        ? `[${ticket.ticketCode}] Reply & Status Updated (${statusLabel}) — ${ticket.subject}`
        : `[${ticket.ticketCode}] New Reply from CortexCode Support — ${ticket.subject}`;

      void dispatchSupportUserNotification({
        ticketId: ticket.id,
        ticketCode: ticket.ticketCode,
        userId: ticket.user.id,
        eventId: `support_user_reply_${msg.id}`,
        title: statusChanged
          ? `Support Reply & Status (${statusLabel}) on ${ticket.ticketCode}`
          : `Support Reply on ${ticket.ticketCode}`,
        content: `CortexCode Support replied: "${(body || 'Sent an attachment').slice(0, 140)}"`,
        link: `/support?ticket=${ticket.id}`,
        metadata: {
          ticketId: ticket.id,
          ticketCode: ticket.ticketCode,
          messageId: msg.id,
          senderRole: 'admin',
          status: nextStatus,
        },
        email: buildSupportTicketEmail({
          recipientName: ticket.user.name,
          subject: emailSubject,
          title: emailTitle,
          message: combinedMessage,
          ticketCode: ticket.ticketCode,
          ticketSubject: ticket.subject,
          status: nextStatus,
          priority: ticket.priority,
          replyTimestampText,
          attachmentLinks,
          ctaLabel: 'View Reply & Respond',
          ctaPath: `/support?ticket=${ticket.id}`,
        }),
      });
    }

    return this.getAdminTicketDetail(adminCtx.userId, ticket.id);
  }

  static async updateAdminTicket(
    adminCtx: AdminAuthContext,
    ticketId: string,
    updates: {
      status?: string;
      priority?: string;
      assignedAdminId?: string | null;
      expectedResolutionAt?: string | null;
      internalNotes?: string | null;
      note?: string;
    },
    ipAddress?: string
  ) {
    const ticket = await prisma.supportTicket.findUnique({
      where: { id: ticketId },
      include: { user: { select: { id: true, name: true, email: true } } },
    });
    if (!ticket) {
      const err = new Error('Support ticket not found.');
      (err as any).status = 404;
      throw err;
    }

    if (ticket.status === 'resolved') {
      const err = new Error('This ticket has been resolved and is now closed. Resolved tickets cannot be modified or reopened.');
      (err as any).status = 409;
      throw err;
    }

    const data: Record<string, any> = {};
    let statusChanged = false;
    let etaChanged = false;
    let nextStatus = ticket.status;
    let nextEta: Date | null = ticket.expectedResolutionAt || null;

    if (updates.status !== undefined) {
      if (!SUPPORT_STATUSES.includes(updates.status as SupportStatus)) {
        const err = new Error('Invalid support ticket status.');
        (err as any).status = 400;
        throw err;
      }
      if (updates.status !== ticket.status) {
        statusChanged = true;
        nextStatus = updates.status;
        data.status = nextStatus;
        data.resolvedAt = nextStatus === 'resolved' ? new Date() : null;
        data.userUnreadCount = { increment: 1 };
      }
    }

    if (updates.priority !== undefined) {
      if (!SUPPORT_PRIORITIES.includes(updates.priority as SupportPriority)) {
        const err = new Error('Invalid support ticket priority.');
        (err as any).status = 400;
        throw err;
      }
      data.priority = updates.priority;
    }

    if (updates.assignedAdminId !== undefined) {
      data.assignedAdminId = updates.assignedAdminId || null;
    }

    if (updates.internalNotes !== undefined) {
      data.internalNotes = updates.internalNotes
        ? sanitizeText(updates.internalNotes, 4000)
        : null;
    }

    if (updates.expectedResolutionAt !== undefined) {
      if (updates.expectedResolutionAt === null || updates.expectedResolutionAt === '') {
        if (ticket.expectedResolutionAt !== null) {
          etaChanged = true;
          nextEta = null;
          data.expectedResolutionAt = null;
        }
      } else {
        const parsedEta = new Date(updates.expectedResolutionAt);
        if (Number.isNaN(parsedEta.getTime())) {
          const err = new Error('Invalid expected resolution date.');
          (err as any).status = 400;
          throw err;
        }
        if (!ticket.expectedResolutionAt || Math.abs(parsedEta.getTime() - ticket.expectedResolutionAt.getTime()) >= 60_000) {
          etaChanged = true;
          nextEta = parsedEta;
          data.expectedResolutionAt = parsedEta;
          data.userUnreadCount = { increment: 1 };
        }
      }
    }

    if (Object.keys(data).length === 0) {
      return this.getAdminTicketDetail(adminCtx.userId, ticket.id);
    }

    data.lastMessageAt = new Date();
    const cleanNote = updates.note ? sanitizeText(updates.note, 300) : undefined;
    const tz = normalizeTimezone(ticket.timezone);
    const previousEtaText = ticket.expectedResolutionAt
      ? formatDateTimeInTimezone(ticket.expectedResolutionAt, tz)
      : undefined;
    const nextEtaText = nextEta ? formatDateTimeInTimezone(nextEta, tz) : 'To be confirmed';

    const auditLogId = await prisma.$transaction(async (tx) => {
      const updated = await tx.supportTicket.updateMany({
        where: { id: ticket.id, status: { not: 'resolved' } },
        data,
      });
      if (updated.count !== 1) {
        const err = new Error('This ticket has been resolved and is now closed.');
        (err as any).status = 409;
        throw err;
      }

      if (statusChanged || etaChanged) {
        const historyNote = statusChanged
          ? cleanNote || `Status changed to ${nextStatus.replace(/_/g, ' ')} by admin`
          : cleanNote || `Estimated resolution target updated to ${nextEtaText}`;
        await tx.supportTicketStatusHistory.create({
          data: {
            ticketId: ticket.id,
            changedById: adminCtx.userId,
            changedByRole: 'admin',
            fromStatus: ticket.status,
            toStatus: nextStatus,
            note: historyNote,
          },
        });
      }

      const auditLog = await tx.adminAuditLog.create({
        data: {
          actorId: adminCtx.userId,
          actorEmail: adminCtx.email,
          actorLevel: adminCtx.level,
          action: 'SUPPORT_TICKET_UPDATED',
          targetType: 'support_ticket',
          targetId: ticket.id,
          outcome: 'success',
          ipAddress: ipAddress || null,
          metadata: {
            ticketCode: ticket.ticketCode,
            fromStatus: ticket.status,
            toStatus: nextStatus,
            priority: updates.priority || ticket.priority,
            assignedAdminId: updates.assignedAdminId !== undefined ? updates.assignedAdminId : ticket.assignedAdminId,
            etaChanged,
            expectedResolutionAt: nextEta ? nextEta.toISOString() : null,
          },
        },
      });
      return auditLog.id;
    });

    emitRealtimeEvent({
      eventId: `support_update_${ticket.id}_${Date.now()}`,
      type: 'support_ticket',
      action: statusChanged ? 'status_changed' : etaChanged ? 'eta_updated' : 'ticket_updated',
      entityType: 'support_ticket',
      entityId: ticket.id,
      userId: ticket.userId || undefined,
      title: `Ticket ${ticket.ticketCode} Updated`,
      summary: statusChanged
        ? `Status changed from ${ticket.status} to ${nextStatus}`
        : etaChanged
        ? `Estimated resolution updated to ${nextEtaText}`
        : `Ticket details updated`,
      data: {
        ticketId: ticket.id,
        ticketCode: ticket.ticketCode,
        status: nextStatus,
        priority: updates.priority || ticket.priority,
        expectedResolutionAt: nextEta ? nextEta.toISOString() : null,
      },
    });

    const categoryLabel = SUPPORT_CATEGORY_LABELS[ticket.category] || ticket.category.replace(/_/g, ' ');

    if ((statusChanged || etaChanged) && ticket.user) {
      const isResolved = statusChanged && nextStatus === 'resolved';
      const emailTitle = isResolved
        ? 'Support Ticket Resolved'
        : etaChanged && !statusChanged
        ? 'Support Ticket Resolution Target Updated'
        : 'Support Ticket Status Updated';
      const emailSubject = isResolved
        ? `[${ticket.ticketCode}] Ticket Resolved — ${ticket.subject}`
        : etaChanged && !statusChanged
        ? `[${ticket.ticketCode}] Estimated Resolution Updated — ${ticket.subject}`
        : `[${ticket.ticketCode}] Status Updated to ${nextStatus.replace(/_/g, ' ').toUpperCase()}`;
      const emailMsg = isResolved
        ? `Your support ticket "${ticket.subject}" has been marked as resolved.${cleanNote ? ` Note: ${cleanNote}` : ''}`
        : etaChanged && !statusChanged
        ? `Our support team has updated the estimated resolution target for your ticket "${ticket.subject}" to ${nextEtaText}.${cleanNote ? ` Note: ${cleanNote}` : ''}`
        : `The status of your support ticket "${ticket.subject}" has been updated from ${ticket.status.replace(/_/g, ' ')} to ${nextStatus.replace(/_/g, ' ')}.${cleanNote ? ` Note: ${cleanNote}` : ''}`;
      const updateTimestampText = formatDateTimeInTimezone(new Date(), tz);

      void dispatchSupportUserNotification({
        ticketId: ticket.id,
        ticketCode: ticket.ticketCode,
        userId: ticket.user.id,
        eventId: `support_user_update_${auditLogId}`,
        title: `Ticket ${ticket.ticketCode} ${isResolved ? 'Resolved' : etaChanged && !statusChanged ? 'ETA Updated' : 'Status Updated'}`,
        content: emailMsg,
        link: `/support?ticket=${ticket.id}`,
        metadata: {
          ticketId: ticket.id,
          ticketCode: ticket.ticketCode,
          status: nextStatus,
          etaChanged,
        },
        email: buildSupportTicketEmail({
          recipientName: ticket.user.name,
          subject: emailSubject,
          title: emailTitle,
          message: emailMsg,
          ticketCode: ticket.ticketCode,
          ticketSubject: ticket.subject,
          categoryLabel,
          customReason: ticket.customReason,
          status: nextStatus,
          priority: updates.priority || ticket.priority,
          replyTimestampText: updateTimestampText,
          previousEtaText: etaChanged ? previousEtaText : undefined,
          expectedResolutionText: nextEta ? nextEtaText : undefined,
          etaDisclaimer: !isResolved && nextEta ? 'Note: This is an estimated resolution target, not a guaranteed deadline.' : undefined,
          ctaLabel: 'Open Support Ticket',
          ctaPath: `/support?ticket=${ticket.id}`,
        }),
      });
    }

    return this.getAdminTicketDetail(adminCtx.userId, ticket.id);
  }

  static async submitFeedback(
    userId: string,
    input: {
      category?: string;
      rating?: number | null;
      content: string;
      ticketId?: string | null;
    }
  ) {
    const content = sanitizeText(input.content || '', 4000);
    if (!content) {
      const err = new Error('Please enter your feedback before submitting.');
      (err as any).status = 400;
      throw err;
    }

    const allowedCategories = new Set([
      'support_experience',
      'bug_report',
      'feature_request',
      'ui_ux',
      'general',
    ]);
    const category = input.category && allowedCategories.has(input.category) ? input.category : 'general';
    const rating =
      typeof input.rating === 'number' && Number.isInteger(input.rating) && input.rating >= 1 && input.rating <= 5
        ? input.rating
        : null;

    let linkedTicketId: string | null = null;
    if (input.ticketId) {
      const owned = await prisma.supportTicket.findFirst({
        where: { id: input.ticketId, userId },
        select: { id: true },
      });
      if (!owned) {
        const err = new Error('Associated support ticket not found.');
        (err as any).status = 404;
        throw err;
      }
      linkedTicketId = owned.id;
    }

    const created = await prisma.supportFeedback.create({
      data: {
        userId,
        ticketId: linkedTicketId,
        category,
        rating,
        content,
        status: 'new',
      },
      include: {
        user: { select: { id: true, name: true, email: true } },
        ticket: { select: { id: true, ticketCode: true, subject: true } },
      },
    });

    emitRealtimeEvent({
      eventId: `support_feedback_${created.id}`,
      type: 'support_ticket',
      action: 'feedback_submitted',
      entityType: 'support_feedback',
      entityId: created.id,
      userId,
      title: 'New User Feedback Submitted',
      summary: `${created.user?.name || 'User'} submitted ${category.replace(/_/g, ' ')} feedback`,
      data: { feedbackId: created.id, category },
    });

    return created;
  }

  static async listAdminFeedback(params: {
    status?: string;
    category?: string;
    search?: string;
    sortOrder?: 'asc' | 'desc';
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, Number(params.page || 1));
    const limit = Math.min(50, Math.max(1, Number(params.limit || 25)));
    const skip = (page - 1) * limit;
    const orderDir = params.sortOrder === 'asc' ? 'asc' : 'desc';

    const where: any = {};
    if (params.status && params.status !== 'all') where.status = params.status;
    if (params.category && params.category !== 'all') where.category = params.category;
    const q = (params.search || '').trim();
    if (q) {
      where.OR = [
        { content: { contains: q, mode: 'insensitive' } },
        { category: { contains: q, mode: 'insensitive' } },
        { user: { name: { contains: q, mode: 'insensitive' } } },
        { user: { email: { contains: q, mode: 'insensitive' } } },
        { ticket: { ticketCode: { contains: q, mode: 'insensitive' } } },
      ];
    }

    try {
      const [total, items, statusGroups] = await Promise.all([
        prisma.supportFeedback.count({ where }),
        prisma.supportFeedback.findMany({
          where,
          orderBy: { createdAt: orderDir },
          skip,
          take: limit,
          include: {
            user: { select: { id: true, name: true, email: true } },
            ticket: { select: { id: true, ticketCode: true, subject: true } },
          },
        }),
        prisma.supportFeedback.groupBy({
          by: ['status'],
          _count: { id: true },
        }),
      ]);

      const counts: Record<string, number> = { new: 0, reviewed: 0, resolved: 0 };
      for (const g of statusGroups) {
        counts[g.status] = g._count.id;
      }

      return {
        summary: {
          total: counts.new + counts.reviewed + counts.resolved,
          newCount: counts.new,
          reviewedCount: counts.reviewed,
          resolvedCount: counts.resolved,
        },
        items,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      };
    } catch (err: any) {
      if (err?.code === 'P2021' || err?.code === 'P2022') {
        return {
          summary: { total: 0, newCount: 0, reviewedCount: 0, resolvedCount: 0 },
          items: [],
          pagination: { page: 1, limit, total: 0, totalPages: 1 },
        };
      }
      throw err;
    }
  }

  static async updateAdminFeedback(
    adminCtx: AdminAuthContext,
    feedbackId: string,
    updates: { status?: string; adminNotes?: string | null },
    ipAddress?: string
  ) {
    const allowedStatuses = new Set(['new', 'reviewed', 'resolved']);
    const data: Record<string, any> = {};
    if (updates.status && allowedStatuses.has(updates.status)) {
      data.status = updates.status;
    }
    if (updates.adminNotes !== undefined) {
      data.adminNotes = updates.adminNotes === null ? null : sanitizeText(updates.adminNotes, 2000);
    }
    if (Object.keys(data).length === 0) {
      const err = new Error('No valid feedback updates provided.');
      (err as any).status = 400;
      throw err;
    }

    const updated = await prisma.supportFeedback.update({
      where: { id: feedbackId },
      data,
      include: {
        user: { select: { id: true, name: true, email: true } },
        ticket: { select: { id: true, ticketCode: true, subject: true } },
      },
    });

    await prisma.adminAuditLog.create({
      data: {
        actorId: adminCtx.userId,
        actorEmail: adminCtx.email,
        actorLevel: adminCtx.level,
        action: 'SUPPORT_FEEDBACK_UPDATE',
        targetType: 'support_feedback',
        targetId: feedbackId,
        outcome: 'success',
        ipAddress: ipAddress || null,
        metadata: { status: updated.status },
      },
    });

    return updated;
  }
}
