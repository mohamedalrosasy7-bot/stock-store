// POST /api/auth/logout — revokes the server-side session and clears the cookie.
import { json } from '../../_lib/util.js';
import { requireAdmin, sessionCookie } from '../../_lib/auth.js';

export async function onRequestPost(context) {
  const admin = await requireAdmin(context);
  if (admin?.jti) {
    await context.env.DB
      .prepare('DELETE FROM admin_sessions WHERE jti = ? AND admin_id = ?')
      .bind(admin.jti, admin.sub)
      .run();
  }
  return json({ ok: true }, { headers: { 'set-cookie': sessionCookie('', 0) } });
}
