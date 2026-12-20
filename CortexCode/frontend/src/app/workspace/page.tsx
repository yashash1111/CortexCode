'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import {
  Menu, Sparkles, ChevronDown, Activity, LogOut, X,
  BarChart3, TrendingUp, Zap, MessageSquare, Code2, FileText,
  Search, Target, Bot, ShieldCheck, Briefcase, Share2, Copy, Check, RefreshCw, Link2
} from 'lucide-react';
import NotificationBell, { type AppNotification, type AppNotificationType } from '@/components/NotificationBell';
import UserAvatarDropdown from '@/components/UserAvatarDropdown';
import SignOutModal from '@/components/SignOutModal';
import { resolveModelDefinition } from '@/lib/modelRegistry';
import Sidebar from '@/features/chat/Sidebar';
import EmptyState from '@/features/chat/EmptyState';
import MessageItem from '@/features/chat/MessageItem';
import Composer from '@/features/chat/Composer';
import ModeSelector, { ChatMode } from '@/features/chat/ModeSelector';
import DragDropOverlay from '@/features/chat/DragDropOverlay';
import BackgroundVideo from '@/components/BackgroundVideo';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import { useToast } from '@/providers/ToastProvider';
import { useAuth } from '@/providers/AuthProvider';
import { ProtectedRoute } from '@/features/auth/ProtectedRoute';
import { getApiUrl } from '@/lib/apiConfig';
import { apiClient, getAuthHeaders } from '@/lib/apiClient';
import { getAPIErrorMessage } from '@/lib/aiResponseEngine';
import {
  StreamLifecycleError,
  consumeSseStream,
  createStreamRequestId,
  fetchWithConnectTimeout,
} from '@/features/chat/streamClient';
import type { AttachedFile } from '@/features/chat/types';

import CommandPalette, { WorkspaceTab } from '@/features/workspace/CommandPalette';

function WorkspaceTabSkeleton() {
  return (
    <div className="flex-1 p-6 space-y-4 animate-pulse">
      <div className="h-8 w-56 rounded-xl bg-[var(--bg-secondary)]" />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="h-28 rounded-2xl bg-[var(--bg-secondary)]" />
        <div className="h-28 rounded-2xl bg-[var(--bg-secondary)]" />
        <div className="h-28 rounded-2xl bg-[var(--bg-secondary)]" />
      </div>
      <div className="h-64 rounded-2xl bg-[var(--bg-secondary)]" />
    </div>
  );
}

const GoalTracker = dynamic(() => import('@/features/workspace/GoalTracker'), {
  loading: () => <WorkspaceTabSkeleton />,
});
const MultiAgentView = dynamic(() => import('@/features/workspace/MultiAgentView'), {
  loading: () => <WorkspaceTabSkeleton />,
});
const SecuritySettingsView = dynamic(() => import('@/features/workspace/SecuritySettingsView'), {
  loading: () => <WorkspaceTabSkeleton />,
});
const MockInterviewHub = dynamic(() => import('@/features/mock-interviews/MockInterviewHub'), {
  loading: () => <WorkspaceTabSkeleton />,
});
const ResumeAnalyzerView = dynamic(() => import('@/features/resume-analyzer/ResumeAnalyzerView'), {
  loading: () => <WorkspaceTabSkeleton />,
});

const createId = (prefix: string) => `${prefix}-${Date.now()}`;

function WorkspaceContent() {
  const router = useRouter();
  const toast = useToast();
  const { user, logout } = useAuth();

  // Sidebar & Responsive State
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Workspace Tab & Command Palette State
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState<WorkspaceTab>('chat');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const tab = new URLSearchParams(window.location.search).get('tab') as WorkspaceTab | null;
      const routeMap: Record<string, string> = {
        goals: '/goals',
        agents: '/multi-agent',
        security: '/security',
        'mock-interview': '/mock-interview',
        'resume-analyzer': '/resume-analyzer',
      };
      if (tab && routeMap[tab]) {
        router.replace(routeMap[tab]);
      }
    }
  }, [router]);
  const [showCmdPalette, setShowCmdPalette] = useState(false);

  // Mode State
  const [activeMode, setActiveMode] = useState<ChatMode>('chat');

  // File attachment state
  const [attachedFiles, setAttachedFiles] = useState<AttachedFile[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  // ── Per-user isolated localStorage keys ──────────────────────────────────
  const userScope = (user?.id || user?.email || 'guest').toLowerCase().replace(/[^a-z0-9._@-]/g, '_');
  const STORAGE_CONVS_KEY = `cortexcode_conversations_${userScope}`;
  const STORAGE_ACTIVE_KEY = `cortexcode_active_conv_${userScope}`;
  const msgKey = (id: string) => `cortexcode_msgs_${userScope}_${id}`;
  const MEMORIES_KEY = `cortexcode_user_memories_${userScope}`;
  const MEMORIES_ENABLED_KEY = `cortexcode_memory_enabled_${userScope}`;

  const saveConversations = (convs: Record<string, unknown[]>) => {
    try { localStorage.setItem(STORAGE_CONVS_KEY, JSON.stringify(convs)); } catch { /* ignore */ }
  };
  const saveMessages = (id: string, msgs: unknown[]) => {
    try { localStorage.setItem(msgKey(id), JSON.stringify(msgs)); } catch { /* ignore */ }
  };
  // ──────────────────────────────────────────────────────────────────────────

  // Static defaults — MUST match server render to avoid hydration mismatch.
  // localStorage is loaded in a post-mount useEffect below.
  type WorkspaceConversation = {
    id: string;
    title: string;
    group: string;
    model?: string;
    updatedAt: string;
  };
  type WorkspaceMessage = {
    id: string;
    role: 'user' | 'assistant' | 'system';
    content: string;
    mode?: string;
    timestamp: string;
    isStreaming?: boolean;
    isThinking?: boolean;
    thinkingText?: string;
    isIncomplete?: boolean;
    errorMessage?: string;
    feedback?: 'like' | 'dislike';
    attachedFiles?: AttachedFile[];
    attachments?: Array<{
      id?: string;
      type?: string;
      name?: string;
      mimeType?: string;
      preview?: string;
      fullUrl?: string;
      sourceUrl?: string;
      prompt?: string;
      provider?: string;
      model?: string;
      isGeneratedImage?: boolean;
    }>;
  };
  const DEFAULT_CONV_ID = 'conv-1';
  const DEFAULT_WELCOME_MSG: WorkspaceMessage[] = [{
    id: 'msg-init-1', role: 'assistant',
    content: `Welcome to CortexCode! 👋 I'm your AI Coding & Learning Assistant.\n\nI can help you with:\n\n- Writing and reviewing code in any language\n- Debugging errors and fixing broken code\n- Explaining programming concepts clearly\n- Generating structured study notes\n- Preparing for technical interviews\n\nSelect a mode below the chat box to tailor my responses, or just start typing your question. What would you like to work on today?`,
    timestamp: 'Just now'
  }];
  const DEFAULT_CONVERSATIONS: Record<string, WorkspaceConversation[]> = {
    'Today': [{ id: DEFAULT_CONV_ID, title: 'Welcome Chat', group: 'Today', model: 'CortexCode AI (GPT-4o)', updatedAt: '2024-01-01T00:00:00.000Z' }],
    'Yesterday': [], 'Previous 7 Days': [], 'Previous 30 Days': [], 'Older': []
  };

  const [conversations, setConversations] = useState<Record<string, WorkspaceConversation[]>>(DEFAULT_CONVERSATIONS);
  const [activeConvId, setActiveConvId] = useState<string | null>(DEFAULT_CONV_ID);
  const [messages, setMessages] = useState<WorkspaceMessage[]>(DEFAULT_WELCOME_MSG);
  const [hydrated, setHydrated] = useState(false);
  const [inputMessage, setInputMessage] = useState('');
  const chatRequestIdRef = useRef(0);
  const autoCreateConvRef = useRef<string | null>(null);
  const backendOfflineRef = useRef(
    typeof window !== 'undefined' && sessionStorage.getItem('cortexcode_backend_offline') === '1'
  );

  // Fast startup probe so the first chat/image message never stalls waiting for an offline backend
  useEffect(() => {
    fetch('/api/backend-health', { signal: AbortSignal.timeout(5000) })
      .then((r) => {
        if (!r.ok) {
          backendOfflineRef.current = true;
          sessionStorage.setItem('cortexcode_backend_offline', '1');
        } else {
          backendOfflineRef.current = false;
          sessionStorage.removeItem('cortexcode_backend_offline');
        }
      })
      .catch(() => {
        backendOfflineRef.current = true;
        try { sessionStorage.setItem('cortexcode_backend_offline', '1'); } catch { /* ignore */ }
      });
  }, []);

  // Hydrate from localStorage AFTER mount (client-only, avoids SSR mismatch)
  useEffect(() => {
    queueMicrotask(() => {
      try {
        const savedDraft = localStorage.getItem('cortexcode_draft_input_v1');
        if (savedDraft) setInputMessage(savedDraft);
        const savedSearch = localStorage.getItem('cortexcode_sidebar_search_v1');
        if (savedSearch) setSearchQuery(savedSearch);

        const savedConvs = localStorage.getItem(STORAGE_CONVS_KEY);
        const parsedConvs: Record<string, WorkspaceConversation[]> = savedConvs
          ? JSON.parse(savedConvs)
          : DEFAULT_CONVERSATIONS;

        const shouldStartNewChat = localStorage.getItem('cortexcode_start_new_chat') === '1';
        const urlParams = new URLSearchParams(window.location.search);
        const hasRequestedChat = Boolean(urlParams.get('chat') || urlParams.get('conversationId'));
        if (shouldStartNewChat || !hasRequestedChat) {
          localStorage.removeItem(STORAGE_ACTIVE_KEY);
          setConversations(parsedConvs);
          setActiveConvId(null);
          setMessages([]);
        } else {
          const savedActiveId = localStorage.getItem(STORAGE_ACTIVE_KEY);
          if (savedConvs) setConversations(parsedConvs);
          if (savedActiveId && savedActiveId !== DEFAULT_CONV_ID && !savedActiveId.startsWith('conv-')) {
            setActiveConvId(savedActiveId);
            const savedMsgs = localStorage.getItem(msgKey(savedActiveId));
            setMessages(savedMsgs ? JSON.parse(savedMsgs) : []);
          } else {
            setActiveConvId(null);
            setMessages([]);
          }
        }
      } catch { /* ignore */ }
      setHydrated(true);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist conversations whenever they change (after hydration)
  useEffect(() => {
    if (hydrated) saveConversations(conversations);
  }, [conversations, hydrated]);

  // Persist messages whenever they change (after hydration)
  useEffect(() => {
    if (hydrated && activeConvId) saveMessages(activeConvId, messages);
  }, [messages, activeConvId, hydrated]);

  // Persist active conversation id
  useEffect(() => {
    if (hydrated) {
      try {
        if (activeConvId) {
          localStorage.setItem(STORAGE_ACTIVE_KEY, activeConvId);
        } else {
          localStorage.removeItem(STORAGE_ACTIVE_KEY);
        }
      } catch { /* ignore */ }
    }
  }, [activeConvId, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      if (searchQuery) {
        localStorage.setItem('cortexcode_sidebar_search_v1', searchQuery);
      } else {
        localStorage.removeItem('cortexcode_sidebar_search_v1');
      }
    } catch { /* ignore */ }
  }, [searchQuery, hydrated]);

  // Model & AI Generation State
  const [selectedModel, setSelectedModel] = useState('CortexCode AI (Gemini Pro)');
  const [showSignOutModal, setShowSignOutModal] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const userKey = user?.email ? `cortexcode_selected_model_${user.email.toLowerCase()}` : null;
      const saved = (userKey && localStorage.getItem(userKey)) || localStorage.getItem('cortexcode_selected_model');
      if (saved) {
        queueMicrotask(() => {
          setSelectedModel(saved);
        });
      }
    } catch { /* ignore */ }
  }, [user?.email]);

  const handleSelectModel = (model: string) => {
    setSelectedModel(model);
    try {
      localStorage.setItem('cortexcode_selected_model', model);
      if (user?.email) {
        localStorage.setItem(`cortexcode_selected_model_${user.email.toLowerCase()}`, model);
      }
    } catch { /* ignore */ }
  };

  useEffect(() => {
    if (!hydrated) return;
    try {
      if (inputMessage) {
        localStorage.setItem('cortexcode_draft_input_v1', inputMessage);
      } else {
        localStorage.removeItem('cortexcode_draft_input_v1');
      }
    } catch { /* ignore */ }
  }, [inputMessage, hydrated]);
  const [isGenerating, setIsGenerating] = useState(false);
  const isGeneratingRef = useRef(false);
  const activeStreamReqIdRef = useRef<string | null>(null);
  const activeConvIdRef = useRef<string | null>(activeConvId);
  const abortControllerRef = useRef<AbortController | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    activeConvIdRef.current = activeConvId;
  }, [activeConvId]);

  useEffect(() => {
    return () => {
      activeStreamReqIdRef.current = null;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      isGeneratingRef.current = false;
    };
  }, []);

  // Settings Modal State
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  const pushNotification = useCallback((type: AppNotificationType, title: string, description: string) => {
    const item: AppNotification = {
      id: createId('notif'),
      type,
      title,
      description,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      read: false,
    };
    setNotifications(prev => {
      const next = [item, ...prev].slice(0, 25);
      try { localStorage.setItem('cortexcode_notifications_v1', JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      try {
        const raw = localStorage.getItem('cortexcode_notifications_v1');
        if (raw) {
          const parsed = JSON.parse(raw) as AppNotification[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            setNotifications(parsed);
            return;
          }
        }
        const initial: AppNotification = {
          id: createId('notif'),
          type: 'system',
          title: 'CortexCode Workspace Ready',
          description: 'Live Gemini AI streaming and external image search are active.',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          read: false,
        };
        setNotifications([initial]);
      } catch { /* ignore */ }
    });
  }, []);
  const [settingsTab, setSettingsTab] = useState<'profile' | 'dashboard'>('profile');

  // Usage Stats
  const [usageStats, setUsageStats] = useState({
    tokensUsed: 142850,
    conversationsStarted: 23,
    snippetsGenerated: 48,
    debuggingSessions: 12,
    daysActive: 7,
    monthlyActivity: [12, 8, 15, 22, 9, 18, 30, 24, 16, 28, 35, 20, 14, 40, 32, 26, 18, 22, 38, 45, 20, 17, 29, 34, 28, 42, 19, 33, 27, 48]
  });

  // User Profile
  const [userProfile, setUserProfile] = useState({
    name: 'Developer',
    email: 'developer@cortex.ai',
    role: 'Software Engineer',
    plan: 'Free Plan',
  });

  useEffect(() => {
    queueMicrotask(() => {
      if (user) {
        setUserProfile(prev => ({
          ...prev,
          name: user.name || prev.name,
          email: user.email || prev.email,
          role: user.role || prev.role,
          plan: user.entitlement?.isPro ? 'Pro Member' : 'Free Plan',
        }));
      } else {
        try {
          const rawUser = localStorage.getItem('cortexcode_user');
          if (rawUser) {
            const u = JSON.parse(rawUser);
            setUserProfile(prev => ({
              ...prev,
              name: u.name || prev.name,
              email: u.email || prev.email,
              role: u.role || prev.role
            }));
          }
        } catch { /* ignore */ }
      }
    });
  }, [user]);

  // Scroll to bottom of chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isGenerating]);

  // Sync conversations from Prisma backend when authenticated (+ load direct ?chat= link)
  useEffect(() => {
    if (!user) return;
    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const requestedChatId = params?.get('chat') || params?.get('conversationId') || null;
    const forceNewChat =
      typeof window !== 'undefined' && localStorage.getItem('cortexcode_start_new_chat') === '1';
    if (forceNewChat && typeof window !== 'undefined') {
      localStorage.removeItem('cortexcode_start_new_chat');
    }

    if (!forceNewChat && requestedChatId && requestedChatId !== DEFAULT_CONV_ID) {
      apiClient
        .get(`/api/conversations/${encodeURIComponent(requestedChatId)}`)
        .then((res) => {
          const conv = res.data?.data as { id: string; title?: string; messages?: WorkspaceMessage[] } | undefined;
          if (conv?.id) {
            setActiveConvId(conv.id);
            setMessages(Array.isArray(conv.messages) ? conv.messages : []);
            setActiveWorkspaceTab('chat');
          }
        })
        .catch((err: unknown) => {
          const status = (err as { response?: { status?: number } })?.response?.status;
          if (status === 403) {
            toast.showError('Access Denied', 'You do not have permission to view this private chat.');
          } else {
            toast.showError('Conversation Not Found', 'This chat link does not exist or is no longer available.');
          }
        });
    } else {
      const initKey = `${user.id || user.email}:${forceNewChat ? 'login' : 'entry'}`;
      if (autoCreateConvRef.current !== initKey) {
        autoCreateConvRef.current = initKey;
        setActiveConvId(null);
        setMessages([]);
        setActiveWorkspaceTab('chat');
        apiClient
          .post('/api/conversations', {
            title: 'New Conversation',
            model: selectedModel,
          })
          .then((res) => {
            const created = res.data?.data as WorkspaceConversation | undefined;
            if (created?.id) {
              setConversations((prev) => ({
                ...prev,
                Today: [created, ...(prev.Today || []).filter((c) => c.id !== created.id)],
              }));
              setActiveConvId(created.id);
              setMessages([]);
              if (typeof window !== 'undefined') {
                window.history.replaceState(null, '', `/workspace?chat=${encodeURIComponent(created.id)}`);
              }
            }
          })
          .catch(() => {
            // Keep clean empty state if backend creation fails transiently
          });
      }
    }

    apiClient
      .get('/api/conversations')
      .then((res) => {
        const grouped = res.data?.data as Record<string, WorkspaceConversation[]> | undefined;
        if (!grouped) return;
        const total = Object.values(grouped).reduce((acc, arr) => acc + arr.length, 0);
        if (total > 0) {
          setConversations((prev) => {
            const todayPending = (prev.Today || []).filter(
              (c) => !Object.values(grouped).flat().some((g) => g.id === c.id)
            );
            return {
              ...grouped,
              Today: [...todayPending, ...(grouped.Today || [])],
            };
          });
        }
      })
      .catch(() => {
        // Keep local state if backend fetch fails
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.email]);

  // Handle New Chat Creation (always backed by a real DB UUID URL)
  const handleNewChat = async () => {
    if (abortControllerRef.current) {
      activeStreamReqIdRef.current = null;
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
      isGeneratingRef.current = false;
      setIsGenerating(false);
    }
    try {
      const res = await apiClient.post('/api/conversations', {
        title: 'New Conversation',
        model: selectedModel,
      });
      const created = res.data?.data as WorkspaceConversation | undefined;
      if (created?.id) {
        setConversations(prev => ({
          ...prev,
          'Today': [created, ...(prev['Today'] || [])]
        }));
        setActiveConvId(created.id);
        setMessages([]);
        if (typeof window !== 'undefined') {
          window.history.replaceState(null, '', `/workspace?chat=${encodeURIComponent(created.id)}`);
        }
        toast.showSuccess('New Conversation Started', 'Ask CortexCode AI anything!');
        return;
      }
    } catch {
      toast.showError('Could Not Create Chat', 'Please check your connection and try again.');
      return;
    }
    toast.showError('Could Not Create Chat', 'Unexpected response while creating conversation.');
  };

  // Handle Select Conversation
  const handleSelectConversation = async (id: string) => {
    if (abortControllerRef.current) {
      activeStreamReqIdRef.current = null;
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
      isGeneratingRef.current = false;
      setIsGenerating(false);
    }
    activeConvIdRef.current = id;
    setActiveConvId(id);
    if (id === DEFAULT_CONV_ID || id.startsWith('conv-')) {
      try {
        const raw = localStorage.getItem(`cortexcode_msgs_${id}`);
        setMessages(raw ? JSON.parse(raw) : []);
      } catch {
        setMessages([]);
      }
      return;
    }
    if (typeof window !== 'undefined' && id) {
      window.history.replaceState(null, '', `/workspace?chat=${encodeURIComponent(id)}`);
    }
    try {
      const res = await apiClient.get(`/api/conversations/${id}`);
      const conv = res.data?.data as { title?: string; messages?: WorkspaceMessage[] } | undefined;
      if (conv?.messages) {
        setMessages(conv.messages);
        if (conv.title) toast.showInfo('Conversation Loaded', `Opened "${conv.title}"`);
        return;
      }
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 403) {
        toast.showError('Access Denied', 'You do not have permission to access this conversation.');
        return;
      }
      if (status === 404) {
        toast.showError('Not Found', 'This conversation could not be found.');
        return;
      }
      // Fallback to localStorage cache only on offline/network errors
    }

    try {
      const raw = localStorage.getItem(`cortexcode_msgs_${id}`);
      setMessages(raw ? JSON.parse(raw) : []);
    } catch { setMessages([]); }

    let found: WorkspaceConversation | null = null;
    Object.values(conversations).forEach(list => {
      const match = list.find(c => c.id === id);
      if (match) found = match;
    });
    if (found) {
      toast.showInfo('Conversation Loaded', `Opened "${(found as WorkspaceConversation).title}"`);
    }
  };

  // Per-Conversation Share Modal State
  const [shareModalConv, setShareModalConv] = useState<{ id: string; title: string } | null>(null);
  const [shareUrl, setShareUrl] = useState<string>('');
  const [shareExpiresHours, setShareExpiresHours] = useState<number>(168);
  const [shareExpiresAt, setShareExpiresAt] = useState<string | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const shareInputRef = useRef<HTMLInputElement>(null);

  const generateShareLinkForConv = async (convId: string, hours: number) => {
    setShareBusy(true);
    setShareCopied(false);
    try {
      const res = await apiClient.post(`/api/conversations/${encodeURIComponent(convId)}/share`, {
        expiresInHours: hours > 0 ? hours : undefined,
      });
      const token = res.data?.data?.token as string | undefined;
      const expiresAt = (res.data?.data?.expiresAt as string | null) || null;
      if (token && typeof window !== 'undefined') {
        const url = `${window.location.origin}/shared/${encodeURIComponent(token)}`;
        setShareUrl(url);
        setShareExpiresAt(expiresAt);
        try {
          await navigator.clipboard?.writeText(url);
          setShareCopied(true);
          toast.showSuccess('Share Link Created', 'Read-only live share link copied to clipboard.');
        } catch {
          toast.showInfo('Share Link Created', 'Copy the link below to share this conversation.');
        }
      }
    } catch {
      toast.showError('Share Failed', 'Could not generate a share link for this conversation.');
    } finally {
      setShareBusy(false);
    }
  };

  const openShareModal = (conv: { id: string; title: string }) => {
    setShareModalConv(conv);
    setShareUrl('');
    setShareExpiresAt(null);
    setShareCopied(false);
    void generateShareLinkForConv(conv.id, shareExpiresHours);
  };

  const handleRevokeShare = async () => {
    if (!shareModalConv) return;
    setShareBusy(true);
    try {
      await apiClient.delete(`/api/conversations/${encodeURIComponent(shareModalConv.id)}/share`);
      setShareUrl('');
      setShareExpiresAt(null);
      setShareCopied(false);
      toast.showSuccess('Share Link Revoked', 'Existing share links for this chat are now invalid.');
    } catch {
      toast.showError('Revoke Failed', 'Could not revoke the share link.');
    } finally {
      setShareBusy(false);
    }
  };

  const handleCopyShareUrl = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareCopied(true);
      toast.showSuccess('Copied', 'Share link copied to clipboard.');
    } catch {
      shareInputRef.current?.select();
      toast.showInfo('Manual Copy', 'Press Ctrl/Cmd+C to copy the selected share link.');
    }
  };

  // Handle Rename Conversation
  const handleRenameConversation = (id: string, newTitle: string) => {
    setConversations(prev => {
      const updated: Record<string, WorkspaceConversation[]> = {};
      Object.keys(prev).forEach(group => {
        updated[group] = prev[group].map(c => c.id === id ? { ...c, title: newTitle } : c);
      });
      return updated;
    });
    apiClient.patch(`/api/conversations/${id}`, { title: newTitle }).catch(() => {});
  };

  // Handle Delete Conversation
  const handleDeleteConversation = (id: string) => {
    setConversations(prev => {
      const updated: Record<string, WorkspaceConversation[]> = {};
      Object.keys(prev).forEach(group => {
        updated[group] = prev[group].filter(c => c.id !== id);
      });
      return updated;
    });
    if (activeConvId === id) {
      setActiveConvId(null);
      setMessages([]);
    }
    try { localStorage.removeItem(`cortexcode_msgs_${id}`); } catch { /* ignore */ }
    apiClient.delete(`/api/conversations/${id}`).catch(() => {});
  };

  // Auto-title a conversation from first user message
  const autoTitleConversation = (id: string, prompt: string) => {
    const words = prompt.trim().split(/\s+/).slice(0, 6).join(' ');
    const title = words.length > 3 ? words : prompt.substring(0, 40);
    handleRenameConversation(id, title);
  };

  // Handle Clear All Chats
  const handleClearAllChats = () => {
    apiClient.delete('/api/conversations').catch(() => {});
    try {
      const keys = Object.keys(localStorage);
      keys.forEach(k => {
        if (k.startsWith('cortexcode_msgs_') || k === STORAGE_CONVS_KEY || k === STORAGE_ACTIVE_KEY) {
          localStorage.removeItem(k);
        }
      });
    } catch { /* ignore */ }

    setConversations({
      'Today': [],
      'Yesterday': [], 'Previous 7 Days': [], 'Previous 30 Days': [], 'Older': []
    });
    setActiveConvId(null);
    setMessages([]);
    toast.showSuccess('Cleared', 'All chats have been cleared.');
  };

  // Handle Archive Conversation
  const handleArchiveConversation = (id: string) => {
    setConversations(prev => {
      const updated: Record<string, WorkspaceConversation[]> = {};
      Object.keys(prev).forEach(group => {
        updated[group] = prev[group].filter(c => c.id !== id);
      });
      return updated;
    });
    if (activeConvId === id) {
      setActiveConvId(null);
      setMessages([]);
    }
    apiClient.patch(`/api/conversations/${id}`, { archived: true }).catch(() => {});
  };

  // Handle Mode Change
  const handleModeChange = (mode: ChatMode) => {
    setActiveMode(mode);
    const modeNames: Record<ChatMode, string> = {
      chat: '💬 Chat',
      debug: '🐛 Debug',
      explain: '📚 Explain',
      notes: '📝 Notes',
      review: '🔍 Review',
      image: '🎨 Image',
    };
    pushNotification('action', 'Mode Switched', `${modeNames[mode]} mode is now active.`);
  };

  // Handle Send Message with Real Backend SSE Streaming
  const handleSendMessage = async (
    customPrompt?: string,
    files?: AttachedFile[],
    overrideBaseMessages?: WorkspaceMessage[]
  ) => {
    const prompt = customPrompt || inputMessage;
    const currentFiles = files || attachedFiles;
    if (!prompt.trim() && currentFiles.length === 0) return;
    if (isGenerating || isGeneratingRef.current) return;
    isGeneratingRef.current = true;

    let resolvedConvId = activeConvId;

    if (!resolvedConvId || resolvedConvId === DEFAULT_CONV_ID || resolvedConvId.startsWith('conv-')) {
      try {
        const res = await apiClient.post('/api/conversations', {
          title: 'New Conversation',
          model: selectedModel,
        }, { timeout: 15000 });
        const created = res.data?.data as WorkspaceConversation | undefined;
        if (created?.id) {
          const prevId = resolvedConvId;
          setConversations(prev => ({
            ...prev,
            'Today': [created, ...(prev['Today'] || []).filter(c => c.id !== prevId)]
          }));
          setActiveConvId(created.id);
          resolvedConvId = created.id;
          if (typeof window !== 'undefined') {
            window.history.replaceState(null, '', `/workspace?chat=${encodeURIComponent(created.id)}`);
          }
        }
      } catch {
        if (!resolvedConvId) {
          const newId = createId('conv');
          setConversations(prev => ({
            ...prev,
            'Today': [{ id: newId, title: 'New Conversation', group: 'Today', model: selectedModel, updatedAt: new Date().toISOString() }, ...(prev['Today'] || [])]
          }));
          setActiveConvId(newId);
          resolvedConvId = newId;
        }
      }
    }
    const targetConvId = resolvedConvId!;

    const userMsg: WorkspaceMessage = {
      id: createId('msg'),
      role: 'user',
      mode: activeMode,
      content: prompt || `Analyze ${currentFiles.length === 1 ? currentFiles[0].name : `${currentFiles.length} files`}`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      attachedFiles: currentFiles.length > 0 ? currentFiles : undefined
    };

    const tempAiMsgId = createId('msg-ai-temp');
    const tempAiMsg: WorkspaceMessage = {
      id: tempAiMsgId,
      role: 'assistant',
      mode: activeMode,
      content: '',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isThinking: true,
      isStreaming: true,
      thinkingText: `Running ${activeMode.toUpperCase()} mode...`
    };

    setMessages(prev => {
      const base = overrideBaseMessages ?? prev;
      const userMessages = base.filter(m => m.role === 'user');
      if (userMessages.length === 0 && targetConvId) {
        setTimeout(() => autoTitleConversation(targetConvId, userMsg.content), 0);
      }
      return [...base, userMsg, tempAiMsg];
    });

    setInputMessage('');
    setAttachedFiles([]);
    setIsGenerating(true);

    setUsageStats(prev => ({
      ...prev,
      debuggingSessions: activeMode === 'debug' ? prev.debuggingSessions + 1 : prev.debuggingSessions,
    }));

    const fileContext = currentFiles.length > 0 ? buildFileContext(currentFiles) : '';
    const fullPrompt = fileContext ? `${fileContext}\n\nUser request: ${userMsg.content}` : userMsg.content;

    const controller = new AbortController();
    abortControllerRef.current = controller;

    const isImageRequest =
      activeMode === 'image' ||
      (currentFiles.length === 0 &&
        (/\b(generate|create|draw|make|design|render|paint|illustrate|find|search|fetch|show\s+me|get)\b.*\b(image|picture|photo|pic|illustration|artwork|logo|icon|banner|poster|wallpaper|avatar)\b/i.test(
          userMsg.content
        ) ||
          /^(image|photo|picture|pic)\s+(of|for)\s+/i.test(userMsg.content)));

    if (isImageRequest) {
      setMessages(prev =>
        prev.map(m => (m.id === tempAiMsgId ? { ...m, thinkingText: 'Generating image...' } : m))
      );
      try {
        const excludeUrls = messages
          .flatMap((m) => m.attachments || [])
          .map((a) => a.sourceUrl)
          .filter((u): u is string => Boolean(u));

        const attachedRefs = currentFiles
          .filter((f) => f.type === 'image' && typeof f.preview === 'string' && f.preview.startsWith('data:'))
          .map((f) => {
            const [meta, b64] = f.preview!.split(',');
            const mimeMatch = meta.match(/data:([^;]+);/);
            return { mimeType: mimeMatch?.[1] || f.mimeType || 'image/png', data: b64 || '', role: 'user_upload' };
          })
          .filter((r) => Boolean(r.data));

        // Multi-turn image edit support: if no new image is attached and user asks to edit/modify, attach the previous image
        const isFollowUpEdit =
          attachedRefs.length === 0 &&
          /\b(edit|change|modify|replace|remove|delete|add|turn|make\s+(it|the)|swap|recolor|background|same\s+but|keep\s+the)\b/i.test(
            userMsg.content
          );

        const lastImageAtt = isFollowUpEdit
          ? [...messages]
              .reverse()
              .flatMap((m) => m.attachments || [])
              .find((a) => a.type === 'image' && typeof a.preview === 'string' && a.preview.startsWith('data:'))
          : undefined;

        const referenceImages =
          attachedRefs.length > 0
            ? attachedRefs
            : lastImageAtt?.preview
            ? (() => {
                const [meta, b64] = lastImageAtt.preview!.split(',');
                const mimeMatch = meta.match(/data:([^;]+);/);
                return b64
                  ? [{ mimeType: mimeMatch?.[1] || lastImageAtt.mimeType || 'image/png', data: b64, role: 'edit_base' }]
                  : [];
              })()
            : [];

        const imgRes = await fetch('/api/generate-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({ prompt: userMsg.content, excludeUrls, mode: activeMode, referenceImages }),
        });
        const imgJson = await imgRes.json().catch(() => ({}));
        if (!imgRes.ok || !imgJson?.success) {
          throw new Error(imgJson?.error?.message || 'Image generation failed.');
        }

        if (imgJson?.data?.needsClarification) {
          setMessages(prev =>
            prev.map(m =>
              m.id === tempAiMsgId
                ? {
                    ...m,
                    isThinking: false,
                    isStreaming: false,
                    content: imgJson.data.clarificationQuestion || 'Please describe the subject, style, and details you want in the image.',
                  }
                : m
            )
          );
          return;
        }

        if (!imgJson?.data?.imageUrl) {
          throw new Error('Image provider returned no image.');
        }

        const { imageUrl, mimeType, sourceUrl, title, provider, model, isGenerated, verification, references } = imgJson.data as {
          imageUrl: string;
          mimeType?: string;
          sourceUrl?: string;
          title?: string;
          provider: string;
          model: string;
          isGenerated?: boolean;
          verification?: { status?: string; notes?: string } | null;
          references?: Array<{ title?: string; provider?: string; sourceUrl?: string }>;
        };

        const qaNote =
          isGenerated && verification?.status === 'partial' && verification?.notes
            ? `\n\n_Quality check note: ${verification.notes}_`
            : '';
        const refNote =
          Array.isArray(references) && references.length > 0
            ? `\n\n_References: ${references.map((r) => r.title || r.provider).join(', ')}_`
            : '';

        setMessages(prev =>
          prev.map(m =>
            m.id === tempAiMsgId
              ? {
                  ...m,
                  isThinking: false,
                  isStreaming: false,
                  content: `${isGenerated ? 'Generated image' : 'Reference image'} for **"${userMsg.content}"**${qaNote}${refNote}`,
                  attachments: [
                    {
                      id: createId('img'),
                      type: 'image',
                      name: title ? `${title.replace(/[^a-z0-9_-]/gi, '_').slice(0, 40)}.png` : 'cortexcode-image.png',
                      mimeType: mimeType || 'image/png',
                      preview: imageUrl,
                      fullUrl: imageUrl,
                      sourceUrl,
                      prompt: userMsg.content,
                      provider,
                      model,
                      isGeneratedImage: Boolean(isGenerated),
                    },
                  ],
                }
              : m
          )
        );
        pushNotification(
          'image',
          isGenerated ? 'Image Generated' : 'Reference Image Found',
          `${isGenerated ? 'Generated' : 'Fetched'} "${userMsg.content}" via ${provider}.`
        );
      } catch (imgErr: unknown) {
        const ie = imgErr as { name?: string; message?: string };
        if (ie?.name !== 'AbortError') {
          setMessages(prev =>
            prev.map(m =>
              m.id === tempAiMsgId
                ? {
                    ...m,
                    isThinking: false,
                    isStreaming: false,
                    content: `⚠️ ${ie?.message || 'Could not find an external image. Please try again.'}`,
                  }
                : m
            )
          );
        }
      } finally {
        isGeneratingRef.current = false;
        setIsGenerating(false);
        abortControllerRef.current = null;
      }
      return;
    }

    chatRequestIdRef.current += 1;
    const chatRequestId = createStreamRequestId('ws');
    activeStreamReqIdRef.current = chatRequestId;
    activeConvIdRef.current = targetConvId;
    const isCurrentStream = () =>
      activeStreamReqIdRef.current === chatRequestId && activeConvIdRef.current === targetConvId;

    let accumulatedContent = '';

    try {
      const makeStreamRequest = (signal: AbortSignal) =>
        fetchWithConnectTimeout(
          `${getApiUrl()}/api/conversations/${targetConvId}/messages/stream`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
            credentials: 'include',
            body: JSON.stringify({
              content: fullPrompt,
              mode: activeMode,
              model: selectedModel,
              feature: 'workspace_chat',
              requestId: chatRequestId,
              attachments: currentFiles,
            }),
          },
          signal,
          18_000
        );

      let resp = await makeStreamRequest(controller.signal);
      if (resp.status === 401 && !controller.signal.aborted) {
        await apiClient.post('/api/auth/refresh', undefined, { timeout: 6000 }).catch(() => {});
        resp = await makeStreamRequest(controller.signal);
      }

      if (!resp.ok || !resp.body) {
        const errJson = await resp.json().catch(() => ({}));
        throw new StreamLifecycleError({
          code: 'PROVIDER_ERROR',
          message: errJson?.error?.message || getAPIErrorMessage(),
          retryable: true,
        });
      }

      const streamRes = await consumeSseStream({
        response: resp,
        signal: controller.signal,
        idleTimeoutMs: 28_000,
        overallTimeoutMs: 95_000,
        requireTerminalEvent: true,
        onActivity: (detail) => {
          if (!isCurrentStream() || !detail) return;
          setMessages(prev =>
            prev.map(m => (m.id === tempAiMsgId ? { ...m, thinkingText: detail } : m))
          );
        },
        onMessageStart: (parsed) => {
          if (!isCurrentStream()) return;
          const startedConvId = typeof parsed.conversationId === 'string' ? parsed.conversationId : '';
          if (startedConvId) {
            activeConvIdRef.current = startedConvId;
            setActiveConvId(startedConvId);
            if (typeof parsed.title === 'string' && parsed.title) {
              handleRenameConversation(startedConvId, parsed.title);
            }
          }
        },
        onToken: (_token, nextContent) => {
          accumulatedContent = nextContent;
          if (!isCurrentStream()) return;
          setMessages(prev =>
            prev.map(m =>
              m.id === tempAiMsgId
                ? { ...m, isThinking: false, isStreaming: true, content: nextContent }
                : m
            )
          );
        },
        onComplete: (parsed) => {
          if (!isCurrentStream()) return;
          const usage = parsed.usage as { totalTokens?: number } | undefined;
          const tokens = Number(usage?.totalTokens || 0);
          setUsageStats(prev => ({
            ...prev,
            tokensUsed: prev.tokensUsed + tokens,
            snippetsGenerated: prev.snippetsGenerated + 1,
          }));
          const savedMsg = parsed.message as Partial<WorkspaceMessage> | undefined;
          setMessages(prev =>
            prev.map(m =>
              m.id === tempAiMsgId
                ? {
                    ...(savedMsg ? { ...m, ...savedMsg } : m),
                    isThinking: false,
                    isStreaming: false,
                    isIncomplete: false,
                    errorMessage: undefined,
                    mode: activeMode,
                  }
                : m
            )
          );
        },
      });
      accumulatedContent = streamRes.content;
    } catch (err: unknown) {
      if (!isCurrentStream()) return;

      const isAbort =
        (err instanceof StreamLifecycleError && err.code === 'ABORTED') ||
        (err instanceof Error && err.name === 'AbortError') ||
        controller.signal.aborted;

      const partial =
        err instanceof StreamLifecycleError && err.partialContent
          ? err.partialContent
          : accumulatedContent;

      if (isAbort) {
        setMessages(prev =>
          prev.map(m =>
            m.id === tempAiMsgId
              ? {
                  ...m,
                  isThinking: false,
                  isStreaming: false,
                  isIncomplete: true,
                  content: partial || m.content,
                  errorMessage: partial ? 'Generation stopped by user.' : 'Generation stopped.',
                }
              : m
          )
        );
      } else if (partial) {
        // NEVER silently switch providers after partial output has already been displayed!
        const errMsg =
          err instanceof Error && err.message
            ? err.message
            : 'The response was interrupted. Partial output was preserved — click Retry.';
        setMessages(prev =>
          prev.map(m =>
            m.id === tempAiMsgId
              ? {
                  ...m,
                  isThinking: false,
                  isStreaming: false,
                  isIncomplete: true,
                  content: partial,
                  errorMessage: errMsg,
                }
              : m
          )
        );
      } else {
        // Fallback to /api/chat ONLY when zero tokens were received from primary stream
        let streamedContent = '';
        let localErrorMsg = '';
        try {
          const historyPayload = messages
            .filter(m => !m.isThinking && m.content && m.id !== 'msg-init-1')
            .slice(-30)
            .map(m => {
              const fileNote =
                m.attachedFiles && m.attachedFiles.length > 0
                  ? `\n[Attached files: ${m.attachedFiles.map(f => f.name).join(', ')}]`
                  : '';
              return { role: m.role, content: `${m.content}${fileNote}` };
            });

          const mediaParts = currentFiles
            .filter((f) => typeof f.preview === 'string' && f.preview.startsWith('data:') && (f.type === 'image' || f.type === 'audio' || f.mimeType?.startsWith('video/') || f.mimeType === 'application/pdf'))
            .map((f) => {
              const [meta, b64] = f.preview!.split(',');
              const mimeMatch = meta.match(/data:([^;]+);/);
              return { mimeType: mimeMatch?.[1] || f.mimeType, data: b64 || '', name: f.name };
            })
            .filter((m) => Boolean(m.data));

          let relevantMemories: Array<{ category?: string; key: string; value: string }> = [];
          try {
            if (localStorage.getItem(MEMORIES_ENABLED_KEY) !== 'false') {
              const rawMem = localStorage.getItem(MEMORIES_KEY);
              const parsedMem = rawMem ? (JSON.parse(rawMem) as Array<{ category?: string; key: string; value: string }>) : [];
              const qTokens = new Set(userMsg.content.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2));
              relevantMemories = parsedMem
                .filter((mem) => {
                  const text = `${mem.category || ''} ${mem.key} ${mem.value}`.toLowerCase();
                  return Array.from(qTokens).some((tok) => text.includes(tok));
                })
                .slice(0, 5);
            }
          } catch { /* ignore */ }

          const localRes = await fetchWithConnectTimeout(
            '/api/chat',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
              credentials: 'include',
              body: JSON.stringify({
                message: fullPrompt,
                history: historyPayload,
                mode: activeMode,
                model: selectedModel,
                feature: 'workspace_chat',
                requestId: `${chatRequestId}-fb`,
                conversationId: targetConvId,
                mediaParts,
                relevantMemories,
                stream: true,
              }),
            },
            controller.signal,
            18_000
          );

          if (localRes.ok && localRes.body) {
            const activeModelLabel = resolveModelDefinition(selectedModel).shortName;
            const fbResult = await consumeSseStream({
              response: localRes,
              signal: controller.signal,
              idleTimeoutMs: 28_000,
              overallTimeoutMs: 95_000,
              requireTerminalEvent: true,
              onToken: (_token, nextContent) => {
                streamedContent = nextContent;
                if (!isCurrentStream()) return;
                setMessages(prev =>
                  prev.map(m =>
                    m.id === tempAiMsgId
                      ? { ...m, isThinking: false, isStreaming: true, content: nextContent, model: activeModelLabel }
                      : m
                  )
                );
              },
            });
            streamedContent = fbResult.content;
          } else if (localRes.ok) {
            const localJson = await localRes.json().catch(() => ({}));
            if (localJson?.success && localJson?.data?.content) {
              streamedContent = localJson.data.content;
            } else if (localJson?.error?.message) {
              localErrorMsg = String(localJson.error.message);
            }
          } else {
            const errJson = await localRes.json().catch(() => ({}));
            if (errJson?.error?.message) {
              localErrorMsg = String(errJson.error.message);
            }
          }
        } catch (localErr: unknown) {
          if (localErr instanceof StreamLifecycleError && localErr.partialContent) {
            streamedContent = localErr.partialContent;
          }
          if (localErr instanceof Error && localErr.name !== 'AbortError' && !localErrorMsg) {
            localErrorMsg = localErr.message;
          }
        }

        if (!isCurrentStream()) return;

        const wasAborted = controller.signal.aborted;
        const primaryErrMsg = err instanceof Error ? err.message : '';
        const finalErrorMsg =
          localErrorMsg ||
          (primaryErrMsg && primaryErrMsg !== 'BACKEND_OFFLINE' ? primaryErrMsg : getAPIErrorMessage());
        const failed = Boolean(localErrorMsg) || !streamedContent || wasAborted;

        setMessages(prev =>
          prev.map(m =>
            m.id === tempAiMsgId
              ? {
                  ...m,
                  isThinking: false,
                  isStreaming: false,
                  isIncomplete: failed,
                  content: streamedContent,
                  errorMessage: failed
                    ? wasAborted
                      ? streamedContent
                        ? 'Generation stopped by user.'
                        : 'Generation stopped.'
                      : finalErrorMsg
                    : undefined,
                }
              : m
          )
        );
        if (streamedContent && !wasAborted && !localErrorMsg) {
          pushNotification('ai', `AI Response Ready (${activeMode.toUpperCase()})`, streamedContent.slice(0, 90));
        }
      }
    } finally {
      if (activeStreamReqIdRef.current === chatRequestId) {
        activeStreamReqIdRef.current = null;
        isGeneratingRef.current = false;
        setIsGenerating(false);
        abortControllerRef.current = null;
      }
      setMessages(prev =>
        prev.map(m => (m.id === tempAiMsgId ? { ...m, isThinking: false, isStreaming: false } : m))
      );
    }
  };

  // Build file context string for AI prompt
  const buildFileContext = (files: AttachedFile[]): string => {
    const parts: string[] = [];

    for (const f of files) {
      if (f.isFolder && f.folderContents) {
        const structure = f.folderContents.map(fc => `  ${fc.path}`).join('\n');
        const sourceFiles = f.folderContents.filter(fc => fc.extractedText && fc.type === 'code');
        parts.push(`Project folder: ${f.folderName}\nStructure:\n${structure}`);
        for (const sf of sourceFiles.slice(0, 8)) {
          parts.push(`\n--- File: ${sf.path} ---\n${sf.extractedText?.slice(0, 2000)}`);
        }
      } else if (f.extractedText) {
        parts.push(`--- File: ${f.name} ---\n${f.extractedText.slice(0, 3000)}`);
      } else if (f.type === 'image') {
        parts.push(`[Image attached: ${f.name}]`);
      } else if (f.type === 'audio') {
        parts.push(`[Audio attached: ${f.name} (${f.mimeType})]`);
      } else {
        parts.push(`[File attached: ${f.name} (${f.mimeType})]`);
      }
    }

    return parts.join('\n\n');
  };

  // Stop Generating Button Handler (aborts active SSE stream)
  const handleEditPrompt = (messageId: string, newContent: string) => {
    if (isGenerating) return;
    const idx = messages.findIndex(m => m.id === messageId);
    const targetMsg = idx >= 0 ? messages[idx] : undefined;
    const priorMessages = idx >= 0 ? messages.slice(0, idx) : undefined;
    void handleSendMessage(newContent, targetMsg?.attachedFiles, priorMessages);
  };

  const handleStopGenerating = () => {
    activeStreamReqIdRef.current = null;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    isGeneratingRef.current = false;
    setIsGenerating(false);
    toast.showInfo('Generation Stopped', 'AI response generation paused.');
  };

  const handleRetryMessage = (assistantMsgId: string) => {
    if (isGenerating || isGeneratingRef.current) return;
    const idx = messages.findIndex((m) => m.id === assistantMsgId);
    const prevUserIdx = idx > 0 ? idx - 1 : -1;
    const targetUser = prevUserIdx >= 0 && messages[prevUserIdx]?.role === 'user' ? messages[prevUserIdx] : undefined;
    if (!targetUser) return;
    // Reuse the user message and its attachments without duplicating it
    const priorMessages = messages.slice(0, prevUserIdx);
    void handleSendMessage(targetUser.content, targetUser.attachedFiles, priorMessages);
  };

  // Token usage percentage
  const tokenPercentage = Math.min((usageStats.tokensUsed / 1000000) * 100, 100);



  const firstName = (userProfile.name || 'Developer').split(' ')[0];

  return (
    <div className="h-[100dvh] w-full max-w-full bg-[var(--bg-main)] text-[var(--text-primary)] flex overflow-hidden font-sans relative">
      <BackgroundVideo variant="subtle" />

      {/* LEFT SIDEBAR */}
      <Sidebar
        conversations={conversations}
        activeConvId={activeConvId}
        onSelectConversation={handleSelectConversation}
        onNewChat={handleNewChat}
        onRenameConversation={handleRenameConversation}
        onDeleteConversation={handleDeleteConversation}
        onArchiveConversation={handleArchiveConversation}
        onShareConversation={openShareModal}
        onClearAllChats={handleClearAllChats}
        onOpenSettings={() => setShowSettingsModal(true)}
        onLogout={() => setShowSignOutModal(true)}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        isMobileOpen={isMobileOpen}
        onMobileClose={() => setIsMobileOpen(false)}
        userName={userProfile.name}
        userEmail={userProfile.email}
        userRole={user?.role}
        activeWorkspaceTab={activeWorkspaceTab}
        onSelectWorkspaceTab={setActiveWorkspaceTab}
      />

      {/* GLOBAL COMMAND PALETTE (Cmd+K / Ctrl+K) */}
      <CommandPalette
        isOpen={showCmdPalette}
        onOpen={() => setShowCmdPalette(true)}
        onClose={() => setShowCmdPalette(false)}
        onSelectTab={setActiveWorkspaceTab}
        conversations={conversations}
        onSelectConversation={handleSelectConversation}
      />

      {/* MAIN WORKSPACE CANVAS */}
      <main className="flex-1 flex flex-col h-full cortex-ambient-bg relative overflow-hidden">

        {/* TOP NAVIGATION BAR */}
        <header className="h-14 border-b border-[var(--border-default)] bg-[var(--header-bg)] backdrop-blur-xl px-2.5 sm:px-6 flex items-center justify-between gap-2 sm:gap-3 z-50 shrink-0">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            {/* Mobile Menu Button */}
            <button
              onClick={() => setIsMobileOpen(true)}
              className="md:hidden p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] rounded-xl transition-colors shrink-0"
              aria-label="Open sidebar"
            >
              <Menu size={18} />
            </button>

            {/* Centered Global Search Pill */}
            <button
              onClick={() => setShowCmdPalette(true)}
              className="flex items-center justify-between gap-2 w-full max-w-md min-w-0 overflow-hidden px-2.5 sm:px-3.5 py-2 bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] hover:border-[var(--accent-border)] rounded-full text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-all shadow-sm cursor-pointer"
              title="Global Command Palette (Cmd+K)"
            >
              <span className="flex items-center gap-2 min-w-0 truncate">
                <Search size={14} className="text-[var(--accent-primary)] shrink-0" />
                <span className="truncate">Search anything in CortexCode...</span>
              </span>
              <kbd className="hidden sm:inline-block px-2 py-0.5 bg-[var(--bg-secondary)] rounded-md text-[10px] text-[var(--text-muted)] font-mono border border-[var(--border-default)] shrink-0">
                ⌘K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <ThemeSwitcher />

            <NotificationBell
              notifications={notifications}
              tokensUsed={usageStats.tokensUsed}
              onMarkAllRead={() => {
                setNotifications(prev => {
                  const next = prev.map(n => ({ ...n, read: true }));
                  try { localStorage.setItem('cortexcode_notifications_v1', JSON.stringify(next)); } catch { /* ignore */ }
                  return next;
                });
              }}
              onMarkRead={(id) => {
                setNotifications(prev => {
                  const next = prev.map(n => (n.id === id ? { ...n, read: true } : n));
                  try { localStorage.setItem('cortexcode_notifications_v1', JSON.stringify(next)); } catch { /* ignore */ }
                  return next;
                });
              }}
              onClearAll={() => {
                setNotifications([]);
                try { localStorage.removeItem('cortexcode_notifications_v1'); } catch { /* ignore */ }
              }}
            />

            <UserAvatarDropdown variant="workspace" />
          </div>
        </header>

        {/* COMPACT MODULE STRIP FOR TABLET/MOBILE */}
        <div className="flex md:hidden overflow-x-auto px-3 py-2 bg-[var(--bg-secondary)]/70 border-b border-[var(--border-default)] gap-1.5 shrink-0 scrollbar-none">
          {[
            { id: 'chat' as WorkspaceTab, label: 'AI Chat', icon: MessageSquare },
            { id: 'goals' as WorkspaceTab, label: 'Goal Roadmap', icon: Target },
            { id: 'agents' as WorkspaceTab, label: 'Multi-Agent', icon: Bot },
            { id: 'security' as WorkspaceTab, label: 'Security', icon: ShieldCheck },
            { id: 'mock-interview' as WorkspaceTab, label: 'AI Mock Interview', icon: Briefcase },
            { id: 'resume-analyzer' as WorkspaceTab, label: 'AI Resume Analyzer', icon: FileText },
          ].map(tab => {
            const Icon = tab.icon;
            const isActive = activeWorkspaceTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveWorkspaceTab(tab.id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                  isActive
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] border border-[var(--accent-border)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] bg-transparent'
                }`}
              >
                <Icon size={13} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* DYNAMIC TAB CANVAS */}
        {activeWorkspaceTab === 'goals' && <GoalTracker />}

        {activeWorkspaceTab === 'agents' && <MultiAgentView />}

        {activeWorkspaceTab === 'security' && <SecuritySettingsView />}

        {activeWorkspaceTab === 'mock-interview' && <MockInterviewHub />}

        {activeWorkspaceTab === 'resume-analyzer' && <ResumeAnalyzerView />}

        {activeWorkspaceTab === 'chat' && (
          <div className="flex-1 flex flex-col min-h-0 relative overflow-hidden">
            {/* SCROLLABLE CHAT MESSAGES BODY */}
            <div className="flex-1 overflow-y-auto px-3 py-4 md:px-6 md:py-5 custom-scrollbar">
              {/* HERO WELCOME HEADER + FEATURE PILL BAR (matches reference) */}
              <div className="max-w-3xl mx-auto mb-6 text-center">
                <div className="inline-flex items-center justify-center gap-3.5 mb-4">
                  <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-violet-600 via-indigo-600 to-blue-600 p-[1.5px] shadow-lg shadow-violet-600/30">
                    <img
                      src="/logo.jpg"
                      alt="CortexCode"
                      className="w-full h-full rounded-[14px] object-cover"
                    />
                  </div>
                  <div className="text-left">
                    <h1 className="text-lg sm:text-xl font-bold tracking-tight text-[var(--text-primary)]">
                      Welcome back, {firstName}!
                    </h1>
                    <p className="text-xs text-[var(--text-muted)]">
                      Your AI Developer Intelligence Workspace
                    </p>
                  </div>
                </div>
              </div>

              {messages.length === 0 ? (
                <EmptyState onSelectPrompt={handleSendMessage} mode={activeMode} />
              ) : (
                <div className="max-w-3xl mx-auto space-y-5 pb-6">
                  {messages.map(msg => (
                    <MessageItem
                      key={msg.id}
                      message={msg}
                      conversationId={activeConvId}
                      userName={userProfile.name}
                      onRegenerate={() => handleRetryMessage(msg.id)}
                      onRetry={() => handleRetryMessage(msg.id)}
                      onCreateVariation={(imgPrompt) => handleSendMessage(`Generate a fresh creative variation of: ${imgPrompt}`)}
                      onUpdateContent={(id, newContent) =>
                        setMessages(prev => prev.map(m => (m.id === id ? { ...m, content: newContent } : m)))
                      }
                      onEditPrompt={handleEditPrompt}
                    />
                  ))}
                  <div ref={chatEndRef} />
                </div>
              )}
            </div>

            {/* MODE SELECTOR */}
            <ModeSelector activeMode={activeMode} onModeChange={handleModeChange} />

            {/* COMPOSER AT BOTTOM */}
            <Composer
              inputMessage={inputMessage}
              setInputMessage={setInputMessage}
              onSend={handleSendMessage}
              isGenerating={isGenerating}
              onStopGenerating={handleStopGenerating}
              attachedFiles={attachedFiles}
              setAttachedFiles={setAttachedFiles}
              onDragStateChange={setIsDragging}
              activeMode={activeMode}
              onModeChange={handleModeChange}
              selectedModel={selectedModel}
              onSelectModel={handleSelectModel}
              tokensUsed={usageStats.tokensUsed}
            />

            {/* DRAG DROP OVERLAY */}
            <DragDropOverlay isActive={isDragging} />
          </div>
        )}

      </main>

      {/* USER SETTINGS MODAL */}
      {showSettingsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--bg-overlay)] backdrop-blur-xl animate-fade-in-up">
          <div className="w-full max-w-2xl bg-[var(--modal-bg)] border border-[var(--modal-border)] rounded-3xl p-6 md:p-8 shadow-2xl flex flex-col relative max-h-[90vh] overflow-y-auto">

            <button
              onClick={() => setShowSettingsModal(false)}
              className="absolute top-5 right-5 p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] rounded-full transition"
            >
              <X size={20} />
            </button>

            <div className="flex items-center gap-4 mb-6 pb-4 border-b border-[var(--border-default)]">
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-violet-600 to-indigo-600 flex items-center justify-center font-black text-xl text-white shadow-lg">
                {userProfile.name.charAt(0).toUpperCase()}
              </div>
              <div>
                <h2 className="text-xl font-bold text-[var(--text-primary)]">{userProfile.name}</h2>
                <div className="text-xs text-[var(--accent-primary)] font-semibold">{userProfile.email}</div>
                <div className="text-[11px] text-[var(--text-muted)] mt-0.5">{userProfile.plan} · {userProfile.role}</div>
              </div>
            </div>

            {/* Tabs */}
            <div className="flex border-b border-[var(--border-default)] gap-2 mb-6">
              {[
                { id: 'profile', label: '👤 Profile' },
                { id: 'dashboard', label: '📊 Dashboard' }
              ].map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setSettingsTab(tab.id as 'profile' | 'dashboard')}
                  className={`px-4 py-2 text-xs font-bold transition border-b-2 ${
                    settingsTab === tab.id
                      ? 'border-[var(--accent-primary)] text-[var(--accent-primary)]'
                      : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Profile Tab */}
            {settingsTab === 'profile' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-[var(--text-muted)] uppercase mb-1">Full Name</label>
                  <input
                    type="text"
                    value={userProfile.name}
                    onChange={(e) => setUserProfile({ ...userProfile, name: e.target.value })}
                    className="w-full px-4 py-2.5 bg-[var(--input-bg)] border border-[var(--input-border)] rounded-xl text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)] transition"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[var(--text-muted)] uppercase mb-1">Role Title</label>
                  <input
                    type="text"
                    value={userProfile.role}
                    onChange={(e) => setUserProfile({ ...userProfile, role: e.target.value })}
                    className="w-full px-4 py-2.5 bg-[var(--input-bg)] border border-[var(--input-border)] rounded-xl text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)] transition"
                  />
                </div>
              </div>
            )}

            {/* Dashboard Tab */}
            {settingsTab === 'dashboard' && (
              <div className="space-y-5">
                {/* Token Usage Bar */}
                <div className="p-4 bg-[var(--bg-secondary)] rounded-2xl border border-[var(--border-default)]">
                  <div className="flex justify-between items-center mb-3">
                    <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
                      <Zap size={15} className="text-[var(--status-warning)]" />
                      Token Usage
                    </div>
                    <span className="text-xs text-[var(--text-muted)]">{usageStats.tokensUsed.toLocaleString()} / 1,000,000</span>
                  </div>
                  <div className="w-full h-3 bg-[var(--bg-subtle)] rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-violet-600 to-indigo-600 transition-all duration-1000"
                      style={{ width: `${tokenPercentage}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-2">{tokenPercentage.toFixed(2)}% of monthly limit used</div>
                </div>

                {/* Stats Grid */}
                <div className="grid grid-cols-2 gap-3">
                  {[
                    { label: 'Conversations', value: usageStats.conversationsStarted, icon: <MessageSquare size={16} />, color: 'text-[var(--accent-primary)]' },
                    { label: 'Snippets Generated', value: usageStats.snippetsGenerated, icon: <Code2 size={16} />, color: 'text-[var(--status-info)]' },
                    { label: 'Debug Sessions', value: usageStats.debuggingSessions, icon: <FileText size={16} />, color: 'text-[var(--status-error)]' },
                    { label: 'Days Active', value: usageStats.daysActive, icon: <TrendingUp size={16} />, color: 'text-[var(--status-success)]' },
                  ].map((stat, idx) => (
                    <div key={idx} className="p-4 bg-[var(--bg-secondary)] rounded-2xl border border-[var(--border-default)]">
                      <div className={`flex items-center gap-2 text-xs font-bold mb-2 ${stat.color}`}>
                        {stat.icon}
                        {stat.label}
                      </div>
                      <div className="text-2xl font-black text-[var(--text-primary)]">{stat.value}</div>
                    </div>
                  ))}
                </div>

                {/* Monthly Activity Sparkline */}
                <div className="p-4 bg-[var(--bg-secondary)] rounded-2xl border border-[var(--border-default)]">
                  <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)] mb-4">
                    <BarChart3 size={15} className="text-[var(--accent-primary)]" />
                    30-Day Activity
                  </div>
                  <div className="flex items-end gap-1 h-16">
                    {usageStats.monthlyActivity.map((val, idx) => {
                      const maxVal = Math.max(...usageStats.monthlyActivity);
                      const height = (val / maxVal) * 100;
                      return (
                        <div
                          key={idx}
                          className="flex-1 rounded-sm bg-gradient-to-t from-violet-700 to-indigo-400 opacity-80 hover:opacity-100 transition-opacity"
                          style={{ height: `${height}%` }}
                          title={`Day ${idx + 1}: ${val} actions`}
                        />
                      );
                    })}
                  </div>
                  <div className="flex justify-between text-[10px] text-[var(--text-muted)] mt-2">
                    <span>30 days ago</span>
                    <span>Today</span>
                  </div>
                </div>
              </div>
            )}

            <div className="pt-6 mt-4 border-t border-[var(--border-default)] flex justify-between">
              <button
                onClick={() => {
                  setShowSettingsModal(false);
                  setShowSignOutModal(true);
                }}
                className="px-5 py-2.5 bg-[var(--status-error-bg)] hover:opacity-90 text-[var(--status-error)] font-bold text-xs rounded-xl flex items-center gap-2 border border-[var(--status-error-border)] transition cursor-pointer"
              >
                <LogOut size={15} /> Sign Out
              </button>
              <button
                onClick={() => {
                  setShowSettingsModal(false);
                  toast.showSuccess('Settings Saved', 'Your workspace preferences have been updated.');
                }}
                className="px-5 py-2.5 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-bold text-xs rounded-xl transition shadow-md"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      <SignOutModal
        open={showSignOutModal}
        onCancel={() => setShowSignOutModal(false)}
        onConfirm={async () => {
          await logout();
        }}
      />

      {shareModalConv && (
        <div
          className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShareModalConv(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-2xl p-5 space-y-4 text-[var(--text-primary)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent-border)] flex items-center justify-center shrink-0">
                  <Share2 size={15} className="text-[var(--accent-primary)]" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold truncate">Share Chat</h3>
                  <p className="text-xs text-[var(--text-muted)] truncate">{shareModalConv.title}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShareModalConv(null)}
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                aria-label="Close share dialog"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[var(--text-secondary)]">
                Link Expiration
              </label>
              <select
                value={shareExpiresHours}
                onChange={(e) => setShareExpiresHours(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent-primary)]"
              >
                <option value={24}>24 hours</option>
                <option value={168}>7 days (Recommended)</option>
                <option value={720}>30 days</option>
                <option value={0}>No expiration</option>
              </select>
            </div>

            {shareUrl ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Link2 size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                    <input
                      ref={shareInputRef}
                      type="text"
                      readOnly
                      value={shareUrl}
                      onFocus={(e) => e.currentTarget.select()}
                      className="w-full pl-8 pr-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs font-mono text-[var(--text-primary)] outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyShareUrl}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold shrink-0 cursor-pointer"
                  >
                    {shareCopied ? <Check size={13} /> : <Copy size={13} />}
                    <span>{shareCopied ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Read-only live link · Updates in real time{shareExpiresAt ? ` · Expires ${new Date(shareExpiresAt).toLocaleString()}` : ''}.
                </p>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-muted)]">
                {shareBusy ? 'Generating secure share link...' : 'No active share link. Generate one below.'}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-default)]">
              <button
                type="button"
                disabled={shareBusy}
                onClick={handleRevokeShare}
                className="px-3 py-2 rounded-xl text-xs font-semibold text-rose-500 hover:bg-rose-500/10 disabled:opacity-50 cursor-pointer"
              >
                Revoke Link
              </button>
              <button
                type="button"
                disabled={shareBusy}
                onClick={() => generateShareLinkForConv(shareModalConv.id, shareExpiresHours)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw size={12} className={shareBusy ? 'animate-spin' : ''} />
                <span>{shareUrl ? 'Regenerate' : 'Create Link'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function WorkspacePage() {
  return (
    <ProtectedRoute>
      <WorkspaceContent />
    </ProtectedRoute>
  );
}
