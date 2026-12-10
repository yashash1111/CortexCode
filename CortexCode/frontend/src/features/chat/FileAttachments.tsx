'use client';

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  FileCode, FileText, FileImage, FileJson, File, X, FolderOpen,
  FileSpreadsheet, FileType, Music, Download, Copy, Check, Maximize2
} from 'lucide-react';
import type { AttachedFile } from './types';

interface FileAttachmentsProps {
  files: AttachedFile[];
  onRemove: (id: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileIcon(type: AttachedFile['type'], mimeType: string) {
  if (type === 'image') return <FileImage size={16} className="text-blue-400 shrink-0" />;
  if (type === 'audio') return <Music size={16} className="text-pink-400 shrink-0" />;
  if (type === 'folder') return <FolderOpen size={16} className="text-amber-400 shrink-0" />;
  if (type === 'code') return <FileCode size={16} className="text-purple-400 shrink-0" />;
  if (type === 'data') return mimeType.includes('json')
    ? <FileJson size={16} className="text-yellow-400 shrink-0" />
    : <FileSpreadsheet size={16} className="text-green-400 shrink-0" />;
  if (type === 'document') return <FileText size={16} className="text-zinc-300 shrink-0" />;
  if (type === 'unsupported') return <FileType size={16} className="text-red-400 shrink-0" />;
  return <File size={16} className="text-zinc-400 shrink-0" />;
}

function getTypeBadge(type: AttachedFile['type']): { label: string; className: string } {
  switch (type) {
    case 'image': return { label: 'Image', className: 'bg-blue-950/60 text-blue-300 border-blue-700/40' };
    case 'audio': return { label: 'Audio', className: 'bg-pink-950/60 text-pink-300 border-pink-700/40' };
    case 'code': return { label: 'Code', className: 'bg-purple-950/60 text-purple-300 border-purple-700/40' };
    case 'data': return { label: 'Data', className: 'bg-yellow-950/60 text-yellow-300 border-yellow-700/40' };
    case 'document': return { label: 'Doc', className: 'bg-zinc-800/60 text-zinc-300 border-zinc-600/40' };
    case 'folder': return { label: 'Folder', className: 'bg-amber-950/60 text-amber-300 border-amber-700/40' };
    case 'unsupported': return { label: 'Unsupported', className: 'bg-red-950/60 text-red-300 border-red-700/40' };
    default: return { label: 'File', className: 'bg-zinc-800/60 text-zinc-400 border-zinc-700/40' };
  }
}

export default function FileAttachments({ files, onRemove }: FileAttachmentsProps) {
  const [previewFile, setPreviewFile] = useState<AttachedFile | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!previewFile) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewFile(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewFile]);

  if (files.length === 0) return null;

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <>
      <div className="px-4 pb-2 flex flex-wrap gap-2 animate-fade-in-up">
        {files.map(f => {
          const badge = getTypeBadge(f.type);
          const canPreview = Boolean((f.type === 'image' && f.preview) || f.extractedText);

          return (
            <div
              key={f.id}
              onClick={() => canPreview && setPreviewFile(f)}
              title={canPreview ? `Click to view ${f.name} full screen` : f.name}
              className={`group flex items-center gap-2.5 px-3 py-2 bg-zinc-900/80 border border-white/15 rounded-2xl backdrop-blur-md max-w-xs hover:border-[#38BDF8]/50 transition-all relative ${
                canPreview ? 'cursor-pointer' : ''
              }`}
            >
              {/* Image Preview Thumbnail */}
              {f.type === 'image' && f.preview ? (
                <div className="relative w-8 h-8 rounded-lg overflow-hidden border border-white/10 shrink-0">
                  <img
                    src={f.preview}
                    alt={f.name}
                    className="w-full h-full object-cover"
                  />
                  <span className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                    <Maximize2 size={11} />
                  </span>
                </div>
              ) : (
                getFileIcon(f.type, f.mimeType)
              )}

              <div className="flex flex-col min-w-0">
                <span className="text-xs font-semibold text-zinc-200 truncate max-w-[140px]">{f.name}</span>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full border ${badge.className}`}>
                    {badge.label}
                  </span>
                  <span className="text-[10px] text-zinc-500">
                    {f.isFolder ? `${f.folderContents?.length ?? 0} files` : formatBytes(f.size)}
                  </span>
                </div>
                {f.type === 'unsupported' && (
                  <span className="text-[10px] text-red-400 mt-0.5">Not supported yet</span>
                )}
              </div>

              {/* Remove Button */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(f.id);
                }}
                className="ml-1 p-0.5 text-zinc-500 hover:text-red-400 transition-colors shrink-0 cursor-pointer"
                title="Remove"
                aria-label={`Remove ${f.name}`}
              >
                <X size={13} />
              </button>
            </div>
          );
        })}
      </div>

      {/* Full-Screen Attachment Preview Portal */}
      {previewFile && typeof document !== 'undefined' && createPortal(
        <div
          role="dialog"
          aria-label={`Full screen preview: ${previewFile.name}`}
          onClick={() => setPreviewFile(null)}
          className="fixed inset-0 z-[120] bg-black/95 backdrop-blur-md flex flex-col animate-fade-in-up"
        >
          {/* Top Bar */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="px-5 py-3.5 bg-[#0B1220]/90 border-b border-white/10 flex items-center justify-between gap-4 shrink-0"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {getFileIcon(previewFile.type, previewFile.mimeType)}
              <span className="text-sm font-bold text-white truncate">{previewFile.name}</span>
              <span className="text-xs text-slate-400 font-mono shrink-0">
                {formatBytes(previewFile.size)}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {previewFile.type === 'image' && previewFile.preview && (
                <a
                  href={previewFile.preview}
                  download={previewFile.name}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition"
                >
                  <Download size={14} /> Download
                </a>
              )}
              {previewFile.extractedText && (
                <button
                  type="button"
                  onClick={() => handleCopy(previewFile.extractedText!)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold transition cursor-pointer"
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setPreviewFile(null)}
                aria-label="Close full screen preview"
                className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Full-Screen Body */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex-1 overflow-auto flex items-center justify-center p-4 sm:p-8"
          >
            {previewFile.type === 'image' && previewFile.preview ? (
              <img
                src={previewFile.preview}
                alt={previewFile.name}
                className="max-w-[95vw] max-h-[86vh] w-auto h-auto object-contain rounded-xl shadow-2xl"
              />
            ) : (
              <pre className="w-full max-w-5xl h-full max-h-[84vh] p-6 rounded-2xl bg-[#0F172A] border border-white/10 text-xs sm:text-sm font-mono text-slate-200 overflow-auto leading-relaxed custom-scrollbar whitespace-pre-wrap break-words">
                <code>{previewFile.extractedText}</code>
              </pre>
            )}
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
