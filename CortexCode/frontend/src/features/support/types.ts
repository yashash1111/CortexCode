import { getApiUrl } from '@/lib/apiConfig';

export type SupportStatus = 'open' | 'in_progress' | 'waiting_for_user' | 'resolved' | 'reopened';
export type SupportPriority = 'low' | 'medium' | 'high' | 'urgent';
export type SupportCategory =
  | 'account_login'
  | 'technical_error'
  | 'billing'
  | 'ai_features'
  | 'coding_assessment'
  | 'bug'
  | 'feature_request'
  | 'other'
  | 'error'
  | 'account';

export interface SupportAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  previewUrl: string;
  downloadUrl: string;
  expiresAt?: number;
}

export interface SupportMessage {
  id: string;
  ticketId: string;
  senderId: string;
  senderRole: 'user' | 'admin';
  body: string;
  isReadByUser: boolean;
  isReadByAdmin: boolean;
  createdAt: string;
  sender?: {
    id: string;
    name: string;
    email?: string;
    avatarUrl?: string | null;
  };
  attachments: SupportAttachment[];
}

export interface SupportStatusHistoryItem {
  id: string;
  fromStatus?: string | null;
  toStatus: string;
  changedByRole: 'user' | 'admin';
  note?: string | null;
  createdAt: string;
  changedBy?: { id: string; name: string; email?: string };
}

export interface SupportTicketSummary {
  id: string;
  ticketCode: string;
  userId: string;
  assignedAdminId?: string | null;
  subject: string;
  category: SupportCategory | string;
  customReason?: string | null;
  priority: SupportPriority | string;
  status: SupportStatus | string;
  timezone?: string | null;
  expectedResolutionAt?: string | null;
  internalNotes?: string | null;
  emailDeliveryStatus?: string | null;
  lastEmailError?: string | null;
  lastEmailSentAt?: string | null;
  userUnreadCount: number;
  adminUnreadCount: number;
  lastMessageAt: string;
  resolvedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  user?: {
    id: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
    createdAt?: string;
  };
  assignedAdmin?: {
    id: string;
    name: string;
    email?: string;
  } | null;
  _count?: {
    messages: number;
    attachments: number;
  };
}

export interface SupportTicketDetail extends SupportTicketSummary {
  messages: SupportMessage[];
  statusHistory: SupportStatusHistoryItem[];
}

export const SUPPORT_CATEGORY_LABELS: Record<string, string> = {
  account_login: 'Account / Login Issues',
  account: 'Account / Login Issues',
  technical_error: 'Technical Errors',
  error: 'Technical Errors',
  billing: 'Billing & Payments',
  ai_features: 'AI Features',
  coding_assessment: 'Coding / Assessment Issues',
  bug: 'Bug Reports',
  feature_request: 'Feature Requests',
  other: 'Other',
};

export function formatSupportDateTime(iso?: string | null, preferredTz?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const fallbackTz =
    typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC';
  const timeZone = preferredTz || fallbackTz || 'UTC';
  try {
    return new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
      timeZone,
    }).format(d);
  } catch {
    return d.toLocaleString();
  }
}

export const SUPPORT_STATUS_META: Record<
  string,
  { label: string; badgeClass: string }
> = {
  open: {
    label: 'Open',
    badgeClass: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30',
  },
  in_progress: {
    label: 'In Progress',
    badgeClass: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/30',
  },
  waiting_for_user: {
    label: 'Waiting for User',
    badgeClass: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30',
  },
  resolved: {
    label: 'Resolved',
    badgeClass: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
  },
  reopened: {
    label: 'Reopened',
    badgeClass: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30',
  },
};

export const SUPPORT_PRIORITY_META: Record<
  string,
  { label: string; badgeClass: string }
> = {
  low: {
    label: 'Low',
    badgeClass: 'bg-zinc-500/10 text-zinc-600 dark:text-zinc-300 border-zinc-500/25',
  },
  medium: {
    label: 'Medium',
    badgeClass: 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/25',
  },
  high: {
    label: 'High',
    badgeClass: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30',
  },
  urgent: {
    label: 'Urgent',
    badgeClass: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30',
  },
};

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function resolveSupportAssetUrl(relativePath: string): string {
  if (!relativePath) return '';
  if (/^https?:\/\//i.test(relativePath)) return relativePath;
  const base = getApiUrl();
  return `${base}${relativePath.startsWith('/') ? relativePath : `/${relativePath}`}`;
}
