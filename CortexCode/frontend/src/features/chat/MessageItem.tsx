'use client';

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Bot, Copy, Check, ThumbsUp, ThumbsDown, RefreshCw, Volume2, VolumeX,
  Pause, Play, Sparkles, User, Bookmark, Download, Edit3, Save, Maximize2, Wand2, X
} from 'lucide-react';
import { useToast } from '@/providers/ToastProvider';
import { useTextToSpeech } from '@/hooks/useTextToSpeech';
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
    feedback?: 'like' | 'dislike';
    attachedFiles?: AttachedFile[];
    attachments?: GeneratedImageAttachment[];
  };
  userName: string;
  onRegenerate?: () => void;
  onCreateVariation?: (prompt: string) => void;
  onUpdateContent?: (id: string, newContent: string) => void;
}

export default function MessageItem({ message, userName, onRegenerate, onCreateVariation, onUpdateContent }: MessageProps) {
  const toast = useToast();
  const tts = useTextToSpeech();
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<'like' | 'dislike' | null>(message.feedback || null);
  const [isEditingNote, setIsEditingNote] = useState(false);
  const [editedContent, setEditedContent] = useState(message.content);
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

  const handleFeedback = (type: 'like' | 'dislike') => {
    setFeedback(type);
    toast.showInfo('Feedback Recorded', type === 'like' ? 'Thank you for your feedback!' : 'Feedback submitted.');
  };

  // Helper to parse Inline Formatting (Bold, Italic, Inline Code, Links, LaTeX cleanup)
  const renderInlineFormattedText = (text: string) => {
    const cleaned = text
      .replace(/\\\(\s*\\mathcal\{O\}\((.+?)\)\s*\\\)/g, 'O($1)')
      .replace(/\\\(\s*O\((.+?)\)\s*\\\)/g, 'O($1)')
      .replace(/\{?\\mathcal\{O\}\((.+?)\)\}?/g, 'O($1)')
      .replace(/\\mathcal\{O\}/g, 'O')
      .replace(/\\\((.+?)\\\)/g, '$1')
      .replace(/\*\*\*(.+?)\*\*\*/g, '**$1**');

    const tokenRegex = /(\*\*[^*]+?\*\*|\*[^*\n]+?\*|`[^`]+?`|\[[^\]]+?\]\(https?:\/\/[^\s)]+\))/g;
    const parts = cleaned.split(tokenRegex);

    return parts.map((part, i) => {
      if (!part) return null;
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return <strong key={i} className="font-semibold text-[var(--text-primary)]">{part.slice(2, -2)}</strong>;
      }
      if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
        return <em key={i} className="italic text-[var(--text-primary)]">{part.slice(1, -1)}</em>;
      }
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
        return (
          <code key={i} className="px-1.5 py-0.5 bg-[var(--code-header-bg)] border border-[var(--code-border)] rounded text-[#38BDF8] font-mono text-xs">
            {part.slice(1, -1)}
          </code>
        );
      }
      const linkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        return (
          <a
            key={i}
            href={linkMatch[2]}
            target="_blank"
            rel="noreferrer"
            className="text-[#38BDF8] hover:underline font-medium"
          >
            {linkMatch[1]}
          </a>
        );
      }
      return part;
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
    <div className={`flex gap-3.5 animate-fade-in-up ${isUser ? 'justify-end' : 'justify-start'}`}>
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

      {/* Message Content Bubble */}
      <div
        className={`rounded-2xl border backdrop-blur-xl text-sm leading-relaxed transition-colors ${
          isUser
            ? 'max-w-xl px-4 py-3 bg-[var(--bg-elevated)] border-[var(--accent-border)] text-[var(--text-primary)] rounded-tr-sm shadow-md'
            : 'w-full max-w-3xl p-5 bg-[var(--bg-card)] border-[var(--accent-border)] text-[var(--text-secondary)] rounded-tl-sm shadow-lg'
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
          <div className="text-sm font-medium whitespace-pre-wrap">{message.content}</div>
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

        {/* AI Message Action Footer */}
        {!isUser && !message.isStreaming && (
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

      {/* User Avatar */}
      {isUser && (
        <div
          title={userName}
          className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 flex items-center justify-center font-bold text-xs text-white shrink-0 shadow-md mt-0.5"
        >
          {userName ? userName.charAt(0).toUpperCase() : <User size={15} />}
        </div>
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
