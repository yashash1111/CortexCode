'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Plus, Search, MessageSquare, MoreVertical, Edit2, Trash2, Archive, Share2,
  Settings, LogOut, PanelLeftClose, PanelLeftOpen, X, Home,
  Target, Bot, ShieldCheck, Briefcase, Shield, User, FileText, LifeBuoy
} from 'lucide-react';
import { useToast } from '@/providers/ToastProvider';
import { useAuth } from '@/providers/AuthProvider';
import SubscriptionBadge from '@/components/SubscriptionBadge';
import type { WorkspaceTab } from '@/features/workspace/CommandPalette';

function autoCapitalizeSentences(text: string): string {
  return text
    .replace(/^(\s*)([a-z])/, (_, lead: string, ch: string) => `${lead}${ch.toUpperCase()}`)
    .replace(/(\.\s*)([a-z])/g, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
}

interface Conversation {
  id: string;
  title: string;
  group: string;
  updatedAt: string;
}

interface SidebarProps {
  conversations: Record<string, Conversation[]>;
  activeConvId: string | null;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onRenameConversation: (id: string, newTitle: string) => void;
  onDeleteConversation: (id: string) => void;
  onArchiveConversation: (id: string) => void;
  onShareConversation?: (conv: { id: string; title: string }) => void;
  onClearAllChats: () => void;
  onOpenSettings: () => void;
  onLogout: () => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  isMobileOpen: boolean;
  onMobileClose: () => void;
  userName: string;
  userEmail: string;
  userRole?: string;
  activeWorkspaceTab?: WorkspaceTab;
  onSelectWorkspaceTab?: (tab: WorkspaceTab) => void;
}

export default function Sidebar({
  conversations,
  activeConvId,
  onSelectConversation,
  onNewChat,
  onRenameConversation,
  onDeleteConversation,
  onArchiveConversation,
  onShareConversation,
  onClearAllChats,
  onOpenSettings,
  onLogout,
  isCollapsed,
  onToggleCollapse,
  searchQuery,
  onSearchChange,
  isMobileOpen,
  onMobileClose,
  userName,
  userEmail,
  userRole,
  activeWorkspaceTab = 'chat',
  onSelectWorkspaceTab,
}: SidebarProps) {
  const pathname = usePathname();
  const toast = useToast();
  const { user } = useAuth();
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');

  const handleStartRename = (conv: Conversation, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingId(conv.id);
    setEditTitle(conv.title);
    setActiveMenuId(null);
  };

  const handleSaveRename = (id: string, e: React.FormEvent) => {
    e.preventDefault();
    if (editTitle.trim()) {
      onRenameConversation(id, editTitle.trim());
      toast.showSuccess('Renamed', 'Conversation title updated');
    }
    setEditingId(null);
  };

  const groups = ['Today', 'Yesterday', 'Previous 7 Days', 'Previous 30 Days', 'Older'];

  return (
    <>
      {/* Mobile Drawer Overlay Back-drop */}
      {isMobileOpen && (
        <div
          onClick={onMobileClose}
          className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 md:hidden animate-fade-in-up"
        />
      )}

      {/* Main Collapsible Sidebar */}
      <aside
        className={`fixed md:relative inset-y-0 left-0 z-[60] md:z-30 bg-[var(--sidebar-bg)] border-r border-[var(--sidebar-border)] flex flex-col justify-between transition-all duration-300 backdrop-blur-2xl ${
          isCollapsed ? 'w-20' : 'w-64 lg:w-68'
        } ${
          isMobileOpen ? 'translate-x-0 w-72' : '-translate-x-full md:translate-x-0'
        }`}
      >
        {/* Top Header Section */}
        <div className="p-3.5 flex flex-col flex-1 min-h-0 overflow-hidden">
          {/* Logo & Application Identity */}
          <div className="flex items-center justify-between mb-3.5 shrink-0">
            <Link
              href="/workspace"
              className={`flex items-center gap-2.5 group px-1 py-0.5 min-w-0 ${isCollapsed ? 'mx-auto' : ''}`}
            >
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600 p-[1px] shadow-md shadow-violet-600/25 shrink-0">
                <img
                  src="/logo.jpg"
                  alt="CortexCode Logo"
                  className="w-full h-full rounded-[11px] object-cover"
                />
              </div>
              {!isCollapsed && (
                <div className="min-w-0 flex items-center gap-2">
                  <span className="text-sm font-bold text-[var(--text-primary)] tracking-tight truncate">
                    CortexCode
                  </span>
                  <SubscriptionBadge
                    isPro={user?.entitlement?.isPro}
                    planCode={user?.entitlement?.planCode}
                    size="xs"
                  />
                </div>
              )}
            </Link>

            {!isCollapsed && (
              <button
                type="button"
                onClick={onToggleCollapse}
                className="hidden md:flex p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] rounded-lg transition-colors shrink-0 cursor-pointer"
                title="Collapse sidebar"
                aria-label="Collapse sidebar"
              >
                <PanelLeftClose size={16} />
              </button>
            )}

            <button
              onClick={onMobileClose}
              className="md:hidden p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] rounded-lg transition-colors"
              aria-label="Close sidebar"
            >
              <X size={18} />
            </button>
          </div>

          {isCollapsed && (
            <div className="hidden md:flex justify-center mb-3 shrink-0">
              <button
                type="button"
                onClick={onToggleCollapse}
                className="p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] rounded-xl transition-colors cursor-pointer"
                title="Expand sidebar"
                aria-label="Expand sidebar"
              >
                <PanelLeftOpen size={16} />
              </button>
            </div>
          )}

          {/* Search Conversations Input (above New Chat) */}
          {!isCollapsed && (
            <div className="relative mb-2.5 shrink-0">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(autoCapitalizeSentences(e.target.value))}
                placeholder="Ask CortexCode..."
                className="w-full px-3 py-2 pl-8 pr-7 bg-[var(--input-bg)] border border-[var(--border-default)] rounded-xl text-xs text-[var(--text-primary)] placeholder-[var(--input-placeholder)] focus:outline-none focus-visible:outline-none focus:border-[var(--border-strong)] transition-colors"
              />
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] p-0.5 rounded transition-colors cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          )}

          {/* New Chat Primary Button */}
          <button
            onClick={() => {
              onNewChat();
              if (onSelectWorkspaceTab) onSelectWorkspaceTab('chat');
              if (isMobileOpen) onMobileClose();
            }}
            className={`w-full py-2.5 bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] hover:from-[#3B82F6] hover:to-[#2563EB] text-white font-semibold text-xs rounded-xl flex items-center justify-center gap-2 shadow-lg shadow-[#2563EB]/25 transition-all mb-3 shrink-0 cursor-pointer ${
              isCollapsed ? 'px-0' : 'px-3.5'
            }`}
          >
            <Plus size={15} />
            {!isCollapsed && <span>New Chat</span>}
          </button>

          {/* Scrollable Sidebar Navigation + Conversations */}
          <div className="flex-1 overflow-y-auto space-y-4 pr-0.5 custom-scrollbar">
            {/* Primary Workspace Modules */}
            <div className="space-y-0.5">
              <Link
                href="/workspace"
                onClick={() => { if (isMobileOpen) onMobileClose(); }}
                className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] transition-colors ${
                  isCollapsed ? 'justify-center' : ''
                }`}
                title="Home"
              >
                <Home size={15} className="text-[var(--text-muted)] shrink-0" />
                {!isCollapsed && <span>Home</span>}
              </Link>

              {[
                { id: 'chat' as WorkspaceTab, href: '/workspace', label: 'AI Chat', icon: MessageSquare },
                { id: 'goals' as WorkspaceTab, href: '/goals', label: 'Goal Roadmap', icon: Target },
                { id: 'agents' as WorkspaceTab, href: '/multi-agent', label: 'Multi-Agent', icon: Bot },
                { id: 'security' as WorkspaceTab, href: '/security', label: 'Security', icon: ShieldCheck },
                { id: 'mock-interview' as WorkspaceTab, href: '/mock-interview', label: 'AI Mock Interview', icon: Briefcase },
                { id: 'resume-analyzer' as WorkspaceTab, href: '/resume-analyzer', label: 'AI Resume Analyzer', icon: FileText },
              ].map((item) => {
                const Icon = item.icon;
                const active =
                  item.href === '/workspace'
                    ? pathname === '/workspace' && activeWorkspaceTab === 'chat'
                    : Boolean(pathname?.startsWith(item.href));
                return (
                  <Link
                    key={item.id}
                    href={item.href}
                    onClick={() => {
                      if (item.id === 'chat' && onSelectWorkspaceTab) {
                        onSelectWorkspaceTab('chat');
                      }
                      if (isMobileOpen) onMobileClose();
                    }}
                    title={item.label}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs transition-all cursor-pointer ${
                      isCollapsed ? 'justify-center' : ''
                    } ${
                      active
                        ? 'bg-gradient-to-r from-violet-600/25 to-indigo-600/15 border border-[var(--accent-border)] text-[var(--text-primary)] font-semibold shadow-sm'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] border border-transparent'
                    }`}
                  >
                    <Icon size={15} className={active ? 'text-[var(--accent-primary)] shrink-0' : 'text-[var(--text-muted)] shrink-0'} />
                    {!isCollapsed && <span className="truncate">{item.label}</span>}
                  </Link>
                );
              })}
            </div>

            {/* Account & Settings Section */}
            <div className="pt-3 border-t border-[var(--sidebar-border)] space-y-0.5">
              {userRole === 'ADMIN' && (
                <Link
                  href="/admin/ai-providers"
                  onClick={() => { if (isMobileOpen) onMobileClose(); }}
                  title="AI Providers (Admin)"
                  className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] transition-colors ${
                    isCollapsed ? 'justify-center' : ''
                  }`}
                >
                  <Shield size={15} className="text-[var(--accent-primary)] shrink-0" />
                  {!isCollapsed && <span>AI Providers (Admin)</span>}
                </Link>
              )}

              <Link
                href="/profile"
                onClick={() => { if (isMobileOpen) onMobileClose(); }}
                title="Profile"
                className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium transition-all ${
                  isCollapsed ? 'justify-center' : ''
                } ${
                  pathname?.startsWith('/profile')
                    ? 'bg-gradient-to-r from-violet-600/25 to-indigo-600/15 border border-[var(--accent-border)] text-[var(--text-primary)] font-semibold shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] border border-transparent'
                }`}
              >
                <User size={15} className={pathname?.startsWith('/profile') ? 'text-[var(--accent-primary)] shrink-0' : 'text-[var(--text-muted)] shrink-0'} />
                {!isCollapsed && <span>Profile</span>}
              </Link>

              <Link
                href="/settings"
                onClick={() => { if (isMobileOpen) onMobileClose(); }}
                title="Settings"
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors ${
                  isCollapsed ? 'justify-center' : ''
                } ${
                  pathname?.startsWith('/settings')
                    ? 'bg-gradient-to-r from-violet-600/25 to-indigo-600/15 border border-[var(--accent-border)] text-[var(--text-primary)] font-semibold shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] border border-transparent'
                }`}
              >
                <Settings size={15} className={pathname?.startsWith('/settings') ? 'text-[var(--accent-primary)] shrink-0' : 'text-[var(--text-muted)] shrink-0'} />
                {!isCollapsed && <span>Settings</span>}
              </Link>

              <Link
                href="/support"
                onClick={() => { if (isMobileOpen) onMobileClose(); }}
                title="Help & Support"
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors ${
                  isCollapsed ? 'justify-center' : ''
                } ${
                  pathname?.startsWith('/support')
                    ? 'bg-gradient-to-r from-violet-600/25 to-indigo-600/15 border border-[var(--accent-border)] text-[var(--text-primary)] font-semibold shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] border border-transparent'
                }`}
              >
                <LifeBuoy size={15} className={pathname?.startsWith('/support') ? 'text-[var(--accent-primary)] shrink-0' : 'text-[var(--text-muted)] shrink-0'} />
                {!isCollapsed && <span>Help &amp; Support</span>}
              </Link>
            </div>

            {/* Grouped Conversations History List */}
            {!isCollapsed && (
              <div className="pt-3 border-t border-[var(--sidebar-border)] space-y-3">
                <div className="flex items-center justify-between px-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    Conversations
                  </span>
                  {Object.values(conversations).some(g => (g as unknown[]).length > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        if (confirm('Clear all chats? This cannot be undone.')) {
                          onClearAllChats();
                        }
                      }}
                      className="text-[10px] font-semibold text-[var(--text-muted)] hover:text-[var(--status-error)] transition-colors flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 size={10} />
                      Clear
                    </button>
                  )}
                </div>

                {groups.map((group) => {
                  const normalizedQuery = searchQuery.trim().toLowerCase();
                  const rawList = conversations[group] || [];
                  const list = normalizedQuery
                    ? rawList.filter((conv) => (conv.title || '').toLowerCase().includes(normalizedQuery))
                    : rawList;
                  if (list.length === 0) return null;

                  return (
                    <div key={group} className="space-y-1">
                      <div className="text-[10px] font-semibold text-[var(--text-muted)] px-2">
                        {group}
                      </div>

                      {list.map((conv) => (
                        <div
                          key={conv.id}
                          onClick={() => {
                            onSelectConversation(conv.id);
                            if (onSelectWorkspaceTab) onSelectWorkspaceTab('chat');
                            if (isMobileOpen) onMobileClose();
                          }}
                          className={`group relative flex items-center justify-between px-2.5 py-2 rounded-xl text-left cursor-pointer transition-all ${
                            activeConvId === conv.id
                              ? 'bg-[var(--sidebar-item-active)] border border-[var(--accent-border)] text-[var(--text-primary)] font-semibold'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] border border-transparent'
                          }`}
                        >
                          {editingId === conv.id ? (
                            <form onSubmit={(e) => handleSaveRename(conv.id, e)} className="flex-1 mr-2">
                              <input
                                type="text"
                                autoFocus
                                value={editTitle}
                                onChange={(e) => setEditTitle(e.target.value)}
                                onBlur={(e) => handleSaveRename(conv.id, e as unknown as React.FormEvent)}
                                className="w-full px-2 py-1 bg-[var(--input-bg)] border border-[var(--accent-primary)] rounded text-xs text-[var(--text-primary)] outline-none"
                              />
                            </form>
                          ) : (
                            <div className="min-w-0 flex-1 mr-2">
                              <div className="text-xs truncate">{conv.title}</div>
                            </div>
                          )}

                          {/* Hover Action Menu Trigger */}
                          <div className="relative shrink-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setActiveMenuId(activeMenuId === conv.id ? null : conv.id);
                              }}
                              className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg opacity-0 group-hover:opacity-100 transition-opacity"
                            >
                              <MoreVertical size={13} />
                            </button>

                            {activeMenuId === conv.id && (
                              <div className="absolute right-0 top-6 w-36 bg-[var(--dropdown-bg)] border border-[var(--dropdown-border)] rounded-xl shadow-2xl p-1.5 z-50">
                                <button
                                  type="button"
                                  onClick={(e) => handleStartRename(conv, e)}
                                  className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] rounded-lg transition-colors"
                                >
                                  <Edit2 size={12} /> Rename
                                </button>

                                {onShareConversation && !conv.id.startsWith('conv-') && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setActiveMenuId(null);
                                      onShareConversation({ id: conv.id, title: conv.title });
                                    }}
                                    className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] rounded-lg transition-colors"
                                  >
                                    <Share2 size={12} /> Share Chat
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onArchiveConversation(conv.id);
                                    setActiveMenuId(null);
                                    toast.showInfo('Archived', 'Conversation archived');
                                  }}
                                  className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] rounded-lg transition-colors"
                                >
                                  <Archive size={12} /> Archive
                                </button>

                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDeleteConversation(conv.id);
                                    setActiveMenuId(null);
                                    toast.showError('Deleted', 'Conversation deleted');
                                  }}
                                  className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-[var(--status-error)] hover:bg-[var(--status-error-bg)] rounded-lg transition-colors"
                                >
                                  <Trash2 size={12} /> Delete
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Bottom User Profile & Settings Drawer Trigger */}
        <div className="p-3 border-t border-[var(--sidebar-border)] bg-[var(--bg-secondary)]/60 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <Link
              href="/profile"
              onClick={() => { if (isMobileOpen) onMobileClose(); }}
              className={`flex items-center gap-2.5 p-1.5 rounded-xl hover:bg-[var(--sidebar-item-hover)] transition-all text-left group min-w-0 cursor-pointer ${
                isCollapsed ? 'justify-center w-full' : 'flex-1'
              }`}
            >
              <div className="w-9 h-9 rounded-full bg-[var(--btn-primary-bg)] flex items-center justify-center font-bold text-xs text-[var(--btn-primary-text)] shadow-sm shrink-0">
                {(userName || userEmail || 'U').trim().charAt(0).toUpperCase()}
              </div>
              {!isCollapsed && (
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-[var(--text-primary)] truncate">{userName}</div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate">{userEmail}</div>
                </div>
              )}
            </Link>

            {!isCollapsed && (
              <div className="flex items-center gap-0.5">
                <Link
                  href="/settings"
                  onClick={() => { if (isMobileOpen) onMobileClose(); }}
                  className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] rounded-lg transition-colors"
                  title="Settings"
                >
                  <Settings size={15} />
                </Link>
                <button
                  onClick={onLogout}
                  className="p-1.5 text-[var(--status-error)] hover:bg-[var(--status-error-bg)] rounded-lg transition-colors cursor-pointer"
                  title="Sign Out"
                >
                  <LogOut size={15} />
                </button>
              </div>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
