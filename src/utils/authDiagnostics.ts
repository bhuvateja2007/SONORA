export type AuthFailureCategory =
  | 'network_error'
  | 'server_function_error'
  | 'invalid_response'
  | 'firebase_verification_failed'
  | 'owner_identity_mismatch'
  | 'session_expired'
  | 'invalid_passcode'
  | 'google_oauth_expired'
  | 'unknown';

export interface ParsedAuthResponse<T> {
  ok: boolean;
  status: number;
  data: T | null;
  category?: AuthFailureCategory;
  errorMessage?: string;
}

/**
 * Safely parses an authentication/Drive API Response without letting non-JSON
 * error pages (e.g., Vercel 500/502/504 plain-text or HTML) throw SyntaxError
 * and masquerade as generic network failures.
 */
export async function parseAuthApiResponse<
  T extends { error?: string; code?: string; errorCode?: string }
>(res: Response, endpointLabel: string): Promise<ParsedAuthResponse<T>> {
  const status = res.status;
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    return {
      ok: false,
      status,
      data: null,
      category: 'network_error',
      errorMessage: `Connection interrupted while reading response from ${endpointLabel} (HTTP ${status}).`,
    };
  }

  let parsed: T | null = null;
  if (rawText.trim().length > 0) {
    try {
      parsed = JSON.parse(rawText) as T;
    } catch {
      const isServerFailure = status >= 500;
      return {
        ok: false,
        status,
        data: null,
        category: isServerFailure ? 'server_function_error' : 'invalid_response',
        errorMessage: isServerFailure
          ? `Server error (HTTP ${status}) from ${endpointLabel}. The backend serverless function failed or returned a non-JSON error response.`
          : `Invalid response from ${endpointLabel} (HTTP ${status}, ${contentType || 'non-JSON'}).`,
      };
    }
  }

  if (res.ok && parsed) {
    return { ok: true, status, data: parsed };
  }

  const code = parsed?.code || parsed?.errorCode || '';
  const serverMsg = typeof parsed?.error === 'string' && parsed.error.trim() ? parsed.error.trim() : '';

  if (status === 403 || code === 'OWNER_IDENTITY_MISMATCH') {
    return {
      ok: false,
      status,
      data: parsed,
      category: 'owner_identity_mismatch',
      errorMessage:
        serverMsg ||
        'Unauthorized Google account rejected by SONORA single-owner allowlist (HTTP 403).',
    };
  }

  if (code === 'FIREBASE_TOKEN_INVALID') {
    return {
      ok: false,
      status,
      data: parsed,
      category: 'firebase_verification_failed',
      errorMessage:
        serverMsg || 'Firebase ID token verification failed on the server (HTTP 401).',
    };
  }

  if (code === 'OWNER_SESSION_EXPIRED') {
    return {
      ok: false,
      status,
      data: parsed,
      category: 'session_expired',
      errorMessage:
        serverMsg || 'SONORA owner session expired. Please sign in again (HTTP 401).',
    };
  }

  if (code === 'INVALID_PASSCODE') {
    return {
      ok: false,
      status,
      data: parsed,
      category: 'invalid_passcode',
      errorMessage: serverMsg || 'Invalid owner passcode (HTTP 401).',
    };
  }

  if (code === 'GOOGLE_OAUTH_EXPIRED') {
    return {
      ok: false,
      status,
      data: parsed,
      category: 'google_oauth_expired',
      errorMessage:
        serverMsg || 'Google OAuth access token expired or could not be verified (HTTP 401).',
    };
  }

  if (status >= 500) {
    return {
      ok: false,
      status,
      data: parsed,
      category: 'server_function_error',
      errorMessage:
        serverMsg
          ? `Authentication server error (HTTP ${status}): ${serverMsg}`
          : `Authentication server error (HTTP ${status}) from ${endpointLabel}.`,
    };
  }

  return {
    ok: false,
    status,
    data: parsed,
    category: 'unknown',
    errorMessage:
      serverMsg || `Authentication request to ${endpointLabel} failed (HTTP ${status}).`,
  };
}

/**
 * Produces an actionable message when fetch() itself throws (network/offline/DNS/CORS).
 */
export function describeAuthNetworkException(err: unknown, endpointLabel: string): string {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return `You appear to be offline. Reconnect to the internet and retry ${endpointLabel}.`;
  }
  const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
  return `Network failure reaching ${endpointLabel}${detail}. Check your connection or browser privacy blockers and retry.`;
}
