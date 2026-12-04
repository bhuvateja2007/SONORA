import { getApps, initializeApp, FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  Auth,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

/**
 * SONORA — Real Google OAuth & Firebase Authentication Client
 * - Uses the provisioned Firebase Auth / Google OAuth client (`firebase-applet-config.json`).
 * - Applies Firebase `browserLocalPersistence` so owner identity survives reloads & browser restarts.
 * - Keeps raw Google OAuth access tokens strictly in JS memory (NEVER localStorage/sessionStorage),
 *   and supports guarded silent refresh via Google Identity Services (`prompt: ''`) plus server-side
 *   sealed HttpOnly cookie continuity.
 */

export const GOOGLE_DRIVE_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
export const GOOGLE_DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const GOOGLE_DRIVE_METADATA_SCOPE = 'https://www.googleapis.com/auth/drive.metadata.readonly';

export const SCOPES = [
  GOOGLE_DRIVE_READONLY_SCOPE,
  GOOGLE_DRIVE_FILE_SCOPE,
  GOOGLE_DRIVE_METADATA_SCOPE,
];

let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let persistenceConfigured = false;

// Strictly in-memory Google OAuth access token cache (never written to localStorage/sessionStorage)
let cachedGoogleAccessToken: string | null = null;
let cachedGoogleTokenExpiresAt: number = 0;
let isSigningIn = false;
let lastSilentAttemptMs = 0;
let silentRefreshPromise: Promise<string | null> | null = null;

function getFirebaseAuth(): Auth {
  if (!appInstance) {
    const existing = getApps();
    appInstance = existing.length > 0 ? existing[0] : initializeApp(firebaseConfig);
  }
  if (!authInstance) {
    authInstance = getAuth(appInstance);
  }
  if (!persistenceConfigured && typeof window !== 'undefined') {
    persistenceConfigured = true;
    void setPersistence(authInstance, browserLocalPersistence).catch(() => {});
  }
  return authInstance;
}

export interface GoogleDriveSignInResult {
  user: User;
  accessToken: string;
  email: string;
  displayName: string;
  photoURL: string;
}

export class GoogleOAuthError extends Error {
  public readonly code:
    | 'authorization_denied'
    | 'popup_blocked'
    | 'unauthorized_domain'
    | 'operation_not_allowed'
    | 'missing_token'
    | 'network_error'
    | 'unknown';

  constructor(
    code: GoogleOAuthError['code'],
    message: string
  ) {
    super(message);
    this.name = 'GoogleOAuthError';
    this.code = code;
  }
}

export function getCurrentFirebaseUser(): User | null {
  try {
    const auth = getFirebaseAuth();
    return auth.currentUser;
  } catch {
    return null;
  }
}

export async function getFirebaseIdTokenSafe(forceRefresh = false): Promise<string | null> {
  try {
    const auth = getFirebaseAuth();
    if (!auth.currentUser) return null;
    const token = await auth.currentUser.getIdToken(forceRefresh);
    return token && token.length > 20 ? token : null;
  } catch {
    return null;
  }
}

export function setCachedGoogleAccessToken(token: string | null, expiresInSec = 3500): void {
  if (!token || typeof token !== 'string' || !token.trim()) {
    cachedGoogleAccessToken = null;
    cachedGoogleTokenExpiresAt = 0;
    return;
  }
  cachedGoogleAccessToken = token.trim();
  const safeExpiresSec = Math.max(60, Math.min(3600, expiresInSec));
  cachedGoogleTokenExpiresAt = Date.now() + safeExpiresSec * 1000;
}

export function initGoogleAuthListener(
  onSignedIn?: (user: User, accessToken: string) => void,
  onSignedOutOrNeedsToken?: (user: User | null) => void
): () => void {
  const auth = getFirebaseAuth();
  return onAuthStateChanged(auth, (user) => {
    const activeToken = getCachedGoogleAccessToken();
    if (user && activeToken) {
      onSignedIn?.(user, activeToken);
    } else if (!isSigningIn) {
      if (!user) {
        clearCachedGoogleAccessToken();
      }
      onSignedOutOrNeedsToken?.(user);
    }
  });
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
}

interface GisOAuth2Client {
  requestAccessToken: (overrideConfig?: { prompt?: string; hint?: string }) => void;
}

interface GoogleIdentityGlobal {
  accounts?: {
    oauth2?: {
      initTokenClient: (config: {
        client_id: string;
        scope: string;
        hint?: string;
        prompt?: string;
        callback: (resp: GisTokenResponse) => void;
        error_callback?: (err: { type?: string; message?: string }) => void;
      }) => GisOAuth2Client;
    };
  };
}

let gisScriptPromise: Promise<boolean> | null = null;

function ensureGisClientScriptLoaded(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  const win = window as unknown as { google?: GoogleIdentityGlobal };
  if (win.google?.accounts?.oauth2?.initTokenClient) {
    return Promise.resolve(true);
  }
  if (gisScriptPromise) return gisScriptPromise;

  gisScriptPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src^="https://accounts.google.com/gsi/client"]'
    );
    const timeout = window.setTimeout(() => resolve(false), 3500);
    const finish = (ok: boolean) => {
      window.clearTimeout(timeout);
      resolve(ok);
    };

    if (existing) {
      existing.addEventListener('load', () => finish(true), { once: true });
      existing.addEventListener('error', () => finish(false), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => finish(true);
    script.onerror = () => finish(false);
    document.head.appendChild(script);
  });

  return gisScriptPromise;
}

/**
 * Guarded, non-looping silent Google Drive access token renewal using Google Identity Services (`prompt: ''`).
 * Resolves to null quietly if the browser/session requires interactive consent (never loops or opens visible UI).
 */
export async function trySilentGoogleDriveToken(options?: {
  loginHint?: string;
  includeUploadScope?: boolean;
  forceAttempt?: boolean;
}): Promise<string | null> {
  const existing = getCachedGoogleAccessToken();
  if (existing) return existing;
  if (typeof window === 'undefined' || !firebaseConfig.oAuthClientId) return null;

  const now = Date.now();
  if (!options?.forceAttempt && now - lastSilentAttemptMs < 30_000) {
    return silentRefreshPromise ?? null;
  }
  if (silentRefreshPromise) return silentRefreshPromise;

  lastSilentAttemptMs = now;
  silentRefreshPromise = (async () => {
    try {
      const loaded = await ensureGisClientScriptLoaded();
      if (!loaded) return null;
      const win = window as unknown as { google?: GoogleIdentityGlobal };
      const initTokenClient = win.google?.accounts?.oauth2?.initTokenClient;
      if (!initTokenClient) return null;

      const scope = (
        options?.includeUploadScope !== false ? SCOPES : [GOOGLE_DRIVE_READONLY_SCOPE]
      ).join(' ');
      const hint =
        options?.loginHint || getCurrentFirebaseUser()?.email || undefined;

      return await new Promise<string | null>((resolve) => {
        let settled = false;
        const timer = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(null);
          }
        }, 4500);

        const done = (token: string | null) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve(token);
        };

        try {
          const client = initTokenClient({
            client_id: firebaseConfig.oAuthClientId,
            scope,
            hint,
            prompt: '',
            callback: (resp) => {
              if (resp && !resp.error && resp.access_token) {
                const expSec = Number(resp.expires_in) || 3500;
                setCachedGoogleAccessToken(resp.access_token, expSec);
                done(resp.access_token);
              } else {
                done(null);
              }
            },
            error_callback: () => done(null),
          });
          client.requestAccessToken({ prompt: '', hint });
        } catch {
          done(null);
        }
      });
    } finally {
      silentRefreshPromise = null;
    }
  })();

  return silentRefreshPromise;
}

/**
 * Initiates the real Google OAuth authorization flow via Firebase Auth popup.
 * Must be triggered from a direct user interaction (button click).
 * - Requests `drive.readonly` for folder discovery/streaming.
 * - When `includeUploadScope` is true, also requests `drive.file` + `drive.metadata.readonly`
 *   so Google Picker folder authorization and Save-to-Google-Drive music uploads are enabled.
 * - Never silently adds extra scopes when `includeUploadScope` is false.
 */
export async function signInWithGoogleDrive(options?: {
  forceAccountSelect?: boolean;
  forceConsent?: boolean;
  includeUploadScope?: boolean;
  loginHint?: string;
  onStageChange?: (stage: 'signing_in' | 'awaiting_permission' | 'authenticated') => void;
}): Promise<GoogleDriveSignInResult> {
  const auth = getFirebaseAuth();
  const provider = new GoogleAuthProvider();
  const includeUpload = options?.includeUploadScope ?? true;

  const requestedScopes = includeUpload
    ? SCOPES
    : [GOOGLE_DRIVE_READONLY_SCOPE];

  for (const scope of requestedScopes) {
    provider.addScope(scope);
  }

  const customParams: Record<string, string> = {
    include_granted_scopes: 'true',
  };
  if (options?.forceAccountSelect && options?.forceConsent) {
    customParams.prompt = 'select_account consent';
  } else if (options?.forceAccountSelect) {
    customParams.prompt = 'select_account';
  } else if (options?.forceConsent) {
    customParams.prompt = 'consent';
  }
  const activeLoginHint = options?.loginHint || auth.currentUser?.email || '';
  if (activeLoginHint && !options?.forceAccountSelect) {
    customParams.login_hint = activeLoginHint;
  }
  provider.setCustomParameters(customParams);

  try {
    isSigningIn = true;
    options?.onStageChange?.('signing_in');
    const awaitingTimer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => {
            options?.onStageChange?.('awaiting_permission');
          }, 350)
        : null;

    let result;
    try {
      result = await signInWithPopup(auth, provider);
    } finally {
      if (awaitingTimer !== null) {
        window.clearTimeout(awaitingTimer);
      }
    }

    options?.onStageChange?.('authenticated');
    const credential = GoogleAuthProvider.credentialFromResult(result);

    if (!credential?.accessToken) {
      throw new GoogleOAuthError(
        'missing_token',
        'Google sign-in completed, but no Google Drive access token was returned. Please reauthorize and approve Google Drive access.'
      );
    }

    setCachedGoogleAccessToken(credential.accessToken, 3500);
    const user = result.user;

    return {
      user,
      accessToken: credential.accessToken,
      email: user.email || '',
      displayName: user.displayName || user.email || 'Authorized Listener',
      photoURL: user.photoURL || '',
    };
  } catch (err: unknown) {
    if (err instanceof GoogleOAuthError) {
      throw err;
    }

    const fbErr = err as { code?: string; message?: string };
    const code = fbErr?.code || '';

    if (
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/user-cancelled'
    ) {
      throw new GoogleOAuthError(
        'authorization_denied',
        'Google sign-in popup was closed before Drive permission was approved.'
      );
    }

    if (code === 'auth/popup-blocked') {
      throw new GoogleOAuthError(
        'popup_blocked',
        'Your browser blocked the Google sign-in popup. Allow popups for SONORA and click Sign in with Google again.'
      );
    }

    if (code === 'auth/unauthorized-domain') {
      const host =
        typeof window !== 'undefined' && window.location?.hostname
          ? window.location.hostname
          : 'this domain';
      throw new GoogleOAuthError(
        'unauthorized_domain',
        `Firebase Auth rejected domain "${host}". Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains (project ${firebaseConfig.projectId}).`
      );
    }

    if (code === 'auth/operation-not-allowed') {
      throw new GoogleOAuthError(
        'operation_not_allowed',
        `Google sign-in provider is not enabled in Firebase project ${firebaseConfig.projectId}. Enable Google under Firebase Console → Authentication → Sign-in method.`
      );
    }

    if (code === 'auth/network-request-failed') {
      throw new GoogleOAuthError(
        'network_error',
        'Network error while contacting Google authentication. Check your internet connection and retry.'
      );
    }

    throw new GoogleOAuthError(
      'unknown',
      fbErr?.message || 'Google authorization failed. Please try connecting again.'
    );
  } finally {
    isSigningIn = false;
  }
}

export function getCachedGoogleAccessToken(): string | null {
  if (!cachedGoogleAccessToken) return null;
  if (cachedGoogleTokenExpiresAt > 0 && Date.now() >= cachedGoogleTokenExpiresAt - 5000) {
    cachedGoogleAccessToken = null;
    cachedGoogleTokenExpiresAt = 0;
    return null;
  }
  return cachedGoogleAccessToken;
}

export function clearCachedGoogleAccessToken(): void {
  cachedGoogleAccessToken = null;
  cachedGoogleTokenExpiresAt = 0;
}

export async function signOutGoogleAuth(): Promise<void> {
  clearCachedGoogleAccessToken();
  lastSilentAttemptMs = 0;
  try {
    const auth = getFirebaseAuth();
    await auth.signOut();
  } catch {
    // Non-fatal if already signed out
  }
}

export function getGoogleOAuthConfigSummary(): {
  projectId: string;
  oAuthClientId: string;
  authDomain: string;
  currentHostname: string;
  configured: boolean;
} {
  return {
    projectId: firebaseConfig.projectId || '',
    oAuthClientId: firebaseConfig.oAuthClientId || '',
    authDomain: firebaseConfig.authDomain || '',
    currentHostname:
      typeof window !== 'undefined' && window.location?.hostname
        ? window.location.hostname
        : 'localhost',
    configured: Boolean(firebaseConfig.apiKey && firebaseConfig.oAuthClientId),
  };
}

