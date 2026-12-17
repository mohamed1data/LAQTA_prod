import { createClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// تسجيل عام (OTP بريدي) — أي حد يتأكد من إيميله بيبقى:
// شركة تجربة7 أيام + حساب مدير جاهز. ينادى من شاشة التسجيل بعد verifyOtp.
export async function POST(req) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) return json({ error: 'SUPABASE_SECRET_KEY مش مضاف في Vercel.' }, 500);

  const admin = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });

  // 1) التوكن (جاي من verifyOtp) — نتحقق بنفس آليات التطبيق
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
  const { data: ctx, error: cerr } = await userClient.rpc('my_app_context');
  if (cerr) return json({ error: 'invalid_token', detail: cerr.message }, 401);
  if (!ctx || ctx.kind !== 'none') return json({ error: 'already_registered' }, 409);

  // 2) البيانات
  let body;
  try { body = await req.json(); } catch (e) { return json({ error: 'طلب غير صالح' }, 400); }

  const company_name = String(body.company_name || '').trim();
  const owner_name = String(body.owner_name || '').trim();
  const phone = String(body.phone || '').trim();
  const email = String(body.email || '').trim().toLowerCase();

  if (company_name.length < 2) return json({ error: 'اسم الشركة قصير' }, 400);
  if (owner_name.length < 2) return json({ error: 'اسم صاحب الشركة قصير' }, 400);
  if (phone.replace(/\D/g, '').length < 10) return json({ error: 'رقم التليفون غير صالح' }, 400);
  if (!EMAIL_RE.test(email)) return json({ error: 'الإيميل غير صالح' }, 400);

  // 3) الشركة — تجربة7 أيام (قرار2026-12)
  const { data: tenant, error: terr } = await admin
    .from('tenants')
    .insert({
      name: company_name,
      contact_name: owner_name,
      contact_phone: phone,
      is_trial: true,
      subscription_ends_at: new Date(Date.now() + 7 * 86400000).toISOString(),
    })
    .select('id, name, subscription_ends_at')
    .single();
  if (terr) return json({ error: terr.message }, 500);

  // 4) بروفايل المدير (لو فشل — نرجّع الشركة)
  const { error: prerr } = await admin.from('profiles').insert({
    auth_user_id: uid,
    role: 'manager',
    tenant_id: tenant.id,
    email,
    full_name: owner_name,
  });
  if (prerr) {
    await admin.from('tenants').delete().eq('id', tenant.id).catch(() => {});
    return json({ error: prerr.message }, 500);
  }

  return json({
    tenant_id: tenant.id,
    name: tenant.name,
    ends_at: tenant.subscription_ends_at,
    trial_days: 7,
  });
}
