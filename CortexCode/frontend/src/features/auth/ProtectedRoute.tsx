'use client';

import React, { useEffect, useSyncExternalStore } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/providers/AuthProvider';
import WorkspaceLoader from '@/features/workspace/WorkspaceLoader';

const emptySubscribe = () => () => {};

export const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);

  useEffect(() => {
    if (mounted && !loading && !user) {
      const search = typeof window !== 'undefined' ? window.location.search : '';
      const fullPath = `${pathname || ''}${search || ''}`;
      const target = fullPath && fullPath !== '/' ? `?redirect=${encodeURIComponent(fullPath)}` : '';
      router.replace(`/login${target}`);
    }
  }, [mounted, loading, user, pathname, router]);

  if (!mounted || loading || !user) {
    return <WorkspaceLoader message="Checking authentication..." />;
  }

  return <>{children}</>;
};
