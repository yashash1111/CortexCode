import axios from 'axios';
import { getApiUrl, isTrustedApiTarget } from './apiConfig';
import { disconnectRealtimeSocket, refreshRealtimeSocketAuth } from './socketClient';

const MAIN_ADMIN_EMAIL = 'yashashyashash1@gmail.com';

export const API_TIMEOUTS = {
  DEFAULT: 20_000,
  AUTH: 45_000,
  ADMIN_MUTATION: 35_000,
  UPLOAD: 60_000,
  AI: 90_000,
} as const;

export const apiClient = axios.create({
  baseURL: getApiUrl(),
  withCredentials: true,
  timeout: API_TIMEOUTS.DEFAULT,
  headers: {
    'Content-Type': 'application/json',
  },
});

export function readValidAccessToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const token =
      sessionStorage.getItem('accessToken')?.trim() ||
      localStorage.getItem('accessToken')?.trim();
    if (!token || token.split('.').length !== 3) return null;
    return token;
  } catch {
    return null;
  }
}

export function readStoredRefreshToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const token =
      sessionStorage.getItem('refreshToken')?.trim() ||
      localStorage.getItem('refreshToken')?.trim();
    return token || null;
  } catch {
    return null;
  }
}

export function persistAuthTokens(
  accessToken?: string | null,
  refreshToken?: string | null,
  isMainAdmin?: boolean
): void {
  if (typeof window === 'undefined') return;
  try {
    const adminSession =
      Boolean(isMainAdmin) ||
      Boolean(sessionStorage.getItem('accessToken') || sessionStorage.getItem('cortexcode_user'));

    if (adminSession) {
      if (accessToken?.trim()) sessionStorage.setItem('accessToken', accessToken.trim());
      if (refreshToken?.trim()) sessionStorage.setItem('refreshToken', refreshToken.trim());
      localStorage.removeItem('accessToken');
      localStorage.removeItem('refreshToken');
    } else {
      if (accessToken?.trim()) localStorage.setItem('accessToken', accessToken.trim());
      if (refreshToken?.trim()) localStorage.setItem('refreshToken', refreshToken.trim());
    }
  } catch {
    /* ignore */
  }
}

export function clearStoredAuthTokens(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem('cortexcode_session_active');
    sessionStorage.removeItem('cortexcode_user');
    sessionStorage.removeItem('accessToken');
    sessionStorage.removeItem('refreshToken');
    localStorage.removeItem('cortexcode_user');
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
    disconnectRealtimeSocket();
  } catch {
    /* ignore */
  }
}

export function getAuthHeaders(): Record<string, string> {
  const token = readValidAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

// Request Interceptor: attach Authorization Bearer token for trusted CortexCode API origins
apiClient.interceptors.request.use((config) => {
  if (typeof FormData !== 'undefined' && config.data instanceof FormData && config.headers) {
    // Let the browser/Axios set Content-Type with the exact multipart boundary
    delete config.headers['Content-Type'];
  }
  if (isTrustedApiTarget(config.url, config.baseURL)) {
    const token = readValidAccessToken();
    if (token && !config.headers?.Authorization) {
      config.headers = config.headers || {};
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  return config;
});

let refreshPromise: Promise<string | null> | null = null;

/**
 * Single-flight token refresh shared across all concurrent 401 responses.
 * Clears stored tokens ONLY on definitive auth rejection (401/403), never on transient network/502-504 errors.
 */
export async function singleFlightRefresh(): Promise<string | null> {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    const storedRefresh = readStoredRefreshToken();
    try {
      const refreshRes = await apiClient.post(
        '/api/auth/refresh',
        storedRefresh ? { refreshToken: storedRefresh } : {},
        { timeout: 15000 }
      );
      const newAccessToken: string | undefined = refreshRes.data?.data?.accessToken;
      const newRefreshToken: string | undefined = refreshRes.data?.data?.refreshToken;
      const refreshedUser = refreshRes.data?.data?.user;
      const isMainAdmin =
        String(refreshedUser?.email || '').trim().toLowerCase() === MAIN_ADMIN_EMAIL;

      if (typeof newAccessToken === 'string' && newAccessToken.trim()) {
        persistAuthTokens(newAccessToken, newRefreshToken, isMainAdmin);
        refreshRealtimeSocketAuth();
        return newAccessToken.trim();
      }
      return null;
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 401 || status === 403) {
        clearStoredAuthTokens();
      }
      throw err;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

// Response Interceptor: automatic token refresh on 401 (supports both HttpOnly cookies and Bearer tokens)
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (axios.isCancel(error) || error?.code === 'ERR_CANCELED') {
      return Promise.reject(error);
    }

    const originalRequest = error.config;

    // Bounded transient retry (1 retry) ONLY for idempotent GET requests hitting 502/503/504 or network drops.
    // Never retry 400, 401, 403, 404, 429, or mutating requests.
    const method = String(originalRequest?.method || 'get').toLowerCase();
    const status = error.response?.status;
    const isTransientGateway = status === 502 || status === 503 || status === 504;
    const isNetworkDrop = !error.response && error.code !== 'ECONNABORTED';
    const isSignalAborted = Boolean(originalRequest?.signal?.aborted);
    if (
      originalRequest &&
      method === 'get' &&
      !isSignalAborted &&
      (isTransientGateway || isNetworkDrop) &&
      !originalRequest._transientRetried
    ) {
      originalRequest._transientRetried = true;
      await new Promise((r) => setTimeout(r, 800));
      return apiClient(originalRequest);
    }

    const urlStr = String(originalRequest?.url || '');
    const isAuthRoute =
      urlStr.includes('/api/auth/login') ||
      urlStr.includes('/api/auth/register') ||
      urlStr.includes('/api/auth/firebase') ||
      urlStr.includes('/api/auth/admin-login') ||
      urlStr.includes('/api/auth/demo-login') ||
      urlStr.includes('/api/auth/forgot-password') ||
      urlStr.includes('/api/auth/reset-password') ||
      urlStr.includes('/api/auth/refresh') ||
      urlStr.includes('/api/auth/logout') ||
      urlStr.includes('/api/interviewer/auth/');

    if (error.response?.status === 401 && originalRequest && !originalRequest._retry && !isAuthRoute) {
      originalRequest._retry = true;
      try {
        const freshToken = await singleFlightRefresh();
        originalRequest.headers = originalRequest.headers || {};
        if (freshToken && isTrustedApiTarget(originalRequest.url, originalRequest.baseURL)) {
          originalRequest.headers.Authorization = `Bearer ${freshToken}`;
        } else {
          delete originalRequest.headers.Authorization;
        }
        return apiClient(originalRequest);
      } catch (refreshError: unknown) {
        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(error);
  }
);
