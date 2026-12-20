'use client';

import React, { useRef, useState } from 'react';
import { Paperclip, X, UploadCloud, FileText, Image as ImageIcon, AlertCircle } from 'lucide-react';
import { formatFileSize } from './types';

export const MAX_SUPPORT_FILES = 5;
export const MAX_SUPPORT_FILE_SIZE = 10 * 1024 * 1024;
const ALLOWED_EXTS = new Set([
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'svg',
  'bmp',
  'ico',
  'avif',
  'doc',
  'docx',
  'rtf',
  'txt',
  'csv',
  'md',
  'json',
  'log',
  'zip',
  'tar',
  'gz',
  'tgz',
  '7z',
  'rar',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'mp3',
  'wav',
  'ogg',
  'm4a',
  'aac',
  'flac',
  'mp4',
  'webm',
  'mov',
  'avi',
  'mkv',
  'ts',
  'tsx',
  'js',
  'jsx',
  'py',
  'yml',
  'yaml',
  'xml',
  'html',
  'css',
  'sql',
  'sh',
]);

export function SupportFilePicker({
  files,
  onChange,
  uploadProgress,
  compact = false,
  disabled = false,
}: {
  files: File[];
  onChange: (next: File[]) => void;
  uploadProgress?: number | null;
  compact?: boolean;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addFiles = (incomingList: FileList | File[]) => {
    setError(null);
    const incoming = Array.from(incomingList);
    if (incoming.length === 0) return;

    const next = [...files];
    const errors: string[] = [];

    for (const f of incoming) {
      if (next.length >= MAX_SUPPORT_FILES) {
        errors.push(`Maximum ${MAX_SUPPORT_FILES} attachments allowed per message.`);
        break;
      }
      const ext = f.name.split('.').pop()?.toLowerCase() || '';
      if (!ALLOWED_EXTS.has(ext)) {
        errors.push(`"${f.name}" has an unsupported file type (.${ext || 'unknown'}).`);
        continue;
      }
      if (f.size > MAX_SUPPORT_FILE_SIZE) {
        errors.push(`"${f.name}" exceeds the 10 MB size limit.`);
        continue;
      }
      if (next.some((existing) => existing.name === f.name && existing.size === f.size)) {
        continue;
      }
      next.push(f);
    }

    if (errors.length > 0) setError(errors[0]);
    onChange(next);
  };

  const removeAt = (idx: number) => {
    setError(null);
    onChange(files.filter((_, i) => i !== idx));
  };

  return (
    <div className="space-y-2">
      <input
        ref={inputRef}
        type="file"
        multiple
        disabled={disabled || files.length >= MAX_SUPPORT_FILES}
        accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.doc,.docx,.txt,.csv,.md,.json,.log,.zip,.xls,.xlsx,.ppt,.pptx"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) addFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {compact ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!disabled) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (!disabled && e.dataTransfer.files) addFiles(e.dataTransfer.files);
          }}
          className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-dashed text-xs transition-colors ${
            dragging
              ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB]'
              : 'border-[var(--border-default)] bg-[var(--bg-secondary)]/50 text-[var(--text-muted)]'
          }`}
        >
          <button
            type="button"
            disabled={disabled || files.length >= MAX_SUPPORT_FILES}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)] hover:text-[#2563EB] disabled:opacity-50 cursor-pointer"
          >
            <Paperclip className="w-3.5 h-3.5" />
            Attach files ({files.length}/{MAX_SUPPORT_FILES})
          </button>
          <span className="text-[11px] hidden sm:inline">
            Drag &amp; drop PDF, images, DOC/DOCX, TXT, ZIP (max 10 MB)
          </span>
        </div>
      ) : (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!disabled) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (!disabled && e.dataTransfer.files) addFiles(e.dataTransfer.files);
          }}
          onClick={() => !disabled && files.length < MAX_SUPPORT_FILES && inputRef.current?.click()}
          className={`p-4 rounded-xl border-2 border-dashed text-center transition-colors cursor-pointer ${
            dragging
              ? 'border-[#2563EB] bg-[#2563EB]/10'
              : 'border-[var(--border-default)] bg-[var(--bg-secondary)]/40 hover:border-[#2563EB]/50'
          }`}
        >
          <UploadCloud className="w-6 h-6 text-[#2563EB] mx-auto mb-1.5" />
          <div className="text-xs font-semibold text-[var(--text-primary)]">
            Drag &amp; drop files here, or click to browse
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
            Up to {MAX_SUPPORT_FILES} files · Max 10 MB each · PDF, PNG, JPG, DOC/DOCX, TXT, ZIP
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-1.5 text-[11px] text-rose-500 font-medium">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {files.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {files.map((file, idx) => {
            const isImg = file.type.startsWith('image/');
            return (
              <div
                key={`${file.name}-${file.size}-${idx}`}
                className="flex items-center gap-2 pl-2.5 pr-1.5 py-1.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs max-w-[230px]"
              >
                {isImg ? (
                  <ImageIcon className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                ) : (
                  <FileText className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="font-medium text-[var(--text-primary)] truncate">{file.name}</div>
                  <div className="text-[10px] text-[var(--text-muted)]">{formatFileSize(file.size)}</div>
                </div>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => removeAt(idx)}
                  className="p-1 rounded-lg text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                  aria-label={`Remove ${file.name}`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {typeof uploadProgress === 'number' && uploadProgress > 0 && uploadProgress <= 100 && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span>{uploadProgress === 100 ? 'Finalizing attachment upload...' : 'Uploading attachments...'}</span>
            <span className="font-semibold text-[#2563EB]">{uploadProgress}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-[var(--bg-secondary)] overflow-hidden">
            <div
              className="h-full bg-[#2563EB] transition-all duration-150"
              style={{ width: `${uploadProgress}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
