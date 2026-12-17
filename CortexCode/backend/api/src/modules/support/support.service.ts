import crypto from 'crypto';
import prisma from '../../config/prisma';
import { emitRealtimeEvent } from '../realtime/socket.service';
import { NotificationService } from '../notifications/services/notification.service';
import { buildSupportTicketEmail } from '../notifications/services/emailTemplates';
import {
  buildSignedAttachmentUrl,
  savePrivateSupportFile,
  validateSupportFiles,
} from './supportAttachment.service';
import type { AdminAuthContext } from '../admin/services/adminHierarchy';

export const SUPPORT_CATEGORIES = ['bug', 'error', 'feature_request', 'account', 'billing', 'other'] as const;
export const SUPPORT_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export const SUPPORT_STATUSES = ['open', 'in_progress', 'waiting_for_user', 'resolved', 'reopened'] as const;

export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];
export type SupportPriority = (typeof SUPPORT_PRIORITIES)[number];
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

const MAIN_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'yashashyashash1@gmail.com').trim().toLowerCase();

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
      OR: [
        { email: { equals: MAIN_ADMIN_EMAIL, mode: 'insensitive' } },
        { role: { in: ['admin', 'ADMIN'] } },
        { adminRole: { is: { status: 'active' } } },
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
        fileName: att.fileName,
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

export class SupportService {
  static async createTicket(
    userId: string,
    input: {
      subject: string;
      category?: string;
      priority?: string;
      message: string;
    },
    files: Express.Multer.File[] = []
  ) {
    const subject = sanitizeText(input.subject || '', 180);
    const body = sanitizeText(input.message || '', 5000);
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
    const priority: SupportPriority = SUPPORT_PRIORITIES.includes(input.priority as SupportPriority)
      ? (input.priority as SupportPriority)
      : 'medium';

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
          priority,
          status: 'open',
          userUnreadCount: 0,
          adminUnreadCount: 1,
          lastMessageAt: new Date(),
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
      const att = await prisma.supportTicketAttachment.create({
        data: {
          ticketId: created.ticket.id,
          messageId: created.msg.id,
          uploaderId: userId,
          fileName: saved.safeFileName,
          mimeType: file.mimetype || 'application/octet-stream',
          sizeBytes: file.size,
          storagePath: saved.storagePath,
          sha256: saved.sha256,
        },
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

    // Post-commit in-app + Resend email notifications (User confirmation + Admin alert)
    void NotificationService.notify({
      userId: user.id,
      eventId: `support_user_created_${created.ticket.id}`,
      type: 'system',
      category: 'system',
      title: `Support Ticket Received (${created.ticket.ticketCode})`,
      content: `We received your request "${subject}". Our support team will reply shortly.`,
      link: `/support?ticket=${created.ticket.id}`,
      email: buildSupportTicketEmail({
        recipientName: user.name,
        subject: `[${created.ticket.ticketCode}] Support Request Received — ${subject}`,
        title: 'Support Request Received',
        message: `Thank you for contacting CortexCode Support. Your ticket has been logged and our team has been notified.`,
        ticketCode: created.ticket.ticketCode,
        ticketSubject: subject,
        status: 'open',
        priority,
        ctaLabel: 'View Support Ticket',
        ctaPath: `/support?ticket=${created.ticket.id}`,
      }),
    }).catch(() => {});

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
    return { tickets, totalUnread };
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

    return {
      ...ticket,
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

    const nextStatus = ticket.status === 'waiting_for_user' ? 'open' : ticket.status;
    const msg = await prisma.$transaction(async (tx) => {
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

      await tx.supportTicket.update({
        where: { id: ticket.id },
        data: {
          status: nextStatus,
          adminUnreadCount: { increment: 1 },
          lastMessageAt: new Date(),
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
      await prisma.supportTicketAttachment.create({
        data: {
          ticketId: ticket.id,
          messageId: msg.id,
          uploaderId: userId,
          fileName: saved.safeFileName,
          mimeType: file.mimetype || 'application/octet-stream',
          sizeBytes: file.size,
          storagePath: saved.storagePath,
          sha256: saved.sha256,
        },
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
      summary: `${ticket.user.name}: ${(body || 'Sent attachment').slice(0, 100)}`,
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
              content: `${ticket.user.name} replied on "${ticket.subject}".`,
              link: `/admin?tab=support&ticket=${ticket.id}`,
              email: buildSupportTicketEmail({
                recipientName: admin.name,
                subject: `[Admin] New Reply on ${ticket.ticketCode} — ${ticket.subject}`,
                title: 'New User Reply',
                message: `${ticket.user.name} (${ticket.user.email}) sent a new message: "${(body || 'Sent file attachment(s)').slice(0, 260)}"`,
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
    if (ticket.status === nextStatus) {
      return this.getUserTicketDetail(userId, ticket.id);
    }

    const cleanNote = note ? sanitizeText(note, 300) : undefined;
    await prisma.$transaction([
      prisma.supportTicket.update({
        where: { id: ticket.id },
        data: {
          status: nextStatus,
          resolvedAt: nextStatus === 'resolved' ? new Date() : null,
          adminUnreadCount: { increment: 1 },
          lastMessageAt: new Date(),
        },
      }),
      prisma.supportTicketStatusHistory.create({
        data: {
          ticketId: ticket.id,
          changedById: userId,
          changedByRole: 'user',
          fromStatus: ticket.status,
          toStatus: nextStatus,
          note: cleanNote || (nextStatus === 'resolved' ? 'Marked resolved by user' : 'Reopened by user'),
        },
      }),
    ]);

    emitRealtimeEvent({
      eventId: `support_status_${ticket.id}_${nextStatus}_${Date.now()}`,
      type: 'support_ticket',
      action: nextStatus === 'resolved' ? 'ticket_resolved' : 'ticket_reopened',
      entityType: 'support_ticket',
      entityId: ticket.id,
      userId,
      title: `Ticket ${ticket.ticketCode} ${nextStatus === 'resolved' ? 'Resolved' : 'Reopened'}`,
      summary: `${ticket.user.name} marked "${ticket.subject}" as ${nextStatus}`,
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
              content: `${ticket.user.name} changed ticket status to ${nextStatus}.`,
              link: `/admin?tab=support&ticket=${ticket.id}`,
              email: buildSupportTicketEmail({
                recipientName: admin.name,
                subject: `[Admin] Ticket ${ticket.ticketCode} ${nextStatus.toUpperCase()} — ${ticket.subject}`,
                title: `Ticket ${nextStatus === 'resolved' ? 'Resolved' : 'Reopened'} by User`,
                message: `${ticket.user.name} (${ticket.user.email}) changed the ticket status from ${ticket.status} to ${nextStatus}.${cleanNote ? ` Note: ${cleanNote}` : ''}`,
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
    }

    return {
      ...ticket,
      messages: attachSignedUrlsToMessages(ticket.messages, adminUserId),
    };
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

    const nextStatus: SupportStatus =
      nextStatusRaw && SUPPORT_STATUSES.includes(nextStatusRaw as SupportStatus)
        ? (nextStatusRaw as SupportStatus)
        : ticket.status === 'open' || ticket.status === 'reopened'
          ? 'in_progress'
          : (ticket.status as SupportStatus);

    const msg = await prisma.$transaction(async (tx) => {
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

      await tx.supportTicket.update({
        where: { id: ticket.id },
        data: {
          status: nextStatus,
          assignedAdminId: ticket.assignedAdminId || adminCtx.userId,
          resolvedAt: nextStatus === 'resolved' ? new Date() : ticket.resolvedAt,
          userUnreadCount: { increment: 1 },
          adminUnreadCount: 0,
          lastMessageAt: new Date(),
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

    for (const file of files) {
      const saved = await savePrivateSupportFile(ticket.id, file);
      await prisma.supportTicketAttachment.create({
        data: {
          ticketId: ticket.id,
          messageId: msg.id,
          uploaderId: adminCtx.userId,
          fileName: saved.safeFileName,
          mimeType: file.mimetype || 'application/octet-stream',
          sizeBytes: file.size,
          storagePath: saved.storagePath,
          sha256: saved.sha256,
        },
      });
    }

    emitRealtimeEvent({
      eventId: `support_admin_reply_${msg.id}`,
      type: 'support_ticket',
      action: 'admin_reply',
      entityType: 'support_ticket',
      entityId: ticket.id,
      userId: ticket.userId,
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

    void NotificationService.notify({
      userId: ticket.user.id,
      eventId: `support_user_reply_${msg.id}`,
      type: 'system',
      category: 'system',
      title: `Support Reply on ${ticket.ticketCode}`,
      content: `CortexCode Support replied: "${(body || 'Sent an attachment').slice(0, 140)}"`,
      link: `/support?ticket=${ticket.id}`,
      email: buildSupportTicketEmail({
        recipientName: ticket.user.name,
        subject: `[${ticket.ticketCode}] New Reply from CortexCode Support — ${ticket.subject}`,
        title: 'New Support Reply',
        message: `CortexCode Support replied to your ticket: "${(body || 'Attached supporting files for your request.').slice(0, 320)}"`,
        ticketCode: ticket.ticketCode,
        ticketSubject: ticket.subject,
        status: nextStatus,
        priority: ticket.priority,
        ctaLabel: 'View Reply & Respond',
        ctaPath: `/support?ticket=${ticket.id}`,
      }),
    }).catch(() => {});

    return this.getAdminTicketDetail(adminCtx.userId, ticket.id);
  }

  static async updateAdminTicket(
    adminCtx: AdminAuthContext,
    ticketId: string,
    updates: {
      status?: string;
      priority?: string;
      assignedAdminId?: string | null;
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

    const data: Record<string, any> = {};
    let statusChanged = false;
    let nextStatus = ticket.status;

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

    if (Object.keys(data).length === 0) {
      return this.getAdminTicketDetail(adminCtx.userId, ticket.id);
    }

    data.lastMessageAt = new Date();
    const cleanNote = updates.note ? sanitizeText(updates.note, 300) : undefined;

    await prisma.$transaction(async (tx) => {
      await tx.supportTicket.update({
        where: { id: ticket.id },
        data,
      });

      if (statusChanged) {
        await tx.supportTicketStatusHistory.create({
          data: {
            ticketId: ticket.id,
            changedById: adminCtx.userId,
            changedByRole: 'admin',
            fromStatus: ticket.status,
            toStatus: nextStatus,
            note: cleanNote || `Status changed to ${nextStatus.replace(/_/g, ' ')} by admin`,
          },
        });
      }

      await tx.adminAuditLog.create({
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
          },
        },
      });
    });

    emitRealtimeEvent({
      eventId: `support_update_${ticket.id}_${Date.now()}`,
      type: 'support_ticket',
      action: statusChanged ? 'status_changed' : 'ticket_updated',
      entityType: 'support_ticket',
      entityId: ticket.id,
      userId: ticket.userId,
      title: `Ticket ${ticket.ticketCode} Updated`,
      summary: statusChanged
        ? `Status changed from ${ticket.status} to ${nextStatus}`
        : `Ticket details updated`,
      data: {
        ticketId: ticket.id,
        ticketCode: ticket.ticketCode,
        status: nextStatus,
        priority: updates.priority || ticket.priority,
      },
    });

    if (statusChanged) {
      void NotificationService.notify({
        userId: ticket.user.id,
        eventId: `support_user_status_${ticket.id}_${nextStatus}_${Date.now()}`,
        type: 'system',
        category: 'system',
        title: `Ticket ${ticket.ticketCode} Status Updated`,
        content: `Your ticket "${ticket.subject}" is now ${nextStatus.replace(/_/g, ' ')}.`,
        link: `/support?ticket=${ticket.id}`,
        email: buildSupportTicketEmail({
          recipientName: ticket.user.name,
          subject: `[${ticket.ticketCode}] Status Updated to ${nextStatus.replace(/_/g, ' ').toUpperCase()}`,
          title: 'Support Ticket Status Updated',
          message: `The status of your support ticket "${ticket.subject}" has been updated from ${ticket.status.replace(/_/g, ' ')} to ${nextStatus.replace(/_/g, ' ')}.${cleanNote ? ` Note: ${cleanNote}` : ''}`,
          ticketCode: ticket.ticketCode,
          ticketSubject: ticket.subject,
          status: nextStatus,
          priority: updates.priority || ticket.priority,
          ctaLabel: 'Open Support Ticket',
          ctaPath: `/support?ticket=${ticket.id}`,
        }),
      }).catch(() => {});
    }

    return this.getAdminTicketDetail(adminCtx.userId, ticket.id);
  }
}
