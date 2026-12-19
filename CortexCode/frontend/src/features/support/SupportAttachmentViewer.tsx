'use client';

import React, { useEffect, useState } from 'react';
import {
  X,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Loader2,
  ExternalLink,
} from 'lucide-react';
import {
  formatFileSize,
  resolveSupportAssetUrl,
  type SupportAttachment,
} from './types';

export function SupportAttachmentViewer({
  attachments,
  initialIndex,
  onClose,
}: {
  attachments: SupportAttachment[];
  initialIndex: number;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(Math.max(0, Math.min(initialIndex, attachments.length - 1)));
  const [zoom, setZoom] = useState(1);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [textLoading, setTextLoading] = useState(false);
  const [imageError, setImageError] = useState(false);

  useEffect(() => {
    queueMicrotask(() => {
      setIndex(Math.max(0, Math.min(initialIndex, attachments.length - 1)));
    });
  }, [initialIndex, attachments.length]);

  const current = attachments[index];
  const isImage = current?.mimeType?.startsWith('image/');
  const isPdf = current?.mimeType === 'application/pdf' || current?.fileName?.toLowerCase().endsWith('.pdf');
  const isText =
    current?.mimeType?.startsWith('text/') ||
    current?.mimeType === 'application/json' ||
    /\.(txt|csv|md|json|log)$/i.test(current?.fileName || '');

  const previewUrl = current ? resolveSupportAssetUrl(current.previewUrl) : '';
  const downloadUrl = current ? resolveSupportAssetUrl(current.downloadUrl) : '';

  useEffect(() => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15000);
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      setZoom(1);
      setTextContent(null);
      setImageError(false);
      if (!current || !isText) return;
      setTextLoading(true);
      fetch(previewUrl, { signal: controller.signal })
        .then((r) => (r.ok ? r.text() : Promise.reject(new Error('Failed to load preview'))))
        .then((txt) => {
          if (!controller.signal.aborted) setTextContent(txt.slice(0, 60000));
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setTextContent('Preview unavailable. Use Download to open this file locally.');
          }
        })
        .finally(() => {
          window.clearTimeout(timeoutId);
          if (!controller.signal.aborted) setTextLoading(false);
        });
    });
    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [current?.id, isText, previewUrl]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && index > 0) setIndex((i) => i - 1);
      if (e.key === 'ArrowRight' && index < attachments.length - 1) setIndex((i) => i + 1);
      if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)));
      if (e.key === '-') setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)));
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
      previousFocus?.focus?.();
    };
  }, [attachments.length, index, onClose]);

  if (!current) return null;

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/85 backdrop-blur-sm flex flex-col"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${current.fileName}`}
    >
      {/* Top Toolbar */}
      <div
        className="h-14 px-4 sm:px-6 bg-zinc-950/90 border-b border-white/10 flex items-center justify-between gap-3 text-white shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0">
          <div className="text-sm font-semibold truncate">{current.fileName}</div>
          <div className="text-[11px] text-zinc-400">
            {formatFileSize(current.sizeBytes)} · {current.mimeType}
            {attachments.length > 1 ? ` · ${index + 1} of ${attachments.length}` : ''}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {isImage && (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}
                className="p-2 rounded-lg hover:bg-white/10 text-zinc-200 cursor-pointer"
                title="Zoom Out"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-xs font-mono text-zinc-300 w-12 text-center">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))}
                className="p-2 rounded-lg hover:bg-white/10 text-zinc-200 cursor-pointer"
                title="Zoom In"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="p-2 rounded-lg hover:bg-white/10 text-zinc-200 cursor-pointer"
                title="Reset Zoom"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </>
          )}

          <a
            href={downloadUrl}
            download={current.fileName}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold ml-1"
          >
            <Download className="w-3.5 h-3.5" /> Download
          </a>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-white/10 text-zinc-200 ml-1 cursor-pointer"
            title="Close Viewer (Esc)"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Main Preview Stage */}
      <div
        className="flex-1 relative flex items-center justify-center overflow-auto p-4 sm:p-8"
        onClick={(e) => e.stopPropagation()}
      >
        {attachments.length > 1 && index > 0 && (
          <button
            type="button"
            onClick={() => setIndex((i) => i - 1)}
            className="fixed left-4 top-1/2 -translate-y-1/2 z-10 p-2.5 rounded-full bg-zinc-900/90 border border-white/15 text-white hover:bg-zinc-800 cursor-pointer"
            aria-label="Previous attachment"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        {isImage ? (
          imageError ? (
            <div className="rounded-xl bg-zinc-900 border border-white/15 p-6 text-center text-sm text-zinc-300">
              Image preview unavailable or expired. Use Download to open this file.
            </div>
          ) : (
            <img
              src={previewUrl}
              alt={current.fileName}
              onError={() => setImageError(true)}
              style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
              className="max-w-full max-h-[82vh] object-contain rounded-lg shadow-2xl transition-transform duration-150"
            />
          )
        ) : isPdf ? (
          <iframe
            src={previewUrl}
            title={current.fileName}
            className="w-full max-w-5xl h-[82vh] rounded-xl bg-white border border-white/15"
          />
        ) : isText ? (
          <div className="w-full max-w-4xl max-h-[82vh] overflow-auto rounded-xl bg-zinc-950 border border-white/15 p-5 text-xs font-mono text-zinc-100 whitespace-pre-wrap">
            {textLoading ? (
              <div className="flex items-center gap-2 text-zinc-400">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading document preview...
              </div>
            ) : (
              textContent
            )}
          </div>
        ) : (
          <div className="max-w-md w-full rounded-2xl bg-zinc-900 border border-white/15 p-8 text-center space-y-4 text-white">
            <FileText className="w-12 h-12 text-[#38BDF8] mx-auto" />
            <div>
              <div className="text-base font-semibold break-all">{current.fileName}</div>
              <div className="text-xs text-zinc-400 mt-1">
                {formatFileSize(current.sizeBytes)} · Inline preview is not supported for this format.
              </div>
            </div>
            <div className="flex items-center justify-center gap-2">
              <a
                href={downloadUrl}
                download={current.fileName}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-xs font-semibold"
              >
                <Download className="w-4 h-4" /> Download File
              </a>
              <a
                href={previewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold"
              >
                <ExternalLink className="w-4 h-4" /> Open
              </a>
            </div>
          </div>
        )}

        {attachments.length > 1 && index < attachments.length - 1 && (
          <button
            type="button"
            onClick={() => setIndex((i) => i + 1)}
            className="fixed right-4 top-1/2 -translate-y-1/2 z-10 p-2.5 rounded-full bg-zinc-900/90 border border-white/15 text-white hover:bg-zinc-800 cursor-pointer"
            aria-label="Next attachment"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>
    </div>
  );
}
