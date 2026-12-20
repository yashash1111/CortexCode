'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  LifeBuoy,
  Plus,
  Search,
  Send,
  ArrowLeft,
  CheckCircle2,
  RotateCcw,
  Clock,
  Paperclip,
  FileText,
  Image as ImageIcon,
  Loader2,
  X,
  AlertTriangle,
  ShieldCheck,
  MessageSquare,
} from 'lucide-react';
import { ProtectedRoute } from '@/features/auth/ProtectedRoute';
import { apiClient } from '@/lib/apiClient';
import {
  getRealtimeSocket,
  isDuplicateRealtimeEvent,
  type RealtimeAdminEvent,
} from '@/lib/socketClient';
import { useToast } from '@/providers/ToastProvider';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import NotificationBell from '@/components/NotificationBell';
import UserAvatarDropdown from '@/components/UserAvatarDropdown';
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

function UserSupportCenterInner() {
  const toast = useToast();
  const [tickets, setTickets] = useState<SupportTicketSummary[]>([]);
  const [totalUnread, setTotalUnread] = useState(0);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SupportTicketDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Reply state
  const [replyText, setReplyText] = useState('');
  const [replyFiles, setReplyFiles] = useState<File[]>([]);
  const [sendingReply, setSendingReply] = useState(false);
  const [replyProgress, setReplyProgress] = useState<number | null>(null);

  // New Ticket modal state
  const [showNewModal, setShowNewModal] = useState(false);
  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [feedbackCategory, setFeedbackCategory] = useState('support_experience');
  const [feedbackRating, setFeedbackRating] = useState<number>(5);
  const [feedbackContent, setFeedbackContent] = useState('');
  const [submittingFeedback, setSubmittingFeedback] = useState(false);
  const [newSubject, setNewSubject] = useState('');
  const [newCategory, setNewCategory] = useState('account_login');
  const [newCustomReason, setNewCustomReason] = useState('');
  const [newPriority, setNewPriority] = useState('medium');
  const [newMessage, setNewMessage] = useState('');
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [creating, setCreating] = useState(false);
  const [createProgress, setCreateProgress] = useState<number | null>(null);

  // Status confirmation modal
  const [confirmStatus, setConfirmStatus] = useState<'resolved' | 'reopened' | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  // Full-screen attachment viewer
  const [viewerState, setViewerState] = useState<{ attachments: SupportAttachment[]; index: number } | null>(null);
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>({});

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const detailReqSeqRef = useRef(0);
  const hasConnectedOnceRef = useRef(false);

  const loadTickets = useCallback(async () => {
    setListError(null);
    try {
      const res = await apiClient.get('/api/support/tickets', {
        params: {
          status: statusFilter,
          ...(search.trim() ? { search: search.trim() } : {}),
        },
      });
      if (res.data?.success) {
        setTickets(res.data.data.tickets || []);
        setTotalUnread(res.data.data.totalUnread || 0);
      }
    } catch (err: unknown) {
      setListError(getSupportApiError(err, 'Failed to load support tickets.'));
    } finally {
      setLoadingList(false);
    }
  }, [search, statusFilter]);

  const loadDetail = useCallback(async (ticketId: string) => {
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    const seq = ++detailReqSeqRef.current;

    setLoadingDetail(true);
    setFailedThumbIds({});
    try {
      const res = await apiClient.get(`/api/support/tickets/${ticketId}`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted || seq !== detailReqSeqRef.current) return;
      if (res.data?.success) {
        setDetail(res.data.data);
        setTickets((prev) => {
          const target = prev.find((t) => t.id === ticketId);
          const clearedUnread = target?.userUnreadCount || 0;
          if (clearedUnread > 0) {
            setTotalUnread((u) => Math.max(0, u - clearedUnread));
          }
          return prev.map((t) => (t.id === ticketId ? { ...t, userUnreadCount: 0 } : t));
        });
      }
    } catch (err: unknown) {
      const apiErr = err as { name?: string; code?: string };
      if (apiErr?.name === 'CanceledError' || apiErr?.code === 'ERR_CANCELED' || controller.signal.aborted) {
        return;
      }
      toast.showError('Load Failed', getSupportApiError(err, 'Could not load ticket conversation.'));
    } finally {
      if (!controller.signal.aborted && seq === detailReqSeqRef.current) {
        setLoadingDetail(false);
      }
    }
  }, [toast]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadTickets();
    });
  }, [loadTickets]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const tid = params.get('ticket');
    if (tid) {
      queueMicrotask(() => {
        setSelectedId(tid);
      });
    }
  }, []);

  useEffect(() => {
    if (selectedId) {
      queueMicrotask(() => {
        void loadDetail(selectedId);
      });
    }
    return () => {
      detailAbortRef.current?.abort();
    };
  }, [selectedId, loadDetail]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [detail?.messages?.length]);

  // Real-time Socket.IO updates for this user's support tickets
  useEffect(() => {
    const socket = getRealtimeSocket();
    if (!socket) return;
    if (socket.connected) {
      hasConnectedOnceRef.current = true;
    }
    const onUserEvent = (evt: RealtimeAdminEvent) => {
      if (evt?.type !== 'support_ticket') return;
      if (evt.eventId && isDuplicateRealtimeEvent(evt.eventId)) return;
      void loadTickets();
      const evtTicketId = String(evt?.data?.ticketId || evt?.entityId || '');
      if (selectedId && evtTicketId === selectedId) {
        void loadDetail(selectedId);
      }
      if (evt.action === 'admin_reply' || evt.action === 'status_changed') {
        toast.showInfo(evt.title || 'Support Update', evt.summary);
      }
    };
    const onReconnect = () => {
      if (!hasConnectedOnceRef.current) {
        hasConnectedOnceRef.current = true;
        return;
      }
      void loadTickets();
      if (selectedId) void loadDetail(selectedId);
    };
    socket.on('user:event', onUserEvent);
    socket.on('connect', onReconnect);
    return () => {
      socket.off('user:event', onUserEvent);
      socket.off('connect', onReconnect);
    };
  }, [selectedId, loadTickets, loadDetail, toast]);

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    setCreateProgress(0);
    try {
      const form = new FormData();
      form.append('subject', newSubject.trim());
      form.append('category', newCategory);
      if (newCustomReason.trim()) {
        form.append('customReason', newCustomReason.trim());
      }
      const browserTz =
        typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC';
      form.append('timezone', browserTz || 'UTC');
      form.append('priority', newPriority);
      form.append('message', newMessage.trim());
      for (const f of newFiles) {
        form.append('attachments', f);
      }
      const res = await apiClient.post('/api/support/tickets', form, {
        timeout: 60000,
        onUploadProgress: (ev) => {
          if (ev.total) setCreateProgress(Math.round((ev.loaded / ev.total) * 100));
        },
      });
      if (res.data?.success && res.data?.data) {
        const created: SupportTicketDetail = res.data.data;
        toast.showSuccess(
          'Ticket Submitted',
          `Ticket ${created.ticketCode} created. Confirmation email sent with estimated 3-day resolution target.`
        );
        setShowNewModal(false);
        setNewSubject('');
        setNewCategory('account_login');
        setNewCustomReason('');
        setNewPriority('medium');
        setNewMessage('');
        setNewFiles([]);
        setSelectedId(created.id);
        setDetail(created);
        void loadTickets();
      }
    } catch (err: unknown) {
      toast.showError('Submission Failed', getSupportApiError(err, 'Could not submit support ticket.'));
    } finally {
      setCreating(false);
      setCreateProgress(null);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || sendingReply) return;
    if (!replyText.trim() && replyFiles.length === 0) return;

    const draftText = replyText;
    const draftFiles = replyFiles;
    setReplyText('');
    setReplyFiles([]);
    setSendingReply(true);
    setReplyProgress(0);
    try {
      const form = new FormData();
      form.append('message', draftText.trim());
      for (const f of draftFiles) {
        form.append('attachments', f);
      }
      const res = await apiClient.post(`/api/support/tickets/${detail.id}/messages`, form, {
        timeout: 60000,
        onUploadProgress: (ev) => {
          if (ev.total) setReplyProgress(Math.round((ev.loaded / ev.total) * 100));
        },
      });
      if (res.data?.success) {
        if (res.data?.data) setDetail(res.data.data);
        void loadTickets();
      }
    } catch (err: unknown) {
      setReplyText(draftText);
      setReplyFiles(draftFiles);
      toast.showError('Message Failed', getSupportApiError(err, 'Could not send message.'));
    } finally {
      setSendingReply(false);
      setReplyProgress(null);
    }
  };

  const handleConfirmStatusChange = async () => {
    if (!detail || !confirmStatus || updatingStatus) return;
    setUpdatingStatus(true);
    try {
      const res = await apiClient.patch(`/api/support/tickets/${detail.id}/status`, {
        status: confirmStatus,
      });
      if (res.data?.success && res.data?.data) {
        setDetail(res.data.data);
        toast.showSuccess(
          confirmStatus === 'resolved' ? 'Issue Resolved' : 'Ticket Reopened',
          `Ticket ${detail.ticketCode} is now ${confirmStatus}.`
        );
        void loadTickets();
      }
    } catch (err: unknown) {
      toast.showError('Update Failed', getSupportApiError(err, 'Could not update status.'));
    } finally {
      setUpdatingStatus(false);
      setConfirmStatus(null);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)] flex flex-col">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 min-h-16 py-2 px-3 sm:px-6 bg-[var(--bg-card)]/90 backdrop-blur border-b border-[var(--border-default)] flex items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 overflow-hidden">
          <Link
            href="/workspace"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Workspace</span>
          </Link>
          <div className="flex items-center gap-2 min-w-0">
            <div className="hidden sm:flex w-8 h-8 rounded-xl bg-[#2563EB]/15 border border-[#2563EB]/30 items-center justify-center shrink-0">
              <LifeBuoy className="w-4 h-4 text-[#2563EB]" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-bold truncate">Help &amp; Support</h1>
              <p className="text-[11px] text-[var(--text-muted)] hidden sm:block">
                Real-time issue tracking &amp; direct support chat
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowFeedbackModal(true)}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] hover:border-[#2563EB]/40 text-[var(--text-primary)] text-xs font-semibold cursor-pointer shrink-0"
          >
            <span>Feedback</span>
          </button>
          <button
            type="button"
            onClick={() => setShowNewModal(true)}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shadow-sm cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">New Ticket</span>
            <span className="sm:hidden">New</span>
          </button>
          <NotificationBell />
          <ThemeSwitcher />
          <UserAvatarDropdown />
        </div>
      </header>

      {/* Main Two-Pane Support Workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Pane: Ticket List */}
        <section
          className={`lg:col-span-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex flex-col overflow-hidden h-[calc(100vh-8rem)] ${
            selectedId ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="p-4 border-b border-[var(--border-default)] space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Your Tickets ({tickets.length})
              </div>
              {totalUnread > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-[#2563EB] text-white text-[10px] font-bold">
                  {totalUnread} unread
                </span>
              )}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => applySentenceCaseChange(e.currentTarget, setSearch)}
                placeholder="Search ticket ID or subject..."
                className="w-full pl-8 pr-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {['all', 'open', 'in_progress', 'waiting_for_user', 'resolved', 'reopened'].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                    statusFilter === st
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {st === 'all' ? 'All' : SUPPORT_STATUS_META[st]?.label || st}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-default)]">
            {loadingList ? (
              <div className="p-6 space-y-3 animate-pulse">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-16 rounded-xl bg-[var(--bg-secondary)]" />
                ))}
              </div>
            ) : listError ? (
              <div className="p-6 text-center space-y-2 text-xs text-rose-500">
                <AlertTriangle className="w-6 h-6 mx-auto" />
                <div>{listError}</div>
                <button
                  type="button"
                  onClick={() => void loadTickets()}
                  className="px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] text-[var(--text-primary)] font-semibold cursor-pointer"
                >
                  Retry
                </button>
              </div>
            ) : tickets.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <MessageSquare className="w-8 h-8 text-[var(--text-muted)] mx-auto" />
                <div className="text-xs font-semibold text-[var(--text-primary)]">No support tickets yet</div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Report a bug, error, account issue, or feature request and chat directly with our team.
                </p>
                <button
                  type="button"
                  onClick={() => setShowNewModal(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Create First Ticket
                </button>
              </div>
            ) : (
              tickets.map((t) => {
                const statusMeta = SUPPORT_STATUS_META[t.status] || SUPPORT_STATUS_META.open;
                const prioMeta = SUPPORT_PRIORITY_META[t.priority] || SUPPORT_PRIORITY_META.medium;
                const isSelected = selectedId === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedId(t.id)}
                    className={`w-full text-left p-4 transition-colors cursor-pointer space-y-1.5 ${
                      isSelected
                        ? 'bg-[#2563EB]/10 border-l-2 border-l-[#2563EB]'
                        : 'hover:bg-[var(--bg-secondary)]/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-bold text-[#2563EB]">{t.ticketCode}</span>
                      <div className="flex items-center gap-1.5">
                        {t.userUnreadCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-[#2563EB] text-white text-[10px] font-bold">
                            {t.userUnreadCount} new
                          </span>
                        )}
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${statusMeta.badgeClass}`}>
                          {statusMeta.label}
                        </span>
                      </div>
                    </div>
                    <div className="text-xs font-semibold text-[var(--text-primary)] line-clamp-1">{t.subject}</div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                      <span className="flex items-center gap-1.5 truncate">
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${prioMeta.badgeClass}`}>
                          {prioMeta.label}
                        </span>
                        <span className="truncate">
                          {SUPPORT_CATEGORY_LABELS[t.category] || t.category}
                          {t.customReason ? ` — ${t.customReason}` : ''}
                        </span>
                      </span>
                      <span className="flex items-center gap-1 shrink-0">
                        <Clock className="w-3 h-3" />
                        {new Date(t.lastMessageAt).toLocaleDateString()}
                      </span>
                    </div>
                    {t.expectedResolutionAt && t.status !== 'resolved' && (
                      <div className="text-[10px] text-[var(--text-muted)] truncate">
                        Est. resolution: {formatSupportDateTime(t.expectedResolutionAt, t.timezone)}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Right Pane: Chat Thread */}
        <section
          className={`lg:col-span-8 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex flex-col overflow-hidden h-[calc(100vh-8rem)] ${
            selectedId ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {!selectedId ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-[#2563EB]/10 border border-[#2563EB]/25 flex items-center justify-center">
                <LifeBuoy className="w-7 h-7 text-[#2563EB]" />
              </div>
              <h2 className="text-base font-bold">Select a ticket or report a new issue</h2>
              <p className="text-xs text-[var(--text-muted)] max-w-md">
                Every ticket gives you a direct real-time conversation with CortexCode admins, private attachment previews, and instant email &amp; in-app notifications.
              </p>
              <button
                type="button"
                onClick={() => setShowNewModal(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Submit New Support Ticket
              </button>
            </div>
          ) : loadingDetail && !detail ? (
            <div className="flex-1 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
              <Loader2 className="w-4 h-4 animate-spin text-[#2563EB]" /> Loading conversation...
            </div>
          ) : detail ? (
            <>
              {/* Ticket Header */}
              <div className="p-4 border-b border-[var(--border-default)] flex items-start justify-between gap-3 flex-wrap">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setSelectedId(null)}
                      className="lg:hidden p-1 rounded-lg bg-[var(--bg-secondary)] text-[var(--text-secondary)] cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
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
                      {detail.customReason ? ` — ${detail.customReason}` : ''} · Submitted{' '}
                      {formatSupportDateTime(detail.createdAt, detail.timezone)}
                    </div>
                    {detail.expectedResolutionAt && (
                      <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                        <Clock className="w-3 h-3 text-[#2563EB] shrink-0" />
                        <span>
                          Est. resolution target:{' '}
                          <strong className="text-[var(--text-primary)]">
                            {formatSupportDateTime(detail.expectedResolutionAt, detail.timezone)}
                          </strong>{' '}
                          <span className="text-[var(--text-muted)]">(estimated target, not a guaranteed deadline)</span>
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {detail.status !== 'resolved' ? (
                    <button
                      type="button"
                      onClick={() => setConfirmStatus('resolved')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-xs font-semibold hover:bg-emerald-500/20 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Mark Resolved
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-xs font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Resolved · Closed
                    </span>
                  )}
                </div>
              </div>

              {/* Conversation Thread */}
              <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
                {detail.messages.map((msg) => {
                  const isAdmin = msg.senderRole === 'admin';
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isAdmin ? 'items-start' : 'items-end'}`}
                    >
                      <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] mb-1 px-1">
                        {isAdmin && <ShieldCheck className="w-3.5 h-3.5 text-[#2563EB]" />}
                        <span className="font-semibold text-[var(--text-secondary)]">
                          {isAdmin ? `${msg.sender?.name || 'CortexCode Support'} (Admin)` : 'You'}
                        </span>
                        <span>· {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      </div>

                      <div
                        className={`max-w-[85%] rounded-2xl px-4 py-3 text-xs leading-relaxed whitespace-pre-wrap space-y-2.5 ${
                          isAdmin
                            ? 'bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-primary)] rounded-tl-sm'
                            : 'bg-[#2563EB] text-white rounded-tr-sm'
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
                                  onClick={() =>
                                    setViewerState({ attachments: msg.attachments, index: idx })
                                  }
                                  className={`group flex items-center gap-2 p-2 rounded-xl border text-left transition-colors cursor-pointer max-w-[220px] ${
                                    isAdmin
                                      ? 'bg-[var(--bg-card)] border-[var(--border-default)] hover:border-[#2563EB]'
                                      : 'bg-white/15 border-white/25 hover:bg-white/25 text-white'
                                  }`}
                                >
                                  {isImg && !failedThumbIds[att.id] ? (
                                    <img
                                      src={resolveSupportAssetUrl(att.previewUrl)}
                                      alt={att.fileName}
                                      onError={() =>
                                        setFailedThumbIds((prev) => ({ ...prev, [att.id]: true }))
                                      }
                                      className="w-9 h-9 rounded-lg object-cover shrink-0 border border-black/10"
                                    />
                                  ) : (
                                    <div className="w-9 h-9 rounded-lg bg-black/15 flex items-center justify-center shrink-0">
                                      <FileText className="w-4 h-4" />
                                    </div>
                                  )}
                                  <div className="min-w-0">
                                    <div className="text-[11px] font-semibold truncate">{att.fileName}</div>
                                    <div className="text-[10px] opacity-80">
                                      {formatFileSize(att.sizeBytes)} · Click to preview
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

              {/* Reply Composer or Resolved Read-Only Banner */}
              {detail.status === 'resolved' ? (
                <div className="p-4 border-t border-[var(--border-default)] bg-emerald-500/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      This ticket has been resolved and is now closed.
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {detail.resolvedAt
                        ? `Resolved on ${new Date(detail.resolvedAt).toLocaleString()}. `
                        : ''}
                      Create a new support ticket if you need further assistance.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowNewModal(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> New Ticket
                  </button>
                </div>
              ) : (
              <form
                onSubmit={handleSendReply}
                className="p-4 border-t border-[var(--border-default)] bg-[var(--bg-secondary)]/30 space-y-2.5"
              >
                <SupportFilePicker
                  files={replyFiles}
                  onChange={setReplyFiles}
                  uploadProgress={replyProgress}
                  compact
                  disabled={sendingReply}
                />
                <div className="flex items-end gap-2">
                  <textarea
                    rows={2}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSendReply(e);
                      }
                    }}
                    placeholder="Write a message to CortexCode Support... (Enter to send, Shift+Enter for new line)"
                    disabled={sendingReply}
                    className="flex-1 resize-none rounded-xl bg-[var(--bg-card)] border border-[var(--border-default)] px-3.5 py-2.5 text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
                  />
                  <button
                    type="submit"
                    disabled={sendingReply || (!replyText.trim() && replyFiles.length === 0)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    {sendingReply ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    <span>Send</span>
                  </button>
                </div>
              </form>
              )}
            </>
          ) : null}
        </section>
      </main>

      {/* New Ticket Modal */}
      {showNewModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !creating && setShowNewModal(false)}
        >
          <form
            onSubmit={handleCreateTicket}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[var(--border-default)] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <LifeBuoy className="w-4 h-4 text-[#2563EB]" />
                <h2 className="text-sm font-bold">Submit a Support Ticket</h2>
              </div>
              <button
                type="button"
                disabled={creating}
                onClick={() => setShowNewModal(false)}
                className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-secondary)]">Subject *</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={180}
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  placeholder="Brief summary of the issue or request"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-[var(--text-secondary)]">Category</label>
                  <select
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
                  >
                    {Object.entries(SUPPORT_CATEGORY_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-[var(--text-secondary)]">Priority</label>
                  <select
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
              </div>

              {newCategory === 'other' && (
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-[var(--text-secondary)]">
                    Custom Support Reason *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={180}
                    value={newCustomReason}
                    onChange={(e) => setNewCustomReason(e.target.value)}
                    placeholder="Specify your support reason..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-secondary)]">Description *</label>
                <textarea
                  required
                  minLength={5}
                  rows={4}
                  value={newMessage}
                  onChange={(e) => setNewMessage(e.target.value)}
                  placeholder="Explain what happened, steps to reproduce, or what you need help with..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5" /> Attachments (Optional, max 5 files)
                </label>
                <SupportFilePicker
                  files={newFiles}
                  onChange={setNewFiles}
                  uploadProgress={createProgress}
                  disabled={creating}
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-[var(--border-default)] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={creating}
                onClick={() => setShowNewModal(false)}
                className="px-4 py-2 rounded-xl bg-[var(--bg-secondary)] text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
              >
                {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>{creating ? 'Submitting...' : 'Submit Ticket'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Status Confirmation Modal */}
      {confirmStatus && detail && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !updatingStatus && setConfirmStatus(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center gap-2.5">
              {confirmStatus === 'resolved' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-500" />
              ) : (
                <RotateCcw className="w-5 h-5 text-amber-500" />
              )}
              <h3 className="text-sm font-bold">
                {confirmStatus === 'resolved' ? 'Mark Issue as Resolved?' : 'Reopen This Support Ticket?'}
              </h3>
            </div>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {confirmStatus === 'resolved'
                ? `Confirm that ticket ${detail.ticketCode} ("${detail.subject}") has been resolved. You can always reopen it later if the issue returns.`
                : `Reopening ${detail.ticketCode} will immediately notify CortexCode Support admins via email and in-app alerts.`}
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={updatingStatus}
                onClick={() => setConfirmStatus(null)}
                className="px-3.5 py-2 rounded-xl bg-[var(--bg-secondary)] text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={updatingStatus}
                onClick={() => void handleConfirmStatusChange()}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-white text-xs font-semibold cursor-pointer ${
                  confirmStatus === 'resolved'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                {updatingStatus && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {confirmStatus === 'resolved' ? 'Confirm Resolved' : 'Confirm Reopen'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* User Feedback Modal */}
      {showFeedbackModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowFeedbackModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[var(--text-primary)]">Submit Support Feedback</h2>
              <button
                type="button"
                onClick={() => setShowFeedbackModal(false)}
                className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                Close
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!feedbackContent.trim() || submittingFeedback) return;
                setSubmittingFeedback(true);
                try {
                  await apiClient.post('/api/support/feedback', {
                    category: feedbackCategory,
                    rating: feedbackRating,
                    content: feedbackContent.trim(),
                    ticketId: detail?.id || null,
                  });
                  toast.showSuccess('Feedback Submitted', 'Thank you! Your feedback has been recorded for our team.');
                  setFeedbackContent('');
                  setShowFeedbackModal(false);
                } catch (err: unknown) {
                  toast.showError('Feedback Failed', getSupportApiError(err, 'Could not submit feedback.'));
                } finally {
                  setSubmittingFeedback(false);
                }
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">Category</label>
                <select
                  value={feedbackCategory}
                  onChange={(e) => setFeedbackCategory(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
                >
                  <option value="support_experience">Support Experience</option>
                  <option value="bug_report">Bug Report</option>
                  <option value="feature_request">Feature Request</option>
                  <option value="ui_ux">UI / UX</option>
                  <option value="general">General</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">Rating (1–5)</label>
                <select
                  value={feedbackRating}
                  onChange={(e) => setFeedbackRating(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
                >
                  <option value={5}>5 — Excellent</option>
                  <option value={4}>4 — Good</option>
                  <option value={3}>3 — Okay</option>
                  <option value={2}>2 — Needs Improvement</option>
                  <option value={1}>1 — Poor</option>
                </select>
              </div>
              {detail && (
                <div className="text-[11px] text-[var(--text-muted)]">
                  Linked Ticket: <strong className="text-[var(--text-primary)]">{detail.ticketCode}</strong>
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1">Your Feedback</label>
                <textarea
                  rows={4}
                  required
                  value={feedbackContent}
                  onChange={(e) => setFeedbackContent(e.target.value)}
                  placeholder="Share your experience, issue, or suggestion..."
                  className="w-full px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] resize-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowFeedbackModal(false)}
                  className="px-3 py-2 rounded-xl border border-[var(--border-default)] text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingFeedback || !feedbackContent.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {submittingFeedback && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Submit Feedback
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full-Screen Attachment Viewer */}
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

function getSupportApiError(err: unknown, fallback: string): string {
  const apiErr = err as { response?: { data?: { error?: { message?: string } } } };
  return apiErr?.response?.data?.error?.message || fallback;
}

export default function SupportPage() {
  return (
    <ProtectedRoute>
      <UserSupportCenterInner />
    </ProtectedRoute>
  );
}
