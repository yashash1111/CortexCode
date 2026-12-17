'use client';

import { io, type Socket } from 'socket.io-client';
import { getApiUrl } from './apiConfig';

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
    | 'admin_audit';
  userId?: string;
  title?: string;
  summary?: string;
  data?: Record<string, unknown>;
  createdAt: string;
}

let socketInstance: Socket | null = null;
const seenEventIds = new Set<string>();

function readAccessToken(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  return localStorage.getItem('accessToken') || undefined;
}

export function getRealtimeSocket(): Socket | null {
  if (typeof window === 'undefined') return null;
  if (socketInstance) {
    if (!socketInstance.connected) {
      socketInstance.auth = { token: readAccessToken() };
      socketInstance.connect();
    }
    return socketInstance;
  }

  const baseUrl = getApiUrl();
  socketInstance = io(baseUrl, {
    withCredentials: true,
    transports: ['websocket', 'polling'],
    autoConnect: true,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 8000,
    auth: {
      token: readAccessToken(),
    },
  });

  return socketInstance;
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
