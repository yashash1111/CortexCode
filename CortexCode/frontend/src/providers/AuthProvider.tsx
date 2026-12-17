'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/apiClient';
import { signOutFirebase } from '@/lib/firebase';
import {
  disconnectRealtimeSocket,
  getRealtimeSocket,
  refreshRealtimeSocketAuth,
} from '@/lib/socketClient';

export interface User {
  id?: string;
  name: string;
  username?: string | null;
  email: string;
  emailVerified?: boolean;
  role?: string;
  avatarUrl?: string | null;
  entitlement?: {
    tier: 'free' | 'pro';
    isPro: boolean;
    planCode: string;
    activeUntil: string | null;
  };
  preferences?: {
    theme?: 'light' | 'dark' | 'system';
    accentColor?: 'purple' | 'blue' | 'emerald' | 'rose' | 'amber';
    density?: 'comfortable' | 'compact';
    reducedMotion?: boolean;
  };
  createdAt?: string;
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  isAuthenticated: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  checkAuth: () => Promise<void>;
  setUserProfile: (userData: Partial<User>) => void;
}

const SESSION_ACTIVE_KEY = 'cortexcode_session_active';

function clearStoredSession() {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(SESSION_ACTIVE_KEY);
    localStorage.removeItem('cortexcode_user');
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
    disconnectRealtimeSocket();
  } catch { /* ignore */ }
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const router = useRouter();

  // Load local user on mount ONLY if this browser tab session is already active
  useEffect(() => {
    queueMicrotask(() => {
      try {
        if (sessionStorage.getItem(SESSION_ACTIVE_KEY) === '1') {
          const stored = localStorage.getItem('cortexcode_user');
          if (stored) {
            setUser(JSON.parse(stored));
          }
        }
      } catch { /* ignore */ }
    });
  }, []);

  // Verify existing session on application startup; require fresh login on a restarted session
  const checkAuth = useCallback(async () => {
    if (typeof window !== 'undefined' && sessionStorage.getItem(SESSION_ACTIVE_KEY) !== '1') {
      clearStoredSession();
      setUser(null);
      setLoading(false);
      void apiClient.post('/api/auth/logout').catch(() => {});
      void signOutFirebase().catch(() => {});
      return;
    }

    try {
      const response = await apiClient.get('/api/auth/me', { timeout: 1800 });
      if (response.data?.success && response.data?.data?.user) {
        const currentUser = response.data.data.user;
        setUser(currentUser);
        if (typeof window !== 'undefined') {
          sessionStorage.setItem(SESSION_ACTIVE_KEY, '1');
          localStorage.setItem('cortexcode_user', JSON.stringify(currentUser));
        }
      }
    } catch {
      if (typeof window !== 'undefined' && sessionStorage.getItem(SESSION_ACTIVE_KEY) === '1') {
        const stored = localStorage.getItem('cortexcode_user');
        if (stored) {
          try {
            setUser(JSON.parse(stored));
          } catch {
            setUser(null);
          }
        } else {
          setUser(null);
        }
      } else {
        setUser(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void checkAuth();
      if (typeof window !== 'undefined' && sessionStorage.getItem(SESSION_ACTIVE_KEY) !== '1') {
        return;
      }
      fetch('/api/billing/status', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          const ent = json?.data?.entitlement;
          if (ent) {
            setUser((prev) => {
              if (!prev) return prev;
              const next = { ...prev, entitlement: ent };
              try {
                localStorage.setItem('cortexcode_user', JSON.stringify(next));
              } catch {
                // ignore
              }
              return next;
            });
          }
        })
        .catch(() => {});
    });
  }, [checkAuth]);

  // Authenticated Presence Heartbeat Lifecycle (immediate + every 60s + visibility/focus/online)
  useEffect(() => {
    if (typeof window === 'undefined' || !user?.email) return;

    const sendHeartbeat = (statusOverride?: 'online' | 'idle') => {
      const status = statusOverride ?? (document.hidden ? 'idle' : 'online');
      void apiClient
        .post(
          '/api/admin/control/heartbeat',
          {
            currentPath: window.location.pathname,
            status,
          },
          { timeout: 5000 }
        )
        .catch(() => {
          // Silently tolerate transient network interruptions; next interval or online event retries
        });
    };

    // Establish authenticated Socket.IO presence + immediate REST heartbeat
    getRealtimeSocket();
    sendHeartbeat('online');

    const intervalId = window.setInterval(() => {
      sendHeartbeat();
    }, 60_000);

    const handleVisibility = () => {
      sendHeartbeat(document.hidden ? 'idle' : 'online');
    };
    const handleFocus = () => sendHeartbeat('online');
    const handleOnline = () => sendHeartbeat('online');

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
    };
  }, [user?.email]);

  const login = async (email: string, password: string) => {
    setLoading(true);
    try {
      const response = await apiClient.post('/api/auth/login', { email, password });
      if (response.data?.success) {
        const authenticatedUser = response.data.data.user || { name: email.split('@')[0], email };
        setUser(authenticatedUser);
        if (typeof window !== 'undefined') {
          sessionStorage.setItem(SESSION_ACTIVE_KEY, '1');
          localStorage.setItem('cortexcode_user', JSON.stringify(authenticatedUser));
          if (typeof response.data?.data?.accessToken === 'string' && response.data.data.accessToken.trim()) {
            localStorage.setItem('accessToken', response.data.data.accessToken.trim());
            refreshRealtimeSocketAuth();
          }
          localStorage.setItem('cortexcode_start_new_chat', '1');
        }
      } else {
        throw new Error(response.data?.error?.message || 'Login failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  const register = async (name: string, email: string, password: string) => {
    setLoading(true);
    try {
      const response = await apiClient.post('/api/auth/register', { name, email, password });
      if (response.data?.success) {
        const registeredUser = response.data.data.user || { name, email };
        setUser(registeredUser);
        if (typeof window !== 'undefined') {
          sessionStorage.setItem(SESSION_ACTIVE_KEY, '1');
          localStorage.setItem('cortexcode_user', JSON.stringify(registeredUser));
          if (typeof response.data?.data?.accessToken === 'string' && response.data.data.accessToken.trim()) {
            localStorage.setItem('accessToken', response.data.data.accessToken.trim());
            refreshRealtimeSocketAuth();
          }
        }
      } else {
        throw new Error(response.data?.error?.message || 'Registration failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    setLoading(true);
    try {
      await Promise.race([
        Promise.all([
          apiClient
            .post('/api/admin/control/heartbeat', { currentPath: window.location.pathname, status: 'offline' }, { timeout: 1000 })
            .catch(() => {}),
          apiClient.post('/api/auth/logout', undefined, { timeout: 1500 }).catch(() => {}),
          signOutFirebase().catch(() => {}),
        ]),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    } finally {
      setUser(null);
      clearStoredSession();
      setLoading(false);
      router.replace('/login');
    }
  };

  const setUserProfile = useCallback((userData: Partial<User>) => {
    setUser(prev => {
      const updated = prev ? { ...prev, ...userData } : (userData as User);
      if (typeof window !== 'undefined') {
        sessionStorage.setItem(SESSION_ACTIVE_KEY, '1');
        localStorage.setItem('cortexcode_user', JSON.stringify(updated));
      }
      return updated;
    });
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAuthenticated: !!user,
        login,
        register,
        logout,
        checkAuth,
        setUserProfile
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
