import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { GoogleDriveStatus } from '../types/music.js';

/**
 * SONORA — Stateless Encrypted Owner Session Cookie & Firebase RS256 ID Token Verification
 * - Enables zero-prompt session survival across reloads, server restarts, and Vercel serverless cold starts.
 * - Uses AES-256-GCM authenticated encryption so sealed session cookies (and optional short-lived
 *   Google OAuth access tokens) can NEVER be read, forged, or inspected by client JS, URLs, or localStorage.
 * - Verifies Firebase Auth ID Tokens strictly via Google's official RS256 public X509 certificates.
 */

export interface SealedOwnerSessionData {
  tokenId: string;
  email: string;
  displayName: string;
  avatarUrl: string;
  authMode: 'google_verified' | 'owner_passcode' | 'preview_owner';
  googleAccessToken: string | null;
  googleTokenExpiresAt: number | null;
  googlePermissionScope: 'none' | 'drive.file' | 'drive.readonly' | 'drive.readonly+drive.file';
  googleGrantedScopes: string[];
  canReadDrive: boolean;
  canUploadToDrive: boolean;
  driveApiVerified: boolean;
  selectedFolderAccessible: boolean | null;
  googleAccountEmail: string | null;
  googleAccountName: string | null;
  googleAccountPicture: string | null;
  driveStatus: GoogleDriveStatus;
  selectedDriveFolderId?: string;
  selectedDriveFolderName?: string;
  selectedDriveFolderConfirmed?: boolean;
  includeDriveSubfolders?: boolean;
  createdAt: number;
  expiresAt: number;
}

const SEALED_COOKIE_PREFIX = 's2.';

export function deriveSessionEncryptionKey(secretMaterial: string): Buffer {
  return crypto.createHash('sha256').update(`sonora-session-v2:${secretMaterial}`).digest();
}

export function resolveRuntimeSessionSecret(options: {
  dataDir: string;
  projectId: string;
  oAuthClientId: string;
  claimedPasscodeHash?: string;
}): { key: Buffer; usingExplicitEnvSecret: boolean } {
  const envSecret = (
    process.env.SONORA_SESSION_SECRET ||
    process.env.SESSION_SECRET ||
    ''
  ).trim();

  if (envSecret.length >= 16) {
    return {
      key: deriveSessionEncryptionKey(envSecret),
      usingExplicitEnvSecret: true,
    };
  }

  // In local/writable node servers, persist a random 32-byte key in private .aistudio storage
  const isVercel = process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
  if (!isVercel) {
    const keyFilePath = path.resolve(options.dataDir, '.session-secret');
    try {
      if (fs.existsSync(keyFilePath)) {
        const existing = fs.readFileSync(keyFilePath, 'utf-8').trim();
        if (existing.length >= 32) {
          return {
            key: deriveSessionEncryptionKey(existing),
            usingExplicitEnvSecret: false,
          };
        }
      }
      if (!fs.existsSync(options.dataDir)) {
        fs.mkdirSync(options.dataDir, { recursive: true });
      }
      const generated = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(keyFilePath, generated, { encoding: 'utf-8', mode: 0o600 });
      return {
        key: deriveSessionEncryptionKey(generated),
        usingExplicitEnvSecret: false,
      };
    } catch {
      // Fall through to deterministic deployment-scoped fallback if FS is read-only
    }
  }

  // Deterministic deployment-scoped fallback when SONORA_SESSION_SECRET is not yet set in Vercel env vars
  const seed = [
    options.projectId,
    options.oAuthClientId,
    process.env.SONORA_OWNER_PASSCODE || options.claimedPasscodeHash || 'sonora-serverless',
    process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.APP_URL || 'local',
  ].join('|');

  return {
    key: deriveSessionEncryptionKey(seed),
    usingExplicitEnvSecret: false,
  };
}

export function sealOwnerSession(data: SealedOwnerSessionData, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const compact: SealedOwnerSessionData = {
    ...data,
    // Drop expired Google token automatically to keep cookie compact & accurate
    googleAccessToken:
      data.googleAccessToken &&
      (!data.googleTokenExpiresAt || data.googleTokenExpiresAt > Date.now() + 5000)
        ? data.googleAccessToken
        : null,
  };
  const plaintext = Buffer.from(JSON.stringify(compact), 'utf-8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const packed = Buffer.concat([iv, tag, encrypted]).toString('base64url');
  return `${SEALED_COOKIE_PREFIX}${packed}`;
}

export function unsealOwnerSession(
  token: string | null | undefined,
  key: Buffer,
  now = Date.now()
): SealedOwnerSessionData | null {
  if (!token || typeof token !== 'string' || !token.startsWith(SEALED_COOKIE_PREFIX)) {
    return null;
  }
  try {
    const raw = Buffer.from(token.slice(SEALED_COOKIE_PREFIX.length), 'base64url');
    if (raw.length < 12 + 16 + 2) return null;
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ciphertext = raw.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
      'utf-8'
    );
    const parsed = JSON.parse(decrypted) as SealedOwnerSessionData;
    if (
      !parsed ||
      typeof parsed.email !== 'string' ||
      !parsed.email.includes('@') ||
      typeof parsed.expiresAt !== 'number' ||
      now > parsed.expiresAt
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export interface VerifiedFirebaseTokenResult {
  valid: boolean;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  picture?: string;
  sub?: string;
  reason?: string;
}

interface CertCacheEntry {
  certs: Record<string, string>;
  expiresAt: number;
}

let cachedGoogleCerts: CertCacheEntry | null = null;

async function fetchGoogleFirebaseCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedGoogleCerts && now < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  const res = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!res.ok) {
    throw new Error(`Failed to load Google public certs (${res.status}).`);
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const ttlSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
  cachedGoogleCerts = {
    certs,
    expiresAt: now + ttlSec * 1000,
  };
  return certs;
}

/**
 * Cryptographically verifies a Firebase Auth RS256 ID token against Google's public X509 certificates.
 */
export async function verifyFirebaseIdToken(options: {
  idToken: string;
  projectId: string;
  nowSec?: number;
  fetchCerts?: () => Promise<Record<string, string>>;
}): Promise<VerifiedFirebaseTokenResult> {
  const { idToken, projectId, nowSec = Math.floor(Date.now() / 1000) } = options;
  if (!idToken || typeof idToken !== 'string') {
    return { valid: false, reason: 'Missing Firebase ID token.' };
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    return { valid: false, reason: 'Malformed JWT format.' };
  }

  try {
    let header: { alg?: string; kid?: string };
    let payload: {
      iss?: string;
      aud?: string;
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
      exp?: number;
      iat?: number;
      auth_time?: number;
    };
    try {
      header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf-8')) as typeof header;
      payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8')) as typeof payload;
    } catch {
      return { valid: false, reason: 'Malformed Firebase ID token payload.' };
    }

    if (header.alg !== 'RS256' || !header.kid) {
      return { valid: false, reason: 'Unsupported JWT algorithm or missing kid.' };
    }
    const expectedIssuer = `https://securetoken.google.com/${projectId}`;
    if (payload.iss !== expectedIssuer || payload.aud !== projectId) {
      return { valid: false, reason: 'Firebase token project or issuer mismatch.' };
    }
    if (!payload.sub || typeof payload.sub !== 'string') {
      return { valid: false, reason: 'Missing token subject.' };
    }
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
      return { valid: false, reason: 'Firebase ID token expired.' };
    }
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
      return { valid: false, reason: 'Firebase ID token issued in the future.' };
    }

    const certs = options.fetchCerts
      ? await options.fetchCerts()
      : await fetchGoogleFirebaseCerts();
    const pemCert = certs[header.kid];
    if (!pemCert) {
      return { valid: false, reason: 'Unknown Firebase signing key ID.' };
    }

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const signature = Buffer.from(parts[2], 'base64url');
    const verified = verifier.verify(pemCert, signature);
    if (!verified) {
      return { valid: false, reason: 'Invalid Firebase ID token cryptographic signature.' };
    }

    return {
      valid: true,
      email: typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : undefined,
      emailVerified: payload.email_verified === true,
      name: payload.name,
      picture: payload.picture,
      sub: payload.sub,
    };
  } catch (err) {
    return {
      valid: false,
      reason: err instanceof Error ? err.message : 'Firebase token verification failed.',
    };
  }
}
