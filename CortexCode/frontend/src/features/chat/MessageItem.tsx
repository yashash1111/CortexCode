'use client';

import React, { useState } from 'react';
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
    toast.showSuccess('Copied to Clipboard!', 'Message content copied.');
    setTimeout(() => setCopied(false), 2000);
  };

  const handleFeedback = (type: 'like' | 'dislike') => {
    setFeedback(type);
    toast.showInfo('Feedback Recorded', type === 'like' ? 'Thank you for your feedback!' : 'Feedback submitted.');
  };

  // Helper to parse Inline Formatting (Bold, Inline Code, LaTeX cleanup)
  const renderInlineFormattedText = (text: string) => {
    // Clean up unrendered LaTeX notation if present
    const cleaned = text
      .replace(/\\\(\s*\\mathcal\{O\}\((.+?)\)\s*\\\)/g, 'O($1)')
      .replace(/\\\(\s*O\((.+?)\)\s*\\\)/g, 'O($1)')
      .replace(/\{?\\mathcal\{O\}\((.+?)\)\}?/g, 'O($1)')
      .replace(/\\mathcal\{O\}/g, 'O');

    // Replace **bold** and `code` inline elements
    const parts = cleaned.split(/(\*\*.*?\*\*|`.*?`)/g);

    return parts.map((part, i) => {
      if (part.startsWith('**') && part.endsWith('**')) {
        return <strong key={i} className="font-semibold text-[var(--text-primary)]">{part.slice(2, -2)}</strong>;
      }
      if (part.startsWith('`') && part.endsWith('`')) {
        return (
          <code key={i} className="px-1.5 py-0.5 bg-[var(--code-header-bg)] border border-[var(--code-border)] rounded text-[var(--accent-primary)] font-mono text-xs">
            {part.slice(1, -1)}
          </code>
        );
      }
      return part;
    });
  };

  // Helper to parse Markdown Lines (Headings, Lists, Dividers, Paragraphs)
  const renderMarkdownText = (textBlock: string) => {
    const lines = textBlock.split('\n');

    return (
      <div className="space-y-2">
        {lines.map((line, idx) => {
          const trimmed = line.trim();

          if (!trimmed) {
            return <div key={idx} className="h-1" />;
          }

          // Horizontal Divider
          if (trimmed === '---') {
            return <hr key={idx} className="my-3 border-[var(--border-default)]" />;
          }

          // Heading 3: ### Title
          if (trimmed.startsWith('### ')) {
            return (
              <h3 key={idx} className="text-base font-bold text-[var(--text-primary)] mt-4 mb-1 tracking-tight flex items-center gap-2">
                {renderInlineFormattedText(trimmed.replace(/^###\s+/, ''))}
              </h3>
            );
          }

          // Heading 4: #### Title
          if (trimmed.startsWith('#### ')) {
            return (
              <h4 key={idx} className="text-sm font-bold text-[var(--accent-primary)] mt-3 mb-1 tracking-tight">
                {renderInlineFormattedText(trimmed.replace(/^####\s+/, ''))}
              </h4>
            );
          }

          // Bullet List: - item or * item
          if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
            return (
              <div key={idx} className="flex items-start gap-2 ml-2 my-1 text-[var(--text-secondary)]">
                <span className="text-[var(--accent-primary)] font-bold select-none">•</span>
                <span className="flex-1">{renderInlineFormattedText(trimmed.replace(/^[-*]\s+/, ''))}</span>
              </div>
            );
          }

          // Numbered List: 1. item
          const numMatch = trimmed.match(/^(\d+)\.\s+(.+)$/);
          if (numMatch) {
            return (
              <div key={idx} className="flex items-start gap-2 ml-2 my-1 text-[var(--text-secondary)]">
                <span className="text-[var(--accent-primary)] font-bold select-none min-w-[1.25rem] text-right">{numMatch[1]}.</span>
                <span className="flex-1">{renderInlineFormattedText(numMatch[2])}</span>
              </div>
            );
          }

          // Table Row Header / Body
          if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
            if (trimmed.includes('---')) return null; // skip markdown table delimiter row
            const cells = trimmed.split('|').filter(c => c.trim() !== '');
            return (
              <div key={idx} className="grid grid-cols-4 gap-2 p-2 bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-lg text-xs font-mono my-1">
                {cells.map((cell, cIdx) => (
                  <div key={cIdx} className="truncate">{renderInlineFormattedText(cell.trim())}</div>
                ))}
              </div>
            );
          }

          // Standard Paragraph
          return (
            <p key={idx} className="leading-relaxed text-[var(--text-secondary)]">
              {renderInlineFormattedText(trimmed)}
            </p>
          );
        })}
      </div>
    );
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
      {/* AI Assistant Avatar */}
      {!isUser && (
        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-600 via-indigo-600 to-blue-600 p-[1px] shrink-0 shadow-md mt-0.5">
          <div className="w-full h-full bg-[var(--bg-secondary)] rounded-[11px] flex items-center justify-center">
            <Bot size={17} className="text-[var(--accent-primary)]" />
          </div>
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
                <span className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[11px] font-medium text-[var(--accent-primary)]">
                  <Sparkles size={12} className="animate-pulse" />
                  {message.thinkingText || 'Thinking... Analyzing your request'}
                </span>
              ) : (
                <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                  <Sparkles size={13} className="text-[var(--accent-primary)]" />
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
          <div className="flex items-center gap-2.5 py-2 px-3.5 my-1 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent-border)] w-fit">
            <div className="relative flex items-center justify-center">
              <span className="w-2.5 h-2.5 rounded-full bg-violet-500 animate-ping absolute opacity-75" />
              <span className="w-2.5 h-2.5 rounded-full bg-violet-400" />
            </div>
            <span className="text-xs font-medium text-[var(--text-primary)]">
              {message.thinkingText || 'Analyzing your request'}
            </span>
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
      {/* Full-Size Image Lightbox */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div className="relative max-w-5xl max-h-[90vh] flex flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              className="self-end p-2 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              aria-label="Close image preview"
            >
              <X size={18} />
            </button>
            <img
              src={lightboxImage.fullUrl || lightboxImage.preview}
              alt={lightboxImage.prompt || lightboxImage.name || 'Full size'}
              className="max-w-full max-h-[80vh] rounded-2xl object-contain shadow-2xl"
            />
          </div>
        </div>
      )}
    </div>
  );
}
