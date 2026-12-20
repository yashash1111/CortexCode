'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ThumbsUp, ThumbsDown, Search, MessageSquare, Sparkles, ChevronLeft, ChevronRight, Star } from 'lucide-react';
import { apiClient } from '@/lib/apiClient';
import { useToast } from '@/providers/ToastProvider';
import type { ChatFeedbackPayload } from './types';

interface SupportFeedbackItem {
  id: string;
  category: string;
  rating: number | null;
  content: string;
  status: 'new' | 'reviewed' | 'resolved' | string;
  adminNotes?: string | null;
  createdAt: string;
  user?: { id: string; name: string; email: string } | null;
  ticket?: { id: string; ticketCode: string; subject: string } | null;
}

interface SupportFeedbackPayload {
  summary: { total: number; newCount: number; reviewedCount: number; resolvedCount: number };
  items: SupportFeedbackItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

interface ChatFeedbackSectionProps {
  data: ChatFeedbackPayload | null;
  loading: boolean;
  feedbackFilter: string;
  contentTypeFilter: string;
  search: string;
  page: number;
  onFeedbackFilterChange: (v: string) => void;
  onContentTypeFilterChange: (v: string) => void;
  onSearchChange: (v: string) => void;
  onPageChange: (p: number) => void;
}

export function ChatFeedbackSection({
  data,
  loading,
  feedbackFilter,
  contentTypeFilter,
  search,
  page,
  onFeedbackFilterChange,
  onContentTypeFilterChange,
  onSearchChange,
  onPageChange,
}: ChatFeedbackSectionProps) {
  const toast = useToast();
  const [subTab, setSubTab] = useState<'chat' | 'support'>('chat');
  const [sfData, setSfData] = useState<SupportFeedbackPayload | null>(null);
  const [sfLoading, setSfLoading] = useState(false);
  const [sfStatus, setSfStatus] = useState('all');
  const [sfCategory, setSfCategory] = useState('all');
  const [sfSearch, setSfSearch] = useState('');
  const [sfSort, setSfSort] = useState<'desc' | 'asc'>('desc');
  const [sfPage, setSfPage] = useState(1);

  const loadSupportFeedback = useCallback(async () => {
    setSfLoading(true);
    try {
      const res = await apiClient.get('/api/support/admin/feedback', {
        timeout: 30000,
        params: {
          status: sfStatus,
          category: sfCategory,
          search: sfSearch,
          sortOrder: sfSort,
          page: sfPage,
          limit: 20,
        },
      });
      if (res.data?.success && res.data?.data) {
        setSfData(res.data.data);
      }
    } catch {
      // ignore transient errors
    } finally {
      setSfLoading(false);
    }
  }, [sfStatus, sfCategory, sfSearch, sfSort, sfPage]);

  useEffect(() => {
    if (subTab === 'support') {
      queueMicrotask(() => {
        void loadSupportFeedback();
      });
    }
  }, [subTab, loadSupportFeedback]);

  const handleUpdateSupportFeedbackStatus = async (id: string, status: string) => {
    try {
      await apiClient.patch(`/api/support/admin/feedback/${id}`, { status });
      toast.showSuccess('Feedback Updated', `Marked feedback as ${status}.`);
      void loadSupportFeedback();
    } catch {
      toast.showError('Update Failed', 'Could not update feedback status.');
    }
  };

  const summary = data?.summary;
  const items = data?.items || [];
  const pagination = data?.pagination;

  return (
    <div className="space-y-6">
      {/* Sub-tab Switcher */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-default)] pb-3">
        <button
          type="button"
          onClick={() => setSubTab('chat')}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
            subTab === 'chat'
              ? 'bg-[#2563EB] text-white'
              : 'bg-[var(--bg-card)] border border-[var(--border-default)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          AI Chat Feedback ({summary?.total ?? 0})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('support')}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
            subTab === 'support'
              ? 'bg-[#2563EB] text-white'
              : 'bg-[var(--bg-card)] border border-[var(--border-default)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          User &amp; Support Feedback {sfData ? `(${sfData.summary.total})` : ''}
        </button>
      </div>

      {subTab === 'support' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5">
              <div className="text-xs font-medium text-[var(--text-muted)]">Total Feedback</div>
              <div className="mt-2 text-2xl font-bold text-[var(--text-primary)]">{sfData?.summary.total ?? 0}</div>
            </div>
            <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5">
              <div className="text-xs font-medium text-[var(--text-muted)]">New</div>
              <div className="mt-2 text-2xl font-bold text-amber-500">{sfData?.summary.newCount ?? 0}</div>
            </div>
            <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5">
              <div className="text-xs font-medium text-[var(--text-muted)]">Reviewed</div>
              <div className="mt-2 text-2xl font-bold text-sky-500">{sfData?.summary.reviewedCount ?? 0}</div>
            </div>
            <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5">
              <div className="text-xs font-medium text-[var(--text-muted)]">Resolved</div>
              <div className="mt-2 text-2xl font-bold text-emerald-500">{sfData?.summary.resolvedCount ?? 0}</div>
            </div>
          </div>

          <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={sfSearch}
                  onChange={(e) => {
                    setSfSearch(e.target.value);
                    setSfPage(1);
                  }}
                  placeholder="Search user, ticket code, category, or feedback..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-primary)]"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={sfStatus}
                  onChange={(e) => {
                    setSfStatus(e.target.value);
                    setSfPage(1);
                  }}
                  className="px-3 py-2 text-xs rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-primary)]"
                >
                  <option value="all">All Statuses</option>
                  <option value="new">New</option>
                  <option value="reviewed">Reviewed</option>
                  <option value="resolved">Resolved</option>
                </select>
                <select
                  value={sfCategory}
                  onChange={(e) => {
                    setSfCategory(e.target.value);
                    setSfPage(1);
                  }}
                  className="px-3 py-2 text-xs rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-primary)]"
                >
                  <option value="all">All Categories</option>
                  <option value="support_experience">Support Experience</option>
                  <option value="bug_report">Bug Report</option>
                  <option value="feature_request">Feature Request</option>
                  <option value="ui_ux">UI / UX</option>
                  <option value="general">General</option>
                </select>
                <select
                  value={sfSort}
                  onChange={(e) => setSfSort(e.target.value === 'asc' ? 'asc' : 'desc')}
                  className="px-3 py-2 text-xs rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-primary)]"
                >
                  <option value="desc">Newest First</option>
                  <option value="asc">Oldest First</option>
                </select>
              </div>
            </div>

            {sfLoading && !sfData?.items.length ? (
              <div className="py-12 text-center text-xs text-[var(--text-muted)]">Loading user feedback...</div>
            ) : !sfData?.items.length ? (
              <div className="py-12 text-center text-xs text-[var(--text-muted)]">No user feedback records found.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-default)] text-[var(--text-muted)]">
                      <th className="py-2.5 px-3 font-medium">User</th>
                      <th className="py-2.5 px-3 font-medium">Category &amp; Rating</th>
                      <th className="py-2.5 px-3 font-medium">Feedback</th>
                      <th className="py-2.5 px-3 font-medium">Ticket</th>
                      <th className="py-2.5 px-3 font-medium">Status</th>
                      <th className="py-2.5 px-3 font-medium">Submitted</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-default)]">
                    {sfData.items.map((row) => (
                      <tr key={row.id} className="hover:bg-[var(--bg-hover)]/40 align-top">
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-medium text-[var(--text-primary)]">{row.user?.name || 'User'}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">{row.user?.email || '—'}</div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-medium text-[var(--text-primary)]">{row.category.replace(/_/g, ' ')}</div>
                          {row.rating && (
                            <div className="inline-flex items-center gap-1 text-[11px] text-amber-500 mt-0.5">
                              <Star className="w-3 h-3 fill-amber-500" /> {row.rating}/5
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 max-w-md">
                          <p className="text-xs text-[var(--text-primary)] whitespace-pre-wrap">{row.content}</p>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-[11px] text-[var(--text-muted)]">
                          {row.ticket ? `${row.ticket.ticketCode}` : '—'}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <select
                            aria-label="Feedback status"
                            value={row.status}
                            onChange={(e) => void handleUpdateSupportFeedbackStatus(row.id, e.target.value)}
                            className="px-2 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[11px] font-medium text-[var(--text-primary)]"
                          >
                            <option value="new">New</option>
                            <option value="reviewed">Reviewed</option>
                            <option value="resolved">Resolved</option>
                          </select>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-[11px] text-[var(--text-muted)]">
                          {new Date(row.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-muted)]">
            <span>Total Rated Responses</span>
            <MessageSquare className="w-4 h-4 text-[var(--accent-primary)]" />
          </div>
          <div className="mt-2 text-2xl font-bold text-[var(--text-primary)]">{summary?.total ?? 0}</div>
        </div>

        <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-muted)]">
            <span>Helpful (Likes)</span>
            <ThumbsUp className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-500">{summary?.likes ?? 0}</div>
        </div>

        <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-muted)]">
            <span>Not Helpful (Dislikes)</span>
            <ThumbsDown className="w-4 h-4 text-rose-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-rose-500">{summary?.dislikes ?? 0}</div>
        </div>

        <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--text-muted)]">
            <span>Satisfaction Rate</span>
            <Sparkles className="w-4 h-4 text-[var(--accent-primary)]" />
          </div>
          <div className="mt-2 text-2xl font-bold text-[var(--text-primary)]">
            {summary ? `${summary.satisfactionRate}%` : '0%'}
          </div>
        </div>
      </div>

      {/* Content Type Breakdown */}
      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Feedback by Content Type</h3>
            <p className="text-xs text-[var(--text-muted)]">
              Click a content category to filter rated AI responses below.
            </p>
          </div>
          {contentTypeFilter !== 'all' && (
            <button
              type="button"
              onClick={() => onContentTypeFilterChange('all')}
              className="text-xs font-medium text-[var(--accent-primary)] hover:underline"
            >
              Clear category filter
            </button>
          )}
        </div>

        {!summary?.byContentType?.length ? (
          <p className="text-xs text-[var(--text-muted)]">No chat feedback has been recorded yet.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {summary.byContentType.map((row) => {
              const active = contentTypeFilter === row.contentType;
              return (
                <button
                  key={row.contentType}
                  type="button"
                  onClick={() => onContentTypeFilterChange(active ? 'all' : row.contentType)}
                  className={`text-left rounded-xl border p-3.5 transition-colors ${
                    active
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/10'
                      : 'border-[var(--border-default)] bg-[var(--bg-secondary)]/40 hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                      {row.contentType}
                    </span>
                    <span className="text-[11px] font-medium text-[var(--text-muted)]">{row.total} rated</span>
                  </div>
                  <div className="mt-2 flex items-center gap-3 text-xs">
                    <span className="inline-flex items-center gap-1 text-emerald-500 font-medium">
                      <ThumbsUp className="w-3 h-3" /> {row.likes}
                    </span>
                    <span className="inline-flex items-center gap-1 text-rose-500 font-medium">
                      <ThumbsDown className="w-3 h-3" /> {row.dislikes}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Filters + Rated Messages Table */}
      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search user, conversation, content type, or response..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by rating"
              value={feedbackFilter}
              onChange={(e) => onFeedbackFilterChange(e.target.value)}
              className="px-3 py-2 text-xs rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-primary)]"
            >
              <option value="all">All Ratings</option>
              <option value="like">Helpful (Like)</option>
              <option value="dislike">Not Helpful (Dislike)</option>
            </select>

            <select
              aria-label="Filter by content type"
              value={contentTypeFilter}
              onChange={(e) => onContentTypeFilterChange(e.target.value)}
              className="px-3 py-2 text-xs rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-primary)]"
            >
              <option value="all">All Content Types</option>
              {(summary?.byContentType || []).map((row) => (
                <option key={row.contentType} value={row.contentType}>
                  {row.contentType} ({row.total})
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading && !items.length ? (
          <div className="py-12 text-center text-xs text-[var(--text-muted)]">Loading chat feedback...</div>
        ) : items.length === 0 ? (
          <div className="py-12 text-center text-xs text-[var(--text-muted)]">
            No matching chat feedback records found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-default)] text-[var(--text-muted)]">
                  <th className="py-2.5 px-3 font-medium">Rating</th>
                  <th className="py-2.5 px-3 font-medium">Content Type</th>
                  <th className="py-2.5 px-3 font-medium">User</th>
                  <th className="py-2.5 px-3 font-medium">Conversation &amp; AI Response</th>
                  <th className="py-2.5 px-3 font-medium">Model</th>
                  <th className="py-2.5 px-3 font-medium whitespace-nowrap">Rated At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {items.map((item) => (
                  <tr key={item.id} className="hover:bg-[var(--bg-hover)]/40 align-top">
                    <td className="py-3 px-3 whitespace-nowrap">
                      {item.feedback === 'like' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-emerald-500/10 text-emerald-500 font-medium">
                          <ThumbsUp className="w-3 h-3" /> Helpful
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-rose-500/10 text-rose-500 font-medium">
                          <ThumbsDown className="w-3 h-3" /> Not Helpful
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="font-medium text-[var(--text-primary)]">{item.contentType}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {item.moduleType} · {item.mode}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="font-medium text-[var(--text-primary)]">{item.user.name || 'User'}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{item.user.email}</div>
                    </td>
                    <td className="py-3 px-3 max-w-md">
                      <div className="font-medium text-[var(--text-primary)] truncate">{item.conversationTitle}</div>
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)] line-clamp-2">{item.contentPreview}</p>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap text-[11px] text-[var(--text-muted)]">
                      {item.model || item.provider || '—'}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap text-[11px] text-[var(--text-muted)]">
                      {new Date(item.feedbackUpdatedAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {pagination && pagination.totalPages > 1 && (
          <div className="flex items-center justify-between pt-2 border-t border-[var(--border-default)] text-xs text-[var(--text-muted)]">
            <span>
              Page {pagination.page} of {pagination.totalPages} ({pagination.total} total)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => onPageChange(page - 1)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border-default)] disabled:opacity-40 hover:bg-[var(--bg-hover)]"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Prev
              </button>
              <button
                type="button"
                disabled={page >= pagination.totalPages}
                onClick={() => onPageChange(page + 1)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--border-default)] disabled:opacity-40 hover:bg-[var(--bg-hover)]"
              >
                Next <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
}
