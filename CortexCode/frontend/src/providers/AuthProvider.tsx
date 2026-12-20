'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
  apiClient,
  clearStoredAuthTokens,
  persistAuthTokens,
  readStoredRefreshToken,
  readValidAccessToken,
} from '@/lib/apiClient';
import { signOutFirebase } from '@/lib/firebase';
import { useToast } from '@/providers/ToastProvider';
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

export type AuthStatus = 'initializing' | 'authenticated' | 'unauthenticated';

export interface AdminOtpChallenge {
  requiresOtp: true;
  challengeToken: string;
  expiresAt: string;
  expiresInSeconds: number;
  emailMasked: string;
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  authStatus: AuthStatus;
  isAuthenticated: boolean;
  login: (email: string, password: string) => Promise<AdminOtpChallenge | void>;
  verifyAdminLoginOtp: (challengeToken: string, otp: string) => Promise<void>;
  verifyOAuthOtp: (challengeToken: string, otp: string) => Promise<void>;
  loginWithFirebase: (idToken: string, githubAccessToken?: string, googleAccessToken?: string) => Promise<AdminOtpChallenge | void>;
  loginDemo: () => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  completeInterviewerLogin: (token: string) => Promise<void>;
  logout: () => Promise<void>;
  checkAuth: () => Promise<void>;
  setUserProfile: (userData: Partial<User>) => void;
}

const SESSION_ACTIVE_KEY = 'cortexcode_session_active';
const MAIN_ADMIN_EMAIL = 'yashashyashash1@gmail.com';

function isMainAdminUser(u?: { email?: string | null } | null): boolean {
  return (u?.email || '').trim().toLowerCase() === MAIN_ADMIN_EMAIL;
}

function readCachedUser(): User | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw =
      sessionStorage.getItem('cortexcode_user') || localStorage.getItem('cortexcode_user');
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

function persistSessionData(u: User, accessToken?: string, refreshToken?: string) {
  if (typeof window === 'undefined') return;
  try {
    const isMain = isMainAdminUser(u);
    sessionStorage.setItem(SESSION_ACTIVE_KEY, '1');
    if (isMain) {
      sessionStorage.setItem('cortexcode_user', JSON.stringify(u));
      localStorage.removeItem('cortexcode_user');
    } else {
      localStorage.setItem('cortexcode_user', JSON.stringify(u));
    }
    persistAuthTokens(accessToken, refreshToken, isMain);
  } catch { /* ignore */ }
}

function clearStoredSession() {
  clearStoredAuthTokens();
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const toast = useToast();
  const [user, setUser] = useState<User | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus>('initializing');
  const loading = authStatus === 'initializing';
  const router = useRouter();
  const authEpochRef = useRef(0);

  // Hydrate cached user immediately for smooth UI while checkAuth validates with backend
  useEffect(() => {
    queueMicrotask(() => {
      const cached = readCachedUser();
      if (cached) {
        setUser(cached);
      }
    });
  }, []);

  // Verify existing session on startup (apiClient auto-refreshes expired access tokens via singleFlightRefresh)
  const checkAuth = useCallback(async () => {
    const epochAtStart = authEpochRef.current;
    try {
      const response = await apiClient.get('/api/auth/me', { timeout: 15000 });
      if (epochAtStart !== authEpochRef.current) return;
      if (response.data?.success && response.data?.data?.user) {
        const currentUser = response.data.data.user;
        setUser(currentUser);
        setAuthStatus('authenticated');
        persistSessionData(currentUser);
      } else {
        clearStoredSession();
        setUser(null);
        setAuthStatus('unauthenticated');
      }
    } catch (err: unknown) {
      if (epochAtStart !== authEpochRef.current) return;
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 401 || status === 403 || status === 423) {
        // Definitive auth rejection (refresh failed, session revoked, or account suspended)
        clearStoredSession();
        setUser(null);
        setAuthStatus('unauthenticated');
      } else {
        // Transient network error or Render cold-start timeout: preserve cached user only if session evidence exists
        const cached = readCachedUser();
        const hasSessionProof = Boolean(
          readValidAccessToken() ||
          readStoredRefreshToken() ||
          (typeof window !== 'undefined' && sessionStorage.getItem(SESSION_ACTIVE_KEY) === '1')
        );
        if (cached && hasSessionProof) {
          setUser(cached);
          setAuthStatus('authenticated');
        } else {
          setUser(null);
          setAuthStatus('unauthenticated');
        }
      }
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void checkAuth();
    });
  }, [checkAuth]);

  // Cross-tab authentication state synchronization
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleStorage = (event: StorageEvent) => {
      if (event.key === 'cortexcode_logout_at' && event.newValue) {
        authEpochRef.current += 1;
        clearStoredSession();
        setUser(null);
        setAuthStatus('unauthenticated');
        router.replace('/login');
        return;
      }
      if (event.key === 'cortexcode_user') {
        if (event.newValue) {
          try {
            const parsed = JSON.parse(event.newValue) as User;
            if (parsed?.email) {
              authEpochRef.current += 1;
              setUser(parsed);
              setAuthStatus('authenticated');
              refreshRealtimeSocketAuth();
            }
          } catch {
            // ignore malformed JSON
          }
        } else if (!sessionStorage.getItem('cortexcode_user')) {
          authEpochRef.current += 1;
          setUser(null);
          setAuthStatus('unauthenticated');
        }
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [router]);

  useEffect(() => {
    if (authStatus !== 'authenticated') return;
    apiClient
      .get('/api/billing/status')
      .then((res) => {
        const ent = res.data?.data?.entitlement;
        if (ent) {
          setUser((prev) => {
            if (!prev) return prev;
            const next = { ...prev, entitlement: ent };
            persistSessionData(next);
            return next;
          });
        }
      })
      .catch(() => {});
  }, [authStatus]);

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

  const applyAuthResponse = useCallback((
    response: { data?: { success?: boolean; error?: { message?: string }; data?: { user?: User; accessToken?: string; refreshToken?: string }; user?: User; accessToken?: string; refreshToken?: string } },
    fallbackUser?: { name: string; email: string },
    failureMsg = 'Authentication failed.'
  ) => {
    const payloadData = response.data?.data;
    const resolvedUser = payloadData?.user ?? response.data?.user;
    const resolvedSuccess = Boolean(response.data?.success || resolvedUser);

    if (resolvedSuccess && resolvedUser) {
      const authenticatedUser = resolvedUser || fallbackUser;
      const rawAccess = payloadData?.accessToken ?? response.data?.accessToken;
      const rawRefresh = payloadData?.refreshToken ?? response.data?.refreshToken;
      const token = typeof rawAccess === 'string' && rawAccess.trim() ? rawAccess.trim() : undefined;
      const refreshTok = typeof rawRefresh === 'string' && rawRefresh.trim() ? rawRefresh.trim() : undefined;

      if (!token && !readValidAccessToken()) {
        setAuthStatus('unauthenticated');
        throw new Error(failureMsg);
      }

      authEpochRef.current += 1;
      persistSessionData(authenticatedUser, token, refreshTok);
      setUser(authenticatedUser);
      setAuthStatus('authenticated');
      if (token) {
        refreshRealtimeSocketAuth();
      }
      if (typeof window !== 'undefined') {
        localStorage.setItem('cortexcode_start_new_chat', '1');
      }
      toast.showSuccess(
        'Signed In Successfully',
        `Welcome back, ${authenticatedUser.name || authenticatedUser.email}!`
      );
    } else {
      setAuthStatus('unauthenticated');
      throw new Error(response.data?.error?.message || failureMsg);
    }
  }, [toast]);

  const login = useCallback(async (email: string, password: string): Promise<AdminOtpChallenge | void> => {
    setAuthStatus('initializing');
    try {
      const response = await apiClient.post('/api/auth/login', { email, password }, { timeout: 60000 });
      if (response.data?.success && response.data?.data?.requiresOtp) {
        setAuthStatus('unauthenticated');
        return {
          requiresOtp: true,
          challengeToken: response.data.data.challengeToken,
          expiresAt: response.data.data.expiresAt,
          expiresInSeconds: response.data.data.expiresInSeconds || 30,
          emailMasked: response.data.data.emailMasked || email,
        };
      }
      applyAuthResponse(response, { name: email.split('@')[0], email }, 'Login failed.');
    } catch (err) {
      setAuthStatus('unauthenticated');
      throw err;
    }
  }, [applyAuthResponse]);

  const verifyAdminLoginOtp = useCallback(async (challengeToken: string, otp: string) => {
    setAuthStatus('initializing');
    try {
      const response = await apiClient.post('/api/auth/admin-login/verify-otp', {
        challengeToken,
        otp,
      }, { timeout: 60000 });
      applyAuthResponse(response, undefined, 'Admin 2FA verification failed.');
    } catch (err) {
      setAuthStatus('unauthenticated');
      throw err;
    }
  }, [applyAuthResponse]);

  const verifyOAuthOtp = useCallback(async (challengeToken: string, otp: string) => {
    setAuthStatus('initializing');
    try {
      const response = await apiClient.post('/api/auth/oauth/verify-otp', {
        challengeToken,
        otp,
      }, { timeout: 60000 });
      applyAuthResponse(response, undefined, '2FA verification failed.');
    } catch (err) {
      setAuthStatus('unauthenticated');
      throw err;
    }
  }, [applyAuthResponse]);

  const loginWithFirebase = useCallback(async (idToken: string, githubAccessToken?: string, googleAccessToken?: string): Promise<AdminOtpChallenge | void> => {
    setAuthStatus('initializing');
    try {
      const response = await apiClient.post('/api/auth/firebase', {
        idToken,
        ...(githubAccessToken ? { githubAccessToken } : {}),
        ...(googleAccessToken ? { googleAccessToken } : {}),
      }, { timeout: 60000 });
      if (response.data?.success && response.data?.data?.requiresOtp) {
        setAuthStatus('unauthenticated');
        return {
          requiresOtp: true,
          challengeToken: response.data.data.challengeToken,
          expiresAt: response.data.data.expiresAt,
          expiresInSeconds: response.data.data.expiresInSeconds || 30,
          emailMasked: response.data.data.emailMasked || '',
        };
      }
      applyAuthResponse(response, undefined, 'OAuth login failed.');
    } catch (err) {
      setAuthStatus('unauthenticated');
      throw err;
    }
  }, [applyAuthResponse]);

  const loginDemo = useCallback(async () => {
    setAuthStatus('initializing');
    try {
      const response = await apiClient.post('/api/auth/demo-login', undefined, { timeout: 45000 });
      applyAuthResponse(response, { name: 'Demo Developer', email: 'demo@cortexcode.ai' }, 'Demo login failed.');
    } catch (err) {
      setAuthStatus('unauthenticated');
      throw err;
    }
  }, [applyAuthResponse]);

  const register = useCallback(async (name: string, email: string, password: string) => {
    setAuthStatus('initializing');
    try {
      const response = await apiClient.post('/api/auth/register', { name, email, password }, { timeout: 45000 });
      applyAuthResponse(response, { name, email }, 'Registration failed.');
    } catch (err) {
      setAuthStatus('unauthenticated');
      throw err;
    }
  }, [applyAuthResponse]);

  const completeInterviewerLogin = useCallback(async (token: string) => {
    setAuthStatus('initializing');
    try {
      const response = await apiClient.post(
        '/api/interviewer/auth/verify-link',
        { token },
        { timeout: 45000 },
      );
      applyAuthResponse(response, undefined, 'One-click interviewer login failed.');
    } catch (err) {
      setAuthStatus('unauthenticated');
      throw err;
    }
  }, [applyAuthResponse]);

  const logout = useCallback(async () => {
    const refreshTok = readStoredRefreshToken();
    authEpochRef.current += 1;
    try {
      await Promise.race([
        Promise.all([
          apiClient
            .post('/api/admin/control/heartbeat', { currentPath: window.location.pathname, status: 'offline' }, { timeout: 1000 })
            .catch(() => {}),
          apiClient
            .post('/api/auth/logout', refreshTok ? { refreshToken: refreshTok } : undefined, { timeout: 1500 })
            .catch(() => {}),
          signOutFirebase().catch(() => {}),
        ]),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    } finally {
      setUser(null);
      clearStoredSession();
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem('cortexcode_logout_at', String(Date.now()));
        } catch { /* ignore */ }
      }
      setAuthStatus('unauthenticated');
      router.replace('/login');
    }
  }, [router]);

  const setUserProfile = useCallback((userData: Partial<User>) => {
    setUser(prev => {
      const updated = prev ? { ...prev, ...userData } : (userData as User);
      persistSessionData(updated);
      return updated;
    });
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        authStatus,
        isAuthenticated: authStatus === 'authenticated',
        login,
        verifyAdminLoginOtp,
        verifyOAuthOtp,
        loginWithFirebase,
        loginDemo,
        register,
        completeInterviewerLogin,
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
