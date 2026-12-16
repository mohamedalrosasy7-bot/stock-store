const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "script-src 'self' 'sha256-GhsfU5pN8ZnteoJP2r8vn3qhCW0ca4/1Eo+mq/KG/3Y='",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data: https://fonts.gstatic.com",
  "connect-src 'self'",
].join('; ');

export async function onRequest(context) {
  const requestMethod = context.request.method.toUpperCase();
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(requestMethod)) {
    const origin = context.request.headers.get('origin');
    if (origin) {
      try {
        const originUrl = new URL(origin);
        const requestUrl = new URL(context.request.url);
        const isLocalDevOrigin =
          originUrl.protocol === 'http:' &&
          requestUrl.protocol === 'http:' &&
          originUrl.hostname === requestUrl.hostname &&
          ['localhost', '127.0.0.1', '[::1]'].includes(requestUrl.hostname);
        if (!isLocalDevOrigin && originUrl.origin !== requestUrl.origin) {
          return new Response(JSON.stringify({ error: 'Cross-origin request blocked.' }), {
            status: 403,
            headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
          });
        }
      } catch {
        return new Response(JSON.stringify({ error: 'Invalid request origin.' }), {
          status: 403,
          headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
        });
      }
    }
  }

  const response = await context.next();
  if (response.status === 101) return response;

  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
