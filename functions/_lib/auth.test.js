import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import {
  newSessionToken,
  passwordSessionVersion,
  verifyPassword,
  isLoginLocked,
  cleanupExpiredLoginRows,
  LOGIN_IP_MAX_ATTEMPTS,
  LOGIN_IP_WINDOW_MS,
  LOGIN_ACCOUNT_MAX_ATTEMPTS,
  LOGIN_ACCOUNT_WINDOW_MS,
  LOGIN_ROW_RETENTION_MS,
} from './util.js';
import { requireAdmin } from './auth.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const makeEnv = (currentPasswordHash) => ({
  SESSION_SECRET: 'test-secret-with-at-least-thirty-two-characters',
  DB: {
    prepare: (sql) => {
      if (sql.includes('SELECT password_hash FROM admins')) {
        return {
          bind: (id) => {
            assert.equal(id, 7);
            return { first: async () => ({ password_hash: currentPasswordHash }) };
          },
        };
      }
      assert.ok(sql.includes('SELECT jti FROM admin_sessions'));
      return {
        bind: (...args) => {
          assert.equal(args[1], 7);
          return { first: async () => ({ jti: args[0] }) };
        },
      };
    },
  },
});

const makeContext = (token, env) => ({
  request: new Request('https://store.example/api/admin', {
    headers: { cookie: `mv_session=${encodeURIComponent(token)}` },
  }),
  env,
});

test('accepts a session while its password hash is unchanged', async () => {
  const passwordHash = 'pbkdf2$100000$salt$hash';
  const env = makeEnv(passwordHash);
  const token = await newSessionToken(env, {
    sub: 7,
    email: 'admin@example.com',
    sessionVersion: await passwordSessionVersion(env, passwordHash),
    jti: 'test-session',
  });

  assert.equal((await requireAdmin(makeContext(token, env))).email, 'admin@example.com');
});

test('rejects sessions after the password hash changes', async () => {
  const previousHash = 'pbkdf2$100000$old-salt$old-hash';
  const env = makeEnv('pbkdf2$100000$new-salt$new-hash');
  const token = await newSessionToken(env, {
    sub: 7,
    email: 'admin@example.com',
    sessionVersion: await passwordSessionVersion(env, previousHash),
    jti: 'test-session',
  });

  assert.equal(await requireAdmin(makeContext(token, env)), null);
});

test('rejects older sessions without a session version', async () => {
  const env = makeEnv('pbkdf2$100000$salt$hash');
  const token = await newSessionToken(env, { sub: 7, email: 'admin@example.com', jti: 'test-session' });

  assert.equal(await requireAdmin(makeContext(token, env)), null);
});

test('never calls deriveBits above 100000 iterations', async () => {
  const original = crypto.subtle.deriveBits;
  let maxIterations = 0;
  crypto.subtle.deriveBits = async (params) => {
    maxIterations = Math.max(maxIterations, params.iterations || 0);
    return original(params);
  };

  try {
    assert.equal(await verifyPassword('test', 'pbkdf2$100001$0011$' + '00'.repeat(32)), false);
    assert.equal(maxIterations, 0);
  } finally {
    crypto.subtle.deriveBits = original;
  }
});

test('cleanup removes only expired throttle and session rows', async () => {
  const now = Date.now();
  let loginAttemptRows = [
    { scope_key: 'ip:test', window_start: now - 12 * 60 * 60 * 1000 },
    { scope_key: 'account:test', window_start: now - 25 * 60 * 60 * 1000 },
  ];
  let adminSessionRows = [
    { jti: 'active', expires_at: now + 60 * 1000 },
    { jti: 'expired', expires_at: now - 60 * 1000 },
  ];
  const db = {
    prepare: (sql) => ({
      bind: (threshold) => ({
        execute: async () => {
          if (sql.includes('login_attempts')) {
            loginAttemptRows = loginAttemptRows.filter((row) => row.window_start > threshold);
          } else {
            adminSessionRows = adminSessionRows.filter((row) => row.expires_at > threshold);
          }
        },
      }),
    }),
    batch: async (statements) => {
      for (const statement of statements) await statement.execute();
    },
  };

  await cleanupExpiredLoginRows(db);

  assert.equal(loginAttemptRows.length, 1);
  assert.equal(loginAttemptRows[0].scope_key, 'ip:test');
  assert.equal(adminSessionRows.length, 1);
  assert.equal(adminSessionRows[0].jti, 'active');
});

test('the ninth request is locked after eight failures from one IP', async () => {
  const now = Date.now();
  const db = {
    prepare: () => ({
      bind: (scopeKey) => ({
        first: async () => scopeKey.startsWith('ip:')
          ? { attempt_count: LOGIN_IP_MAX_ATTEMPTS, window_start: now }
          : null,
      }),
    }),
  };

  const locked = await isLoginLocked(db, '198.51.100.8', 'verify@example.test');
  assert.equal(LOGIN_IP_MAX_ATTEMPTS, 8);
  assert.equal(LOGIN_IP_WINDOW_MS, 60 * 1000);
  assert.equal(locked, true);
});

test('account lock uses 15 minutes and stays separate from IP limits', async () => {
  assert.equal(LOGIN_ACCOUNT_MAX_ATTEMPTS, 10);
  assert.equal(LOGIN_ACCOUNT_WINDOW_MS, 15 * 60 * 1000);
  assert.equal(LOGIN_IP_MAX_ATTEMPTS, 8);
  assert.equal(LOGIN_IP_WINDOW_MS, 60 * 1000);
  assert.ok(LOGIN_ROW_RETENTION_MS >= 24 * 60 * 60 * 1000);
});

test('cleanup failure never throws', async () => {
  const db = {
    batch: async () => {
      throw new Error('cleanup unavailable');
    },
  };
  db.prepare = () => ({ bind: () => ({}) });
  await cleanupExpiredLoginRows(db);
});
