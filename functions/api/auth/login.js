// POST /api/auth/login — { email, password } -> session cookie
import {
  json,
  bad,
  readJson,
  verifyPassword,
  passwordSessionVersion,
  dummyPasswordHash,
  isLoginLocked,
  recordLoginFailure,
  recordLoginSuccess,
  cleanupExpiredLoginRows,
  SESSION_TTL_MS,
} from '../../_lib/util.js';
import { newSessionToken, sessionCookie } from '../../_lib/auth.js';

export async function onRequestPost(context) {
  const ip = context.request.headers.get('CF-Connecting-IP') || 'local';
  try {
    await cleanupExpiredLoginRows(context.env.DB);
  } catch {
    // Cleanup must never block login or return a server error.
  }
  const { email, password } = await readJson(context.request);
  if (!email || !password) return bad('Email and password are required.');
  const normalizedEmail = String(email).trim().toLowerCase();

  if (await isLoginLocked(context.env.DB, ip, normalizedEmail)) {
    return bad('Too many attempts, try again later.', 429);
  }

  const row = await context.env.DB
    .prepare('SELECT id, email, password_hash FROM admins WHERE email = ?')
    .bind(normalizedEmail)
    .first();

  const ok = await verifyPassword(String(password), row?.password_hash || dummyPasswordHash());
  if (!ok || !row) {
    await recordLoginFailure(context.env.DB, ip, normalizedEmail);
    return bad('Invalid email or password.', 401);
  }

  const passwordHash = row.password_hash;
  await recordLoginSuccess(context.env.DB, ip, normalizedEmail);
  const jti = crypto.randomUUID();
  await context.env.DB
    .prepare('INSERT INTO admin_sessions (jti, admin_id, expires_at) VALUES (?, ?, ?)')
    .bind(jti, row.id, Date.now() + SESSION_TTL_MS)
    .run();

  const token = await newSessionToken(context.env, {
    sub: row.id,
    email: row.email,
    sessionVersion: await passwordSessionVersion(context.env, passwordHash),
    jti,
  });
  const secure = new URL(context.request.url).protocol === 'https:';
  return json({ ok: true, admin: { email: row.email } }, { headers: { 'set-cookie': sessionCookie(token, undefined, secure) } });
}
