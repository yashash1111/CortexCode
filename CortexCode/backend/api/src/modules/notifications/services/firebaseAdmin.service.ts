import { initializeApp, getApps, cert, type App, type ServiceAccount } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getMessaging } from 'firebase-admin/messaging';
import prisma from '../../../config/prisma';

function tryGetFirestore(app: App) {
  try {
    // Lazy-require so missing optional @google-cloud/firestore never crashes server startup
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getFirestore } = require('firebase-admin/firestore') as typeof import('firebase-admin/firestore');
    return getFirestore(app);
  } catch {
    return null;
  }
}

let firebaseApp: App | null = null;
let initAttempted = false;

export function getFirebaseAdminStatus() {
  const hasJson = Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim());
  const hasParts = Boolean(
    process.env.FIREBASE_PROJECT_ID?.trim() &&
      process.env.FIREBASE_CLIENT_EMAIL?.trim() &&
      process.env.FIREBASE_PRIVATE_KEY?.trim()
  );
  return {
    configured: hasJson || hasParts,
    initialized: Boolean(firebaseApp),
  };
}

function getFirebaseApp(): App | null {
  if (firebaseApp) return firebaseApp;
  if (initAttempted) return null;
  initAttempted = true;

  try {
    const existing = getApps();
    if (existing.length > 0) {
      firebaseApp = existing[0]!;
      return firebaseApp;
    }

    const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
    if (rawJson) {
      const parsed = JSON.parse(rawJson) as ServiceAccount;
      firebaseApp = initializeApp({
        credential: cert(parsed),
      });
      return firebaseApp;
    }

    const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
    const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
    const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();

    if (projectId && clientEmail && privateKey) {
      firebaseApp = initializeApp({
        credential: cert({
          projectId,
          clientEmail,
          privateKey,
        }),
      });
      return firebaseApp;
    }
  } catch (err: any) {
    console.error('[FirebaseAdmin] Initialization error:', err?.message || err);
  }

  return null;
}

export class FirebaseAdminService {
  static async verifyIdToken(idToken: string) {
    const app = getFirebaseApp();
    if (!app) return null;
    return getAuth(app).verifyIdToken(idToken);
  }

  static async syncNotificationToFirestore(
    userId: string,
    notification: {
      id: string;
      eventId?: string | null;
      type: string;
      category: string;
      title: string;
      content: string;
      link?: string | null;
      read: boolean;
      createdAt: Date;
    }
  ): Promise<boolean> {
    const app = getFirebaseApp();
    if (!app) return false;

    try {
      const db = tryGetFirestore(app);
      if (!db) return false;
      await db
        .collection('users')
        .doc(userId)
        .collection('notifications')
        .doc(notification.id)
        .set(
          {
            id: notification.id,
            eventId: notification.eventId || null,
            type: notification.type,
            category: notification.category,
            title: notification.title,
            content: notification.content,
            link: notification.link || null,
            read: notification.read,
            createdAt: notification.createdAt.toISOString(),
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
      return true;
    } catch (err: any) {
      console.error('[FirebaseAdmin] Firestore sync failed:', err?.message || err);
      return false;
    }
  }

  static async markFirestoreRead(userId: string, notificationId: string, read = true) {
    const app = getFirebaseApp();
    if (!app) return;
    const db = tryGetFirestore(app);
    if (!db) return;
    await db
      .collection('users')
      .doc(userId)
      .collection('notifications')
      .doc(notificationId)
      .set({ read, updatedAt: new Date().toISOString() }, { merge: true })
      .catch(() => {});
  }

  static async deleteFirestoreNotification(userId: string, notificationId: string) {
    const app = getFirebaseApp();
    if (!app) return;
    const db = tryGetFirestore(app);
    if (!db) return;
    await db
      .collection('users')
      .doc(userId)
      .collection('notifications')
      .doc(notificationId)
      .delete()
      .catch(() => {});
  }

  /**
   * Sends FCM push notification to all active device tokens owned by `userId`.
   * Automatically deactivates expired or unregistered tokens.
   */
  static async sendPushToUser(
    userId: string,
    payload: {
      eventId: string;
      notificationId?: string;
      title: string;
      body: string;
      link?: string | null;
      category?: string;
    }
  ): Promise<{ success: boolean; sentCount: number; failedCount: number; error?: string }> {
    const tokens = await prisma.fcmDeviceToken.findMany({
      where: { userId, isActive: true },
      select: { id: true, token: true },
    });

    if (tokens.length === 0) {
      await prisma.notificationDeliveryLog.upsert({
        where: { eventId_channel: { eventId: payload.eventId, channel: 'push' } },
        update: { status: 'skipped', errorMessage: 'No active FCM device tokens registered for user.' },
        create: {
          eventId: payload.eventId,
          notificationId: payload.notificationId,
          userId,
          channel: 'push',
          provider: 'fcm',
          status: 'skipped',
          errorMessage: 'No active FCM device tokens registered for user.',
        },
      });
      return { success: false, sentCount: 0, failedCount: 0, error: 'No active device tokens' };
    }

    const app = getFirebaseApp();
    if (!app) {
      await prisma.notificationDeliveryLog.upsert({
        where: { eventId_channel: { eventId: payload.eventId, channel: 'push' } },
        update: { status: 'failed', errorMessage: 'Firebase Admin SDK credentials not configured.' },
        create: {
          eventId: payload.eventId,
          notificationId: payload.notificationId,
          userId,
          channel: 'push',
          provider: 'fcm',
          status: 'failed',
          errorMessage: 'Firebase Admin SDK credentials not configured.',
        },
      });
      return { success: false, sentCount: 0, failedCount: tokens.length, error: 'Firebase Admin not configured' };
    }

    try {
      const response = await getMessaging(app).sendEachForMulticast({
        tokens: tokens.map((t) => t.token),
        notification: {
          title: payload.title,
          body: payload.body,
        },
        data: {
          eventId: payload.eventId,
          notificationId: payload.notificationId || '',
          category: payload.category || 'system',
          link: payload.link || '/workspace',
        },
        webpush: {
          fcmOptions: {
            link: payload.link || '/workspace',
          },
        },
      });

      const invalidTokenIds: string[] = [];
      let firstMessageId: string | undefined;

      response.responses.forEach((resp, idx) => {
        if (resp.success) {
          if (!firstMessageId && resp.messageId) firstMessageId = resp.messageId;
        } else {
          const code = resp.error?.code || '';
          if (
            code === 'messaging/registration-token-not-registered' ||
            code === 'messaging/invalid-registration-token'
          ) {
            invalidTokenIds.push(tokens[idx].id);
          }
        }
      });

      if (invalidTokenIds.length > 0) {
        await prisma.fcmDeviceToken.updateMany({
          where: { id: { in: invalidTokenIds } },
          data: { isActive: false },
        });
      }

      const status = response.successCount > 0 ? 'sent' : 'failed';
      await prisma.notificationDeliveryLog.upsert({
        where: { eventId_channel: { eventId: payload.eventId, channel: 'push' } },
        update: {
          status,
          providerMessageId: firstMessageId || undefined,
          attempts: { increment: 1 },
          errorMessage: response.successCount === 0 ? 'All FCM device deliveries failed.' : null,
        },
        create: {
          eventId: payload.eventId,
          notificationId: payload.notificationId,
          userId,
          channel: 'push',
          provider: 'fcm',
          providerMessageId: firstMessageId || null,
          status,
          errorMessage: response.successCount === 0 ? 'All FCM device deliveries failed.' : null,
        },
      });

      if (payload.notificationId) {
        await prisma.notification
          .update({
            where: { id: payload.notificationId },
            data: { pushStatus: status },
          })
          .catch(() => {});
      }

      return {
        success: response.successCount > 0,
        sentCount: response.successCount,
        failedCount: response.failureCount,
      };
    } catch (err: any) {
      const errMsg = err?.message || 'FCM multicast failed';
      await prisma.notificationDeliveryLog.upsert({
        where: { eventId_channel: { eventId: payload.eventId, channel: 'push' } },
        update: { status: 'failed', errorMessage: errMsg, attempts: { increment: 1 } },
        create: {
          eventId: payload.eventId,
          notificationId: payload.notificationId,
          userId,
          channel: 'push',
          provider: 'fcm',
          status: 'failed',
          errorMessage: errMsg,
        },
      });
      return { success: false, sentCount: 0, failedCount: tokens.length, error: errMsg };
    }
  }
}
