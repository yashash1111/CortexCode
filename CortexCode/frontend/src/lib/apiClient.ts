import axios from 'axios';
import { getApiUrl, isTrustedApiTarget } from './apiConfig';
import { disconnectRealtimeSocket, refreshRealtimeSocketAuth } from './socketClient';

export const apiClient = axios.create({
  baseURL: getApiUrl(),
  withCredentials: true,
  timeout: 20000,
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

let isRefreshing = false;
let failedQueue: Array<{ resolve: (value?: unknown) => void; reject: (reason?: unknown) => void }> = [];

const processQueue = (error: Error | null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve();
    }
  });
  failedQueue = [];
};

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
    if (
      originalRequest &&
      method === 'get' &&
      (isTransientGateway || isNetworkDrop) &&
      !originalRequest._transientRetried
    ) {
      originalRequest._transientRetried = true;
      await new Promise((r) => setTimeout(r, 800));
      return apiClient(originalRequest);
    }

    const isAuthRoute =
      originalRequest?.url?.includes('/api/auth/login') ||
      originalRequest?.url?.includes('/api/auth/register') ||
      originalRequest?.url?.includes('/api/auth/me') ||
      originalRequest?.url?.includes('/api/auth/refresh');

    if (error.response?.status === 401 && originalRequest && !originalRequest._retry && !isAuthRoute) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then(() => {
            const fresh = readValidAccessToken();
            if (fresh) {
              originalRequest.headers = originalRequest.headers || {};
              originalRequest.headers.Authorization = `Bearer ${fresh}`;
            }
            return apiClient(originalRequest);
          })
          .catch((err) => Promise.reject(err));
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        const refreshRes = await apiClient.post('/api/auth/refresh');
        const newAccessToken = refreshRes.data?.data?.accessToken;
        const refreshedUser = refreshRes.data?.data?.user;
        const isMainAdmin =
          String(refreshedUser?.email || '').trim().toLowerCase() === 'yashashyashash1@gmail.com' ||
          Boolean(sessionStorage.getItem('accessToken') || sessionStorage.getItem('cortexcode_user'));
        if (typeof window !== 'undefined' && typeof newAccessToken === 'string' && newAccessToken.trim()) {
          if (isMainAdmin) {
            sessionStorage.setItem('accessToken', newAccessToken.trim());
            localStorage.removeItem('accessToken');
          } else {
            localStorage.setItem('accessToken', newAccessToken.trim());
          }
          refreshRealtimeSocketAuth();
        }
        processQueue(null);
        const fresh = readValidAccessToken();
        if (fresh) {
          originalRequest.headers = originalRequest.headers || {};
          originalRequest.headers.Authorization = `Bearer ${fresh}`;
        }
        return apiClient(originalRequest);
      } catch (refreshError: unknown) {
        processQueue(refreshError instanceof Error ? refreshError : new Error('Token refresh failed'));
        if (typeof window !== 'undefined') {
          sessionStorage.removeItem('cortexcode_session_active');
          sessionStorage.removeItem('cortexcode_user');
          sessionStorage.removeItem('accessToken');
          localStorage.removeItem('cortexcode_user');
          localStorage.removeItem('accessToken');
          localStorage.removeItem('refreshToken');
          disconnectRealtimeSocket();
        }
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  }
);
