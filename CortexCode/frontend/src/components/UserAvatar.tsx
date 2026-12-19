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

function computeInitials(name?: string | null, email?: string | null): string {
  const n = (name || '').trim();
  if (n) {
    const parts = n.split(/\s+/);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return n.slice(0, 2).toUpperCase();
  }
  return (email || 'U').slice(0, 2).toUpperCase();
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
