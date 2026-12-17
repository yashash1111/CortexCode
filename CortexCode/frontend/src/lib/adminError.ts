import axios from 'axios';

export interface AdminApiError {
  status: number | null;
  code: string;
  title: string;
  message: string;
  endpoint: string;
  requestId?: string;
  retryable: boolean;
  isAuthFailure: boolean;
  isPermissionFailure: boolean;
  timestamp: string;
}

export function isRequestCanceled(err: unknown): boolean {
  if (!err) return false;
  if (axios.isCancel(err)) return true;
  const e = err as { code?: string; name?: string };
  return e.code === 'ERR_CANCELED' || e.name === 'CanceledError' || e.name === 'AbortError';
}

export function classifyAdminError(err: unknown, endpoint: string): AdminApiError {
  const now = new Date().toISOString();
  const axiosErr = err as {
    code?: string;
    message?: string;
    response?: {
      status?: number;
      headers?: Record<string, string | undefined>;
      data?: {
        error?: { code?: string; message?: string; requestId?: string };
        message?: string;
      };
    };
  };

  const status = typeof axiosErr?.response?.status === 'number' ? axiosErr.response.status : null;
  const serverMsg =
    axiosErr?.response?.data?.error?.message ||
    (typeof axiosErr?.response?.data?.message === 'string' ? axiosErr.response.data.message : undefined);
  const serverCode = axiosErr?.response?.data?.error?.code;
  const requestId =
    axiosErr?.response?.data?.error?.requestId ||
    axiosErr?.response?.headers?.['x-request-id'] ||
    undefined;

  if (status === 400) {
    return {
      status,
      code: serverCode || 'VALIDATION_ERROR',
      title: 'Invalid Request',
      message: serverMsg || 'One or more filter or input parameters are invalid.',
      endpoint,
      requestId,
      retryable: false,
      isAuthFailure: false,
      isPermissionFailure: false,
      timestamp: now,
    };
  }

  if (status === 401) {
    return {
      status,
      code: serverCode || 'UNAUTHORIZED',
      title: 'Session Expired',
      message: serverMsg || 'Your administrator session has expired. Please sign in again.',
      endpoint,
      requestId,
      retryable: false,
      isAuthFailure: true,
      isPermissionFailure: false,
      timestamp: now,
    };
  }

  if (status === 403) {
    return {
      status,
      code: serverCode || 'FORBIDDEN',
      title: 'Access Denied',
      message: serverMsg || 'You do not have permission to access this admin section.',
      endpoint,
      requestId,
      retryable: false,
      isAuthFailure: false,
      isPermissionFailure: true,
      timestamp: now,
    };
  }

  if (status === 404) {
    return {
      status,
      code: serverCode || 'NOT_FOUND',
      title: 'Endpoint or Resource Unavailable',
      message: serverMsg || 'The requested admin resource or endpoint could not be found.',
      endpoint,
      requestId,
      retryable: false,
      isAuthFailure: false,
      isPermissionFailure: false,
      timestamp: now,
    };
  }

  if (status === 429) {
    return {
      status,
      code: serverCode || 'RATE_LIMITED',
      title: 'Rate Limit Reached',
      message: serverMsg || 'Too many requests sent. Wait a few seconds before retrying.',
      endpoint,
      requestId,
      retryable: true,
      isAuthFailure: false,
      isPermissionFailure: false,
      timestamp: now,
    };
  }

  if (status === 502 || status === 503 || status === 504) {
    return {
      status,
      code: serverCode || `HTTP_${status}`,
      title: 'Backend Service Temporarily Unavailable',
      message:
        serverMsg ||
        `The CortexCode API gateway returned HTTP ${status}. The backend service may be restarting or unreachable.`,
      endpoint,
      requestId,
      retryable: true,
      isAuthFailure: false,
      isPermissionFailure: false,
      timestamp: now,
    };
  }

  if (status && status >= 500) {
    return {
      status,
      code: serverCode || 'INTERNAL_SERVER_ERROR',
      title: 'Server Error',
      message: serverMsg || 'The backend encountered an unexpected error while processing this request.',
      endpoint,
      requestId,
      retryable: true,
      isAuthFailure: false,
      isPermissionFailure: false,
      timestamp: now,
    };
  }

  if (axiosErr?.code === 'ECONNABORTED' || String(axiosErr?.message || '').toLowerCase().includes('timeout')) {
    return {
      status: null,
      code: 'REQUEST_TIMEOUT',
      title: 'Request Timed Out',
      message: 'The backend took too long to respond. Click Retry to try again.',
      endpoint,
      requestId,
      retryable: true,
      isAuthFailure: false,
      isPermissionFailure: false,
      timestamp: now,
    };
  }

  return {
    status: null,
    code: axiosErr?.code || 'NETWORK_ERROR',
    title: 'Network Connection Failed',
    message: 'Unable to reach the CortexCode API server. Check your internet connection or backend status.',
    endpoint,
    requestId,
    retryable: true,
    isAuthFailure: false,
    isPermissionFailure: false,
    timestamp: now,
  };
}
