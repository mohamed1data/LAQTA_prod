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

  // 1) مين اللي بيتصل؟ — التحقق بنفس آليات التطبيق (PostgREST + RLS)
  //    مش /auth/user: دي بترفض مع مفتاح السيرفر وبسببها كان بيرجع401.
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'missing_token' }, 401);

  const publishable = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!publishable) return json({ error: 'publishable key ناقص في Vercel' }, 500);

  // الـ uid من التوكن (فلترة فقط — التوكن نفسه بيتحقق منه PostgREST بالتوقيع)
  let uid = null;
  try {
    uid = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).sub || null;
  } catch { /* مش مهم — الفحص تحت */ }
  if (!uid) return json({ error: 'invalid_token' }, 401);

  const userClient = createClient(url, publishable, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: prof, error: perr } = await userClient
    .from('profiles')
    .select('role')
    .eq('auth_user_id', uid)
    .maybeSingle();
  if (perr) return json({ error: 'invalid_token', detail: perr.message }, 401);
  if (!prof) return json({ error: 'no_profile' }, 401);
  if (prof.role !== 'founder') return json({ error: 'forbidden' }, 403);

  // 2) البيانات
  let body;
  try { body = await req.json(); } catch (e) { return json({ error: 'طلب غير صالح' }, 400); }

  const action = String(body.action || 'create_company');

  // ---------- تغيير كلمة سر مدير الشركة ----------
  if (action === 'change_manager_password') {
    const tenant_id = body.tenant_id;
    const password = String(body.password || '');
    if (password.length < 6) return json({ error: 'كلمة السر6 أحرف على الأقل' }, 400);

    const { data: mp, error: mpe } = await admin
      .from('profiles')
      .select('auth_user_id, email')
      .eq('tenant_id', tenant_id)
      .eq('role', 'manager')
      .limit(1)
      .maybeSingle();
    if (mpe) return json({ error: mpe.message }, 500);
    if (!mp) return json({ error: 'no_manager' }, 404);

    const { error: uerr2 } = await admin.auth.admin.updateUserById(mp.auth_user_id, { password });
    if (uerr2) return json({ error: uerr2.message }, 400);
    return json({ ok: true, email: mp.email });
  }

  // ---------- حذف الشركة نهائيًا (بيانات + صور + حسابات الدخول) ----------
  if (action === 'delete_company') {
    const tenant_id = body.tenant_id;
    const confirm_name = String(body.confirm_name || '').trim();

    const { data: t, error: terr0 } = await admin
      .from('tenants')
      .select('id, name')
      .eq('id', tenant_id)
      .maybeSingle();
    if (terr0) return json({ error: terr0.message }, 500);
    if (!t) return json({ error: 'الشركة مش موجودة' }, 404);
    if (confirm_name !== t.name) return json({ error: 'name_mismatch' }, 400);

    // حسابات الدخول المرتبطة (مدير + مناديب)
    const [profs, repsRows] = await Promise.all([
      admin.from('profiles').select('auth_user_id').eq('tenant_id', tenant_id),
      admin.from('reps').select('auth_user_id').eq('tenant_id', tenant_id),
    ]);
    const uids = [...new Set(
      [...(profs.data || []), ...(repsRows.data || [])]
        .map((x) => x.auth_user_id)
        .filter(Boolean)
    )];

    // حذف مرتب من الأوراق للجذر — في جداول FK من غير cascade
    // (invoice_items←products · stock_doc_items←products · invoices←clients/reps · …)
    try {
      const byTenant = async (table) => {
        const { error } = await admin.from(table).delete().eq('tenant_id', tenant_id);
        if (error) throw new Error(`${table}: ${error.message}`);
      };
      const chunked = async (table, col, ids) => {
        for (let i = 0; i < ids.length; i += 100) {
          const { error } = await admin.from(table).delete().in(col, ids.slice(i, i + 100));
          if (error) throw new Error(`${table}: ${error.message}`);
        }
      };

      //1) الأوراق: بنود الفواتير وبنود الاستلام (مش معاهم tenant_id)
      const { data: invIds, error: e1 } = await admin
        .from('invoices').select('id').eq('tenant_id', tenant_id);
      if (e1) throw new Error(`invoices: ${e1.message}`);
      await chunked('invoice_items', 'invoice_id', (invIds || []).map((x) => x.id));

      const { data: docIds, error: e2 } = await admin
        .from('stock_docs').select('id').eq('tenant_id', tenant_id);
      if (e2) throw new Error(`stock_docs: ${e2.message}`);
      await chunked('stock_doc_items', 'doc_id', (docIds || []).map((x) => x.id));

      //2) الفواتير/الاستلام/التسليمات — قبل العملاء والمناديب والمنتجات
      await byTenant('invoices');
      await byTenant('stock_docs');
      await byTenant('cash_handovers');

      //3) بقية الجداول
      await byTenant('clients');
      await byTenant('products');
      await byTenant('reps');
      await byTenant('subscription_renewals');
      await byTenant('settings');
      await byTenant('profiles');

      //4) الشركة نفسها
      const { error: derr } = await admin.from('tenants').delete().eq('id', tenant_id);
      if (derr) throw new Error(derr.message);
    } catch (e) {
      return json({ error: `فشل الحذف: ${e.message}` }, 500);
    }

    // حسابات الدخول في Auth
    for (const u of uids) await admin.auth.admin.deleteUser(u).catch(() => {});

    // صور الاستلام {tenant}/{rep}/*.jpg (best-effort)
    try {
      const { data: dirs } = await admin.storage.from('invoices').list(tenant_id);
      for (const d of dirs || []) {
        if (!d.name) continue;
        const { data: files } = await admin.storage.from('invoices').list(`${tenant_id}/${d.name}`);
        if (files && files.length) {
          await admin.storage.from('invoices').remove(
            files.map((f) => `${tenant_id}/${d.name}/${f.name}`)
          );
        }
      }
    } catch { /* الصور مش أساسية على الحذف */ }

    return json({ ok: true, name: t.name });
  }

  // ---------- إنشاء شركة ----------
  const name = String(body.name || '').trim();
  const contact_name = String(body.contact_name || '').trim() || null;
  const contact_phone = String(body.contact_phone || '').trim() || null;
  const trial_days = Math.min(365, Math.max(1, Number(body.trial_days) || 14));
  const manager_email = String(body.manager_email || '').trim().toLowerCase();
  const manager_password = String(body.manager_password || '');

  if (name.length < 2) return json({ error: 'اسم الشركة قصير' }, 400);
  if (!EMAIL_RE.test(manager_email)) return json({ error: 'إيميل المدير غير صالح' }, 400);
  if (manager_password.length < 6) return json({ error: 'كلمة سر المدير6 أحرف على الأقل' }, 400);

  // 3) حساب المدير: ننشئه — أو لو الإيميل متسجل بالفعل (أضفته يدويًا)
  //    نربط الحساب الموجود بالشركة الجديدة بدل ما نفشل.
  let managerUid = null;
  let existingProfile = null;
  let weCreatedUser = false;

  const { data: created, error: cerr } = await admin.auth.admin.createUser({
    email: manager_email,
    password: manager_password,
    email_confirm: true,
  });
  if (!cerr) {
    managerUid = created.user.id;
    weCreatedUser = true;
  } else if (/already (been )?registered|already exists/i.test(cerr.message || '')) {
    const { data: existing, error: eerr } = await admin.auth.admin.getUserByEmail(manager_email);
    if (eerr || !existing || !existing.user) {
      return json({ error: 'الإيميل ده مسجّل — جرب إيميل تاني.' }, 400);
    }
    managerUid = existing.user.id;
    const { data: op } = await admin
      .from('profiles')
      .select('role, tenant_id')
      .eq('auth_user_id', managerUid)
      .maybeSingle();
    if (op) {
      if (op.role === 'founder') {
        return json({ error: 'الإيميل ده حساب المؤسس — اختار إيميل تاني للمدير.' }, 400);
      }
      if (op.tenant_id) {
        return json({ error: 'الإيميل ده مدير لشركة موجودة بالفعل — كل شركة ليها إيميل مدير لوحدها.' }, 400);
      }
      existingProfile = op; // بروفايل من غير شركة → هنربطه بالجديدة
    }
    // مفيش بروفايل → هنعمله تحت للحساب الموجود
  } else {
    return json({ error: cerr.message }, 400);
  }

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
    if (weCreatedUser) await admin.auth.admin.deleteUser(managerUid).catch(() => {});
    return json({ error: terr.message }, 500);
  }

  const profRow = {
    auth_user_id: managerUid,
    role: 'manager',
    tenant_id: tenant.id,
    email: manager_email,
    full_name: `مدير ${name}`,
  };
  const prerr = existingProfile
    ? (await admin.from('profiles').update(profRow).eq('auth_user_id', managerUid)).error
    : (await admin.from('profiles').insert(profRow)).error;
  if (prerr) {
    await admin.from('tenants').delete().eq('id', tenant.id).catch(() => {});
    if (weCreatedUser) await admin.auth.admin.deleteUser(managerUid).catch(() => {});
    return json({ error: prerr.message }, 500);
  }

  return json({
    tenant_id: tenant.id,
    name: tenant.name,
    manager_email,
    ends_at: tenant.subscription_ends_at,
  });
}
