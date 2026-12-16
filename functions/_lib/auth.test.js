import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import { newSessionToken, passwordSessionVersion } from './util.js';
import { requireAdmin } from './auth.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const makeEnv = (currentPasswordHash) => ({
  SESSION_SECRET: 'test-secret-with-at-least-thirty-two-characters',
  DB: {
    prepare: (sql) => {
      assert.equal(sql, 'SELECT password_hash FROM admins WHERE id = ?');
      return {
        bind: (id) => {
          assert.equal(id, 7);
          return { first: async () => ({ password_hash: currentPasswordHash }) };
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
  });

  assert.equal(await requireAdmin(makeContext(token, env)), null);
});

test('rejects older sessions without a session version', async () => {
  const env = makeEnv('pbkdf2$100000$salt$hash');
  const token = await newSessionToken(env, { sub: 7, email: 'admin@example.com' });

  assert.equal(await requireAdmin(makeContext(token, env)), null);
});
