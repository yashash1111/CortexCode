'use client';

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Bot, Copy, Check, ThumbsUp, ThumbsDown, RefreshCw, Volume2, VolumeX,
  Pause, Play, Sparkles, User, Bookmark, Download, Edit3, Save, Maximize2, Wand2, X
} from 'lucide-react';
import { useToast } from '@/providers/ToastProvider';
import { useTextToSpeech } from '@/hooks/useTextToSpeech';
import { apiClient } from '@/lib/apiClient';
import { extractBlockMath, tokenizeInlineWithMath } from './mathFormatter';
import { CodeBlock } from '@/components/CodeBlock';
import AttachmentViewer from './AttachmentViewer';
import type { AttachedFile } from './types';

export interface GeneratedImageAttachment {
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
}

export interface MessageProps {
  message: {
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
    feedback?: 'like' | 'dislike' | null;
    attachedFiles?: AttachedFile[];
    attachments?: GeneratedImageAttachment[];
  };
  conversationId?: string | null;
  userName: string;
  onRegenerate?: () => void;
  onRetry?: () => void;
  onCreateVariation?: (prompt: string) => void;
  onUpdateContent?: (id: string, newContent: string) => void;
  onEditPrompt?: (id: string, newContent: string) => void;
}

export default function MessageItem({ message, conversationId, userName, onRegenerate, onRetry, onCreateVariation, onUpdateContent, onEditPrompt }: MessageProps) {
  const toast = useToast();
  const tts = useTextToSpeech();
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<'like' | 'dislike' | null>(message.feedback || null);
  const [isEditingNote, setIsEditingNote] = useState(false);
  const [editedContent, setEditedContent] = useState(message.content);
  const [showEditConfirm, setShowEditConfirm] = useState(false);
  const [editConfirmVisible, setEditConfirmVisible] = useState(false);
  const [isEditingUserPrompt, setIsEditingUserPrompt] = useState(false);
  const [userEditDraft, setUserEditDraft] = useState(message.content);

  useEffect(() => {
    if (showEditConfirm) {
      const raf = requestAnimationFrame(() => setEditConfirmVisible(true));
      return () => cancelAnimationFrame(raf);
    }
    queueMicrotask(() => setEditConfirmVisible(false));
  }, [showEditConfirm]);

  const handleOpenEditConfirm = () => {
    setUserEditDraft(message.content);
    setShowEditConfirm(true);
  };

  const handleCloseEditConfirm = () => {
    setEditConfirmVisible(false);
    setTimeout(() => setShowEditConfirm(false), 180);
  };

  const handleConfirmEdit = () => {
    setEditConfirmVisible(false);
    setTimeout(() => {
      setShowEditConfirm(false);
      setIsEditingUserPrompt(true);
    }, 150);
  };

  const handleSubmitUserEdit = () => {
    const trimmed = userEditDraft.trim();
    if (!trimmed) return;
    setIsEditingUserPrompt(false);
    onEditPrompt?.(message.id, trimmed);
  };
  const [noteSaved, setNoteSaved] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<GeneratedImageAttachment | null>(null);

  useEffect(() => {
    if (!lightboxImage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxImage(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxImage]);

  const handleSaveNote = () => {
    try {
      const key = 'cortexcode_saved_notes';
      const existing = JSON.parse(localStorage.getItem(key) || '[]');
      const next = [
        { id: message.id, content: editedContent || message.content, savedAt: new Date().toISOString() },
        ...existing.filter((n: { id: string }) => n.id !== message.id),
      ].slice(0, 50);
      localStorage.setItem(key, JSON.stringify(next));
      setNoteSaved(true);
      toast.showSuccess('Note Saved', 'Study notes saved to your workspace notes.');
    } catch {
      toast.showError('Save Failed', 'Could not save notes locally.');
    }
  };

  const handleExportMarkdown = () => {
    const blob = new Blob([editedContent || message.content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cortexcode-notes-${Date.now()}.md`;
    a.click();
    URL.revokeObjectURL(url);
    toast.showSuccess('Exported Markdown', 'Downloaded study notes as .md file.');
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(message.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleFeedback = async (type: 'like' | 'dislike') => {
    const previous = feedback;
    const next = previous === type ? null : type;
    setFeedback(next);

    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!conversationId || !message.id || !uuidRegex.test(conversationId) || !uuidRegex.test(message.id)) {
      setFeedback(previous);
      toast.showWarning('Feedback Not Saved', 'Please wait for this response to finish saving before rating it.');
      return;
    }

    try {
      await apiClient.patch(`/api/conversations/${conversationId}/messages/${message.id}/feedback`, {
        feedback: next,
      });
      toast.showInfo(
        'Feedback Recorded',
        next === 'like' ? 'Thank you for your feedback!' : next === 'dislike' ? 'Feedback submitted.' : 'Feedback cleared.'
      );
    } catch (err: unknown) {
      setFeedback(previous);
      const apiErr = err as { response?: { data?: { error?: { message?: string } } }; message?: string };
      const msg = apiErr?.response?.data?.error?.message || 'Could not save your feedback. Please try again.';
      toast.showError('Feedback Failed', msg);
    }
  };

  // Helper to parse Inline Formatting (Bold, Italic, Inline Code, Links, and Math)
  const renderInlineFormattedText = (text: string): React.ReactNode => {
    const tokens = tokenizeInlineWithMath(text);

    return tokens.map((tok, i) => {
      if (tok.type === 'bold') {
        return (
          <strong key={i} className="font-semibold text-[var(--text-primary)]">
            {renderInlineFormattedText(tok.content)}
          </strong>
        );
      }
      if (tok.type === 'italic') {
        return (
          <em key={i} className="italic text-[var(--text-primary)]">
            {renderInlineFormattedText(tok.content)}
          </em>
        );
      }
      if (tok.type === 'code' || tok.type === 'math') {
        return (
          <code
            key={i}
            className="px-1.5 py-0.5 bg-[var(--code-header-bg)] border border-[var(--code-border)] rounded text-[#38BDF8] font-mono text-xs"
          >
            {tok.content}
          </code>
        );
      }
      if (tok.type === 'link') {
        return (
          <a
            key={i}
            href={tok.href}
            target="_blank"
            rel="noreferrer"
            className="text-[#38BDF8] hover:underline font-medium"
          >
            {tok.content}
          </a>
        );
      }
      return tok.content;
    });
  };

  // Helper to parse Markdown Lines into Semantic HTML (Headings, Lists, Blockquotes, Tables, Paragraphs)
  const renderMarkdownText = (textBlock: string) => {
    const lines = textBlock.split('\n');
    const elements: React.ReactNode[] = [];
    let i = 0;

    while (i < lines.length) {
      const trimmed = lines[i].trim();

      if (!trimmed) {
        i++;
        continue;
      }

      if (trimmed === '---' || trimmed === '***' || trimmed === '___') {
        elements.push(<hr key={`hr-${i}`} className="my-3 border-[var(--border-default)]" />);
        i++;
        continue;
      }

      if (trimmed.startsWith('$$') || trimmed.startsWith('\\[')) {
        const blockMath = extractBlockMath(lines, i);
        if (blockMath) {
          elements.push(
            <div
              key={`math-${i}`}
              className="my-2.5 px-4 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] font-mono text-xs sm:text-sm text-[var(--text-primary)] overflow-x-auto"
            >
              {blockMath.formula}
            </div>
          );
          i = blockMath.nextIndex;
          continue;
        }
      }

      if (trimmed.startsWith('# ')) {
        elements.push(
          <h1 key={`h1-${i}`} className="text-lg font-bold text-[var(--text-primary)] mt-3 mb-1.5 tracking-tight">
            {renderInlineFormattedText(trimmed.slice(2))}
          </h1>
        );
        i++;
        continue;
      }

      if (trimmed.startsWith('## ')) {
        elements.push(
          <h2 key={`h2-${i}`} className="text-base font-bold text-[var(--text-primary)] mt-3 mb-1 tracking-tight">
            {renderInlineFormattedText(trimmed.slice(3))}
          </h2>
        );
        i++;
        continue;
      }

      if (trimmed.startsWith('### ')) {
        elements.push(
          <h3 key={`h3-${i}`} className="text-sm font-bold text-[var(--text-primary)] mt-2.5 mb-1 tracking-tight">
            {renderInlineFormattedText(trimmed.slice(4))}
          </h3>
        );
        i++;
        continue;
      }

      if (trimmed.startsWith('#### ')) {
        elements.push(
          <h4 key={`h4-${i}`} className="text-xs font-bold uppercase tracking-wider text-[#38BDF8] mt-2.5 mb-1">
            {renderInlineFormattedText(trimmed.slice(5))}
          </h4>
        );
        i++;
        continue;
      }

      if (trimmed.startsWith('> ')) {
        const quoteLines: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith('> ')) {
          quoteLines.push(lines[i].trim().slice(2));
          i++;
        }
        elements.push(
          <blockquote
            key={`bq-${i}`}
            className="border-l-2 border-[#38BDF8]/60 pl-3.5 py-1 my-2 text-[var(--text-secondary)] bg-[#0F172A]/40 rounded-r-lg"
          >
            {quoteLines.map((ql, qi) => (
              <p key={qi} className="leading-relaxed">{renderInlineFormattedText(ql)}</p>
            ))}
          </blockquote>
        );
        continue;
      }

      if (/^[-*•]\s+/.test(trimmed)) {
        const listItems: string[] = [];
        while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
          listItems.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
          i++;
        }
        elements.push(
          <ul key={`ul-${i}`} className="list-disc pl-5 space-y-1.5 my-2 text-[var(--text-secondary)] marker:text-[#38BDF8]">
            {listItems.map((item, li) => (
              <li key={li} className="leading-relaxed pl-0.5">{renderInlineFormattedText(item)}</li>
            ))}
          </ul>
        );
        continue;
      }

      if (/^\d+\.\s+/.test(trimmed)) {
        const listItems: string[] = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          listItems.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
          i++;
        }
        elements.push(
          <ol key={`ol-${i}`} className="list-decimal pl-5 space-y-1.5 my-2 text-[var(--text-secondary)] marker:text-[#38BDF8] marker:font-semibold">
            {listItems.map((item, li) => (
              <li key={li} className="leading-relaxed pl-0.5">{renderInlineFormattedText(item)}</li>
            ))}
          </ol>
        );
        continue;
      }

      if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
        const tableRows: string[][] = [];
        while (i < lines.length && lines[i].trim().startsWith('|') && lines[i].trim().endsWith('|')) {
          const row = lines[i].trim();
          if (!/^\|[\s:-]+\|/.test(row)) {
            tableRows.push(row.split('|').slice(1, -1).map((c) => c.trim()));
          }
          i++;
        }
        if (tableRows.length > 0) {
          const [headerRow, ...bodyRows] = tableRows;
          elements.push(
            <div key={`tbl-${i}`} className="overflow-x-auto my-2.5 rounded-xl border border-[var(--border-default)]">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-[var(--bg-secondary)] text-[var(--text-primary)] font-semibold">
                  <tr>
                    {headerRow.map((cell, ci) => (
                      <th key={ci} className="px-3 py-2 border-b border-[var(--border-default)]">
                        {renderInlineFormattedText(cell)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)] text-[var(--text-secondary)]">
                  {bodyRows.map((row, ri) => (
                    <tr key={ri} className="hover:bg-[var(--bg-hover)]/40">
                      {row.map((cell, ci) => (
                        <td key={ci} className="px-3 py-2">
                          {renderInlineFormattedText(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        continue;
      }

      elements.push(
        <p key={`p-${i}`} className="leading-relaxed text-[var(--text-secondary)]">
          {renderInlineFormattedText(trimmed)}
        </p>
      );
      i++;
    }

    return <div className="space-y-2">{elements}</div>;
  };

  const renderFormattedContent = (content: string) => {
    const codeBlockRegex = /```([a-zA-Z0-9_+#-]+)?\s*\n?([\s\S]*?)```/g;
    const parts = [];
    let lastIndex = 0;
    let match;

    while ((match = codeBlockRegex.exec(content)) !== null) {
      if (match.index > lastIndex) {
        parts.push({ type: 'text', value: content.substring(lastIndex, match.index) });
      }

      parts.push({
        type: 'code',
        language: match[1] || 'code',
        code: match[2].trim()
      });

      lastIndex = match.index + match[0].length;
    }

    if (lastIndex < content.length) {
      parts.push({ type: 'text', value: content.substring(lastIndex) });
    }

    if (parts.length === 0) {
      return renderMarkdownText(content);
    }

    return (
      <div className="space-y-3 font-sans">
        {parts.map((part, idx) => {
          if (part.type === 'text') {
            return <div key={idx}>{renderMarkdownText(part.value || '')}</div>;
          }

          return <CodeBlock key={idx} code={part.code || ''} language={part.language} />;
        })}
      </div>
    );
  };

  const isUser = message.role === 'user';

  return (
    <div className={`group flex gap-3.5 animate-fade-in-up ${isUser ? 'justify-end' : 'justify-start'}`}>
      {/* AI Assistant Avatar — CortexCode Logo */}
      {!isUser && (
        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#2563EB] via-[#3B82F6] to-[#38BDF8] p-[1px] shrink-0 shadow-md mt-0.5 overflow-hidden">
          <img
            src="/logo.jpg"
            alt="CortexCode Logo"
            className="w-full h-full rounded-[11px] object-cover"
          />
        </div>
      )}

      {/* Message Content Bubble + User Action Row */}
      <div className={isUser ? 'flex flex-col items-end max-w-xl w-full sm:w-auto' : 'w-full max-w-3xl'}>
      <div
        className={`rounded-2xl border backdrop-blur-xl text-sm leading-relaxed transition-all duration-200 ${
          isUser
            ? isEditingUserPrompt
              ? 'w-full min-w-[280px] sm:min-w-[420px] px-4 py-3 bg-[var(--bg-elevated)] border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]/20 text-[var(--text-primary)] rounded-tr-sm shadow-lg'
              : 'w-fit max-w-full px-4 py-3 bg-[var(--bg-elevated)] border-[var(--accent-border)] text-[var(--text-primary)] rounded-tr-sm shadow-md'
            : 'w-full p-5 bg-[var(--bg-card)] border-[var(--accent-border)] text-[var(--text-secondary)] rounded-tl-sm shadow-lg'
        }`}
      >
        {/* Top Status / Header */}
        {!isUser && (
          <div className="flex items-center justify-between mb-3 pb-2.5 border-b border-[var(--border-default)] text-xs">
            <div className="flex items-center gap-2">
              {message.isThinking || message.isStreaming ? (
                <span className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#2563EB]/15 border border-[#38BDF8]/30 text-[11px] font-semibold text-[#38BDF8]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8] animate-pulse" />
                  <span>CortexCode AI</span>
                  {message.mode && (
                    <span className="px-1.5 py-0.2 rounded-full bg-[#38BDF8]/15 text-[10px] font-bold uppercase text-[#F8FAFC]">
                      {message.mode}
                    </span>
                  )}
                </span>
              ) : (
                <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                  <img src="/logo.jpg" alt="CortexCode" className="w-4 h-4 rounded object-cover" />
                  CortexCode AI
                  {message.mode && (
                    <span className="ml-1 px-2 py-0.5 rounded-full bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[10px] font-semibold uppercase text-[var(--accent-primary)]">
                      {message.mode}
                    </span>
                  )}
                </span>
              )}
            </div>
            <span className="text-[11px] text-[var(--text-muted)]">{message.timestamp}</span>
          </div>
        )}

        {/* Attached Files, Images, Folders & Audio Visualization */}
        {message.attachedFiles && message.attachedFiles.length > 0 && (
          <AttachmentViewer attachments={message.attachedFiles} isUser={isUser} />
        )}

        {/* AI Generated / Searched Images Viewer */}
        {!isUser && Array.isArray(message.attachments) && message.attachments.some(a => a.type === 'image' && a.preview) && (
          <div className="my-3 grid grid-cols-1 gap-3">
            {message.attachments
              .filter(a => a.type === 'image' && a.preview)
              .map((img, idx) => {
                const imgSrc = img.preview!;
                const fullSrc = img.fullUrl || imgSrc;
                return (
                  <div
                    key={img.id || idx}
                    className="rounded-2xl border border-[var(--accent-border)] bg-[var(--bg-secondary)] overflow-hidden shadow-lg"
                  >
                    <div className="relative bg-black/20 flex items-center justify-center">
                      <img
                        src={imgSrc}
                        alt={img.prompt || img.name || 'Generated image'}
                        className="w-full max-h-[480px] object-contain cursor-zoom-in"
                        onClick={() => setLightboxImage(img)}
                      />
                    </div>
                    <div className="px-3.5 py-2.5 border-t border-[var(--border-default)] flex items-center justify-between gap-2 flex-wrap text-xs">
                      <div className="text-[11px] text-[var(--text-muted)] truncate max-w-xs">
                        {img.provider ? `${img.provider} · ${img.model || ''}` : img.name}
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setLightboxImage(img)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-[11px] cursor-pointer"
                        >
                          <Maximize2 size={12} /> View Full Size
                        </button>
                        <a
                          href={fullSrc}
                          download={img.name || 'cortexcode-image.png'}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-[11px]"
                        >
                          <Download size={12} /> Download
                        </a>
                        {onRegenerate && (
                          <button
                            type="button"
                            onClick={onRegenerate}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-[11px] cursor-pointer"
                          >
                            <RefreshCw size={12} /> Regenerate
                          </button>
                        )}
                        {onCreateVariation && img.prompt && (
                          <button
                            type="button"
                            onClick={() => onCreateVariation(img.prompt!)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--accent-soft)] hover:opacity-90 border border-[var(--accent-border)] text-[var(--accent-primary)] text-[11px] font-medium cursor-pointer"
                          >
                            <Wand2 size={12} /> Create Variation
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
          </div>
        )}

        {/* Message Content Body */}
        {message.isThinking || (!message.content && message.isStreaming) ? (
          <div className="py-2 space-y-3">
            <div className="flex items-center gap-3 px-3.5 py-2.5 rounded-xl bg-[#0F172A]/80 border border-[#38BDF8]/25 w-fit shadow-sm">
              <div className="flex items-center gap-1.5" aria-hidden="true">
                <span className="w-2 h-2 rounded-full bg-[#38BDF8] animate-thinking-dot-1" />
                <span className="w-2 h-2 rounded-full bg-[#3B82F6] animate-thinking-dot-2" />
                <span className="w-2 h-2 rounded-full bg-[#2563EB] animate-thinking-dot-3" />
              </div>
              <span className="text-xs font-semibold tracking-wide text-[#E2E8F0]">
                {message.thinkingText || 'Analyzing your request...'}
              </span>
            </div>
            <div className="space-y-2 max-w-md pt-0.5" aria-hidden="true">
              <div className="h-2.5 w-full rounded-full animate-shimmer-bar" />
              <div className="h-2.5 w-4/5 rounded-full animate-shimmer-bar" />
              <div className="h-2.5 w-3/5 rounded-full animate-shimmer-bar" />
            </div>
          </div>
        ) : isUser ? (
          isEditingUserPrompt ? (
            <div className="space-y-2.5 animate-fade-in-up">
              <textarea
                autoFocus
                value={userEditDraft}
                onChange={(e) => setUserEditDraft(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    handleSubmitUserEdit();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setIsEditingUserPrompt(false);
                    setUserEditDraft(message.content);
                  }
                }}
                rows={3}
                className="w-full p-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)] resize-y transition-colors"
              />
              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                <span className="hidden sm:inline">Ctrl/⌘ + Enter to send · Esc to cancel</span>
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditingUserPrompt(false);
                      setUserEditDraft(message.content);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[var(--text-secondary)] font-medium transition active:scale-95 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSubmitUserEdit}
                    disabled={!userEditDraft.trim()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-[#2563EB] to-[#4F46E5] hover:from-[#1D4ED8] hover:to-[#4338CA] disabled:opacity-50 text-white font-semibold shadow-sm transition active:scale-95 cursor-pointer"
                  >
                    <Save size={12} /> Save &amp; Send
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="text-sm font-medium whitespace-pre-wrap">{message.content}</div>
          )
        ) : isEditingNote ? (
          <div className="space-y-2">
            <textarea
              value={editedContent}
              onChange={(e) => setEditedContent(e.target.value)}
              rows={10}
              className="w-full p-3 rounded-xl bg-[var(--input-bg)] border border-[var(--accent-border)] text-xs font-mono text-[var(--text-primary)] outline-none resize-y"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsEditingNote(false)}
                className="px-3 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-secondary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onUpdateContent?.(message.id, editedContent);
                  setIsEditingNote(false);
                  toast.showSuccess('Notes Updated', 'Your edited notes have been saved.');
                }}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-gradient-to-r from-violet-600 to-indigo-600 text-white text-xs font-semibold cursor-pointer"
              >
                <Save size={12} /> Save Edit
              </button>
            </div>
          </div>
        ) : (
          renderFormattedContent(message.content)
        )}

        {/* Interrupted / Error Banner with Retry (never marks partial output as complete) */}
        {!isUser && !message.isStreaming && !message.isThinking && (message.errorMessage || message.isIncomplete) && (
          <div className="mt-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-3 flex-wrap">
            <div className="text-xs text-amber-300 leading-relaxed min-w-0 flex-1">
              <span className="font-semibold">
                {message.content ? 'Response interrupted: ' : 'Generation failed: '}
              </span>
              {message.errorMessage || 'The connection ended before the response finished.'}
            </div>
            {(onRetry || onRegenerate) && (
              <button
                type="button"
                onClick={onRetry || onRegenerate}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 text-xs font-semibold transition active:scale-95 cursor-pointer shrink-0"
              >
                <RefreshCw size={12} /> Retry
              </button>
            )}
          </div>
        )}

        {/* AI Message Action Footer */}
        {!isUser && !message.isStreaming && !message.isThinking && (
          <div className="mt-4 pt-3 border-t border-[var(--border-default)] flex items-center justify-between text-xs text-[var(--text-muted)] flex-wrap gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                onClick={handleCopy}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors text-[11px]"
              >
                {copied ? <Check size={12} className="text-[var(--status-success)]" /> : <Copy size={12} />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>

              {onRegenerate && (
                <button
                  onClick={onRegenerate}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors text-[11px]"
                >
                  <RefreshCw size={12} /> Regenerate
                </button>
              )}

              {message.mode === 'notes' && (
                <>
                  <button
                    type="button"
                    onClick={handleSaveNote}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] transition-colors text-[11px] cursor-pointer"
                  >
                    <Bookmark size={12} /> {noteSaved ? 'Saved' : 'Save Notes'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditedContent(message.content);
                      setIsEditingNote((v) => !v);
                    }}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors text-[11px] cursor-pointer"
                  >
                    <Edit3 size={12} /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={handleExportMarkdown}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors text-[11px] cursor-pointer"
                  >
                    <Download size={12} /> Export .md
                  </button>
                </>
              )}

              {/* Read Aloud Controls */}
              {tts.isSupported && !tts.isSpeaking && (
                <button
                  onClick={() => tts.speak(message.content)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--accent-soft)] border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] transition-colors text-[11px]"
                  title="Read aloud"
                >
                  <Volume2 size={12} /> Read aloud
                </button>
              )}
              {tts.isSupported && tts.isSpeaking && (
                <div className="flex items-center gap-1">
                  <button
                    onClick={tts.isPaused ? tts.resume : tts.pause}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--accent-soft)] text-[var(--accent-primary)] border border-[var(--accent-border)] transition-colors text-[11px]"
                    title={tts.isPaused ? 'Resume' : 'Pause'}
                  >
                    {tts.isPaused ? <Play size={12} /> : <Pause size={12} />}
                    {tts.isPaused ? 'Resume' : 'Pause'}
                  </button>
                  <button
                    onClick={tts.stop}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--status-error-bg)] text-[var(--status-error)] border border-[var(--status-error-border)] transition-colors text-[11px]"
                    title="Stop"
                  >
                    <VolumeX size={12} /> Stop
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => handleFeedback('like')}
                className={`p-1.5 rounded-lg transition-colors ${
                  feedback === 'like'
                    ? 'text-[var(--status-success)] bg-[var(--status-success-bg)]'
                    : 'hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
                title="Helpful"
              >
                <ThumbsUp size={13} />
              </button>

              <button
                onClick={() => handleFeedback('dislike')}
                className={`p-1.5 rounded-lg transition-colors ${
                  feedback === 'dislike'
                    ? 'text-[var(--status-error)] bg-[var(--status-error-bg)]'
                    : 'hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
                title="Not helpful"
              >
                <ThumbsDown size={13} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* User Prompt Copy & Edit Actions (ChatGPT-style) */}
      {isUser && !isEditingUserPrompt && (
        <div className="flex items-center justify-end gap-1.5 mt-1.5 px-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-200">
          <button
            type="button"
            onClick={handleCopy}
            title="Copy prompt"
            aria-label="Copy prompt"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--bg-card)]/90 hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[var(--text-muted)] hover:text-[var(--text-primary)] text-[11px] font-medium shadow-sm transition-all active:scale-95 cursor-pointer"
          >
            {copied ? <Check size={12} className="text-[var(--status-success)]" /> : <Copy size={12} />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          {onEditPrompt && (
            <button
              type="button"
              onClick={handleOpenEditConfirm}
              title="Edit prompt"
              aria-label="Edit prompt"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--bg-card)]/90 hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[var(--text-muted)] hover:text-[var(--accent-primary)] text-[11px] font-medium shadow-sm transition-all active:scale-95 cursor-pointer"
            >
              <Edit3 size={12} />
              <span>Edit</span>
            </button>
          )}
        </div>
      )}
      </div>

      {/* User Avatar */}
      {isUser && (
        <div
          title={userName}
          className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 flex items-center justify-center font-bold text-xs text-white shrink-0 shadow-md mt-0.5"
        >
          {userName ? userName.charAt(0).toUpperCase() : <User size={15} />}
        </div>
      )}
      {/* Edit Prompt Confirmation Modal (Portal with smooth transition) */}
      {showEditConfirm && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-prompt-confirm-title"
          onClick={handleCloseEditConfirm}
          className={`fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md transition-opacity duration-200 ${
            editConfirmVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`relative w-full max-w-md rounded-2xl border border-[var(--accent-border)] bg-[var(--bg-card)] p-6 shadow-2xl transition-all duration-200 ease-out ${
              editConfirmVisible ? 'opacity-100 scale-100 translate-y-0' : 'opacity-0 scale-95 translate-y-3'
            }`}
          >
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#2563EB]/20 to-[#4F46E5]/20 border border-[#38BDF8]/30 flex items-center justify-center shrink-0 shadow-inner">
                <Edit3 size={20} className="text-[#38BDF8]" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 id="edit-prompt-confirm-title" className="text-base font-bold text-[var(--text-primary)]">
                  Edit &amp; Re-run Prompt?
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                  Editing this prompt will replace subsequent replies from this message onward and generate a fresh response.
                </p>
              </div>
            </div>

            <div className="mt-4 p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-secondary)] line-clamp-3">
              &ldquo;{message.content}&rdquo;
            </div>

            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={handleCloseEditConfirm}
                className="px-4 py-2 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all active:scale-95 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmEdit}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#4F46E5] hover:from-[#1D4ED8] hover:to-[#4338CA] text-xs font-semibold text-white shadow-lg shadow-blue-500/25 transition-all active:scale-95 cursor-pointer"
              >
                <Edit3 size={13} /> Continue to Edit
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Full-Size Image Lightbox (Portal) */}
      {lightboxImage && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-label="Full screen image lightbox"
          className="fixed inset-0 z-[120] bg-black/95 backdrop-blur-md flex flex-col animate-fade-in-up"
          onClick={() => setLightboxImage(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="px-5 py-3.5 bg-[#0B1220]/90 border-b border-white/10 flex items-center justify-between shrink-0"
          >
            <span className="text-sm font-bold text-white truncate">
              {lightboxImage.prompt || lightboxImage.name || 'Image Preview'}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={lightboxImage.fullUrl || lightboxImage.preview || ''}
                download={lightboxImage.name || 'cortexcode-image.png'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition"
              >
                <Download size={14} /> Download
              </a>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="Close image preview"
                className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          </div>
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex-1 flex items-center justify-center p-4 sm:p-8 overflow-auto"
          >
            <img
              src={lightboxImage.fullUrl || lightboxImage.preview}
              alt={lightboxImage.prompt || lightboxImage.name || 'Full size'}
              className="max-w-[95vw] max-h-[86vh] w-auto h-auto object-contain rounded-xl shadow-2xl"
            />
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
