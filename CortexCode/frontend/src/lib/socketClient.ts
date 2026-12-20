'use client';

import { io, type Socket } from 'socket.io-client';
import { getRealtimeApiUrl } from './apiConfig';

export type RealtimeConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export interface RealtimeStatusSnapshot {
  state: RealtimeConnectionState;
  isAdminAuthorized: boolean;
  error: string | null;
}

export interface RealtimeAdminEvent {
  eventId: string;
  type:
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
  action?: string;
  entityType?: string;
  entityId?: string;
  userId?: string;
  title?: string;
  summary?: string;
  data?: Record<string, unknown>;
  createdAt: string;
}

let socketInstance: Socket | null = null;
const seenEventIds = new Set<string>();
const statusListeners = new Set<(snapshot: RealtimeStatusSnapshot) => void>();

let currentStatus: RealtimeStatusSnapshot = {
  state: 'disconnected',
  isAdminAuthorized: false,
  error: null,
};

function notifyStatus(next: Partial<RealtimeStatusSnapshot>) {
  currentStatus = { ...currentStatus, ...next };
  statusListeners.forEach((listener) => {
    try {
      listener(currentStatus);
    } catch {
      /* ignore listener errors */
    }
  });
}

function readAccessToken(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const token =
      sessionStorage.getItem('accessToken')?.trim() ||
      localStorage.getItem('accessToken')?.trim();
    return token && token.split('.').length === 3 ? token : undefined;
  } catch {
    return undefined;
  }
}

export function getRealtimeStatus(): RealtimeStatusSnapshot {
  return currentStatus;
}

export function subscribeRealtimeStatus(
  listener: (snapshot: RealtimeStatusSnapshot) => void
): () => void {
  statusListeners.add(listener);
  listener(currentStatus);
  return () => {
    statusListeners.delete(listener);
  };
}

export function getRealtimeSocket(): Socket | null {
  if (typeof window === 'undefined') return null;

  const backendUrl = getRealtimeApiUrl();
  if (!backendUrl) {
    const msg = 'Realtime backend URL not configured (NEXT_PUBLIC_API_URL).';
    console.warn('[SocketClient]', msg);
    notifyStatus({ state: 'error', isAdminAuthorized: false, error: msg });
    return null;
  }

  if (socketInstance) {
    if (!socketInstance.connected && !socketInstance.active) {
      socketInstance.auth = (cb: (data: { token: string | null }) => void) => {
    cb({ token: readAccessToken() ?? null });
  };
      notifyStatus({ state: 'connecting', error: null });
      socketInstance.connect();
    }
    return socketInstance;
  }

  notifyStatus({ state: 'connecting', isAdminAuthorized: false, error: null });

  const socket = io(backendUrl, {
    withCredentials: true,
    transports: ['polling', 'websocket'],
    autoConnect: true,
    reconnection: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 1500,
    reconnectionDelayMax: 10000,
    timeout: 20000,
    auth: (cb) => {
      cb({ token: readAccessToken() ?? null });
    },
  });

  socket.on('connect', () => {
    // Wait for server `realtime:connected` acknowledgment to confirm authorization
    notifyStatus({ state: 'connecting', error: null });
  });

  socket.on('realtime:connected', (payload: { isAdmin?: boolean }) => {
    notifyStatus({
      state: 'connected',
      isAdminAuthorized: Boolean(payload?.isAdmin),
      error: null,
    });
  });

  socket.on('realtime:session_revoked', (payload: { reason?: string }) => {
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.removeItem('cortexcode_session_active');
        sessionStorage.removeItem('cortexcode_user');
        sessionStorage.removeItem('accessToken');
        localStorage.removeItem('cortexcode_user');
        localStorage.removeItem('accessToken');
        localStorage.removeItem('refreshToken');
      } catch { /* ignore */ }
      disconnectRealtimeSocket();
      if (!window.location.pathname.startsWith('/login')) {
        const reason = encodeURIComponent(payload?.reason || 'session_revoked');
        window.location.replace(`/login?reason=${reason}`);
      }
    }
  });

  socket.on('disconnect', (reason) => {
    const isIntentional = reason === 'io client disconnect';
    notifyStatus({
      state: isIntentional ? 'disconnected' : 'reconnecting',
      isAdminAuthorized: false,
      error: isIntentional ? null : `Disconnected (${reason})`,
    });
  });

  socket.on('connect_error', (err) => {
    const safeMsg = err?.message || 'Realtime connection failed';
    console.warn('[SocketClient] Connection error:', safeMsg);
    notifyStatus({
      state: 'error',
      isAdminAuthorized: false,
      error: safeMsg,
    });
  });

  socket.io.on('reconnect_attempt', () => {
    notifyStatus({ state: 'reconnecting', isAdminAuthorized: false });
  });

  socket.io.on('reconnect_failed', () => {
    notifyStatus({
      state: 'error',
      isAdminAuthorized: false,
      error: 'Unable to reconnect to realtime server.',
    });
  });

  socketInstance = socket;
  return socketInstance;
}

export function refreshRealtimeSocketAuth(): void {
  if (!socketInstance) return;
  socketInstance.auth = (cb: (data: { token: string | null }) => void) => {
    cb({ token: readAccessToken() ?? null });
  };
  if (socketInstance.connected) {
    socketInstance.disconnect();
  }
  notifyStatus({ state: 'connecting', isAdminAuthorized: false, error: null });
  socketInstance.connect();
}

export function reconnectRealtimeSocket(): void {
  if (!socketInstance) {
    getRealtimeSocket();
    return;
  }
  socketInstance.auth = (cb: (data: { token: string | null }) => void) => {
    cb({ token: readAccessToken() ?? null });
  };
  notifyStatus({ state: 'connecting', isAdminAuthorized: false, error: null });
  socketInstance.connect();
}

export function disconnectRealtimeSocket(): void {
  if (socketInstance) {
    socketInstance.removeAllListeners();
    socketInstance.disconnect();
    socketInstance = null;
  }
  seenEventIds.clear();
  notifyStatus({ state: 'disconnected', isAdminAuthorized: false, error: null });
}

export function isDuplicateRealtimeEvent(eventId?: string): boolean {
  if (!eventId) return false;
  if (seenEventIds.has(eventId)) return true;
  seenEventIds.add(eventId);
  if (seenEventIds.size > 1000) {
    const first = seenEventIds.values().next().value;
    if (first) seenEventIds.delete(first);
  }
  return false;
}
