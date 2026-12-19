'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Menu } from 'lucide-react';
import Sidebar from '@/features/chat/Sidebar';
import BackgroundVideo from '@/components/BackgroundVideo';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import NotificationBell from '@/components/NotificationBell';
import UserAvatarDropdown from '@/components/UserAvatarDropdown';
import SignOutModal from '@/components/SignOutModal';
import { ProtectedRoute } from '@/features/auth/ProtectedRoute';
import { useAuth } from '@/providers/AuthProvider';
import { apiClient } from '@/lib/apiClient';
import { usePreventHorizontalSwipeNavigation } from '@/features/admin/trackpadGuard';

interface SidebarConvItem {
  id: string;
  title: string;
  group: string;
  model: string;
  updatedAt: string;
}

export function WorkspaceModuleShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const { user, logout } = useAuth();
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showSignOutModal, setShowSignOutModal] = useState(false);
  const [conversations, setConversations] = useState<Record<string, SidebarConvItem[]>>({});
  const rootRef = useRef<HTMLDivElement>(null);

  usePreventHorizontalSwipeNavigation(rootRef);

  useEffect(() => {
    if (!user?.id) return;
    apiClient
      .get('/api/conversations')
      .then((res) => {
        const grouped = res.data?.data as Record<string, SidebarConvItem[]> | undefined;
        if (grouped) setConversations(grouped);
      })
      .catch(() => {});
  }, [user?.id]);

  const handleRenameConversation = async (id: string, newTitle: string) => {
    try {
      await apiClient.patch(`/api/conversations/${encodeURIComponent(id)}`, { title: newTitle });
      setConversations((prev) => {
        const next: Record<string, SidebarConvItem[]> = {};
        for (const [grp, items] of Object.entries(prev)) {
          next[grp] = items.map((c) => (c.id === id ? { ...c, title: newTitle } : c));
        }
        return next;
      });
    } catch {
      // Handled gracefully
    }
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await apiClient.delete(`/api/conversations/${encodeURIComponent(id)}`);
      setConversations((prev) => {
        const next: Record<string, SidebarConvItem[]> = {};
        for (const [grp, items] of Object.entries(prev)) {
          next[grp] = items.filter((c) => c.id !== id);
        }
        return next;
      });
    } catch {
      // Handled gracefully
    }
  };

  const handleArchiveConversation = async (id: string) => {
    try {
      await apiClient.patch(`/api/conversations/${encodeURIComponent(id)}`, { isArchived: true });
      setConversations((prev) => {
        const next: Record<string, SidebarConvItem[]> = {};
        for (const [grp, items] of Object.entries(prev)) {
          next[grp] = items.filter((c) => c.id !== id);
        }
        return next;
      });
    } catch {
      // Handled gracefully
    }
  };

  return (
    <ProtectedRoute>
      <div
        ref={rootRef}
        className="admin-shell-root h-[100dvh] w-full max-w-full bg-[var(--bg-main)] text-[var(--text-primary)] flex overflow-hidden font-sans relative"
      >
        <BackgroundVideo variant="subtle" />

        <Sidebar
          conversations={conversations}
          activeConvId={null}
          onSelectConversation={(id) => router.push(`/workspace?chat=${encodeURIComponent(id)}`)}
          onNewChat={() => router.push('/workspace')}
          onRenameConversation={handleRenameConversation}
          onDeleteConversation={handleDeleteConversation}
          onArchiveConversation={handleArchiveConversation}
          onClearAllChats={() => {}}
          onOpenSettings={() => router.push('/settings')}
          onLogout={() => setShowSignOutModal(true)}
          isCollapsed={isCollapsed}
          onToggleCollapse={() => setIsCollapsed((c) => !c)}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          isMobileOpen={isMobileOpen}
          onMobileClose={() => setIsMobileOpen(false)}
          userName={user?.name || 'Developer'}
          userEmail={user?.email || ''}
          userRole={user?.role}
        />

        <main className="flex-1 flex flex-col h-full min-w-0 cortex-ambient-bg relative overflow-hidden">
          <header className="h-14 border-b border-[var(--border-default)] bg-[var(--header-bg)] backdrop-blur-xl px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-3 z-30 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setIsMobileOpen(true)}
                className="md:hidden p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] rounded-xl transition-colors shrink-0"
                aria-label="Open sidebar"
              >
                <Menu size={18} />
              </button>
              <div className="min-w-0">
                <h1 className="text-sm font-bold text-[var(--text-primary)] truncate">{title}</h1>
                {subtitle && (
                  <p className="text-[11px] text-[var(--text-muted)] truncate hidden sm:block">{subtitle}</p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <ThemeSwitcher />
              <NotificationBell
                notifications={[]}
                onMarkAllRead={() => {}}
                onMarkRead={() => {}}
                onClearAll={() => {}}
              />
              <UserAvatarDropdown variant="workspace" />
            </div>
          </header>

          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden flex flex-col">
            {children}
          </div>
        </main>

        <SignOutModal
          open={showSignOutModal}
          onCancel={() => setShowSignOutModal(false)}
          onConfirm={async () => {
            await logout();
          }}
        />
      </div>
    </ProtectedRoute>
  );
}
