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
import { apiClient } from '@/lib/apiClient';
import {
  formatFileSize,
  resolveSupportAssetUrl,
  type SupportAttachment,
} from './types';

function toDirectAttachmentPath(assetUrl: string, download = false): string {
  try {
    const u = new URL(assetUrl, typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
    const clean = `${u.pathname}${download ? '?download=1' : ''}`;
    return clean;
  } catch {
    const base = assetUrl.split('?')[0] || assetUrl;
    return download ? `${base}?download=1` : base;
  }
}

async function fetchAttachmentWithFallback<T extends 'blob' | 'text'>(
  attachmentId: string,
  signedUrl: string,
  responseType: T,
  signal?: AbortSignal,
  download = false
): Promise<T extends 'blob' | 'text' ? (T extends 'blob' ? Blob : string) : never> {
  // Prefer the permanent authenticated endpoint (never expires as long as the user/admin is authorized).
  const directUrl = attachmentId
    ? `/api/support/attachments/${encodeURIComponent(attachmentId)}${download ? '?download=1' : ''}`
    : toDirectAttachmentPath(signedUrl, download);

  const tryFetch = async (url: string) => {
    const res = await apiClient.get(url, {
      responseType,
      signal,
      timeout: 45000,
    });
    if (responseType === 'blob') {
      const b = res.data as Blob;
      if (!b || b.size === 0 || b.type === 'application/json') {
        throw new Error('Invalid or empty attachment response');
      }
    }
    return res.data;
  };

  try {
    return await tryFetch(directUrl);
  } catch (err: unknown) {
    if (signal?.aborted) throw err;
    // Fall back to HMAC-signed URL (e.g. if auth cookie is absent but signature is valid)
    if (signedUrl && signedUrl !== directUrl) {
      return await tryFetch(signedUrl);
    }
    throw err;
  }
}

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
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [pdfError, setPdfError] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    queueMicrotask(() => {
      setIndex(Math.max(0, Math.min(initialIndex, attachments.length - 1)));
    });
  }, [initialIndex, attachments.length]);

  const current = attachments[index];
  const fileNameLower = (current?.fileName || '').toLowerCase();
  const mimeLower = (current?.mimeType || '').toLowerCase();
  const isImage =
    mimeLower.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|svg|bmp|ico|avif)$/i.test(fileNameLower);
  const isPdf = mimeLower === 'application/pdf' || fileNameLower.endsWith('.pdf');
  const isAudio =
    mimeLower.startsWith('audio/') ||
    /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(fileNameLower);
  const isVideo =
    mimeLower.startsWith('video/') ||
    /\.(mp4|webm|mov|avi|mkv)$/i.test(fileNameLower);
  const isText =
    mimeLower.startsWith('text/') ||
    mimeLower === 'application/json' ||
    mimeLower === 'application/xml' ||
    mimeLower === 'application/x-yaml' ||
    mimeLower === 'application/rtf' ||
    /\.(txt|csv|md|json|log|rtf|ts|tsx|js|jsx|py|yml|yaml|xml|html|css|sql|sh|ini|conf)$/i.test(fileNameLower);

  const previewUrl = current ? resolveSupportAssetUrl(current.previewUrl) : '';
  const downloadUrl = current ? resolveSupportAssetUrl(current.downloadUrl) : '';

  useEffect(() => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 45000);
    let createdBlobUrl: string | null = null;
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      setZoom(1);
      setTextContent(null);
      setBlobUrl(null);
      setImageError(false);
      setPdfError(false);
      if (!current || (!previewUrl && !current.id)) return;

      if (isText) {
        setTextLoading(true);
        fetchAttachmentWithFallback(current.id, previewUrl, 'text', controller.signal)
          .then((txt) => {
            if (!controller.signal.aborted) {
              setTextContent(String(txt ?? '').slice(0, 60000));
            }
          })
          .catch((err: unknown) => {
            if (!controller.signal.aborted) {
              const msg = err instanceof Error ? err.message : 'Preview unavailable.';
              setTextContent(`${msg} Use Download to open this file locally.`);
            }
          })
          .finally(() => {
            window.clearTimeout(timeoutId);
            if (!controller.signal.aborted) setTextLoading(false);
          });
      } else if (isImage || isPdf || isAudio || isVideo) {
        setMediaLoading(true);
        fetchAttachmentWithFallback(current.id, previewUrl, 'blob', controller.signal)
          .then((blob) => {
            if (controller.signal.aborted) return;
            const typedBlob = isPdf && blob.type !== 'application/pdf'
              ? new Blob([blob], { type: 'application/pdf' })
              : blob;
            createdBlobUrl = URL.createObjectURL(typedBlob);
            setBlobUrl(createdBlobUrl);
          })
          .catch(() => {
            if (!controller.signal.aborted) {
              if (isImage) setImageError(true);
              if (isPdf) setPdfError(true);
            }
          })
          .finally(() => {
            window.clearTimeout(timeoutId);
            if (!controller.signal.aborted) setMediaLoading(false);
          });
      } else {
        window.clearTimeout(timeoutId);
      }
    });
    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
      if (createdBlobUrl) URL.revokeObjectURL(createdBlobUrl);
    };
  }, [current?.id, isAudio, isImage, isPdf, isText, isVideo, previewUrl]);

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

  const handleAuthenticatedDownload = async () => {
    if ((!downloadUrl && !current.id) || downloading) return;
    setDownloading(true);
    try {
      const blob = await fetchAttachmentWithFallback(current.id, downloadUrl, 'blob', undefined, true);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = current.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch {
      window.open(downloadUrl, '_blank', 'noopener,noreferrer');
    } finally {
      setDownloading(false);
    }
  };

  const handleAuthenticatedOpen = async () => {
    if (blobUrl) {
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    try {
      const blob = await fetchAttachmentWithFallback(current.id, previewUrl, 'blob');
      const typed = isPdf && blob.type !== 'application/pdf' ? new Blob([blob], { type: 'application/pdf' }) : blob;
      const url = URL.createObjectURL(typed);
      window.open(url, '_blank', 'noopener,noreferrer');
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      window.open(previewUrl, '_blank', 'noopener,noreferrer');
    }
  };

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

          <button
            type="button"
            onClick={() => void handleAuthenticatedDownload()}
            disabled={downloading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold ml-1 cursor-pointer disabled:opacity-60"
          >
            {downloading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} Download
          </button>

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
          mediaLoading || (!blobUrl && !imageError) ? (
            <div className="flex items-center gap-2 text-zinc-300 text-xs">
              <Loader2 className="w-5 h-5 animate-spin" /> Loading image preview...
            </div>
          ) : imageError ? (
            <div className="rounded-xl bg-zinc-900 border border-white/15 p-6 text-center text-sm text-zinc-300 space-y-3">
              <div>Image preview unavailable or expired. Use Download to open this file.</div>
              <button
                type="button"
                onClick={() => void handleAuthenticatedDownload()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
              >
                <Download className="w-4 h-4" /> Download Image
              </button>
            </div>
          ) : (
            <img
              src={blobUrl!}
              alt={current.fileName}
              onError={() => setImageError(true)}
              style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
              className="max-w-full max-h-[82vh] object-contain rounded-lg shadow-2xl transition-transform duration-150"
            />
          )
        ) : isPdf ? (
          mediaLoading || (!blobUrl && !pdfError) ? (
            <div className="flex items-center gap-2 text-zinc-300 text-xs">
              <Loader2 className="w-5 h-5 animate-spin" /> Loading PDF preview...
            </div>
          ) : pdfError && !blobUrl ? (
            <div className="rounded-xl bg-zinc-900 border border-white/15 p-6 text-center text-sm text-zinc-300 space-y-3">
              <div>PDF preview could not be loaded inline. Use Download or Open to view it.</div>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleAuthenticatedDownload()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
                >
                  <Download className="w-4 h-4" /> Download PDF
                </button>
                <button
                  type="button"
                  onClick={() => void handleAuthenticatedOpen()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold cursor-pointer"
                >
                  <ExternalLink className="w-4 h-4" /> Open
                </button>
              </div>
            </div>
          ) : (
            <iframe
              src={blobUrl!}
              title={current.fileName}
              className="w-full max-w-5xl h-[82vh] rounded-xl bg-white border border-white/15"
            />
          )
        ) : isAudio ? (
          mediaLoading && !blobUrl ? (
            <div className="flex items-center gap-2 text-zinc-300 text-xs">
              <Loader2 className="w-5 h-5 animate-spin" /> Loading audio...
            </div>
          ) : (
            <div className="max-w-md w-full rounded-2xl bg-zinc-900 border border-white/15 p-6 text-center space-y-4 text-white">
              <div className="text-sm font-semibold truncate">{current.fileName}</div>
              <audio controls src={blobUrl || previewUrl} className="w-full" />
            </div>
          )
        ) : isVideo ? (
          mediaLoading && !blobUrl ? (
            <div className="flex items-center gap-2 text-zinc-300 text-xs">
              <Loader2 className="w-5 h-5 animate-spin" /> Loading video...
            </div>
          ) : (
            <video
              controls
              src={blobUrl || previewUrl}
              className="max-w-full max-h-[82vh] rounded-xl bg-black border border-white/15 shadow-2xl"
            />
          )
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
              <button
                type="button"
                onClick={() => void handleAuthenticatedDownload()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-xs font-semibold cursor-pointer"
              >
                <Download className="w-4 h-4" /> Download File
              </button>
              <button
                type="button"
                onClick={() => void handleAuthenticatedOpen()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" /> Open
              </button>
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
