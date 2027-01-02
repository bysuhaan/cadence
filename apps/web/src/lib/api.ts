const API_BASE = typeof window === 'undefined'
  ? (process.env.INTERNAL_API_URL || 'http://localhost:4000')
  : '';

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message?: string) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData) && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const token = typeof window !== 'undefined' ? window.localStorage.getItem('tracker_token') : null;
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  }).catch((error: unknown) => {
    if (error instanceof TypeError) throw new ApiError(0, 'NETWORK_ERROR', 'Unable to connect to the server. Please retry.');
    throw error;
  });

  if (!res.ok) {
    let payload: { error?: string; message?: string } = {};
    try {
      payload = await res.json();
    } catch {
      // ignore
    }
    throw new ApiError(res.status, payload.error || `HTTP_${res.status}`, payload.message);
  }
  return res.json() as Promise<T>;
}

export function apiErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'WORKSPACE_FULL') return 'This workspace has reached its member limit.';
    if (error.code === 'INVALID_INVITE') return 'That code is invalid, expired or already used.';
    if (error.code === 'INVITE_EMAIL_MISMATCH') return 'Use the email address your teammate invited.';
    if (error.code === 'EMAIL_EXISTS') return 'This email already has an account. Sign in instead.';
    if (error.status === 401) {
      if (error.code === 'INVALID_CREDENTIALS' || error.code === 'INVALID_CURRENT_PASSWORD') {
        return error.message;
      }
      return 'Your session has expired. Sign in again.';
    }
    if (error.status === 403 && error.message === error.code) return 'You do not have permission to do this.';
    if (error.status >= 500) return 'The server could not complete this request. Please retry.';
  }
  return error instanceof Error ? error.message : 'Could not complete this request. Please retry.';
}
