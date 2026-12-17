import crypto from 'crypto';
import type { Prisma } from '@prisma/client';
import prisma from '../../../config/prisma';
import { EmailDispatcherService, getEmailProviderConfig } from './emailDispatcher.service';
import { FirebaseAdminService, getFirebaseAdminStatus } from './firebaseAdmin.service';
import { emitRealtimeEvent } from '../../realtime/socket.service';

export type NotificationCategory =
  | 'auth'
  | 'security'
  | 'billing'
  | 'ai'
  | 'resume'
  | 'interview'
  | 'docs'
  | 'admin'
  | 'system';

export interface NotificationPreferences {
  emailNotifications: boolean;
  pushNotifications: boolean;
  inAppNotifications: boolean;
  securityAlerts: boolean;
  billingAlerts: boolean;
  aiTaskAlerts: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  emailNotifications: true,
  pushNotifications: true,
  inAppNotifications: true,
  securityAlerts: true,
  billingAlerts: true,
  aiTaskAlerts: true,
};

export interface NotifyInput {
  userId: string;
  eventId?: string;
  type: 'ai' | 'image' | 'system' | 'action' | 'security' | 'billing';
  category: NotificationCategory;
  title: string;
  content: string;
  link?: string;
  critical?: boolean;
  channels?: {
    inApp?: boolean;
    email?: boolean;
    push?: boolean;
  };
  email?: {
    subject: string;
    html: string;
    text: string;
    attachments?: Array<{ filename: string; content: Buffer; contentType?: string }>;
  };
  metadata?: Record<string, unknown>;
}

function parsePreferences(raw: unknown): NotificationPreferences {
  const prefs = (raw as Record<string, unknown> | null) || {};
  return {
    emailNotifications:
      typeof prefs.emailNotifications === 'boolean'
        ? prefs.emailNotifications
        : DEFAULT_NOTIFICATION_PREFERENCES.emailNotifications,
    pushNotifications:
      typeof prefs.pushNotifications === 'boolean'
        ? prefs.pushNotifications
        : DEFAULT_NOTIFICATION_PREFERENCES.pushNotifications,
    inAppNotifications:
      typeof prefs.inAppNotifications === 'boolean'
        ? prefs.inAppNotifications
        : DEFAULT_NOTIFICATION_PREFERENCES.inAppNotifications,
    securityAlerts:
      typeof prefs.securityAlerts === 'boolean'
        ? prefs.securityAlerts
        : DEFAULT_NOTIFICATION_PREFERENCES.securityAlerts,
    billingAlerts:
      typeof prefs.billingAlerts === 'boolean'
        ? prefs.billingAlerts
        : DEFAULT_NOTIFICATION_PREFERENCES.billingAlerts,
    aiTaskAlerts:
      typeof prefs.aiTaskAlerts === 'boolean'
        ? prefs.aiTaskAlerts
        : DEFAULT_NOTIFICATION_PREFERENCES.aiTaskAlerts,
  };
}

function isCategoryEnabled(prefs: NotificationPreferences, category: NotificationCategory, critical?: boolean): boolean {
  if (critical) return true;
  if (category === 'security' || category === 'auth') return prefs.securityAlerts;
  if (category === 'billing') return prefs.billingAlerts;
  if (category === 'ai' || category === 'resume' || category === 'interview' || category === 'docs') {
    return prefs.aiTaskAlerts;
  }
  return true;
}

async function runWithRetry(task: () => Promise<boolean>, maxAttempts = 3) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const ok = await task();
      if (ok) return;
    } catch {
      // Fall through to retry backoff
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 400 * Math.pow(2, attempt - 1)));
    }
  }
}

export class NotificationService {
  static async notify(input: NotifyInput) {
    const eventId = input.eventId || `evt_${crypto.randomUUID()}`;

    // Idempotency check
    const existing = await prisma.notification.findUnique({ where: { eventId } });
    if (existing) {
      return { notification: existing, deduplicated: true };
    }

    const user = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { id: true, email: true, name: true, preferences: true, accountStatus: true },
    });

    if (!user || user.accountStatus === 'deleted') {
      return null;
    }

    const prefs = parsePreferences(user.preferences);
    const categoryAllowed = isCategoryEnabled(prefs, input.category, input.critical);

    const wantInApp = (input.channels?.inApp ?? true) && (input.critical || (prefs.inAppNotifications && categoryAllowed));
    const wantEmail = Boolean(input.email) && (input.channels?.email ?? true) && (input.critical || (prefs.emailNotifications && categoryAllowed));
    const wantPush = (input.channels?.push ?? true) && (input.critical || (prefs.pushNotifications && categoryAllowed));

    let notification = null;
    if (wantInApp) {
      notification = await prisma.notification.create({
        data: {
          userId: user.id,
          eventId,
          type: input.type,
          category: input.category,
          title: input.title,
          content: input.content,
          link: input.link || null,
          emailStatus: wantEmail ? 'queued' : 'skipped',
          pushStatus: wantPush ? 'queued' : 'skipped',
          metadata: (input.metadata || {}) as Prisma.InputJsonValue,
        },
      });

      // Mirror to Firestore user-scoped inbox asynchronously
      void FirebaseAdminService.syncNotificationToFirestore(user.id, notification);

      // Broadcast real-time Socket.IO event to admin dashboard and user room
      const rtType =
        input.category === 'billing'
          ? 'payment'
          : input.category === 'ai'
            ? 'ai_usage'
            : input.category === 'docs'
              ? 'file_upload'
              : 'notification';
      emitRealtimeEvent({
        eventId,
        type: rtType,
        userId: user.id,
        title: input.title,
        summary: input.content,
        data: {
          notificationId: notification.id,
          category: input.category,
          type: input.type,
          userEmail: user.email,
          userName: user.name,
        },
      });
    }

    // Dispatch email with retry queue
    if (wantEmail && input.email) {
      const emailPayload = input.email;
      const notifId = notification?.id;
      void runWithRetry(async () => {
        const res = await EmailDispatcherService.sendEmail({
          eventId,
          notificationId: notifId,
          userId: user.id,
          to: user.email,
          subject: emailPayload.subject,
          html: emailPayload.html,
          text: emailPayload.text,
          attachments: emailPayload.attachments,
          tags: [
            { name: 'category', value: input.category },
            { name: 'event_id', value: eventId },
          ],
        });
        return res.success;
      });
    }

    // Dispatch FCM push with retry queue
    if (wantPush) {
      const notifId = notification?.id;
      void runWithRetry(async () => {
        const res = await FirebaseAdminService.sendPushToUser(user.id, {
          eventId,
          notificationId: notifId,
          title: input.title,
          body: input.content,
          link: input.link,
          category: input.category,
        });
        return res.success || res.error === 'No active device tokens';
      }, 2);
    }

    return { notification, deduplicated: false };
  }

  static async listUserNotifications(
    userId: string,
    params?: { page?: number; limit?: number; unreadOnly?: boolean; category?: string }
  ) {
    const page = Math.max(1, Number(params?.page || 1));
    const limit = Math.min(50, Math.max(1, Number(params?.limit || 20)));
    const skip = (page - 1) * limit;

    const where: Prisma.NotificationWhereInput = { userId };
    if (params?.unreadOnly) where.read = false;
    if (params?.category && params.category !== 'all') where.category = params.category;

    const [total, unreadCount, notifications] = await Promise.all([
      prisma.notification.count({ where }),
      prisma.notification.count({ where: { userId, read: false } }),
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    return { notifications, total, unreadCount, page, limit };
  }

  static async markAsRead(userId: string, notificationId: string) {
    const updated = await prisma.notification.updateMany({
      where: { id: notificationId, userId },
      data: { read: true },
    });
    if (updated.count === 0) return false;
    void FirebaseAdminService.markFirestoreRead(userId, notificationId, true);
    return true;
  }

  static async markAllAsRead(userId: string) {
    const unread = await prisma.notification.findMany({
      where: { userId, read: false },
      select: { id: true },
      take: 200,
    });
    await prisma.notification.updateMany({
      where: { userId, read: false },
      data: { read: true },
    });
    for (const item of unread) {
      void FirebaseAdminService.markFirestoreRead(userId, item.id, true);
    }
    return unread.length;
  }

  static async deleteNotification(userId: string, notificationId: string) {
    const deleted = await prisma.notification.deleteMany({
      where: { id: notificationId, userId },
    });
    if (deleted.count === 0) return false;
    void FirebaseAdminService.deleteFirestoreNotification(userId, notificationId);
    return true;
  }

  static async getPreferences(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { preferences: true },
    });
    return parsePreferences(user?.preferences);
  }

  static async updatePreferences(userId: string, updates: Partial<NotificationPreferences>) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { preferences: true },
    });
    const existing = (user?.preferences as Record<string, unknown> | null) || {};
    const current = parsePreferences(existing);

    const next: NotificationPreferences = {
      emailNotifications: typeof updates.emailNotifications === 'boolean' ? updates.emailNotifications : current.emailNotifications,
      pushNotifications: typeof updates.pushNotifications === 'boolean' ? updates.pushNotifications : current.pushNotifications,
      inAppNotifications: typeof updates.inAppNotifications === 'boolean' ? updates.inAppNotifications : current.inAppNotifications,
      securityAlerts: typeof updates.securityAlerts === 'boolean' ? updates.securityAlerts : current.securityAlerts,
      billingAlerts: typeof updates.billingAlerts === 'boolean' ? updates.billingAlerts : current.billingAlerts,
      aiTaskAlerts: typeof updates.aiTaskAlerts === 'boolean' ? updates.aiTaskAlerts : current.aiTaskAlerts,
    };

    await prisma.user.update({
      where: { id: userId },
      data: {
        preferences: {
          ...existing,
          ...next,
        } as Prisma.InputJsonValue,
      },
    });

    return next;
  }

  static async registerFcmToken(userId: string, token: string, platform = 'web', deviceLabel?: string) {
    const trimmed = token.trim();
    if (!trimmed) throw new Error('FCM token is required.');

    return prisma.fcmDeviceToken.upsert({
      where: { token: trimmed },
      update: {
        userId,
        platform,
        deviceLabel: deviceLabel || null,
        isActive: true,
        lastUsedAt: new Date(),
      },
      create: {
        userId,
        token: trimmed,
        platform,
        deviceLabel: deviceLabel || null,
        isActive: true,
      },
    });
  }

  static async removeFcmToken(userId: string, token: string) {
    await prisma.fcmDeviceToken.updateMany({
      where: { userId, token: token.trim() },
      data: { isActive: false },
    });
  }

  static async getAdminNotificationMetrics() {
    const since14d = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);

    const [emailCounts, pushCounts, recentEvents, failures, dailyLogs, activeTokenCount] = await Promise.all([
      prisma.notificationDeliveryLog.groupBy({
        by: ['status'],
        where: { channel: 'email' },
        _count: { id: true },
      }),
      prisma.notificationDeliveryLog.groupBy({
        by: ['status'],
        where: { channel: 'push' },
        _count: { id: true },
      }),
      prisma.notificationDeliveryLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 25,
        include: {
          user: { select: { email: true, name: true } },
        },
      }),
      prisma.notificationDeliveryLog.findMany({
        where: { status: { in: ['failed', 'bounced', 'complained'] } },
        orderBy: { createdAt: 'desc' },
        take: 20,
        include: {
          user: { select: { email: true, name: true } },
        },
      }),
      prisma.notificationDeliveryLog.findMany({
        where: { createdAt: { gte: since14d } },
        select: { channel: true, status: true, createdAt: true },
        take: 5000,
      }),
      prisma.fcmDeviceToken.count({ where: { isActive: true } }),
    ]);

    const emailMap = new Map(emailCounts.map((r) => [r.status, r._count.id]));
    const pushMap = new Map(pushCounts.map((r) => [r.status, r._count.id]));

    const dailyMap = new Map<string, { date: string; emailsSent: number; emailsFailed: number; pushSent: number }>();
    for (const row of dailyLogs) {
      const date = row.createdAt.toISOString().slice(0, 10);
      const bucket = dailyMap.get(date) || { date, emailsSent: 0, emailsFailed: 0, pushSent: 0 };
      if (row.channel === 'email') {
        if (row.status === 'sent' || row.status === 'delivered') bucket.emailsSent += 1;
        else if (row.status === 'failed' || row.status === 'bounced' || row.status === 'complained') {
          bucket.emailsFailed += 1;
        }
      } else if (row.channel === 'push' && row.status === 'sent') {
        bucket.pushSent += 1;
      }
      dailyMap.set(date, bucket);
    }

    const emailCfg = getEmailProviderConfig();
    const firebaseCfg = getFirebaseAdminStatus();

    const sentEmails = (emailMap.get('sent') || 0) + (emailMap.get('delivered') || 0);

    return {
      summary: {
        emailsSent: sentEmails,
        emailsDelivered: emailMap.get('delivered') || 0,
        emailsBounced: emailMap.get('bounced') || 0,
        emailsFailed: emailMap.get('failed') || 0,
        emailsComplained: emailMap.get('complained') || 0,
        pushSent: pushMap.get('sent') || 0,
        pushFailed: pushMap.get('failed') || 0,
        activeDeviceTokens: activeTokenCount,
      },
      providerHealth: {
        resendApiConfigured: emailCfg.resendApiConfigured,
        resendSmtpConfigured: emailCfg.resendSmtpConfigured || emailCfg.customSmtpConfigured,
        resendWebhookConfigured: emailCfg.webhookConfigured,
        firebaseAdminConfigured: firebaseCfg.configured,
        fromAddress: emailCfg.from,
      },
      dailyActivity: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      recentEvents,
      failures,
    };
  }
}
