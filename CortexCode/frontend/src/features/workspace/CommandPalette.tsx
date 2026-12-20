'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import {
  Search,
  MessageSquare,
  Cpu,
  Target,
  Bot,
  X,
  ArrowRight,
  Briefcase,
  FileText,
} from 'lucide-react';
import { useTheme } from '@/providers/ThemeProvider';

export type WorkspaceTab =
  | 'chat'
  | 'goals'
  | 'agents'
  | 'security'
  | 'mock-interview'
  | 'resume-analyzer';

interface SearchConversation {
  id: string;
  title: string;
  group: string;
}

interface Props {
  isOpen: boolean;
  onOpen?: () => void;
  onClose: () => void;
  onSelectTab: (tab: WorkspaceTab) => void;
  conversations?: Record<string, SearchConversation[]>;
  onSelectConversation?: (id: string) => void;
}

const COMMANDS: {
  id: WorkspaceTab;
  title: string;
  desc: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  category: string;
}[] = [
  { id: 'chat', title: 'AI Chat Assistant', desc: 'Ask questions, debug & stream answers', icon: MessageSquare, category: 'Module' },
  { id: 'goals', title: 'Goal Roadmap Tracker', desc: 'Track multi-day roadmaps & daily tasks', icon: Target, category: 'Module' },
  { id: 'agents', title: 'Multi-Agent Builder', desc: 'Specialized agents & custom agent builder', icon: Bot, category: 'Module' },
  { id: 'security', title: 'Security & Active Sessions', desc: 'Change password & review security activity', icon: Cpu, category: 'Module' },
  { id: 'mock-interview', title: 'AI Mock Interview', desc: 'Technical, DSA, system design & HR interviews', icon: Briefcase, category: 'Module' },
  { id: 'resume-analyzer', title: 'AI Resume Analyzer', desc: 'PDF & OCR analysis, ATS score & live job matches', icon: FileText, category: 'Module' },
];

export default function CommandPalette({
  isOpen,
  onOpen,
  onClose,
  onSelectTab,
  conversations,
  onSelectConversation,
}: Props) {
  const [query, setQuery] = useState('');
  const [rendered, setRendered] = useState(false);
  const [visible, setVisible] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const { resolvedTheme } = useTheme();
  const isLight = resolvedTheme === 'light';

  // Smooth mount/unmount animation lifecycle
  useEffect(() => {
    if (isOpen) {
      queueMicrotask(() => setRendered(true));
      const raf = requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setVisible(true);
          inputRef.current?.focus();
        });
      });
      return () => cancelAnimationFrame(raf);
    } else if (rendered) {
      queueMicrotask(() => setVisible(false));
      const timer = setTimeout(() => {
        setRendered(false);
        setQuery('');
        setActiveIndex(0);
      }, 200);
      return () => clearTimeout(timer);
    }
  }, [isOpen, rendered]);

  // Global Cmd+K / Ctrl+K (macOS, Windows, Linux) + Escape handling
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        e.stopPropagation();
        if (isOpen) {
          onClose();
        } else {
          setQuery('');
          onOpen?.();
        }
        return;
      }

      if (e.key === 'Escape' && isOpen) {
        e.preventDefault();
        e.stopPropagation();
        if (query.length > 0) {
          setQuery('');
          setActiveIndex(0);
          inputRef.current?.focus();
        } else {
          onClose();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [isOpen, query, onOpen, onClose]);

  const trimmedQuery = query.trim().toLowerCase();

  const results = useMemo(() => {
    if (!trimmedQuery) return [];

    const matchedCommands = COMMANDS.filter(
      (c) =>
        c.title.toLowerCase().includes(trimmedQuery) ||
        c.desc.toLowerCase().includes(trimmedQuery) ||
        c.category.toLowerCase().includes(trimmedQuery)
    ).map((c) => ({
      kind: 'tab' as const,
      key: `tab-${c.id}`,
      id: c.id,
      title: c.title,
      subtitle: c.desc,
      badge: c.category,
      icon: c.icon,
    }));

    const allConvs = conversations ? Object.values(conversations).flat() : [];
    const matchedConvs = allConvs
      .filter((conv) => (conv.title || '').toLowerCase().includes(trimmedQuery))
      .map((conv) => ({
        kind: 'conv' as const,
        key: `conv-${conv.id}`,
        id: conv.id,
        title: conv.title,
        subtitle: `${conv.group} conversation`,
        badge: 'Chat',
        icon: MessageSquare,
      }));

    return [...matchedConvs, ...matchedCommands];
  }, [trimmedQuery, conversations]);

  useEffect(() => {
    queueMicrotask(() => setActiveIndex(0));
  }, [trimmedQuery]);

  if (!rendered) return null;

  const handleSelectResult = (item: (typeof results)[number]) => {
    if (item.kind === 'conv') {
      onSelectConversation?.(item.id);
      onSelectTab('chat');
    } else {
      onSelectTab(item.id as WorkspaceTab);
    }
    onClose();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (results.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = results[activeIndex];
      if (target) handleSelectResult(target);
    }
  };

  return (
    <div
      onClick={onClose}
      className={`fixed inset-0 z-[100] flex flex-col items-center pt-[18vh] px-4 transition-all duration-200 ease-out ${
        visible ? 'bg-black/45 backdrop-blur-[3px] opacity-100' : 'bg-black/0 backdrop-blur-0 opacity-0'
      }`}
    >
      {/* Floating Search Box Container */}
      <div
        role="dialog"
        aria-label="Quick Search"
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-xl transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform ${
          visible ? 'opacity-100 scale-100 translate-y-0' : 'opacity-0 scale-95 -translate-y-2'
        }`}
      >
        {/* Main Search Input Pill */}
        <div
          style={{
            backgroundColor: isLight ? '#FFFFFF' : '#0F172A',
            borderColor: isLight ? '#E2E8F0' : 'rgba(255, 255, 255, 0.14)',
          }}
          className="w-full rounded-2xl border focus-within:border-slate-400/50 shadow-[0_20px_50px_rgba(0,0,0,0.35)] flex items-center px-4 py-3.5 gap-3 transition-colors"
        >
          <Search
            size={17}
            className={isLight ? 'text-slate-400 shrink-0' : 'text-slate-400 shrink-0'}
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Ask CortexCode..."
            className={`w-full bg-transparent text-sm font-medium outline-none focus:outline-none focus-visible:outline-none ${
              isLight
                ? 'text-slate-900 placeholder-slate-400'
                : 'text-[#F8FAFC] placeholder-slate-400'
            }`}
            autoFocus
          />
          {query.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search text"
              className={`p-1 rounded-lg transition-colors cursor-pointer ${
                isLight
                  ? 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                  : 'text-slate-400 hover:text-white hover:bg-white/10'
              }`}
            >
              <X size={15} />
            </button>
          )}
        </div>

        {/* Filtered Results Box (same width as search bar, only shown when typing) */}
        {trimmedQuery.length > 0 && (
          <div
            style={{
              backgroundColor: isLight ? '#FFFFFF' : '#0F172A',
              borderColor: isLight ? '#E2E8F0' : 'rgba(56, 189, 248, 0.25)',
            }}
            className="w-full mt-2 rounded-2xl border shadow-[0_20px_50px_rgba(0,0,0,0.35)] overflow-hidden animate-auth-card"
          >
            <div className="max-h-72 overflow-y-auto p-1.5 space-y-1 custom-scrollbar">
              {results.length === 0 ? (
                <div
                  className={`py-7 text-center text-xs ${
                    isLight ? 'text-slate-500' : 'text-slate-400'
                  }`}
                >
                  No results found for &quot;{query}&quot;
                </div>
              ) : (
                results.map((item, idx) => {
                  const Icon = item.icon;
                  const isActive = idx === activeIndex;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelectResult(item)}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-left transition-colors cursor-pointer ${
                        isActive
                          ? isLight
                            ? 'bg-blue-50 text-slate-900'
                            : 'bg-[#2563EB]/20 text-[#F8FAFC]'
                          : isLight
                          ? 'text-slate-700 hover:bg-slate-50'
                          : 'text-slate-300 hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${
                            isActive
                              ? 'bg-[#2563EB]/15 border-[#38BDF8]/40 text-[#2563EB]'
                              : isLight
                              ? 'bg-slate-100 border-slate-200 text-slate-500'
                              : 'bg-[#1E293B] border-white/10 text-slate-400'
                          }`}
                        >
                          <Icon size={15} />
                        </div>
                        <div className="min-w-0">
                          <div
                            className={`text-xs font-semibold truncate ${
                              isLight ? 'text-slate-900' : 'text-[#F8FAFC]'
                            }`}
                          >
                            {item.title}
                          </div>
                          <div
                            className={`text-[11px] truncate ${
                              isLight ? 'text-slate-500' : 'text-slate-400'
                            }`}
                          >
                            {item.subtitle}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 ml-2">
                        <span
                          className={`text-[10px] font-mono px-2 py-0.5 rounded-md border ${
                            isLight
                              ? 'bg-slate-100 border-slate-200 text-slate-600'
                              : 'bg-[#1E293B] border-white/10 text-slate-300'
                          }`}
                        >
                          {item.badge}
                        </span>
                        <ArrowRight
                          size={13}
                          className={isActive ? 'text-[#2563EB]' : 'text-slate-400'}
                        />
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
