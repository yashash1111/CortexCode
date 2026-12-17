import http from 'http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { verifyAccessToken } from '../../shared/utils/jwt';
import prisma from '../../config/prisma';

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
  | 'admin_audit';

export interface RealtimeEventPayload {
  eventId: string;
  type: RealtimeEventType;
  userId?: string;
  title?: string;
  summary?: string;
  data?: Record<string, unknown>;
  createdAt: string;
}

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'yashashyashash1@gmail.com').trim().toLowerCase();

let ioInstance: SocketIOServer | null = null;
const recentEventIds = new Set<string>();
const MAX_DEDUPE_CACHE = 5000;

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

function isOriginAllowed(origin?: string): boolean {
  if (!origin) return true;
  const allowedOrigins = [
    process.env.CLIENT_URL,
    process.env.FRONTEND_URL,
    'https://cortexcode-frontend.vercel.app',
    'https://cortexcode-web.onrender.com',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ].filter(Boolean) as string[];
  return (
    allowedOrigins.includes(origin) ||
    /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin)
  );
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
          role: true,
          accountStatus: true,
          adminRole: {
            select: { status: true, level: true, sessionLockedAt: true },
          },
        },
      });

      const acctStatus = (user?.accountStatus || '').toLowerCase();
      if (!user || acctStatus === 'suspended' || acctStatus === 'banned' || acctStatus === 'deleted') {
        return next(new Error('Account is unavailable or suspended.'));
      }

      const isMainSuperAdmin = user.email.trim().toLowerCase() === ADMIN_EMAIL;
      const hasActiveAdminRole =
        user.adminRole?.status === 'active' && !user.adminRole?.sessionLockedAt;
      const isAdmin =
        isMainSuperAdmin ||
        hasActiveAdminRole ||
        user.role === 'ADMIN' ||
        user.role === 'SUPER_ADMIN';

      socket.data.userId = user.id;
      socket.data.email = user.email;
      socket.data.role = user.role;
      socket.data.isAdmin = isAdmin;

      return next();
    } catch {
      return next(new Error('Invalid or expired real-time session token.'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const userId = socket.data.userId as string;
    const isAdmin = Boolean(socket.data.isAdmin);

    socket.join(`user:${userId}`);
    if (isAdmin) {
      socket.join('admin:realtime');
    }

    socket.emit('realtime:connected', {
      userId,
      isAdmin,
      connectedAt: new Date().toISOString(),
    });

    socket.on('disconnect', () => {
      // Connection cleaned up automatically by Socket.IO
    });
  });

  ioInstance = io;
  return io;
}

export function emitRealtimeEvent(input: {
  eventId: string;
  type: RealtimeEventType;
  userId?: string;
  title?: string;
  summary?: string;
  data?: Record<string, unknown>;
}) {
  if (!ioInstance) return;
  if (!rememberEventId(input.eventId)) return;

  const payload: RealtimeEventPayload = {
    eventId: input.eventId,
    type: input.type,
    userId: input.userId,
    title: input.title,
    summary: input.summary,
    data: input.data,
    createdAt: new Date().toISOString(),
  };

  ioInstance.to('admin:realtime').emit('admin:event', payload);
  ioInstance.to('admin:realtime').emit(`admin:${input.type}`, payload);

  if (input.userId) {
    ioInstance.to(`user:${input.userId}`).emit('user:event', payload);
  }
}
