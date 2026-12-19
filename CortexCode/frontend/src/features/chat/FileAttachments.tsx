'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  FileCode,
  FileText,
  FileImage,
  FileJson,
  File,
  X,
  FolderOpen,
  FileSpreadsheet,
  FileType,
  Music,
  Download,
  Copy,
  Check,
  Search,
  ChevronLeft,
} from 'lucide-react';
import type { AttachedFile, FolderFile } from './types';

interface FileAttachmentsProps {
  files: AttachedFile[];
  onRemove: (id: string) => void;
  onClearAll?: () => void;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getExtensionLabel(name: string, mimeType: string, isFolder?: boolean): string {
  if (isFolder) return 'Folder';
  const dot = name.lastIndexOf('.');
  if (dot !== -1 && dot < name.length - 1) {
    return name.slice(dot + 1).toUpperCase();
  }
  if (mimeType && mimeType !== 'application/octet-stream') {
    const slash = mimeType.split('/')[1];
    if (slash) return slash.toUpperCase();
  }
  return 'FILE';
}

function isPdfAttachment(file: AttachedFile): boolean {
  return (
    file.mimeType === 'application/pdf' ||
    file.name.toLowerCase().endsWith('.pdf')
  );
}

function getFileIcon(type: AttachedFile['type'] | FolderFile['type'], mimeType: string) {
  if (type === 'image') return <FileImage size={15} className="text-sky-400 shrink-0" />;
  if (type === 'audio') return <Music size={15} className="text-pink-400 shrink-0" />;
  if (type === 'folder') return <FolderOpen size={15} className="text-amber-400 shrink-0" />;
  if (type === 'code') return <FileCode size={15} className="text-violet-400 shrink-0" />;
  if (type === 'data') {
    return mimeType.includes('json')
      ? <FileJson size={15} className="text-amber-300 shrink-0" />
      : <FileSpreadsheet size={15} className="text-emerald-400 shrink-0" />;
  }
  if (type === 'document') return <FileText size={15} className="text-blue-400 shrink-0" />;
  if (type === 'unsupported') return <FileType size={15} className="text-rose-400 shrink-0" />;
  return <File size={15} className="text-[var(--text-muted)] shrink-0" />;
}

export default function FileAttachments({ files, onRemove, onClearAll }: FileAttachmentsProps) {
  const [previewFile, setPreviewFile] = useState<AttachedFile | null>(null);
  const [selectedFolderItem, setSelectedFolderItem] = useState<FolderFile | null>(null);
  const [folderQuery, setFolderQuery] = useState('');
  const [copied, setCopied] = useState(false);

  // Real Object URL for PDFs / downloadable files
  const objectUrl = useMemo(() => {
    if (!previewFile || previewFile.isFolder || !previewFile.file) return null;
    try {
      return URL.createObjectURL(previewFile.file);
    } catch {
      return null;
    }
  }, [previewFile]);

  useEffect(() => {
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [objectUrl]);

  useEffect(() => {
    if (!previewFile) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedFolderItem) {
          setSelectedFolderItem(null);
        } else {
          setPreviewFile(null);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewFile, selectedFolderItem]);

  const filteredFolderItems = useMemo(() => {
    if (!previewFile?.folderContents) return [];
    const q = folderQuery.trim().toLowerCase();
    if (!q) return previewFile.folderContents;
    return previewFile.folderContents.filter(
      (item) =>
        item.path.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q)
    );
  }, [previewFile, folderQuery]);

  if (files.length === 0) return null;

  const openPreview = (f: AttachedFile) => {
    setSelectedFolderItem(null);
    setFolderQuery('');
    setCopied(false);
    setPreviewFile(f);
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <>
      <div className="px-3.5 pt-3 pb-1 flex flex-wrap items-center gap-2">
        {files.map((f) => {
          const ext = getExtensionLabel(f.name, f.mimeType, f.isFolder);
          return (
            <div
              key={f.id}
              role="button"
              tabIndex={0}
              onClick={() => openPreview(f)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openPreview(f);
                }
              }}
              title={`Preview ${f.name}`}
              className="group inline-flex items-center gap-2.5 pl-2 pr-1.5 py-1.5 rounded-xl bg-[var(--bg-secondary)]/85 hover:bg-[var(--bg-hover)] max-w-[230px] transition-colors cursor-pointer"
            >
              {f.type === 'image' && f.preview ? (
                <div className="w-8 h-8 rounded-lg overflow-hidden shrink-0 bg-black/20">
                  <img
                    src={f.preview}
                    alt={f.name}
                    className="w-full h-full object-cover"
                  />
                </div>
              ) : (
                <div className="w-8 h-8 rounded-lg bg-[var(--bg-card)]/80 flex items-center justify-center shrink-0">
                  {getFileIcon(f.type, f.mimeType)}
                </div>
              )}

              <div className="flex flex-col min-w-0 text-left">
                <span className="text-xs font-medium text-[var(--text-primary)] truncate max-w-[140px]">
                  {f.name}
                </span>
                <span className="text-[10px] text-[var(--text-muted)] truncate">
                  {f.isFolder
                    ? `${f.folderContents?.length ?? 0} files · ${formatBytes(f.size)}`
                    : `${ext} · ${formatBytes(f.size)}`}
                </span>
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(f.id);
                }}
                className="p-1 rounded-lg text-[var(--text-muted)] hover:text-rose-400 hover:bg-black/10 transition-colors shrink-0 cursor-pointer"
                title={`Remove ${f.name}`}
                aria-label={`Remove ${f.name}`}
              >
                <X size={13} />
              </button>
            </div>
          );
        })}

        {onClearAll && files.length > 1 && (
          <button
            type="button"
            onClick={onClearAll}
            className="text-[11px] font-medium text-[var(--text-muted)] hover:text-rose-400 px-2 py-1 rounded-lg hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
          >
            Clear all ({files.length})
          </button>
        )}
      </div>

      {/* Attachment Preview Modal */}
      {previewFile && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview: ${previewFile.name}`}
          onClick={() => setPreviewFile(null)}
          className="fixed inset-0 z-[120] bg-black/80 backdrop-blur-sm flex flex-col"
        >
          {/* Header */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="px-5 py-3.5 bg-[var(--bg-card)]/95 border-b border-[var(--border-default)] flex items-center justify-between gap-4 shrink-0"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {selectedFolderItem && (
                <button
                  type="button"
                  onClick={() => setSelectedFolderItem(null)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-primary)] cursor-pointer"
                >
                  <ChevronLeft size={14} />
                  <span>Folder</span>
                </button>
              )}
              {getFileIcon(
                selectedFolderItem ? selectedFolderItem.type : previewFile.type,
                selectedFolderItem ? selectedFolderItem.mimeType : previewFile.mimeType
              )}
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
                  {selectedFolderItem ? selectedFolderItem.path : previewFile.name}
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {selectedFolderItem
                    ? `${getExtensionLabel(selectedFolderItem.name, selectedFolderItem.mimeType)} · ${formatBytes(selectedFolderItem.size)}`
                    : previewFile.isFolder
                      ? `Folder · ${previewFile.folderContents?.length ?? 0} files · ${formatBytes(previewFile.size)}`
                      : `${getExtensionLabel(previewFile.name, previewFile.mimeType)} · ${formatBytes(previewFile.size)}`}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {(selectedFolderItem?.extractedText || previewFile.extractedText) && (
                <button
                  type="button"
                  onClick={() =>
                    handleCopy(selectedFolderItem?.extractedText || previewFile.extractedText || '')
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] text-xs font-medium transition cursor-pointer"
                >
                  {copied ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              )}
              {!previewFile.isFolder && !selectedFolderItem && (objectUrl || previewFile.preview) && (
                <a
                  href={previewFile.preview || objectUrl || '#'}
                  download={previewFile.name}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] text-xs font-medium transition"
                >
                  <Download size={14} />
                  <span>Download</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => setPreviewFile(null)}
                aria-label="Close preview"
                className="p-2 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] transition cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Body */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex-1 overflow-auto flex items-center justify-center p-4 sm:p-6"
          >
            {previewFile.isFolder ? (
              selectedFolderItem ? (
                <div className="w-full max-w-5xl h-[80vh] rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] overflow-hidden flex flex-col">
                  {selectedFolderItem.extractedText ? (
                    <pre className="flex-1 p-5 text-xs sm:text-sm font-mono text-[var(--text-primary)] overflow-auto whitespace-pre-wrap break-words leading-relaxed">
                      <code>{selectedFolderItem.extractedText}</code>
                    </pre>
                  ) : (
                    <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-sm text-[var(--text-muted)]">
                      <p>Binary or large file preview is not available inline.</p>
                      <p className="mt-1 text-xs">
                        {selectedFolderItem.path} ({formatBytes(selectedFolderItem.size)})
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="w-full max-w-3xl max-h-[82vh] rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex flex-col overflow-hidden shadow-2xl">
                  <div className="p-3 border-b border-[var(--border-default)] flex items-center gap-2">
                    <Search size={14} className="text-[var(--text-muted)] shrink-0" />
                    <input
                      type="text"
                      value={folderQuery}
                      onChange={(e) => setFolderQuery(e.target.value)}
                      placeholder="Filter files in folder..."
                      className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none"
                    />
                  </div>
                  <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-default)]">
                    {filteredFolderItems.length === 0 ? (
                      <div className="p-8 text-center text-xs text-[var(--text-muted)]">
                        No files match &quot;{folderQuery}&quot;.
                      </div>
                    ) : (
                      filteredFolderItems.map((item) => (
                        <button
                          key={item.path}
                          type="button"
                          onClick={() => setSelectedFolderItem(item)}
                          className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {getFileIcon(item.type, item.mimeType)}
                            <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                              {item.path}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 text-[11px] text-[var(--text-muted)]">
                            <span>{getExtensionLabel(item.name, item.mimeType)}</span>
                            <span>·</span>
                            <span className="font-mono">{formatBytes(item.size)}</span>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )
            ) : previewFile.type === 'image' && (previewFile.preview || objectUrl) ? (
              <img
                src={previewFile.preview || objectUrl || ''}
                alt={previewFile.name}
                className="max-w-[94vw] max-h-[84vh] w-auto h-auto object-contain rounded-xl shadow-2xl"
              />
            ) : isPdfAttachment(previewFile) && objectUrl ? (
              <iframe
                src={objectUrl}
                title={previewFile.name}
                className="w-full max-w-5xl h-[82vh] rounded-xl bg-white shadow-2xl border border-[var(--border-default)]"
              />
            ) : previewFile.type === 'audio' && (previewFile.audioUrl || objectUrl) ? (
              <div className="w-full max-w-md rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-6 text-center space-y-4">
                <Music size={32} className="mx-auto text-pink-400" />
                <p className="text-sm font-medium text-[var(--text-primary)] truncate">{previewFile.name}</p>
                <audio controls src={previewFile.audioUrl || objectUrl || ''} className="w-full" />
              </div>
            ) : previewFile.extractedText ? (
              <pre className="w-full max-w-5xl h-[82vh] p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] text-xs sm:text-sm font-mono text-[var(--text-primary)] overflow-auto leading-relaxed whitespace-pre-wrap break-words">
                <code>{previewFile.extractedText}</code>
              </pre>
            ) : (
              <div className="w-full max-w-md rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-8 text-center space-y-2">
                <FileText size={28} className="mx-auto text-[var(--text-muted)]" />
                <p className="text-sm font-medium text-[var(--text-primary)]">{previewFile.name}</p>
                <p className="text-xs text-[var(--text-muted)]">
                  {getExtensionLabel(previewFile.name, previewFile.mimeType)} · {formatBytes(previewFile.size)}
                </p>
                <p className="text-xs text-[var(--text-muted)] pt-1">
                  Inline text preview unavailable for this binary format. You can still download or send it to CortexCode.
                </p>
              </div>
            )}
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
