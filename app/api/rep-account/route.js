import { createClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// إنشاء/إعادة تعيين/إزالة حساب دخول المندوب.
// يسمح به: مؤسس الشركة أو مدير نفس الشركة فقط.
// يحتاج SUPABASE_SECRET_KEY (متغيّر سيرفر — بدون NEXT_PUBLIC_).
export async function POST(req) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) return json({ error: 'SUPABASE_SECRET_KEY مش مضاف في Vercel (Environment Variables).' }, 500);

  const admin = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });

  // 1) مين اللي بيتصل؟ — التحقق بنفس آليات التطبيق (PostgREST + RLS)
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'missing_token' }, 401);

  const publishable = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!publishable) return json({ error: 'publishable key ناقص في Vercel' }, 500);

  let uid = null;
  try {
    uid = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).sub || null;
  } catch { /* الفحص تحت */ }
  if (!uid) return json({ error: 'invalid_token' }, 401);

  const userClient = createClient(url, publishable, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: prof, error: perr } = await userClient
    .from('profiles')
    .select('role, tenant_id')
    .eq('auth_user_id', uid)
    .maybeSingle();
  if (perr) return json({ error: 'invalid_token', detail: perr.message }, 401);
  if (!prof) return json({ error: 'no_profile' }, 401);
  if (prof.role !== 'founder' && prof.role !== 'manager') return json({ error: 'forbidden' }, 403);

  // 2) إيه اللي عايز يعمله؟
  let body;
  try { body = await req.json(); } catch (e) { return json({ error: 'طلب غير صالح' }, 400); }
  const { action, rep_id } = body || {};
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');

  const { data: rep, error: rerr } = await admin
    .from('reps')
    .select('id, name, auth_user_id, email, tenant_id')
    .eq('id', rep_id)
    .maybeSingle();
  if (rerr || !rep) return json({ error: 'المندوب غير موجود' }, 404);
  // المؤسس يقدر في أي شركة — المدير في شركته فقط
  if (prof.role === 'manager' && rep.tenant_id !== prof.tenant_id) return json({ error: 'غير مصرح' }, 403);

  if (action === 'create') {
    if (rep.auth_user_id) return json({ error: 'المندوب ده عنده حساب بالفعل' }, 400);
    if (!EMAIL_RE.test(email)) return json({ error: 'الإيميل غير صحيح' }, 400);
    if (password.length < 8) return json({ error: 'كلمة السر لازم8 حروف على الأقل' }, 400);
    const { data: created, error: cerr } = await admin.auth.admin.createUser({
      email, password, email_confirm: true,
    });
    if (cerr || !created || !created.user) {
      const m = String((cerr && cerr.message) || '');
      return json({ error: /already|registered|exists/i.test(m) ? 'الإيميل ده مستخدم قبل كده' : (m || 'تعذّر إنشاء الحساب') }, 400);
    }
    const { error: uperr } = await admin.from('reps').update({ auth_user_id: created.user.id, email }).eq('id', rep.id);
    if (uperr) {
      await admin.auth.admin.deleteUser(created.user.id);
      return json({ error: uperr.message }, 500);
    }
    return json({ ok: true });
  }

  if (action === 'reset') {
    if (!rep.auth_user_id) return json({ error: 'المندوب ده معندوش حساب' }, 400);
    if (password.length < 8) return json({ error: 'كلمة السر لازم8 حروف على الأقل' }, 400);
    const { error: perror } = await admin.auth.admin.updateUserById(rep.auth_user_id, { password });
    if (perror) return json({ error: perror.message }, 400);
    return json({ ok: true });
  }

  if (action === 'remove') {
    if (!rep.auth_user_id) return json({ error: 'المندوب ده معندوش حساب' }, 400);
    const { error: derr } = await admin.auth.admin.deleteUser(rep.auth_user_id);
    if (derr) return json({ error: derr.message }, 400);
    await admin.from('reps').update({ auth_user_id: null, email: null }).eq('id', rep.id);
    return json({ ok: true });
  }

  return json({ error: 'إجراء غير معروف' }, 400);
}
