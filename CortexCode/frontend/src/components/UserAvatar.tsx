'use client';

import React, { useEffect, useState } from 'react';
import { getApiUrl } from '@/lib/apiConfig';

export function resolveAvatarUrl(avatarUrl?: string | null): string | null {
  if (!avatarUrl || typeof avatarUrl !== 'string') return null;
  const trimmed = avatarUrl.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('blob:')
  ) {
    return trimmed;
  }
  if (trimmed.startsWith('/api/profile/avatar/')) {
    return `${getApiUrl().replace(/\/$/, '')}${trimmed}`;
  }
  return trimmed;
}

export function getFirstLetter(name?: string | null, email?: string | null): string {
  const source = (name || email || 'U').trim();
  const match = source.match(/[A-Za-z0-9]/);
  return (match ? match[0] : source.charAt(0) || 'U').toUpperCase();
}

interface UserAvatarProps {
  avatarUrl?: string | null;
  name?: string | null;
  email?: string | null;
  className?: string;
  textClassName?: string;
  onClick?: () => void;
}

export function UserAvatar({
  avatarUrl,
  name,
  email,
  className = 'w-8 h-8 rounded-full',
  textClassName = 'text-xs',
  onClick,
}: UserAvatarProps) {
  const resolved = resolveAvatarUrl(avatarUrl);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [resolved]);

  const initial = getFirstLetter(name, email);

  if (resolved && !failed) {
    return (
      <img
        src={resolved}
        alt=""
        aria-label={name || email || 'User avatar'}
        onClick={onClick}
        onError={() => setFailed(true)}
        className={`${className} object-cover shrink-0 ${onClick ? 'cursor-pointer' : ''}`}
      />
    );
  }

  return (
    <div
      onClick={onClick}
      aria-label={name || email || 'User avatar'}
      className={`${className} bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] flex items-center justify-center font-bold select-none shrink-0 ${textClassName} ${onClick ? 'cursor-pointer' : ''}`}
    >
      {initial}
    </div>
  );
}
