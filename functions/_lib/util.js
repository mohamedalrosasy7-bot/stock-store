// Shared helpers for all /api/* endpoints.

export const json = (data, init = {}) =>
  new Response(JSON.stringify(data), {
    ...init,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...(init.headers || {}),
    },
  });

export const bad = (message, status = 400) => json({ error: message }, { status });

const encoder = new TextEncoder();

// --- PBKDF2 password hashing (Web Crypto — works on Workers, no deps) ---
export const PBKDF2_ITERATIONS = 100000;
const DUMMY_PASSWORD_HASH =
  'pbkdf2$100000$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000';

export function dummyPasswordHash() {
  return DUMMY_PASSWORD_HASH;
}

export async function hashPassword(password, saltHex = null) {
  const salt = saltHex
    ? hexToBytes(saltHex)
    : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    key,
    256
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`;
}

export async function verifyPassword(password, stored) {
  try {
    const [scheme, iterationsText, saltHex, hashHex] = String(stored).split('$');
    if (scheme !== 'pbkdf2') return false;
    const iterations = Number(iterationsText);
    if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > PBKDF2_ITERATIONS) return false;
    const salt = hexToBytes(saltHex);
    const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
      key,
      256
    );
    const candidateHex = bytesToHex(new Uint8Array(bits));
    if (!/^[0-9a-f]{64}$/i.test(hashHex || '') || candidateHex.length !== hashHex.length) return false;
    let diff = 0;
    for (let i = 0; i < candidateHex.length; i++) {
      diff |= candidateHex.charCodeAt(i) ^ hashHex.charCodeAt(i);
    }
    return diff === 0;
  } catch {
    return false;
  }
}

const hexToBytes = (hex) => new Uint8Array((hex.match(/.{2}/g) || []).map((h) => parseInt(h, 16)));
const bytesToHex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

// --- Signed session cookie (HMAC-SHA256) ---
// Value format: base64url(payload).base64url(hmac)
export const COOKIE_NAME = 'mv_session';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export async function passwordSessionVersion(env, passwordHash) {
  return hmac(env, passwordHash);
}

export async function newSessionToken(env, { sub, email, sessionVersion, jti }) {
  const iat = Date.now();
  const payload = { sub, email, sessionVersion, jti, iat, exp: iat + SESSION_TTL_MS };
  const b64 = base64url(JSON.stringify(payload));
  const sig = await hmac(env, b64);
  return `${b64}.${sig}`;
}

export async function verifySession(env, token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [b64, sig] = token.split('.');
  if (!b64 || !sig) return null;
  const expected = await hmac(env, b64);
  if (sig.length !== expected.length) return null;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(base64urlDecode(b64)));
    if (!Number.isFinite(payload.exp) || Date.now() >= payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

async function hmac(env, data) {
  // SESSION_SECRET must be set via `wrangler secret` in production and in
  // .dev.vars locally. Never issue production sessions with a public fallback.
  const secret = env && env.SESSION_SECRET;
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('SESSION_SECRET must be configured with at least 32 characters.');
  }
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return base64url(new Uint8Array(sig));
}

// Accepts a string (already-encoded text) or a byte array.
const base64url = (data) =>
  btoa(typeof data === 'string' ? data : String.fromCharCode(...data))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const base64urlDecode = (s) => new Uint8Array([...atob(s.replace(/-/g, '+').replace(/_/g, '/'))].map((c) => c.charCodeAt(0)));

// --- Request helpers ---
export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

export async function readJsonLimited(request, maxBytes) {
  const contentLength = request.headers.get('content-length');
  if (/^\d+$/.test(contentLength || '') && Number(contentLength) > maxBytes) {
    return { error: 'too_large' };
  }

  const reader = request.body?.getReader();
  if (!reader) return { error: 'invalid_json' };

  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch (error) {
          console.warn('Could not cancel an oversized request body:', error?.message);
        }
        return { error: 'too_large' };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return { value: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { error: 'invalid_json' };
  }
}

// Very small per-isolate rate limiter (best-effort; D1 + edge make real limiting hard).
const attempts = new Map();
export const LOGIN_IP_MAX_ATTEMPTS = 8;
export const LOGIN_IP_WINDOW_MS = 60 * 1000;
export const LOGIN_ACCOUNT_MAX_ATTEMPTS = 10;
export const LOGIN_ACCOUNT_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_ROW_RETENTION_MS = 24 * 60 * 60 * 1000;

export function rateLimit(key, max = 5, windowMs = 60_000) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || now - entry.at > windowMs) {
    attempts.set(key, { at: now, n: 1 });
    return true;
  }
  entry.n += 1;
  return entry.n <= max;
}

async function isLoginScopeLocked(db, scopeKey, maxAttempts, windowMs) {
  const row = await db
    .prepare('SELECT attempt_count, window_start FROM login_attempts WHERE scope_key = ?')
    .bind(scopeKey)
    .first();
  const now = Date.now();
  return Boolean(row &&
    now - Number(row.window_start) <= windowMs &&
    Number(row.attempt_count) >= maxAttempts);
}

export async function isLoginLocked(db, ip, email) {
  const account = String(email || '').trim().toLowerCase();
  const accountLocked = await isLoginScopeLocked(db, `account:${account}`, LOGIN_ACCOUNT_MAX_ATTEMPTS, LOGIN_ACCOUNT_WINDOW_MS);
  const ipLocked = await isLoginScopeLocked(db, `ip:${ip}`, LOGIN_IP_MAX_ATTEMPTS, LOGIN_IP_WINDOW_MS);
  return accountLocked || ipLocked;
}

async function recordLoginScopeFailure(db, scopeKey, windowMs) {
  const row = await db
    .prepare('SELECT attempt_count, window_start FROM login_attempts WHERE scope_key = ?')
    .bind(scopeKey)
    .first();
  const now = Date.now();
  const fresh = !row || now - Number(row.window_start) > windowMs;
  if (fresh) {
    await db
      .prepare('INSERT INTO login_attempts (scope_key, attempt_count, window_start) VALUES (?, 1, ?) ON CONFLICT(scope_key) DO UPDATE SET attempt_count = 1, window_start = excluded.window_start')
      .bind(scopeKey, now)
      .run();
  } else {
    await db
      .prepare('UPDATE login_attempts SET attempt_count = attempt_count + 1 WHERE scope_key = ?')
      .bind(scopeKey)
      .run();
  }
}

export async function recordLoginFailure(db, ip, email) {
  await recordLoginScopeFailure(db, `ip:${ip}`, LOGIN_IP_WINDOW_MS);
  await recordLoginScopeFailure(db, `account:${String(email || '').trim().toLowerCase()}`, LOGIN_ACCOUNT_WINDOW_MS);
}

export async function recordLoginSuccess(db, ip, email) {
  await db
    .prepare('DELETE FROM login_attempts WHERE scope_key IN (?, ?)')
    .bind(`ip:${ip}`, `account:${String(email || '').trim().toLowerCase()}`)
    .run();
}

export async function cleanupExpiredLoginRows(db) {
  try {
    const now = Date.now();
    await db.batch([
      db.prepare('DELETE FROM login_attempts WHERE window_start <= ?')
        .bind(now - LOGIN_ROW_RETENTION_MS),
      db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?')
        .bind(now),
    ]);
  } catch {
    // Cleanup must never block login or return a server error.
  }
}
