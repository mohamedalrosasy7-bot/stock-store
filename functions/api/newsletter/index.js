// POST /api/newsletter — public: subscribe an email (validated + rate-limited).
// GET  /api/newsletter — admin: list subscribers (?export=csv for download).
import { json, bad, readJsonLimited, rateLimit } from '../../_lib/util.js';
import { requireAdmin } from '../../_lib/auth.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function onRequestGet(context) {
  if (!(await requireAdmin(context))) return bad('Unauthorized.', 401);
  const { results } = await context.env.DB
    .prepare('SELECT email, created_at FROM newsletter ORDER BY created_at DESC')
    .all();
  if (new URL(context.request.url).searchParams.get('export') === 'csv') {
    const esc = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const csv = ['email,created_at', ...(results || []).map((r) => `${esc(r.email)},${esc(r.created_at)}`)].join('\n');
    return new Response(csv, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="newsletter-subscribers.csv"',
        'cache-control': 'no-store',
      },
    });
  }
  return json({ subscribers: results || [] });
}

export async function onRequestPost(context) {
  const origin = context.request.headers.get('origin');
  const requestUrl = new URL(context.request.url);
  let originUrl;
  try {
    originUrl = origin ? new URL(origin) : null;
  } catch {
    originUrl = null;
  }
  const isLocalDevOrigin = originUrl
    && requestUrl.protocol === 'http:'
    && originUrl.protocol === 'http:'
    && originUrl.hostname === requestUrl.hostname
    && ['localhost', '127.0.0.1', '[::1]'].includes(requestUrl.hostname);
  if (!originUrl || (originUrl.origin !== requestUrl.origin && !isLocalDevOrigin)) {
    return bad('Invalid request origin.', 403);
  }

  const contentType = context.request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') return bad('Content-Type must be application/json.', 415);

  const ip = context.request.headers.get('CF-Connecting-IP') || 'local';
  if (!rateLimit(`newsletter:${ip}`, 5, 60_000)) return bad('Too many requests, please slow down.', 429);

  const parsed = await readJsonLimited(context.request, 8 * 1024);
  if (parsed.error === 'too_large') return bad('Request body is too large.', 413);
  if (parsed.error) return bad('Request must contain valid JSON.');
  const { email } = parsed.value;
  const value = String(email || '').trim().toLowerCase().slice(0, 254);
  if (!EMAIL_RE.test(value)) return bad('Please enter a valid email address.');

  const res = await context.env.DB
    .prepare('INSERT OR IGNORE INTO newsletter (email) VALUES (?)')
    .bind(value)
    .run();
  const inserted = res?.meta?.changes === 1;

  // Same public responses the old localStorage UI showed (already / welcome).
  return json({ ok: true, message: inserted ? 'welcome' : 'already' }, { status: inserted ? 201 : 200 });
}

