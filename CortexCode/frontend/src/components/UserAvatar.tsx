'use client';

import React, { useState } from 'react';
import { getApiUrl } from '@/lib/apiConfig';

export function resolveAvatarUrl(url?: string | null): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }
  const base = getApiUrl().replace(/\/+$/, '');
  return trimmed.startsWith('/') ? `${base}${trimmed}` : `${base}/${trimmed}`;
}

export const resolveUserAvatarUrl = resolveAvatarUrl;

export function computeInitials(name?: string | null, email?: string | null): string {
  const source = (name || '').trim() || (email || '').trim();
  if (!source) return 'U';
  const firstWord = source.split(/\s+/)[0] || source;
  const firstLetter = firstWord.match(/[a-zA-Z0-9]/)?.[0] || firstWord[0];
  return firstLetter.toUpperCase();
}

export function UserAvatar({
  avatarUrl,
  name,
  email,
  className,
  textClassName,
  sizeClass = 'w-9 h-9',
  roundedClass = 'rounded-full',
  textClass = 'text-xs',
  onClick,
}: {
  avatarUrl?: string | null;
  name?: string | null;
  email?: string | null;
  className?: string;
  textClassName?: string;
  sizeClass?: string;
  roundedClass?: string;
  textClass?: string;
  onClick?: () => void;
}) {
  const resolved = resolveAvatarUrl(avatarUrl);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const canRenderImg = Boolean(resolved && failedUrl !== resolved);
  const sizing = className || `${sizeClass} ${roundedClass}`;
  const typography = textClassName || textClass;

  if (canRenderImg && resolved) {
    return (
      <img
        src={resolved}
        alt={name || email || 'User avatar'}
        loading="lazy"
        decoding="async"
        onClick={onClick}
        onError={() => setFailedUrl(resolved)}
        className={`${sizing} object-cover border border-[var(--border-default)] shrink-0`}
      />
    );
  }

  return (
    <div
      role="img"
      aria-label={name || email || 'User avatar'}
      onClick={onClick}
      className={`${sizing} bg-[#2563EB]/10 border border-[#2563EB]/25 text-[#2563EB] flex items-center justify-center ${typography} font-bold shrink-0`}
    >
      {computeInitials(name, email)}
    </div>
  );
}
export default UserAvatar;
