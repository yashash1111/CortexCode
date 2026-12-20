'use client';

import React, { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import { apiClient } from '@/lib/apiClient';
import { resolveSupportAssetUrl, type SupportAttachment } from './types';

function toDirectAttachmentPath(assetUrl: string): string {
  try {
    const u = new URL(assetUrl, typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
    return u.pathname;
  } catch {
    return assetUrl.split('?')[0] || assetUrl;
  }
}

export function SupportAttachmentThumb({
  attachment,
  className = 'w-9 h-9 rounded-lg object-cover shrink-0 border border-black/10',
}: {
  attachment: SupportAttachment;
  className?: string;
}) {
  const initialSrc = resolveSupportAssetUrl(attachment.previewUrl);
  const [fallbackState, setFallbackState] = useState<{
    forUrl: string;
    blobUrl: string | null;
    triedAuth: boolean;
    failed: boolean;
  }>({ forUrl: initialSrc, blobUrl: null, triedAuth: false, failed: false });

  const activeState =
    fallbackState.forUrl === initialSrc
      ? fallbackState
      : { forUrl: initialSrc, blobUrl: null, triedAuth: false, failed: false };

  const currentBlobUrl = activeState.blobUrl;

  useEffect(() => {
    return () => {
      if (currentBlobUrl && currentBlobUrl.startsWith('blob:')) {
        URL.revokeObjectURL(currentBlobUrl);
      }
    };
  }, [currentBlobUrl]);

  const effectiveSrc = activeState.blobUrl || initialSrc;

  if (activeState.failed || !effectiveSrc) {
    return (
      <div className="w-9 h-9 rounded-lg bg-black/15 flex items-center justify-center shrink-0">
        <FileText className="w-4 h-4" />
      </div>
    );
  }

  return (
    <img
      src={effectiveSrc}
      alt={attachment.fileName}
      loading="lazy"
      onError={() => {
        if (activeState.triedAuth) {
          setFallbackState({ forUrl: initialSrc, blobUrl: null, triedAuth: true, failed: true });
          return;
        }
        setFallbackState({ forUrl: initialSrc, blobUrl: null, triedAuth: true, failed: false });
        const directPath = toDirectAttachmentPath(initialSrc);
        apiClient
          .get(directPath, { responseType: 'blob', timeout: 15000 })
          .then((res) => {
            const blobUrl = URL.createObjectURL(res.data as Blob);
            setFallbackState({ forUrl: initialSrc, blobUrl, triedAuth: true, failed: false });
          })
          .catch(() => {
            setFallbackState({ forUrl: initialSrc, blobUrl: null, triedAuth: true, failed: true });
          });
      }}
      className={className}
    />
  );
}
