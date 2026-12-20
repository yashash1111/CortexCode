'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  LifeBuoy,
  Search,
  Send,
  ArrowLeft,
  Clock,
  FileText,
  Loader2,
  ShieldCheck,
  User as UserIcon,
  History,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
} from 'lucide-react';
import { apiClient } from '@/lib/apiClient';
import {
  getRealtimeSocket,
  isDuplicateRealtimeEvent,
  type RealtimeAdminEvent,
} from '@/lib/socketClient';
import { UserAvatar } from '@/components/UserAvatar';
import { useToast } from '@/providers/ToastProvider';
import { SupportFilePicker } from '@/features/support/SupportFilePicker';
import { SupportAttachmentViewer } from '@/features/support/SupportAttachmentViewer';
import { applySentenceCaseChange } from '@/features/support/sentenceCase.mjs';
import {
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_PRIORITY_META,
  SUPPORT_STATUS_META,
  formatFileSize,
  formatSupportDateTime,
  resolveSupportAssetUrl,
  type SupportAttachment,
  type SupportTicketDetail,
  type SupportTicketSummary,
} from '@/features/support/types';

export interface AdminSupportListPayload {
  tickets: SupportTicketSummary[];
  total: number;
  page: number;
  limit: number;
  summary: {
    totalTickets: number;
    openCount: number;
    inProgressCount: number;
    waitingCount: number;
    resolvedCount: number;
    totalUnreadAdmin: number;
  };
  assignableAdmins: Array<{ id: string; name: string; email: string }>;
}

export function SupportAdminSection({
  data,
  loading,
  search,
  status,
  priority,
  category,
  sortBy,
  sortOrder,
  page,
  initialTicketId,
  onSearchChange,
  onStatusChange,
  onPriorityChange,
  onCategoryChange,
  onSortChange,
  onPageChange,
  onRefreshList,
}: {
  data: AdminSupportListPayload;
  loading: boolean;
  search: string;
  status: string;
  priority: string;
  category: string;
  sortBy: 'lastMessageAt' | 'createdAt' | 'priority' | 'status';
  sortOrder: 'asc' | 'desc';
  page: number;
  initialTicketId?: string | null;
  onSearchChange: (v: string) => void;
  onStatusChange: (v: string) => void;
  onPriorityChange: (v: string) => void;
  onCategoryChange: (v: string) => void;
  onSortChange: (col: 'lastMessageAt' | 'createdAt' | 'priority' | 'status') => void;
  onPageChange: (p: number) => void;
  onRefreshList: () => void;
}) {
  const toast = useToast();
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(initialTicketId || null);
  const [detail, setDetail] = useState<SupportTicketDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [replyText, setReplyText] = useState('');
  const [replyFiles, setReplyFiles] = useState<File[]>([]);
  const [replyNextStatus, setReplyNextStatus] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [updatingMeta, setUpdatingMeta] = useState(false);
  const [etaInput, setEtaInput] = useState('');
  const [internalNotesInput, setInternalNotesInput] = useState('');

  const [viewerState, setViewerState] = useState<{ attachments: SupportAttachment[]; index: number } | null>(null);
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>({});
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const detailReqSeqRef = useRef(0);
  const hasConnectedOnceRef = useRef(false);
  const onRefreshListRef = useRef(onRefreshList);
  useEffect(() => {
    onRefreshListRef.current = onRefreshList;
  }, [onRefreshList]);

  const loadTicketDetail = useCallback(async (ticketId: string) => {
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    const seq = ++detailReqSeqRef.current;

    setLoadingDetail(true);
    setFailedThumbIds({});
    try {
      const res = await apiClient.get(`/api/support/admin/tickets/${ticketId}`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted || seq !== detailReqSeqRef.current) return;
      if (res.data?.success) {
        const d: SupportTicketDetail = res.data.data;
        setDetail(d);
        setInternalNotesInput(d.internalNotes || '');
        onRefreshListRef.current();
        if (d.expectedResolutionAt) {
          const dt = new Date(d.expectedResolutionAt);
          if (!Number.isNaN(dt.getTime())) {
            const pad = (n: number) => String(n).padStart(2, '0');
            setEtaInput(
              `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`
            );
          } else {
            setEtaInput('');
          }
        } else {
          setEtaInput('');
        }
      }
    } catch (err: unknown) {
      const apiErr = err as { name?: string; code?: string; response?: { data?: { error?: { message?: string } } } };
      if (apiErr?.name === 'CanceledError' || apiErr?.code === 'ERR_CANCELED' || controller.signal.aborted) {
        return;
      }
      toast.showError('Failed to Load Ticket', apiErr?.response?.data?.error?.message || 'Could not load ticket details.');
    } finally {
      if (!controller.signal.aborted && seq === detailReqSeqRef.current) {
        setLoadingDetail(false);
      }
    }
  }, [toast]);

  useEffect(() => {
    if (initialTicketId) {
      queueMicrotask(() => {
        setSelectedTicketId(initialTicketId);
      });
    }
  }, [initialTicketId]);

  useEffect(() => {
    queueMicrotask(() => {
      if (selectedTicketId) {
        void loadTicketDetail(selectedTicketId);
      } else {
        detailAbortRef.current?.abort();
        setDetail(null);
      }
    });
    return () => {
      detailAbortRef.current?.abort();
    };
  }, [selectedTicketId, loadTicketDetail]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [detail?.messages?.length]);

  // Real-time Socket.IO sync for the currently open ticket conversation
  useEffect(() => {
    const socket = getRealtimeSocket();
    if (!socket) return;
    if (socket.connected) {
      hasConnectedOnceRef.current = true;
    }
    const onAdminEvent = (evt: RealtimeAdminEvent) => {
      if (evt?.type !== 'support_ticket') return;
      if (evt.eventId && isDuplicateRealtimeEvent(evt.eventId)) return;
      const evtTicketId = String(evt?.data?.ticketId || evt?.entityId || '');
      if (selectedTicketId && evtTicketId === selectedTicketId) {
        void loadTicketDetail(selectedTicketId);
      }
    };
    const onReconnect = () => {
      if (!hasConnectedOnceRef.current) {
        hasConnectedOnceRef.current = true;
        return;
      }
      if (selectedTicketId) {
        void loadTicketDetail(selectedTicketId);
      }
    };
    socket.on('admin:event', onAdminEvent);
    socket.on('connect', onReconnect);
    return () => {
      socket.off('admin:event', onAdminEvent);
      socket.off('connect', onReconnect);
    };
  }, [selectedTicketId, loadTicketDetail]);

  const handleAdminReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || sendingReply) return;
    if (!replyText.trim() && replyFiles.length === 0) return;

    const draftText = replyText;
    const draftFiles = replyFiles;
    const draftStatus = replyNextStatus;
    setReplyText('');
    setReplyFiles([]);
    setReplyNextStatus('');
    setSendingReply(true);
    setUploadProgress(0);
    try {
      const form = new FormData();
      form.append('message', draftText.trim());
      if (draftStatus) form.append('status', draftStatus);
      for (const f of draftFiles) {
        form.append('attachments', f);
      }
      const res = await apiClient.post(`/api/support/admin/tickets/${detail.id}/replies`, form, {
        timeout: 60000,
        onUploadProgress: (ev) => {
          if (ev.total) setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
        },
      });
      if (res.data?.success) {
        if (res.data?.data) setDetail(res.data.data);
        toast.showSuccess('Reply Sent', `User notified via email & in-app alert for ${detail.ticketCode}.`);
        onRefreshList();
      }
    } catch (err: unknown) {
      setReplyText(draftText);
      setReplyFiles(draftFiles);
      setReplyNextStatus(draftStatus);
      const apiErr = err as { response?: { data?: { error?: { message?: string } } } };
      toast.showError('Reply Failed', apiErr?.response?.data?.error?.message || 'Failed to send reply.');
    } finally {
      setSendingReply(false);
      setUploadProgress(null);
    }
  };

  const handleMetaUpdate = async (updates: {
    status?: string;
    priority?: string;
    assignedAdminId?: string | null;
    expectedResolutionAt?: string | null;
    internalNotes?: string | null;
  }) => {
    if (!detail || updatingMeta) return;
    setUpdatingMeta(true);
    try {
      const res = await apiClient.patch(`/api/support/admin/tickets/${detail.id}`, updates);
      if (res.data?.success && res.data?.data) {
        setDetail(res.data.data);
        toast.showSuccess('Ticket Updated', `Updated ${detail.ticketCode} and recorded audit log.`);
        onRefreshList();
      }
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { error?: { message?: string } } } };
      toast.showError('Update Failed', apiErr?.response?.data?.error?.message || 'Could not update ticket.');
    } finally {
      setUpdatingMeta(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil((data.total || 0) / (data.limit || 20)));

  // Detailed Chat Workspace View
  if (selectedTicketId) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <button
            type="button"
            onClick={() => {
              setSelectedTicketId(null);
              onRefreshList();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-primary)] hover:border-[#2563EB]/40 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to All Tickets
          </button>
          {detail && (
            <button
              type="button"
              onClick={() => void loadTicketDetail(detail.id)}
              className="text-xs text-[#2563EB] font-semibold hover:underline cursor-pointer"
            >
              Reload Thread
            </button>
          )}
        </div>

        {loadingDetail && !detail ? (
          <div className="p-12 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
            <Loader2 className="w-4 h-4 animate-spin text-[#2563EB]" /> Loading support ticket...
          </div>
        ) : detail ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Chat Thread Column */}
            <div className="lg:col-span-8 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex flex-col overflow-hidden h-[calc(100vh-14rem)] min-h-[540px]">
              <div className="p-4 border-b border-[var(--border-default)] space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-xs font-bold text-[#2563EB]">{detail.ticketCode}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${
                      (SUPPORT_STATUS_META[detail.status] || SUPPORT_STATUS_META.open).badgeClass
                    }`}
                  >
                    {(SUPPORT_STATUS_META[detail.status] || SUPPORT_STATUS_META.open).label}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${
                      (SUPPORT_PRIORITY_META[detail.priority] || SUPPORT_PRIORITY_META.medium).badgeClass
                    }`}
                  >
                    {(SUPPORT_PRIORITY_META[detail.priority] || SUPPORT_PRIORITY_META.medium).label}
                  </span>
                </div>
                <h2 className="text-sm font-bold text-[var(--text-primary)]">{detail.subject}</h2>
                <div className="text-[11px] text-[var(--text-muted)] space-y-0.5">
                  <div>
                    {SUPPORT_CATEGORY_LABELS[detail.category] || detail.category}
                    {detail.customReason ? ` — ${detail.customReason}` : ''} · Opened{' '}
                    {formatSupportDateTime(detail.createdAt, detail.timezone)}
                    {detail.timezone ? ` (${detail.timezone})` : ''}
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {detail.expectedResolutionAt && (
                      <span>
                        Est. resolution:{' '}
                        <strong className="text-[var(--text-primary)]">
                          {formatSupportDateTime(detail.expectedResolutionAt, detail.timezone)}
                        </strong>
                      </span>
                    )}
                    {detail.emailDeliveryStatus && (
                      <span>
                        Email:{' '}
                        <strong className={detail.emailDeliveryStatus === 'sent' ? 'text-emerald-500' : detail.emailDeliveryStatus === 'failed' ? 'text-rose-500' : ''}>
                          {detail.emailDeliveryStatus.toUpperCase()}
                        </strong>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
                {detail.messages.map((msg) => {
                  const isAdmin = msg.senderRole === 'admin';
                  return (
                    <div key={msg.id} className={`flex flex-col ${isAdmin ? 'items-end' : 'items-start'}`}>
                      <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] mb-1 px-1">
                        <UserAvatar
                          avatarUrl={msg.sender?.avatarUrl}
                          name={msg.sender?.name || (isAdmin ? 'Admin' : 'User')}
                          email={msg.sender?.email}
                          sizeClass="w-5 h-5"
                          roundedClass="rounded-full"
                          textClass="text-[9px]"
                        />
                        {isAdmin && <ShieldCheck className="w-3.5 h-3.5 text-[#2563EB]" />}
                        <span className="font-semibold text-[var(--text-secondary)]">
                          {msg.sender?.name || (isAdmin ? 'Admin' : 'User')} ({isAdmin ? 'Admin' : 'User'})
                        </span>
                        <span>· {new Date(msg.createdAt).toLocaleString()}</span>
                      </div>

                      <div
                        className={`max-w-[85%] rounded-2xl px-4 py-3 text-xs leading-relaxed whitespace-pre-wrap space-y-2.5 ${
                          isAdmin
                            ? 'bg-[#2563EB] text-white rounded-tr-sm'
                            : 'bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-primary)] rounded-tl-sm'
                        }`}
                      >
                        <div>{msg.body}</div>
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {msg.attachments.map((att, idx) => {
                              const isImg = Boolean(att.mimeType?.startsWith('image/'));
                              return (
                                <button
                                  key={att.id}
                                  type="button"
                                  onClick={() => setViewerState({ attachments: msg.attachments, index: idx })}
                                  className={`flex items-center gap-2 p-2 rounded-xl border text-left transition-colors cursor-pointer max-w-[220px] ${
                                    isAdmin
                                      ? 'bg-white/15 border-white/25 hover:bg-white/25 text-white'
                                      : 'bg-[var(--bg-card)] border-[var(--border-default)] hover:border-[#2563EB]'
                                  }`}
                                >
                                  {isImg && !failedThumbIds[att.id] ? (
                                    <img
                                      src={resolveSupportAssetUrl(att.previewUrl)}
                                      alt={att.fileName}
                                      onError={() =>
                                        setFailedThumbIds((prev) => ({ ...prev, [att.id]: true }))
                                      }
                                      className="w-9 h-9 rounded-lg object-cover shrink-0"
                                    />
                                  ) : (
                                    <div className="w-9 h-9 rounded-lg bg-black/15 flex items-center justify-center shrink-0">
                                      <FileText className="w-4 h-4" />
                                    </div>
                                  )}
                                  <div className="min-w-0">
                                    <div className="text-[11px] font-semibold truncate">{att.fileName}</div>
                                    <div className="text-[10px] opacity-80">
                                      {formatFileSize(att.sizeBytes)} · Preview
                                    </div>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              {detail.status === 'resolved' ? (
                <div className="p-4 border-t border-[var(--border-default)] bg-emerald-500/5 space-y-1">
                  <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                    This ticket has been resolved and is now closed.
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {detail.resolvedAt
                      ? `Resolved on ${new Date(detail.resolvedAt).toLocaleString()}. `
                      : ''}
                    Replies, attachments, and ticket edits are permanently locked.
                  </div>
                </div>
              ) : (
              <form
                onSubmit={handleAdminReply}
                className="p-4 border-t border-[var(--border-default)] bg-[var(--bg-secondary)]/30 space-y-2.5"
              >
                <SupportFilePicker
                  files={replyFiles}
                  onChange={setReplyFiles}
                  uploadProgress={uploadProgress}
                  compact
                  disabled={sendingReply}
                />
                <div className="flex items-end gap-2 flex-wrap sm:flex-nowrap">
                  <textarea
                    rows={2}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleAdminReply(e);
                      }
                    }}
                    placeholder="Write an official admin reply (Enter to send, Shift+Enter for new line)..."
                    disabled={sendingReply}
                    className="flex-1 min-w-[220px] resize-none rounded-xl bg-[var(--bg-card)] border border-[var(--border-default)] px-3.5 py-2.5 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
                  />
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      value={replyNextStatus}
                      onChange={(e) => setReplyNextStatus(e.target.value)}
                      className="px-2.5 py-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
                      title="Optional status update on send"
                    >
                      <option value="">Auto status</option>
                      <option value="in_progress">In Progress</option>
                      <option value="waiting_for_user">Waiting for User</option>
                      <option value="resolved">Resolved</option>
                    </select>
                    <button
                      type="submit"
                      disabled={sendingReply || (!replyText.trim() && replyFiles.length === 0)}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      {sendingReply ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                      <span>Reply</span>
                    </button>
                  </div>
                </div>
              </form>
              )}
            </div>

            {/* Right Metadata & Audit Sidebar */}
            <div className="lg:col-span-4 space-y-4">
              {/* Reporter Info */}
              <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[var(--text-primary)]">Reporter Details</span>
                  {detail.user?.id && (
                    <Link
                      href={`/admin/users/${detail.user.id}`}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:underline"
                    >
                      Profile <ExternalLink className="w-3 h-3" />
                    </Link>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <UserAvatar
                    avatarUrl={detail.user?.avatarUrl}
                    name={detail.user?.name}
                    email={detail.user?.email}
                    sizeClass="w-10 h-10"
                    roundedClass="rounded-full"
                    textClass="text-xs"
                  />
                  <div className="min-w-0 space-y-0.5 text-[11px]">
                    <div className="truncate">
                      <strong className="text-[var(--text-primary)]">{detail.user?.name || 'Unknown'}</strong>
                    </div>
                    <div className="truncate text-[var(--text-secondary)]">{detail.user?.email}</div>
                    <div className="font-mono text-[10px] text-[var(--text-muted)] break-all">
                      ID: {detail.userId}
                    </div>
                  </div>
                </div>
              </div>

              {/* Ticket Management Controls */}
              <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3 text-xs">
                <div className="font-bold text-[var(--text-primary)]">Ticket Controls</div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[var(--text-muted)] font-medium">Status</label>
                  <select
                    disabled={updatingMeta || detail.status === 'resolved'}
                    value={detail.status}
                    onChange={(e) => void handleMetaUpdate({ status: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] disabled:opacity-60"
                  >
                    <option value="open">Open</option>
                    <option value="in_progress">In Progress</option>
                    <option value="waiting_for_user">Waiting for User</option>
                    <option value="resolved">Resolved</option>
                    <option value="reopened">Reopened</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[var(--text-muted)] font-medium">Priority</label>
                  <select
                    disabled={updatingMeta || detail.status === 'resolved'}
                    value={detail.priority}
                    onChange={(e) => void handleMetaUpdate({ priority: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] disabled:opacity-60"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[var(--text-muted)] font-medium">Assigned Admin</label>
                  <select
                    disabled={updatingMeta || detail.status === 'resolved'}
                    value={detail.assignedAdminId || ''}
                    onChange={(e) => void handleMetaUpdate({ assignedAdminId: e.target.value || null })}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] disabled:opacity-60"
                  >
                    <option value="">Unassigned</option>
                    {(data.assignableAdmins || []).map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.email})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-[var(--border-default)]">
                  <label className="text-[11px] text-[var(--text-muted)] font-medium">
                    Estimated Resolution Target (notifies user by email)
                  </label>
                  <input
                    type="datetime-local"
                    disabled={updatingMeta || detail.status === 'resolved'}
                    value={etaInput}
                    onChange={(e) => setEtaInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] disabled:opacity-60"
                  />
                  <button
                    type="button"
                    disabled={updatingMeta || detail.status === 'resolved' || !etaInput}
                    onClick={() => {
                      const iso = new Date(etaInput).toISOString();
                      void handleMetaUpdate({ expectedResolutionAt: iso });
                    }}
                    className="w-full py-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    Update Resolution ETA
                  </button>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-[var(--border-default)]">
                  <label className="text-[11px] text-[var(--text-muted)] font-medium">
                    Internal Notes (Admin Only)
                  </label>
                  <textarea
                    rows={3}
                    disabled={updatingMeta || detail.status === 'resolved'}
                    value={internalNotesInput}
                    onChange={(e) => setInternalNotesInput(e.target.value)}
                    placeholder="Add internal investigation notes..."
                    className="w-full px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] resize-y disabled:opacity-60"
                  />
                  <button
                    type="button"
                    disabled={updatingMeta || detail.status === 'resolved'}
                    onClick={() => void handleMetaUpdate({ internalNotes: internalNotesInput })}
                    className="w-full py-1.5 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-xs font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    Save Internal Notes
                  </button>
                </div>
              </div>

              {/* Status Audit History */}
              <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
                <div className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5 text-[#2563EB]" />
                  Status History ({detail.statusHistory?.length || 0})
                </div>
                <div className="space-y-2 max-h-56 overflow-y-auto text-[11px]">
                  {(detail.statusHistory || []).map((h) => (
                    <div key={h.id} className="p-2.5 rounded-xl bg-[var(--bg-secondary)] space-y-0.5">
                      <div className="font-semibold text-[var(--text-primary)]">
                        {h.fromStatus ? `${h.fromStatus.replace(/_/g, ' ')} → ` : ''}
                        {h.toStatus.replace(/_/g, ' ')}
                      </div>
                      <div className="text-[var(--text-muted)]">
                        {h.changedBy?.name || h.changedByRole} ({h.changedByRole}) ·{' '}
                        {new Date(h.createdAt).toLocaleString()}
                      </div>
                      {h.note && <div className="text-[var(--text-secondary)]">{h.note}</div>}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {viewerState && (
          <SupportAttachmentViewer
            attachments={viewerState.attachments}
            initialIndex={viewerState.index}
            onClose={() => setViewerState(null)}
          />
        )}
      </div>
    );
  }

  // Ticket List View
  return (
    <div className="space-y-5">
      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Total Tickets</div>
          <div className="text-2xl font-bold text-[var(--text-primary)] mt-1">
            {(data.summary?.totalTickets || 0).toLocaleString()}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">All genuine user tickets</div>
        </div>
        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Open / Reopened</div>
          <div className="text-2xl font-bold text-blue-500 mt-1">
            {(data.summary?.openCount || 0).toLocaleString()}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">Awaiting admin action</div>
        </div>
        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">In Progress / Waiting</div>
          <div className="text-2xl font-bold text-amber-500 mt-1">
            {((data.summary?.inProgressCount || 0) + (data.summary?.waitingCount || 0)).toLocaleString()}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
            Resolved: {(data.summary?.resolvedCount || 0).toLocaleString()}
          </div>
        </div>
        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Unread User Messages</div>
          <div className="text-2xl font-bold text-rose-500 mt-1">
            {(data.summary?.totalUnreadAdmin || 0).toLocaleString()}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">Real-time notification queue</div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => applySentenceCaseChange(e.currentTarget, onSearchChange)}
            placeholder="Search ticket ID, subject, user name, email, or user ID..."
            className="w-full pl-8 pr-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
          />
        </div>

        <select
          value={status}
          onChange={(e) => onStatusChange(e.target.value)}
          className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
        >
          <option value="all">All Statuses</option>
          <option value="open">Open</option>
          <option value="in_progress">In Progress</option>
          <option value="waiting_for_user">Waiting for User</option>
          <option value="resolved">Resolved</option>
          <option value="reopened">Reopened</option>
        </select>

        <select
          value={priority}
          onChange={(e) => onPriorityChange(e.target.value)}
          className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
        >
          <option value="all">All Priorities</option>
          <option value="urgent">Urgent</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>

        <select
          value={category}
          onChange={(e) => onCategoryChange(e.target.value)}
          className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
        >
          <option value="all">All Categories</option>
          {Object.entries(SUPPORT_CATEGORY_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {/* Tickets Table */}
      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg-secondary)] text-[11px] text-[var(--text-muted)] border-b border-[var(--border-default)]">
              <tr>
                <th className="py-3 px-4 font-semibold">Ticket / Issue</th>
                <th className="py-3 px-4 font-semibold">User</th>
                <th className="py-3 px-4 font-semibold">
                  <button type="button" onClick={() => onSortChange('priority')} className="hover:text-[var(--text-primary)] cursor-pointer">
                    Priority {sortBy === 'priority' ? (sortOrder === 'asc' ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th className="py-3 px-4 font-semibold">
                  <button type="button" onClick={() => onSortChange('status')} className="hover:text-[var(--text-primary)] cursor-pointer">
                    Status {sortBy === 'status' ? (sortOrder === 'asc' ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th className="py-3 px-4 font-semibold">
                  <button type="button" onClick={() => onSortChange('lastMessageAt')} className="hover:text-[var(--text-primary)] cursor-pointer">
                    Last Activity {sortBy === 'lastMessageAt' ? (sortOrder === 'asc' ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th className="py-3 px-4 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-default)]">
              {loading && data.tickets.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-[var(--text-muted)]">
                    <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-[#2563EB]" />
                    Loading support tickets...
                  </td>
                </tr>
              ) : data.tickets.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-[var(--text-muted)]">
                    <LifeBuoy className="w-7 h-7 mx-auto mb-2 opacity-60" />
                    No support tickets match the current filters.
                  </td>
                </tr>
              ) : (
                data.tickets.map((t) => {
                  const statusMeta = SUPPORT_STATUS_META[t.status] || SUPPORT_STATUS_META.open;
                  const prioMeta = SUPPORT_PRIORITY_META[t.priority] || SUPPORT_PRIORITY_META.medium;
                  return (
                    <tr
                      key={t.id}
                      onClick={() => setSelectedTicketId(t.id)}
                      className="hover:bg-[var(--bg-secondary)]/50 transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-[#2563EB]">{t.ticketCode}</span>
                          {t.adminUnreadCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold">
                              {t.adminUnreadCount} new
                            </span>
                          )}
                        </div>
                        <div className="font-semibold text-[var(--text-primary)] mt-0.5 line-clamp-1">
                          {t.subject}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {SUPPORT_CATEGORY_LABELS[t.category] || t.category} · {t._count?.messages || 0} msgs ·{' '}
                          {t._count?.attachments || 0} files
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[var(--text-primary)]">{t.user?.name || 'Unknown'}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">{t.user?.email}</div>
                        <div className="font-mono text-[10px] text-[var(--text-muted)]">{t.userId.slice(0, 12)}…</div>
                      </td>
                      <td className="py-3 px-4">
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${prioMeta.badgeClass}`}>
                          {prioMeta.label}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${statusMeta.badgeClass}`}>
                          {statusMeta.label}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-[11px] text-[var(--text-muted)]">
                        <div className="flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {new Date(t.lastMessageAt).toLocaleString()}
                        </div>
                        <div>Created {new Date(t.createdAt).toLocaleDateString()}</div>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedTicketId(t.id);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-[#2563EB]/10 border border-[#2563EB]/30 text-[#2563EB] text-[11px] font-semibold hover:bg-[#2563EB]/20 cursor-pointer"
                        >
                          Open Chat
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-[var(--border-default)] flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>
              Page {page} of {totalPages} ({data.total} total)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => onPageChange(page - 1)}
                className="p-1.5 rounded-lg border border-[var(--border-default)] disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => onPageChange(page + 1)}
                className="p-1.5 rounded-lg border border-[var(--border-default)] disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
