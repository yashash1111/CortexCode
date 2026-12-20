import http from 'http';
import crypto from 'crypto';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { verifyAccessToken } from '../../shared/utils/jwt';
import prisma from '../../config/prisma';
import { isOriginAllowed } from '../../config/cors';

export type RealtimeEventType =
  | 'user_registered'
  | 'user_login'
  | 'activity'
  | 'ai_usage'
  | 'file_upload'
  | 'project_created'
  | 'subscription_updated'
  | 'payment'
  | 'notification'
  | 'admin_audit'
  | 'support_ticket'
  | 'chat_feedback';

export interface RealtimeEventPayload {
  eventId: string;
  type: RealtimeEventType;
  action?: string;
  entityType?: string;
  entityId?: string;
  userId?: string;
  title?: string;
  summary?: string;
  data?: Record<string, unknown>;
  createdAt: string;
}

const VALID_EVENT_TYPES = new Set<RealtimeEventType>([
  'user_registered',
  'user_login',
  'activity',
  'ai_usage',
  'file_upload',
  'project_created',
  'subscription_updated',
  'payment',
  'notification',
  'admin_audit',
  'support_ticket',
  'chat_feedback',
]);

const SENSITIVE_KEY_PATTERN = /(password|secret|token|signature|apikey|api_key|cvv|cardnumber|card_number|prompt|authorization|cookie)/i;

function sanitizeEventData(input?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) continue;
    if (v === undefined) continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      clean[k] = sanitizeEventData(v as Record<string, unknown>);
    } else if (typeof v === 'string') {
      clean[k] = v.slice(0, 240);
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

const recentAdminEvents: RealtimeEventPayload[] = [];
const MAX_RECENT_ADMIN_EVENTS = 100;

const ADMIN_EMAIL = 'yashashyashash1@gmail.com';

let ioInstance: SocketIOServer | null = null;
const cacheInvalidators: Array<() => void> = [];
export function registerRealtimeCacheInvalidator(fn: () => void): void {
  if (!cacheInvalidators.includes(fn)) {
    cacheInvalidators.push(fn);
  }
}
const recentEventIds = new Set<string>();
const MAX_DEDUPE_CACHE = 5000;
const activeSocketsByUser = new Map<string, Set<string>>();
const offlineGraceTimers = new Map<string, NodeJS.Timeout>();
const OFFLINE_GRACE_MS = 15_000;

export function getActiveSocketCountForUser(userId: string): number {
  return activeSocketsByUser.get(userId)?.size || 0;
}

export function emitSharedConversationMessage(
  conversationId: string,
  message: {
    id: string;
    role: string;
    content: string;
    mode: string;
    model?: string | null;
    timestamp: string;
  }
): void {
  if (!ioInstance || !conversationId) return;
  try {
    ioInstance.to(`share:conv:${conversationId}`).emit('shared:message', {
      conversationId,
      message,
    });
  } catch (err) {
    console.warn('[Socket.IO] Failed to emit shared message:', (err as Error).message);
  }
}

export function emitSharedConversationStream(
  conversationId: string,
  payload: {
    type: 'chunk' | 'done';
    messageId: string;
    chunk?: string;
    mode?: string;
    model?: string | null;
  }
): void {
  if (!ioInstance || !conversationId) return;
  try {
    ioInstance.to(`share:conv:${conversationId}`).emit('shared:stream', {
      conversationId,
      ...payload,
    });
  } catch {
    // Non-blocking stream broadcast
  }
}

export function emitShareLinkRevoked(tokenHash: string): void {
  if (!ioInstance || !tokenHash) return;
  try {
    ioInstance.to(`share:token:${tokenHash}`).emit('shared:revoked', {
      reason: 'revoked',
      timestamp: new Date().toISOString(),
    });
    ioInstance.in(`share:token:${tokenHash}`).disconnectSockets(true);
  } catch {
    // Ignore disconnect errors
  }
}

export function disconnectUserSockets(userId: string, reason = 'session_revoked'): void {
  if (!ioInstance) return;
  try {
    ioInstance.to(`user:${userId}`).emit('realtime:session_revoked', {
      reason,
      timestamp: new Date().toISOString(),
    });
    ioInstance.in(`user:${userId}`).disconnectSockets(true);
    activeSocketsByUser.delete(userId);
    const pendingTimer = offlineGraceTimers.get(userId);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      offlineGraceTimers.delete(userId);
    }
  } catch (err) {
    console.warn('[Socket.IO] Failed to disconnect user sockets:', (err as Error).message);
  }
}

function rememberEventId(eventId: string): boolean {
  if (recentEventIds.has(eventId)) return false;
  recentEventIds.add(eventId);
  if (recentEventIds.size > MAX_DEDUPE_CACHE) {
    const first = recentEventIds.values().next().value;
    if (first) recentEventIds.delete(first);
  }
  return true;
}

function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    out[key] = val;
  }
  return out;
}

export function initSocketServer(httpServer: http.Server): SocketIOServer {
  if (ioInstance) return ioInstance;

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (isOriginAllowed(origin)) {
          callback(null, true);
        } else {
          callback(new Error(`Socket CORS blocked origin: ${origin}`));
        }
      },
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  io.use(async (socket, next) => {
    try {
      const authToken =
        typeof socket.handshake.auth?.token === 'string'
          ? socket.handshake.auth.token
          : undefined;
      const headerAuth = socket.handshake.headers.authorization;
      const bearerToken =
        headerAuth && headerAuth.startsWith('Bearer ')
          ? headerAuth.slice(7).trim()
          : undefined;
      const cookies = parseCookieHeader(socket.handshake.headers.cookie);
      const token = authToken || bearerToken || cookies.accessToken;
      const shareToken =
        typeof socket.handshake.auth?.shareToken === 'string'
          ? socket.handshake.auth.shareToken.trim()
          : undefined;

      if (!token && shareToken) {
        if (shareToken.length < 16) {
          return next(new Error('Invalid share link token.'));
        }
        const tokenHash = crypto.createHash('sha256').update(shareToken).digest('hex');
        const share = await prisma.conversationShare.findUnique({
          where: { tokenHash },
          select: { id: true, conversationId: true, revokedAt: true, expiresAt: true },
        });
        if (!share || share.revokedAt || (share.expiresAt && share.expiresAt <= new Date())) {
          return next(new Error('Shared conversation link is invalid, expired, or revoked.'));
        }
        socket.data.isShareViewer = true;
        socket.data.shareTokenHash = tokenHash;
        socket.data.sharedConversationId = share.conversationId;
        return next();
      }

      if (!token) {
        return next(new Error('Authentication required for real-time connection.'));
      }

      const payload = verifyAccessToken(token);
      if (!payload?.userId) {
        return next(new Error('Invalid authentication token.'));
      }

      const user = await prisma.user.findUnique({
        where: { id: payload.userId },
        select: {
          id: true,
          email: true,
          emailVerified: true,
          role: true,
          accountStatus: true,
          adminRole: {
            select: { status: true, level: true, sessionLockedAt: true },
          },
        },
      });

      const acctStatus = (user?.accountStatus || '').toLowerCase();
      if (!user || acctStatus !== 'active') {
        return next(new Error('Account is unavailable or suspended.'));
      }

      const isMainSuperAdmin =
        user.email.trim().toLowerCase() === ADMIN_EMAIL &&
        user.emailVerified === true &&
        user.role === 'SUPER_ADMIN' &&
        (!user.adminRole || (user.adminRole.status === 'active' && user.adminRole.level === 'MAIN_SUPER_ADMIN')) &&
        !user.adminRole?.sessionLockedAt;

      const isSecondaryAdmin =
        user.role === 'ADMIN' &&
        user.emailVerified === true &&
        user.adminRole?.status === 'active' &&
        user.adminRole?.level === 'SECONDARY_ADMIN' &&
        !user.adminRole?.sessionLockedAt;

      const isAdmin = isMainSuperAdmin || isSecondaryAdmin;

      const requiresActiveSessionRecord =
        user.email.trim().toLowerCase() === ADMIN_EMAIL ||
        user.role === 'SUPER_ADMIN' ||
        user.role === 'ADMIN' ||
        Boolean(payload.sid);

      if (requiresActiveSessionRecord) {
        if (!payload.sid) {
          return next(new Error('Session expired or invalid. Please log in again.'));
        }
        const activeSession = await prisma.refreshToken.findFirst({
          where: {
            id: payload.sid,
            userId: user.id,
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
          select: { id: true },
        });
        if (!activeSession) {
          return next(new Error('Session has been revoked or expired. Please log in again.'));
        }
      }

      socket.data.userId = user.id;
      socket.data.email = user.email;
      socket.data.sid = payload.sid;
      socket.data.role = isMainSuperAdmin ? 'SUPER_ADMIN' : isSecondaryAdmin ? 'ADMIN' : 'USER';
      socket.data.isAdmin = isAdmin;

      return next();
    } catch {
      return next(new Error('Invalid or expired real-time session token.'));
    }
  });

  io.on('connection', (socket: Socket) => {
    if (socket.data.isShareViewer) {
      const sharedConversationId = socket.data.sharedConversationId as string;
      const shareTokenHash = socket.data.shareTokenHash as string;
      socket.join(`share:conv:${sharedConversationId}`);
      socket.join(`share:token:${shareTokenHash}`);
      socket.emit('shared:connected', {
        conversationId: sharedConversationId,
        permission: 'read_only',
        connectedAt: new Date().toISOString(),
      });
      return;
    }

    const userId = socket.data.userId as string;
    const userEmail = (socket.data.email as string) || '';
    const isAdmin = Boolean(socket.data.isAdmin);
    const userAgent =
      typeof socket.handshake.headers['user-agent'] === 'string'
        ? socket.handshake.headers['user-agent'].slice(0, 240)
        : undefined;

    socket.join(`user:${userId}`);
    if (isAdmin) {
      socket.join('admin:realtime');
    }

    // Cancel any pending offline grace timer on reconnect
    const pendingTimer = offlineGraceTimers.get(userId);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      offlineGraceTimers.delete(userId);
    }

    let userSockets = activeSocketsByUser.get(userId);
    const wasOffline = !userSockets || userSockets.size === 0;
    if (!userSockets) {
      userSockets = new Set<string>();
      activeSocketsByUser.set(userId, userSockets);
    }
    userSockets.add(socket.id);

    // Record online presence atomically
    void prisma.userPresence
      .upsert({
        where: { userId },
        update: {
          status: 'online',
          lastHeartbeatAt: new Date(),
          ...(userAgent ? { deviceInfo: userAgent } : {}),
        },
        create: {
          userId,
          status: 'online',
          lastHeartbeatAt: new Date(),
          deviceInfo: userAgent || null,
        },
      })
      .then(() => {
        if (wasOffline) {
          emitRealtimeEvent({
            eventId: `presence_online_${userId}_${Math.floor(Date.now() / 10000)}`,
            type: 'activity',
            userId,
            title: 'User Online',
            summary: `${userEmail || 'User'} connected`,
            data: { presenceStatus: 'online', activeTabs: userSockets?.size || 1 },
          });
        }
      })
      .catch(() => {});

    socket.emit('realtime:connected', {
      userId,
      isAdmin,
      connectedAt: new Date().toISOString(),
    });

    if (isAdmin) {
      socket.on('admin:sync', (reqPayload?: { since?: string }) => {
        try {
          const sinceMs = reqPayload?.since ? new Date(reqPayload.since).getTime() : 0;
          const missed = Number.isFinite(sinceMs) && sinceMs > 0
            ? recentAdminEvents.filter((e) => new Date(e.createdAt).getTime() > sinceMs)
            : recentAdminEvents.slice(-20);
          socket.emit('admin:sync_result', {
            events: missed,
            syncedAt: new Date().toISOString(),
          });
        } catch {
          /* ignore malformed sync payloads */
        }
      });
    }

    socket.on('disconnect', () => {
      const sockets = activeSocketsByUser.get(userId);
      if (sockets) {
        sockets.delete(socket.id);
        if (sockets.size > 0) {
          // Another tab or device for this user is still connected — keep user online
          return;
        }
        activeSocketsByUser.delete(userId);
      }

      // Grace window so transient network drops or page refreshes don't flap offline
      const disconnectedAt = Date.now();
      const timer = setTimeout(() => {
        offlineGraceTimers.delete(userId);
        if ((activeSocketsByUser.get(userId)?.size || 0) > 0) return;

        void prisma.userPresence
          .findUnique({ where: { userId }, select: { lastHeartbeatAt: true, status: true } })
          .then(async (row) => {
            if (!row || row.status === 'offline') return;
            if (row.lastHeartbeatAt.getTime() > disconnectedAt) return;
            await prisma.userPresence.update({
              where: { userId },
              data: { status: 'offline' },
            });
            emitRealtimeEvent({
              eventId: `presence_offline_${userId}_${Math.floor(Date.now() / 10000)}`,
              type: 'activity',
              userId,
              title: 'User Offline',
              summary: `${userEmail || 'User'} went offline`,
              data: { presenceStatus: 'offline' },
            });
          })
          .catch(() => {});
      }, OFFLINE_GRACE_MS);

      offlineGraceTimers.set(userId, timer);
    });
  });

  ioInstance = io;
  return io;
}

export function emitRealtimeEvent(input: {
  eventId: string;
  type: RealtimeEventType;
  action?: string;
  entityType?: string;
  entityId?: string;
  userId?: string;
  title?: string;
  summary?: string;
  data?: Record<string, unknown>;
  adminVisible?: boolean;
}): boolean {
  if (!input.eventId || !VALID_EVENT_TYPES.has(input.type)) {
    console.warn('[SocketIO] Rejected invalid realtime event:', input?.type, input?.eventId);
    return false;
  }
  if (!rememberEventId(input.eventId)) return false;

  if (input.type !== 'notification') {
    for (const fn of cacheInvalidators) {
      try {
        fn();
      } catch {
        /* ignore invalidator errors */
      }
    }
  }

  const payload: RealtimeEventPayload = {
    eventId: input.eventId,
    type: input.type,
    ...(input.action ? { action: input.action } : {}),
    ...(input.entityType ? { entityType: input.entityType } : {}),
    ...(input.entityId ? { entityId: input.entityId } : {}),
    userId: input.userId,
    title: input.title ? input.title.slice(0, 140) : undefined,
    summary: input.summary ? input.summary.slice(0, 240) : undefined,
    data: sanitizeEventData(input.data),
    createdAt: new Date().toISOString(),
  };

  const isPrivateUserNotification =
    input.type === 'notification' && Boolean(input.userId) && input.adminVisible !== true;

  if (!isPrivateUserNotification) {
    recentAdminEvents.push(payload);
    if (recentAdminEvents.length > MAX_RECENT_ADMIN_EVENTS) {
      recentAdminEvents.shift();
    }
  }

  if (!ioInstance) return true;

  if (!isPrivateUserNotification) {
    ioInstance.to('admin:realtime').emit('admin:event', payload);
  }

  if (input.userId) {
    ioInstance.to(`user:${input.userId}`).emit('user:event', payload);
  }
  return true;
}

export async function closeSocketServer(): Promise<void> {
  for (const timer of offlineGraceTimers.values()) {
    clearTimeout(timer);
  }
  offlineGraceTimers.clear();
  if (!ioInstance) return;
  const io = ioInstance;
  ioInstance = null;
  await new Promise<void>((resolve) => {
    io.close(() => resolve());
  });
}
