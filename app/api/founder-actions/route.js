import { createClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// إنشاء شركة جديدة + حساب دخول مديرها.
// يسمح به: المؤسس فقط (role='founder') — ويحتاج SUPABASE_SECRET_KEY (سيرفر فقط).
export async function POST(req) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) return json({ error: 'SUPABASE_SECRET_KEY مش مضاف في Vercel (Environment Variables).' }, 500);

  const admin = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });

  // 1) مين اللي بيتصل؟ لازم يكون مؤسس
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'غير مصرح' }, 401);
  const { data: u, error: uerr } = await admin.auth.getUser(token);
  if (uerr || !u || !u.user) return json({ error: 'غير مصرح' }, 401);

  const { data: prof, error: perr } = await admin
    .from('profiles')
    .select('role')
    .eq('auth_user_id', u.user.id)
    .maybeSingle();
  if (perr) return json({ error: perr.message }, 500);
  if (!prof || prof.role !== 'founder') return json({ error: 'غير مصرح' }, 403);

  // 2) البيانات
  let body;
  try { body = await req.json(); } catch (e) { return json({ error: 'طلب غير صالح' }, 400); }

  const name = String(body.name || '').trim();
  const contact_name = String(body.contact_name || '').trim() || null;
  const contact_phone = String(body.contact_phone || '').trim() || null;
  const trial_days = Math.min(365, Math.max(1, Number(body.trial_days) || 14));
  const manager_email = String(body.manager_email || '').trim().toLowerCase();
  const manager_password = String(body.manager_password || '');

  if (name.length < 2) return json({ error: 'اسم الشركة قصير' }, 400);
  if (!EMAIL_RE.test(manager_email)) return json({ error: 'إيميل المدير غير صالح' }, 400);
  if (manager_password.length < 6) return json({ error: 'كلمة سر المدير6 أحرف على الأقل' }, 400);

  // 3) إنشاء حساب المدير في Auth
  const { data: created, error: cerr } = await admin.auth.admin.createUser({
    email: manager_email,
    password: manager_password,
    email_confirm: true,
  });
  if (cerr) {
    const msg = /already (registered|exists)/i.test(cerr.message)
      ? 'الإيميل ده مسجّل بالفعل'
      : cerr.message;
    return json({ error: msg }, 400);
  }
  const managerUid = created.user.id;

  // 4) الشركة + بروفايل المدير (لو التاني فشل — نرجّع الأول)
  const { data: tenant, error: terr } = await admin
    .from('tenants')
    .insert({
      name,
      contact_name,
      contact_phone,
      is_trial: true,
      subscription_ends_at: new Date(Date.now() + trial_days * 86400000).toISOString(),
    })
    .select('id, name, subscription_ends_at')
    .single();
  if (terr) {
    await admin.auth.admin.deleteUser(managerUid).catch(() => {});
    return json({ error: terr.message }, 500);
  }

  const { error: prerr } = await admin.from('profiles').insert({
    auth_user_id: managerUid,
    role: 'manager',
    tenant_id: tenant.id,
    email: manager_email,
    full_name: `مدير ${name}`,
  });
  if (prerr) {
    await admin.from('tenants').delete().eq('id', tenant.id).catch(() => {});
    await admin.auth.admin.deleteUser(managerUid).catch(() => {});
    return json({ error: prerr.message }, 500);
  }

  return json({
    tenant_id: tenant.id,
    name: tenant.name,
    manager_email,
    ends_at: tenant.subscription_ends_at,
  });
}
