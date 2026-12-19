'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { io, type Socket } from 'socket.io-client';
import { Lock, ShieldAlert, ArrowLeft, Bot, User, Radio } from 'lucide-react';
import { getApiUrl, getRealtimeApiUrl } from '@/lib/apiConfig';

interface SharedMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  mode: string;
  model?: string | null;
  timestamp: string;
}

interface SharedConversationData {
  id: string;
  title: string;
  model: string;
  permission: string;
  expiresAt: string | null;
  createdAt: string;
  messages: SharedMessage[];
}

export default function SharedConversationPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token || '';
  const [data, setData] = useState<SharedConversationData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [liveConnected, setLiveConnected] = useState(false);
  const [streamingContent, setStreamingContent] = useState<string>('');
  const [streamingModel, setStreamingModel] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!token) {
      queueMicrotask(() => {
        setError('Invalid share link.');
        setLoading(false);
      });
      return;
    }

    let cancelled = false;
    let socket: Socket | null = null;

    const apiBase = getApiUrl();
    fetch(`${apiBase}/api/conversations/shared/${encodeURIComponent(token)}`, {
      cache: 'no-store',
    })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success) {
          throw new Error(json?.error?.message || 'This shared conversation is unavailable, expired, or revoked.');
        }
        if (cancelled) return;
        setData(json.data as SharedConversationData);

        const rtUrl = getRealtimeApiUrl();
        socket = io(rtUrl, {
          auth: { shareToken: token },
          withCredentials: false,
          transports: ['websocket', 'polling'],
        });

        socket.on('shared:connected', () => {
          if (!cancelled) setLiveConnected(true);
        });
        socket.on('disconnect', () => {
          if (!cancelled) setLiveConnected(false);
        });
        socket.on('shared:stream', (payload: { type?: string; chunk?: string; model?: string | null }) => {
          if (cancelled || !payload) return;
          if (payload.type === 'chunk' && typeof payload.chunk === 'string') {
            setStreamingModel(payload.model || null);
            setStreamingContent((prev) => prev + payload.chunk);
          } else if (payload.type === 'done') {
            setStreamingContent('');
          }
        });
        socket.on('shared:message', (payload: { message?: SharedMessage }) => {
          if (cancelled || !payload?.message) return;
          const incoming = payload.message;
          if (incoming.role === 'assistant') {
            setStreamingContent('');
          }
          setData((prev) => {
            if (!prev) return prev;
            if (prev.messages.some((m) => m.id === incoming.id)) return prev;
            return {
              ...prev,
              messages: [...prev.messages, incoming],
            };
          });
        });
        socket.on('shared:revoked', () => {
          if (cancelled) return;
          setLiveConnected(false);
          setData(null);
          setError('This shared conversation link has been revoked by its owner.');
          socket?.disconnect();
        });
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message || 'Could not load shared conversation.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      socket?.disconnect();
    };
  }, [token]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [data?.messages.length, streamingContent]);

  return (
    <div className="min-h-screen bg-[var(--bg-main)] text-[var(--text-primary)] flex flex-col">
      <header className="h-14 border-b border-[var(--border-default)] bg-[var(--header-bg)] px-4 sm:px-6 flex items-center justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft size={14} />
            <span>CortexCode</span>
          </Link>
          <span className="text-[var(--border-default)]">/</span>
          <span className="text-sm font-semibold truncate">
            {data?.title || 'Shared Conversation'}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {liveConnected && !error && (
            <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-500 font-medium">
              <Radio size={12} className="animate-pulse" />
              <span>Live</span>
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border border-[var(--border-default)] bg-[var(--bg-secondary)] text-[var(--text-muted)]">
            <Lock size={12} />
            <span>Read-only</span>
          </span>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 py-8">
        {loading && (
          <div className="text-center py-16 text-sm text-[var(--text-muted)]">
            Loading shared conversation...
          </div>
        )}

        {!loading && error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-6 text-center space-y-3">
            <ShieldAlert className="mx-auto text-red-500" size={28} />
            <h1 className="text-base font-semibold">Shared Link Unavailable</h1>
            <p className="text-sm text-[var(--text-muted)]">{error}</p>
            <Link
              href="/login"
              className="inline-block mt-2 px-4 py-2 rounded-lg text-xs font-semibold bg-[var(--accent-primary)] text-white"
            >
              Sign in to CortexCode
            </Link>
          </div>
        )}

        {!loading && data && (
          <div className="space-y-4">
            <div className="text-xs text-[var(--text-muted)] flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-default)]">
              <span>Model: {data.model}</span>
              {data.expiresAt && (
                <span>Expires: {new Date(data.expiresAt).toLocaleString()}</span>
              )}
            </div>

            {data.messages.length === 0 ? (
              <p className="text-sm text-[var(--text-muted)] text-center py-12">
                No messages in this shared conversation.
              </p>
            ) : (
              data.messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-xl p-4 border ${
                    msg.role === 'user'
                      ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]/30'
                      : 'border-[var(--border-default)] bg-[var(--bg-secondary)]'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-semibold mb-2 text-[var(--text-muted)]">
                    {msg.role === 'user' ? <User size={13} /> : <Bot size={13} />}
                    <span>{msg.role === 'user' ? 'User' : 'CortexCode AI'}</span>
                    <span className="ml-auto font-normal">
                      {new Date(msg.timestamp).toLocaleString()}
                    </span>
                  </div>
                  <div className="text-sm whitespace-pre-wrap leading-relaxed">
                    {msg.content}
                  </div>
                </div>
              ))
            )}

            {streamingContent && (
              <div className="rounded-xl p-4 border border-[var(--border-default)] bg-[var(--bg-secondary)]">
                <div className="flex items-center gap-2 text-xs font-semibold mb-2 text-[var(--text-muted)]">
                  <Bot size={13} />
                  <span>CortexCode AI</span>
                  {streamingModel && <span className="text-[11px] opacity-75">· {streamingModel}</span>}
                  <span className="ml-auto text-emerald-500 font-normal">Streaming...</span>
                </div>
                <div className="text-sm whitespace-pre-wrap leading-relaxed">
                  {streamingContent}
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>
        )}
      </main>
    </div>
  );
}
