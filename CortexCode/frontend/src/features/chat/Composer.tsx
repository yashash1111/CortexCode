'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Send, Square, Paperclip, FolderOpen, Sparkles, ChevronDown, Check,
  SlidersHorizontal, MessageSquare, Bug, BookOpen, FileText, Search, Image as ImageIcon, RefreshCw
} from 'lucide-react';
import { MODEL_LIST, resolveModelDefinition } from '@/lib/modelRegistry';
import type { ModelStatusItem } from '@/app/api/models/status/route';
import { useToast } from '@/providers/ToastProvider';
import FileAttachments from './FileAttachments';
import VoiceInput from './VoiceInput';
import type { ChatMode } from './ModeSelector';
import {
  detectFileType, readFileAsText, readFileAsDataURL,
  isTextReadable, generateFileId, IGNORED_FOLDERS,
  type AttachedFile, type FolderFile
} from './types';

function autoCapitalizeSentences(text: string): string {
  return text
    .replace(/^(\s*)([a-z])/, (_, lead: string, ch: string) => `${lead}${ch.toUpperCase()}`)
    .replace(/(\.\s*)([a-z])/g, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
}

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
const MAX_FILES = 10;

const SUPPORTED_ACCEPT = [
  '.js', '.ts', '.jsx', '.tsx', '.py', '.java', '.c', '.cpp', '.cs', '.go',
  '.rs', '.php', '.rb', '.html', '.css', '.scss', '.sql', '.sh', '.yaml', '.yml',
  '.json', '.xml', '.csv', '.md', '.txt', '.log', '.env', '.toml', '.ini',
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif', '.heic',
  '.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac', '.webm',
  '.pdf', '.doc', '.docx', '.xlsx'
].join(',');

interface ComposerProps {
  inputMessage: string;
  setInputMessage: (val: string) => void;
  onSend: (customMessage?: string, files?: AttachedFile[]) => void;
  isGenerating: boolean;
  onStopGenerating: () => void;
  attachedFiles: AttachedFile[];
  setAttachedFiles: (files: AttachedFile[]) => void;
  onDragStateChange?: (isDragging: boolean) => void;
  activeMode?: ChatMode;
  onModeChange?: (mode: ChatMode) => void;
  selectedModel?: string;
  onSelectModel?: (model: string) => void;
  tokensUsed?: number;
}

const MODE_PLACEHOLDERS: Record<ChatMode, string> = {
  chat: 'Ask CortexCode anything... (Use @ to add files, / for commands)',
  debug: 'Paste your code and error message to debug...',
  explain: 'What concept or code should I explain?',
  notes: 'Enter a topic or attach study material...',
  review: 'Attach code or a repository to review...',
  image: 'Search for any real image (e.g. "alliance university campus")...',
};

const TOOL_MODES: Array<{ id: ChatMode; label: string; desc: string; icon: React.ComponentType<{ size?: number; className?: string }> }> = [
  { id: 'chat', label: 'AI Chat', desc: 'General developer assistant', icon: MessageSquare },
  { id: 'debug', label: 'Debug Mode', desc: 'Diagnose and fix errors', icon: Bug },
  { id: 'explain', label: 'Explain Mode', desc: 'Break down concepts', icon: BookOpen },
  { id: 'notes', label: 'Study Notes', desc: 'Structured notes & summaries', icon: FileText },
  { id: 'review', label: 'Code Review', desc: 'Security & quality audit', icon: Search },
  { id: 'image', label: 'Image Search', desc: 'Fetch real external images', icon: ImageIcon },
];

export default function Composer({
  inputMessage,
  setInputMessage,
  onSend,
  isGenerating,
  onStopGenerating,
  attachedFiles,
  setAttachedFiles,
  onDragStateChange,
  activeMode = 'chat',
  onModeChange,
  selectedModel,
  onSelectModel,
  tokensUsed,
}: ComposerProps) {
  const toast = useToast();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [showModelMenu, setShowModelMenu] = useState(false);
  const [modelStatuses, setModelStatuses] = useState<Record<string, ModelStatusItem>>({});
  const [checkingModels, setCheckingModels] = useState(false);

  const fetchModelStatuses = useCallback(async (forceRefresh = false) => {
    setCheckingModels(true);
    try {
      const res = await fetch(`/api/models/status${forceRefresh ? '?refresh=1' : ''}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.success && Array.isArray(json?.data?.models)) {
        const map: Record<string, ModelStatusItem> = {};
        for (const item of json.data.models as ModelStatusItem[]) {
          map[item.id] = item;
        }
        setModelStatuses(map);
      }
    } catch { /* ignore */ } finally {
      setCheckingModels(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void fetchModelStatuses(false);
    });
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void fetchModelStatuses(false);
      }
    }, 60_000);
    return () => clearInterval(interval);
  }, [fetchModelStatuses]);

  // Auto-grow textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 200)}px`;
    }
  }, [inputMessage]);

  const processFile = useCallback(async (file: File, relativePath?: string): Promise<AttachedFile | null> => {
    if (file.size > MAX_FILE_SIZE) {
      toast.showInfo('File Too Large', `${file.name} exceeds 10MB limit.`);
      return null;
    }

    const type = detectFileType(file.name, file.type);
    const id = generateFileId();
    const attached: AttachedFile = {
      id,
      file,
      name: relativePath || file.name,
      type,
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
    };

    if (type === 'image') {
      try {
        attached.preview = await readFileAsDataURL(file);
      } catch { /* skip preview */ }
    } else if (type === 'audio') {
      try {
        const dataUrl = await readFileAsDataURL(file);
        attached.audioUrl = dataUrl;
        attached.preview = dataUrl;
      } catch { /* skip audio */ }
    } else if (isTextReadable(type) && !file.name.toLowerCase().endsWith('.zip')) {
      try {
        attached.extractedText = await readFileAsText(file);
      } catch { /* skip text extraction */ }
    } else {
      try {
        const form = new FormData();
        form.append('file', file);
        const ingestRes = await fetch('/api/ingest', {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(30000),
        });
        const ingestJson = await ingestRes.json().catch(() => ({}));
        if (!ingestRes.ok) {
          toast.showError('File Processing Failed', ingestJson?.error?.message || `Could not process ${file.name}.`);
        } else if (ingestJson?.success && ingestJson?.data) {
          if (typeof ingestJson.data.extractedText === 'string') {
            attached.extractedText = ingestJson.data.extractedText;
          }
          if (ingestJson.data.mediaPart?.data && ingestJson.data.mediaPart?.mimeType) {
            attached.preview = `data:${ingestJson.data.mediaPart.mimeType};base64,${ingestJson.data.mediaPart.data}`;
          }
        }
      } catch {
        toast.showError('File Processing Failed', `Network timeout or error while processing ${file.name}.`);
      }
    }

    return attached;
  }, [toast]);

  const processFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (attachedFiles.length + files.length > MAX_FILES) {
      toast.showInfo('Too Many Files', `You can attach up to ${MAX_FILES} files per message.`);
      return;
    }

    const processed: AttachedFile[] = [];
    for (const file of files) {
      const result = await processFile(file);
      if (result) processed.push(result);
    }

    if (processed.length > 0) {
      setAttachedFiles([...attachedFiles, ...processed].slice(0, MAX_FILES));
      toast.showSuccess(
        processed.length === 1 ? 'File Attached' : `${processed.length} Files Attached`,
        processed.map(f => f.name).join(', ')
      );
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
  }, [attachedFiles, processFile, setAttachedFiles, toast]);

  const processFolderFiles = useCallback(async (fileList: FileList) => {
    const files = Array.from(fileList);

    // Filter ignored folders
    const validFiles = files.filter(file => {
      const pathParts = (file as File & { webkitRelativePath?: string }).webkitRelativePath?.split('/') || [];
      return !pathParts.some((part: string) => IGNORED_FOLDERS.has(part));
    });

    if (validFiles.length === 0) {
      toast.showInfo('Empty Folder', 'No valid source files found in the selected folder.');
      return;
    }

    const folderName = (validFiles[0] as File & { webkitRelativePath?: string }).webkitRelativePath?.split('/')[0] || 'Project';

    const folderContents: FolderFile[] = [];
    for (const file of validFiles) {
      const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      const type = detectFileType(file.name, file.type);
      const folderFile: FolderFile = {
        path: relativePath,
        name: file.name,
        size: file.size,
        mimeType: file.type || 'text/plain',
        type: type === 'folder' ? 'code' : (type as FolderFile['type']),
      };

      if (isTextReadable(type) && file.size < 500 * 1024) { // Read files < 500KB
        try { folderFile.extractedText = await readFileAsText(file); } catch { /* skip */ }
      }

      folderContents.push(folderFile);
    }

    const totalSize = validFiles.reduce((sum, f) => sum + f.size, 0);
    const folderAttachment: AttachedFile = {
      id: generateFileId(),
      file: validFiles[0],
      name: folderName,
      type: 'folder',
      mimeType: 'inode/directory',
      size: totalSize,
      isFolder: true,
      folderName,
      folderContents
    };

    setAttachedFiles([...attachedFiles, folderAttachment]);
    toast.showSuccess('Folder Attached', `${folderName} — ${validFiles.length} files ready`);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [attachedFiles, setAttachedFiles, toast]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      await processFiles(e.target.files);
      e.target.value = ''; // Reset input
    }
  };

  const handleFolderChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      await processFolderFiles(e.target.files);
      e.target.value = '';
    }
  };

  const [isDragOver, setIsDragOver] = useState(false);

  // Drag and Drop Handlers
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current++;
    if (dragCounterRef.current === 1) {
      setIsDragOver(true);
      onDragStateChange?.(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current--;
    if (dragCounterRef.current === 0) {
      setIsDragOver(false);
      onDragStateChange?.(false);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDragOver(false);
    onDragStateChange?.(false);

    const files = e.dataTransfer.files;
    if (files.length > 0) {
      await processFiles(files);
    }
  };

  const handleRemoveFile = (id: string) => {
    setAttachedFiles(attachedFiles.filter(f => f.id !== id));
  };

  const handleClearAllFiles = () => {
    setAttachedFiles([]);
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.files;
    if (items && items.length > 0) {
      e.preventDefault();
      await processFiles(items);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if ((inputMessage.trim() || attachedFiles.length > 0) && !isGenerating) {
        handleSend();
      }
    }
  };

  const handleSend = () => {
    if ((!inputMessage.trim() && attachedFiles.length === 0) || isGenerating) return;
    onSend(inputMessage || undefined, attachedFiles.length > 0 ? attachedFiles : undefined);
  };

  const canSend = (inputMessage.trim().length > 0 || attachedFiles.length > 0) && !isGenerating;

  return (
    <div
      className="w-full max-w-4xl mx-auto px-3 pb-3 md:px-6 md:pb-5 shrink-0 relative z-20"
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <div
        className={`relative bg-[var(--bg-card)]/95 backdrop-blur-xl rounded-3xl transition-all shadow-[0_6px_28px_rgba(0,0,0,0.10)] ${
          isDragOver
            ? 'ring-2 ring-[var(--accent-primary)] bg-[var(--accent-soft)]/20'
            : 'ring-1 ring-black/5 dark:ring-white/10 focus-within:ring-[var(--accent-primary)]/40'
        }`}
      >
        {/* File Attachments Strip */}
        <FileAttachments
          files={attachedFiles}
          onRemove={handleRemoveFile}
          onClearAll={handleClearAllFiles}
        />

        {/* Textarea Input */}
        <textarea
          ref={textareaRef}
          value={inputMessage}
          onChange={(e) => setInputMessage(autoCapitalizeSentences(e.target.value))}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          rows={1}
          aria-label="Message CortexCode"
          placeholder="Ask CortexCode..."
          className="w-full px-4 pt-3.5 pb-2 bg-transparent border-0 text-sm font-normal text-[var(--text-primary)] placeholder-[var(--input-placeholder)] outline-none focus:outline-none focus-visible:outline-none focus:ring-0 focus-visible:ring-0 resize-none overflow-y-auto max-h-48 font-sans"
        />

        {/* Bottom Bar: Left actions + Right model & send */}
        <div className="flex items-center justify-between px-3 pb-2.5 pt-1 gap-2 flex-wrap">
          {/* Left: Attachment Actions + Tools */}
          <div className="flex items-center gap-1 relative">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Attach files"
              className="p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] rounded-xl transition-colors cursor-pointer"
            >
              <Paperclip size={15} />
            </button>

            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              title="Upload a folder / project"
              className="p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] rounded-xl transition-colors cursor-pointer"
            >
              <FolderOpen size={15} />
            </button>

            <VoiceInput
              currentInput={inputMessage}
              onLiveTranscript={(val) => setInputMessage(val)}
              onSubmitVoice={(val) => {
                if (!isGenerating && (val.trim() || attachedFiles.length > 0)) {
                  onSend(val, attachedFiles.length > 0 ? attachedFiles : undefined);
                }
              }}
            />

            {onModeChange && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowToolsMenu((v) => !v);
                    setShowModelMenu(false);
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer ml-1"
                >
                  <SlidersHorizontal size={13} className="text-[var(--accent-primary)]" />
                  <span>Tools</span>
                  <ChevronDown size={12} className="text-[var(--text-muted)]" />
                </button>

                {showToolsMenu && (
                  <div className="absolute bottom-11 left-0 w-56 bg-[var(--dropdown-bg)] border border-[var(--dropdown-border)] rounded-xl p-1.5 shadow-2xl z-50">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] px-2.5 py-1">
                      AI Assistant Mode
                    </div>
                    {TOOL_MODES.map((m) => {
                      const Icon = m.icon;
                      const isActive = activeMode === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            onModeChange(m.id);
                            setShowToolsMenu(false);
                          }}
                          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs transition-colors text-left ${
                            isActive
                              ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] font-semibold'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <Icon size={13} />
                            <span>{m.label}</span>
                          </span>
                          {isActive && <Check size={12} />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right: Model Selector + Send */}
          <div className="flex items-center gap-2 ml-auto">
            {attachedFiles.length > 0 && (
              <span className="text-[11px] font-mono text-[var(--text-muted)] mr-1">
                {attachedFiles.length} file{attachedFiles.length > 1 ? 's' : ''}
              </span>
            )}

            {selectedModel && onSelectModel && (
              <div className="relative">
                {(() => {
                  const activeDef = resolveModelDefinition(selectedModel);
                  const activeStatus = modelStatuses[activeDef.id];
                  const dotColor =
                    activeStatus?.status === 'available'
                      ? 'bg-emerald-500'
                      : activeStatus?.status === 'degraded'
                        ? 'bg-amber-500'
                        : activeStatus?.status === 'unavailable'
                          ? 'bg-rose-500'
                          : 'bg-slate-400 animate-pulse';

                  return (
                    <button
                      type="button"
                      onClick={() => {
                        const next = !showModelMenu;
                        setShowModelMenu(next);
                        setShowToolsMenu(false);
                        if (next) void fetchModelStatuses(true);
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                    >
                      <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
                      <Sparkles size={13} className="text-[var(--accent-primary)] shrink-0" />
                      <span className="hidden sm:inline truncate max-w-[140px]">
                        {activeDef.shortName}
                      </span>
                      <ChevronDown size={12} className={`text-[var(--text-muted)] transition-transform ${showModelMenu ? 'rotate-180' : ''}`} />
                    </button>
                  );
                })()}

                {showModelMenu && (
                  <div className="absolute bottom-11 right-0 w-80 bg-[var(--dropdown-bg)] border border-[var(--dropdown-border)] rounded-2xl p-2 shadow-2xl z-50 animate-auth-card">
                    <div className="flex items-center justify-between px-2.5 py-1.5 mb-1 border-b border-[var(--border-default)]">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        AI Models · Live Status
                      </span>
                      <button
                        type="button"
                        onClick={() => void fetchModelStatuses(true)}
                        disabled={checkingModels}
                        className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <RefreshCw size={11} className={checkingModels ? 'animate-spin' : ''} />
                        <span>{checkingModels ? 'Checking...' : 'Refresh'}</span>
                      </button>
                    </div>
                    <div className="space-y-1">
                      {MODEL_LIST.map((m) => {
                        const isSelected = resolveModelDefinition(selectedModel).id === m.id;
                        const st = modelStatuses[m.id];
                        const statusLabel = checkingModels && !st
                          ? 'Checking'
                          : st?.status === 'available'
                            ? 'Available'
                            : st?.status === 'degraded'
                              ? 'Degraded'
                              : st?.status === 'unavailable'
                                ? 'Unavailable'
                                : 'Checking';
                        const badgeClass =
                          statusLabel === 'Available'
                            ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/12 border-emerald-500/25'
                            : statusLabel === 'Degraded'
                              ? 'text-amber-600 dark:text-amber-300 bg-amber-500/12 border-amber-500/25'
                              : statusLabel === 'Unavailable'
                                ? 'text-rose-600 dark:text-rose-400 bg-rose-500/12 border-rose-500/25'
                                : 'text-[var(--text-muted)] bg-[var(--bg-secondary)] border-[var(--border-default)]';

                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              onSelectModel(m.id);
                              setShowModelMenu(false);
                              if (st?.status === 'unavailable') {
                                toast.showInfo(
                                  `${m.shortName} Unavailable`,
                                  `${st.reason || 'Provider unavailable'}. Switch to an available model or configure ${m.envKey}.`
                                );
                              } else {
                                toast.showSuccess('Model Switched', `Now using ${m.shortName} (${m.providerName})`);
                              }
                            }}
                            className={`w-full text-left px-2.5 py-2 rounded-xl text-xs transition flex items-start justify-between gap-2 cursor-pointer ${
                              isSelected
                                ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] ring-1 ring-[var(--accent-primary)]/40'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-[var(--text-primary)]">{m.shortName}</span>
                                <span className="text-[10px] font-medium text-[var(--text-muted)]">· {m.providerName}</span>
                              </div>
                              <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">{m.description}</p>
                              {st?.status === 'unavailable' && st.reason && (
                                <p className="text-[10px] text-rose-500 truncate mt-0.5">{st.reason}</p>
                              )}
                            </div>
                            <div className="flex flex-col items-end gap-1 shrink-0">
                              <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold border ${badgeClass}`}>
                                {statusLabel}
                              </span>
                              {isSelected && <Check size={13} className="text-[var(--accent-primary)]" />}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {isGenerating ? (
              <button
                type="button"
                onClick={onStopGenerating}
                className="p-2 bg-rose-600 hover:bg-rose-500 text-white rounded-xl transition-all shadow-md shadow-rose-600/30 flex items-center justify-center cursor-pointer"
                title="Stop generating"
                aria-label="Stop generating"
              >
                <Square size={14} className="fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSend}
                disabled={!canSend}
                className="p-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl disabled:opacity-35 transition-all shadow-md shadow-[#2563EB]/25 flex items-center justify-center cursor-pointer"
                title="Send message"
                aria-label="Send message"
              >
                <Send size={15} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Footer Status Bar */}
      <div className="flex items-center justify-between px-2 mt-2 text-[11px] text-[var(--text-muted)] gap-2 flex-wrap">
        <span className="hidden sm:inline">Enter to send · Shift+Enter for new line · Drag files to attach</span>
      </div>

      {/* Hidden Inputs */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileChange}
        className="hidden"
        multiple
        accept={SUPPORTED_ACCEPT}
      />
      <input
        type="file"
        ref={folderInputRef}
        onChange={handleFolderChange}
        className="hidden"
        {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
        multiple
      />
    </div>
  );
}
