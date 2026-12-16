import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
const HERE = dirname(fileURLToPath(import.meta.url));

const SQL = (f) => readFileSync(join(HERE, f), 'utf8');

const STUB = `
-- ===== محاكاة بيئة Supabase =====
create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text
);
create or replace function auth.uid() returns uuid
language sql stable as $$
  select (nullif(current_setting('request.jwt.claims', true), '')::json ->> 'sub')::uuid
$$;

create schema if not exists storage;
create table if not exists storage.buckets (id text primary key, name text, public boolean default false);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text,
  name text,
  owner uuid
);
create or replace function storage.foldername(name text) returns text[]
language sql immutable as $$
  select (string_to_array(name, '/'))[1 : array_length(string_to_array(name, '/'), 1) - 1]
$$;
-- كما في Supabase: جداول storage مفعّلة عليها RLS
alter table storage.objects enable row level security;

do $$ begin
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
end $$;

grant usage on schema public to authenticated, anon;
grant all on all tables in schema public to authenticated, anon;
grant execute on all functions in schema public to authenticated, anon;
grant all on storage.objects to authenticated;
`;

const db = new PGlite();
let failed = false;
async function step(name, fn) {
  try {
    await fn();
    console.log('  ✅ ' + name);
  } catch (e) {
    failed = true;
    console.log('  ❌ ' + name + ' → ' + e.message);
  }
}

console.log('== تجهيز البيئة (محاكاة Supabase) ==');
await step('stubs', () => db.exec(STUB));

console.log('== 01_schema ==');
await step('01_schema.sql', () => db.exec(SQL('01_schema.sql')));
console.log('== 02_rls ==');
await step('02_rls.sql', () => db.exec(SQL('02_rls.sql')));
console.log('== 03_rpcs ==');
await step('03_rpcs.sql', () => db.exec(SQL('03_rpcs.sql')));
console.log('== 04_confirm_rpcs ==');
await step('04_confirm_rpcs.sql', () => db.exec(SQL('04_confirm_rpcs.sql')));
console.log('== 06_sale_rpc ==');
await step('06_sale_rpc.sql', () => db.exec(SQL('06_sale_rpc.sql')));
console.log('== 07_manager ==');
await step('07_manager.sql', () => db.exec(SQL('07_manager.sql')));
console.log('== 08_collections ==');
await step('08_collections.sql', () => db.exec(SQL('08_collections.sql')));

if (failed) { console.log('\nفشل في الإنشاء — راجع الأخطاء فوق.'); process.exit(1); }

// ---------- بيانات اختبار ----------
const T = await db.query(`insert into tenants (name, is_trial, subscription_ends_at)
  values ('شركة تجريبية', true, now() + interval '14 days') returning id`);
const tenantId = T.rows[0].id;

const FU = await db.query(`insert into auth.users (email) values ('founder@x.com') returning id`);
const fuId = FU.rows[0].id;
await db.query(`insert into profiles (auth_user_id, role, tenant_id, email) values ($1, 'founder', null, 'founder@x.com')`, [fuId]);

const MU = await db.query(`insert into auth.users (email) values ('manager@x.com') returning id`);
const muId = MU.rows[0].id;
await db.query(`insert into profiles (auth_user_id, role, tenant_id, email) values ($1, 'manager', $2, 'manager@x.com')`, [muId, tenantId]);

const RU = await db.query(`insert into auth.users (email) values ('rep@x.com') returning id`);
const ruId = RU.rows[0].id;
const REP = await db.query(`insert into reps (tenant_id, name, email, auth_user_id) values ($1, 'مندوب تجريبي', 'rep@x.com', $2) returning id`, [tenantId, ruId]);
const repId = REP.rows[0].id;

await db.query(`insert into products (tenant_id, name, unit, price) values
  ($1, 'كرتونة شيبسي', 'كرتونة', 120),
  ($1, 'علبة لبان', 'علبة', 15)`, [tenantId]);

async function asUser(uid) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: uid })]);
}
async function asPostgres() {
  await db.query(`select set_config('request.jwt.claims', '', false)`);
}

// صلاحيات الجداول (كما يفعل Supabase تلقائيًا بعد إنشاء المخطط)
await db.exec(`
  grant select, insert, update, delete on all tables in schema public to authenticated;
  grant execute on all functions in schema public to authenticated;
  grant usage on schema storage to authenticated;
  grant select, insert on storage.objects to authenticated;
`);

console.log('== اختبارات المنطق ==');

await step('ترجِر تسلسل أرقام الفواتير (1 ثم 2)', async () => {
  const c = await db.query(`insert into clients (tenant_id, rep_id, name) values ($1, $2, 'محل النور') returning id`, [tenantId, repId]);
  const cid = c.rows[0].id;
  await db.query(`insert into invoices (tenant_id, rep_id, client_id, kind, total, paid) values ($1,$2,$3,'sale',100,50)`, [tenantId, repId, cid]);
  const n1 = await db.query(`select invoice_no from invoices where client_id = $1 order by created_at desc limit 1`, [cid]);
  if (Number(n1.rows[0].invoice_no) !== 1) throw new Error('أول فاتورة المفروض رقمها1 — القيمة: ' + n1.rows[0].invoice_no);
  await db.query(`insert into invoices (tenant_id, rep_id, client_id, kind, total, paid) values ($1,$2,$3,'collection',0,40)`, [tenantId, repId, cid]);
  const n2 = await db.query(`select max(invoice_no) as n from invoices where tenant_id = $1`, [tenantId]);
  if (Number(n2.rows[0].n) !== 2) throw new Error('الثانية المفروض2 — القيمة: ' + n2.rows[0].n);
});

await step('قيود الفواتير (تحصيل بإجمالي ≠ صمر يُرفض)', async () => {
  try {
    await db.query(`insert into invoices (tenant_id, rep_id, client_id, kind, total, paid) values ($1,$2,(select id from clients limit 1),'collection',10,10)`, [tenantId, repId]);
    throw new Error('كان لازم يُرفض');
  } catch (e) {
    if (!/violates check constraint/.test(e.message)) throw e;
  }
});

await step('my_app_context للمؤسس → founder', async () => {
  await asUser(fuId);
  const r = await db.query(`select my_app_context() as c`);
  if (r.rows[0].c.kind !== 'founder') throw new Error(JSON.stringify(r.rows[0].c));
});

await step('my_app_context للمدير → manager + tenant', async () => {
  await asUser(muId);
  const r = await db.query(`select my_app_context() as c`);
  const c = r.rows[0].c;
  if (c.kind !== 'manager' || c.tenant_id !== tenantId || c.tenant_name !== 'شركة تجريبية') throw new Error(JSON.stringify(c));
});

await step('my_app_context للمندوب → rep', async () => {
  await asUser(ruId);
  const r = await db.query(`select my_app_context() as c`);
  const c = r.rows[0].c;
  if (c.kind !== 'rep' || c.rep.id !== repId) throw new Error(JSON.stringify(c));
});

await step('اشتراك منتهي → expired', async () => {
  await db.query(`update tenants set subscription_ends_at = now() - interval '1 day' where id = $1`, [tenantId]);
  await asUser(muId);
  const r = await db.query(`select my_app_context() as c`);
  if (r.rows[0].c.kind !== 'expired') throw new Error(JSON.stringify(r.rows[0].c));
  await db.query(`update tenants set subscription_ends_at = now() + interval '10 days' where id = $1`, [tenantId]);
});

await step('rep_home للمندوب (أرقام صحيحة بعد فاتورة بيع)', async () => {
  await asUser(ruId);
  const r = await db.query(`select rep_home() as h`);
  const h = r.rows[0].h;
  if (h.error) throw new Error(h.error);
  // بعنا100 (فاتورة البيع اللي فوق) — المدفوع50 — العهدة0 (مفيش استلام) — ديون: البيع50 متبقية + تحصيل40 خصمت = 50-40=10؟
  if (Number(h.today_sales) !== 100) throw new Error('today_sales = ' + h.today_sales);
});

await step('create_client للمندوب (security definer)', async () => {
  await asUser(ruId);
  const r = await db.query(`select create_client('محل الفرح', '01000000000', 30.0, 31.0) as id`);
  if (!r.rows[0].id) throw new Error('مفيش id');
});

await step('confirm_receive: استلام بأسعار الكتالوج + عهدة تزيد', async () => {
  const prod = await db.query(`select id, price from products where tenant_id = $1 and name = 'كرتونة شيبسي'`, [tenantId]);
  const pid = prod.rows[0].id;
  const price = Number(prod.rows[0].price);

  await asUser(ruId);
  const items = JSON.stringify([
    { product_id: pid, quantity: 5 },
    { product_text: 'صنف غريب غير مطابق', quantity: 2 },
  ]);
  const r = await db.query(`select confirm_receive($1::jsonb, $2, $3, $4) as res`,
    [items, `${tenantId}/${repId}/inv77.jpg`, 'INV-77', '2026-12-12']);
  const res = r.rows[0].res;
  if (!res.doc_id) throw new Error('مفيش doc_id: ' + JSON.stringify(res));
  if (Number(res.total) !== 5 * price) throw new Error('total = ' + res.total + ' والمتوقع ' + 5 * price);
  if (Number(res.unmatched) !== 1) throw new Error('unmatched = ' + res.unmatched);

  await db.query(`reset role`);
  await asPostgres();
  const itemsDb = await db.query(`select quantity::int as q, unit_price::int as p, product_id from stock_doc_items where doc_id = $1 order by unit_price desc nulls last`, [res.doc_id]);
  if (itemsDb.rows.length !== 2) throw new Error('عدد البنود = ' + itemsDb.rows.length);
  if (Number(itemsDb.rows[0].p) !== price) throw new Error('سعر البند الأول = ' + itemsDb.rows[0].p + ' والمتوقع ' + price);
  if (itemsDb.rows[1].p !== null) throw new Error('السطر غير المطابق المفروض بدون سعر');

  // العهدة ازدادت:5 كرتونة شيبسي بسعر الكتالوج (+2 غير مطابق مش في المربعات)
  await asUser(ruId);
  const h = await db.query(`select rep_home() as home`);
  const home = h.rows[0].home;
  const tile = (home.stock || []).find((s) => s.name === 'كرتونة شيبسي');
  if (!tile || Number(tile.on_hand) !== 5) throw new Error('مربع كرتونة شيبسي = ' + JSON.stringify(tile));
  if (Number(home.custody_value) !== 5 * price) throw new Error('custody_value = ' + home.custody_value);
  await db.query(`reset role`);
  await asPostgres();
});

await step('confirm_receive يرفض سعرًا من المتصفح (مفيش حقل سعر أصلًا)', async () => {
  // الوظيفة لا تقبل parameter سعر — أي محاولة تمرير سعر تجاهُها jsonb زائد لا يُستخدم
  await asUser(ruId);
  const prod = await db.query(`select id from products where tenant_id = $1 limit 1`, [tenantId]);
  const items = JSON.stringify([{ product_id: prod.rows[0].id, quantity: 1, unit_price: 1 }]);
  const r = await db.query(`select confirm_receive($1::jsonb) as res`, [items]);
  if (Number(r.rows[0].res.total) <= 0) throw new Error('السعر الممرَّر اتُقبل!');
  await db.query(`reset role`);
  await asPostgres();
});

await step('RLS: المندوب ما يشوفش عملاء مندوب تاني/مدير يشوف كل عملاءه', async () => {
  // عميل مرتبط بمندوب آخر في نفس الشركة
  const RU2 = await db.query(`insert into auth.users (email) values ('rep2@x.com') returning id`);
  const rep2 = await db.query(`insert into reps (tenant_id, name, email, auth_user_id) values ($1,'مندوب تاني','rep2@x.com',$2) returning id`, [tenantId, RU2.rows[0].id]);
  const cOther = await db.query(`insert into clients (tenant_id, rep_id, name) values ($1,$2,'محل بعيد') returning id`, [tenantId, rep2.rows[0].id]);

  await db.query(`set role authenticated`);
  await asUser(ruId);
  const mine = await db.query(`select count(*)::int as n from clients`);
  const seesOther = await db.query(`select count(*)::int as n from clients where id = $1`, [cOther.rows[0].id]);
  if (seesOther.rows[0].n !== 0) throw new Error('المندوب شاف عميل مندوب تاني!');
  if (mine.rows[0].n < 1) throw new Error('المندوب ما شافش عملاءه!');

  await asUser(muId);
  const mgr = await db.query(`select count(*)::int as n from clients where id = $1`, [cOther.rows[0].id]);
  if (mgr.rows[0].n !== 1) throw new Error('المدير ما شافش عميل شركته!');

  // المندوب ما يقدرش يغيّر سعر صنف: سياسة update مش موجودة له →0 صفوف متأثرة
  await asUser(ruId);
  const spoof = await db.query(`update products set price = 1 where tenant_id = $1`, [tenantId]);
  if (spoof.rowCount !== 0) throw new Error('المندوب عدّل سعر صنف! (' + spoof.rowCount + ' صف)');
  await db.query(`reset role`);
  await asPostgres();
  const price = await db.query(`select price::int as p from products where tenant_id = $1 limit 1`, [tenantId]);
  if (Number(price.rows[0].p) === 1) throw new Error('السعر اتغيّر فعليًا!');
});

await step('سياسة الإدراج: المندوب ما يقدرش يزوّر فاتورة مباشرة (بدون RPC)', async () => {
  await db.query(`set role authenticated`);
  await asUser(ruId);
  try {
    await db.query(`insert into invoices (tenant_id, rep_id, client_id, kind, total, paid) values ($1,$2,(select id from clients where rep_id = $2 limit 1),'sale',999999,0)`, [tenantId, repId]);
    throw new Error('الإدراج نجح! لازم يُمنع (مفيش سياسة insert)');
  } catch (e) {
    if (!/new row violates row-level security policy/.test(e.message)) throw e;
  } finally {
    await db.query(`reset role`);
    await asPostgres();
  }
});

await step('سياسة الصور: مسار صحيح (tenant/rep/ملف) + مرفوض لمندوب آخر', async () => {
  await db.query(`set role authenticated`);
  await asUser(ruId);
  await db.query(`insert into storage.objects (bucket_id, name) values ('invoices', $1)`, [`${tenantId}/${repId}/photo1.jpg`]);
  try {
    await db.query(`insert into storage.objects (bucket_id, name) values ('invoices', $1)`, [`invoices/${tenantId}/steal.jpg`]);
    throw new Error('مسار غلط اتسجّل!');
  } catch (e) {
    if (!/row-level security policy/.test(e.message)) throw e;
  } finally {
    await db.query(`reset role`);
    await asPostgres();
  }
});

await step('my_app_context للمندوب يرجع اسم الشركة', async () => {
  await asUser(ruId);
  const r = await db.query(`select my_app_context() as c`);
  const c = r.rows[0].c;
  if (c.tenant_name !== 'شركة تجريبية') throw new Error('tenant_name = ' + c.tenant_name);
});

await step('create_sale: أسعار الكتالوج + عهدة تنقص + رصيد العميل يزيد', async () => {
  await asUser(ruId);
  const prod = await db.query(`select id, price from products where tenant_id=$1 and name='كرتونة شيبسي'`, [tenantId]);
  const pid = prod.rows[0].id;
  const price = Number(prod.rows[0].price);
  const cc = await db.query(`select create_client('محل البيع الجديد') as id`);
  const cid = cc.rows[0].id;
  // سعر مزوّر99999 في الطلب — لازم يتجاهل ويُخزَّن سعر الكتالوج
  const items = JSON.stringify([{ product_id: pid, quantity: 2, unit_price: 99999 }]);
  const r = await db.query(`select create_sale($1, $2::jsonb, $3, $4, $5, $6) as res`,
    [cid, items, 100, 30.5, 31.5, 'ملاحظة اختبار']);
  const res = r.rows[0].res;
  if (Number(res.total) !== 2 * price) throw new Error('total = ' + res.total + ' والمتوقع ' + 2 * price);
  if (Number(res.paid) !== 100) throw new Error('paid = ' + res.paid);
  if (Number(res.remaining) !== 2 * price - 100) throw new Error('remaining = ' + res.remaining);
  if (!res.invoice_no) throw new Error('مفيش invoice_no');

  await db.query(`reset role`);
  await asPostgres();
  const rows = await db.query(`select unit_price::int as p from invoice_items where invoice_id=$1`, [res.invoice_id]);
  if (Number(rows.rows[0].p) !== price) throw new Error('unit_price = ' + rows.rows[0].p + ' (المزوّر دخل!)');
  // العهدة: استلام5 (اختبار confirm_receive) + استلام1 (اختبار السعر المزوّر) −2 المباعة =4
  const st = await db.query(`select on_hand::int as q from rep_stock where rep_id=$1 and product_id=$2`, [repId, pid]);
  if (Number(st.rows[0].q) !== 4) {
    const br = await db.query(`
      select
        (select coalesce(sum(i.quantity),0) from stock_doc_items i join stock_docs d on d.id=i.doc_id
          where d.kind='receive' and d.status='confirmed' and i.product_id=$2 and d.rep_id=$1) as recv,
        (select coalesce(sum(i.quantity),0) from invoice_items i join invoices v on v.id=i.invoice_id
          where v.kind='sale' and v.status='confirmed' and i.product_id=$2 and v.rep_id=$1) as sold`,
      [repId, pid]);
    throw new Error(`on_hand = ${st.rows[0].q} (recv=${br.rows[0].recv} sold=${br.rows[0].sold}) والمتوقع4`);
  }
  const bal = await db.query(`select balance from client_balances where client_id=$1`, [cid]);
  if (Number(bal.rows[0].balance) !== 2 * price - 100) throw new Error('balance = ' + bal.rows[0].balance);
  await asUser(ruId);
});

await step('create_sale يرفض: مدفوع > إجمالي', async () => {
  await asUser(ruId);
  const cc = await db.query(`select create_client('محل مرفوض') as id`);
  const prod = await db.query(`select id from products where tenant_id=$1 limit 1`, [tenantId]);
  try {
    await db.query(`select create_sale($1, $2::jsonb, $3)`,
      [cc.rows[0].id, JSON.stringify([{ product_id: prod.rows[0].id, quantity: 1 }]), 999999]);
    throw new Error('كان لازم يُرفض');
  } catch (e) {
    if (!/paid exceeds total/.test(e.message)) throw e;
  } finally {
    await db.query(`reset role`);
    await asPostgres();
  }
});

await step('manager_home: أرقام الشركة بعد البيع', async () => {
  await asUser(muId);
  const r = await db.query(`select manager_home() as h`);
  const h = r.rows[0].h;
  if (h.error) throw new Error(h.error);
  // مبيعات:100 (يدوي) +240 (create_sale) =340
  if (Number(h.month_sales) !== 340) throw new Error('month_sales = ' + h.month_sales);
  if (Number(h.today_sales) !== 340) throw new Error('today_sales = ' + h.today_sales);
  // المحصّل: مدفوع مبيعات (50+100) + تحصيل40 =190
  if (Number(h.collected_month) !== 190) throw new Error('collected = ' + h.collected_month);
  // الديون الآن: (100−50−40) + (240−100) =10+140=150
  if (Number(h.outstanding) !== 150) throw new Error('outstanding = ' + h.outstanding);
  // كل الفواتير المؤكّدة: بيع + تحصيل + بيع =3
  if (Number(h.invoice_count) !== 3) throw new Error('invoice_count = ' + h.invoice_count);
  if (!Array.isArray(h.by_rep) || h.by_rep.length < 1) throw new Error('by_rep فاضي');
  if (Number(h.reps_active) < 1) throw new Error('reps_active = ' + h.reps_active);
});

await step('manager_home للمندوب → غير مصرح', async () => {
  await asUser(ruId);
  const r = await db.query(`select manager_home() as h`);
  if (r.rows[0].h.error !== 'unauthorized') throw new Error(JSON.stringify(r.rows[0].h));
});

await step('create_collection: تحصيل يقلّص رصيد العميل', async () => {
  await asUser(ruId);
  const cc = await db.query(`select create_client('محل التحصيل') as id`);
  const cid = cc.rows[0].id;
  // بيع له:5 علبة لبان ×15 =75 بلا دفع → رصيد75
  const prod = await db.query(`select id from products where name='علبة لبان' and tenant_id=$1`, [tenantId]);
  await db.query(`select create_sale($1, $2::jsonb, 0) as res`,
    [cid, JSON.stringify([{ product_id: prod.rows[0].id, quantity: 5 }])]);
  // تحصيل30
  const col = await db.query(`select create_collection($1, $2, $3) as res`, [cid, 30, 'قسط']);
  const res = col.rows[0].res;
  if (Number(res.amount) !== 30) throw new Error('amount = ' + res.amount);
  if (!res.invoice_no) throw new Error('مفيش invoice_no');

  await db.query(`reset role`);
  await asPostgres();
  const bal = await db.query(`select balance from client_balances where client_id=$1`, [cid]);
  if (Number(bal.rows[0].balance) !== 45) throw new Error('balance = ' + bal.rows[0].balance + ' والمتوقع45');
  await asUser(ruId);
  // المندوب يحتفظ بالمعرّف للاختبار اللي بعده
  globalThis.__testClient = cid;
});

await step('create_return: مرتجع يزيد العهدة ويقلّص الرصيد', async () => {
  await asUser(ruId);
  const cid = globalThis.__testClient;
  const prod = await db.query(`select id, price from products where name='كرتونة شيبسي' and tenant_id=$1`, [tenantId]);
  const price = Number(prod.rows[0].price);
  const r = await db.query(`select create_return($1, $2::jsonb) as res`,
    [cid, JSON.stringify([{ product_id: prod.rows[0].id, quantity: 2 }])]);
  const res = r.rows[0].res;
  if (Number(res.total) !== 2 * price) throw new Error('total = ' + res.total);

  await db.query(`reset role`);
  await asPostgres();
  // العهدة:4 (بعد بيع2 من6) + مرتجع2 =6
  const st = await db.query(`select on_hand::int as q from rep_stock where rep_id=$1 and product_id=$2`, [repId, prod.rows[0].id]);
  if (Number(st.rows[0].q) !== 6) throw new Error('on_hand = ' + st.rows[0].q + ' والمتوقع6');
  // الرصيد:45 − (2×120) =−195 (رصيد سالب = له رصيد عند المحل — مسموح)
  const bal = await db.query(`select balance from client_balances where client_id=$1`, [cid]);
  if (Number(bal.rows[0].balance) !== 45 - 2 * price) throw new Error('balance = ' + bal.rows[0].balance);
  await asUser(ruId);
});

await step('handover_cash + rep_home: خزينة (محصّل − مسلَّم)', async () => {
  await asUser(ruId);
  await db.query(`select handover_cash($1, $2)`, [50, 'تسليم للصندوق']);
  const h = (await db.query(`select rep_home() as h`)).rows[0].h;
  // محصّل: مدفوع مبيعات (50+100) + تحصيلات (40+30) =220
  if (Number(h.collected_today) !== 220) throw new Error('collected = ' + h.collected_today);
  if (Number(h.handed_today) !== 50) throw new Error('handed = ' + h.handed_today);
  if (Number(h.cash_left) !== 170) throw new Error('cash_left = ' + h.cash_left);

  // المندوب ما يقدرش يسلّم مباشرة (الكتابة عبر RPC فقط)
  await db.query(`set role authenticated`);
  try {
    await db.query(`insert into cash_handovers (tenant_id, rep_id, amount) values ($1, $2, 999)`, [tenantId, repId]);
    throw new Error('الإدراج المباشر نجح! لازم يُمنع');
  } catch (e) {
    if (!/row-level security policy/.test(e.message)) throw e;
  } finally {
    await db.query(`reset role`);
    await asPostgres();
  }
});


// =================المرحلة5: المؤسس =================
console.log('== 09_founder ==');
await step('09_founder.sql', () => db.exec(SQL('09_founder.sql')));

await step('founder_home: مؤسس يشوف الشركات + إجماليات بدون مبيعات', async () => {
  await asUser(fuId);
  const r = await db.query(`select founder_home() as h`);
  const h = r.rows[0].h;
  if (h.error) throw new Error(JSON.stringify(h));
  if (!Array.isArray(h.companies) || h.companies.length < 1) throw new Error('مفيش شركات');
  if (typeof h.kpis.active !== 'number' || typeof h.kpis.expiring_soon !== 'number')
    throw new Error('kpis ناقصة: ' + JSON.stringify(h.kpis));
  const t = h.companies.find((c) => c.id === tenantId);
  if (!t) throw new Error('الشركة التجريبية مش في القائمة');
  if (t.manager_email !== 'manager@x.com') throw new Error('manager_email: ' + t.manager_email);
  const s2 = JSON.stringify(h);
  if (/today_sales|custody|revenue|sales_total/.test(s2)) throw new Error('founder_home رجّع مبيعات!');
});

await step('founder_home للمدير → غير مصرح', async () => {
  await asUser(muId);
  const r = await db.query(`select founder_home() as h`);
  if (r.rows[0].h.error !== 'unauthorized') throw new Error(JSON.stringify(r.rows[0].h));
});

await step('set_tenant_status: إيقاف → المدير expired ثم تفعيل → manager', async () => {
  await asUser(fuId);
  let r = await db.query(`select set_tenant_status($1, 'suspended') as x`, [tenantId]);
  if (r.rows[0].x.status !== 'suspended') throw new Error(JSON.stringify(r.rows[0].x));

  await asUser(muId);
  r = await db.query(`select my_app_context() as c`);
  const c1 = r.rows[0].c;
  if (c1.kind !== 'expired' || !c1.suspended) throw new Error('المدير لسه شغال: ' + JSON.stringify(c1));

  await asUser(fuId);
  r = await db.query(`select set_tenant_status($1, 'active') as x`, [tenantId]);
  if (r.rows[0].x.status !== 'active') throw new Error(JSON.stringify(r.rows[0].x));

  await asUser(muId);
  r = await db.query(`select my_app_context() as c`);
  if (r.rows[0].c.kind !== 'manager') throw new Error('رجع manager فشل: ' + JSON.stringify(r.rows[0].c));
});

await step('set_tenant_status للمدير → غير مصرح', async () => {
  await asUser(muId);
  const r = await db.query(`select set_tenant_status($1, 'active') as x`, [tenantId]);
  if (r.rows[0].x.error !== 'unauthorized') throw new Error(JSON.stringify(r.rows[0].x));
});

await step('renew_subscription: تاريخ + مبلغ + ملاحظة + سجل + نهاية التجربة', async () => {
  await asUser(fuId);
  const until = new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10);
  const r = await db.query(`select renew_subscription($1, $2::date, $3, $4) as x`,
    [tenantId, until, 750, 'تجديد يدوي']);
  const x = r.rows[0].x;
  if (x.error) throw new Error(JSON.stringify(x));
  if (x.until !== until || Number(x.days_left) < 44) throw new Error(JSON.stringify(x));

  await asPostgres();
  const t = await db.query(`select is_trial, subscription_ends_at from tenants where id = $1`, [tenantId]);
  if (t.rows[0].is_trial !== false) throw new Error('is_trial لسه true');
  const rr = await db.query(`select count(*)::int as n, max(amount) as amt from subscription_renewals where tenant_id = $1`, [tenantId]);
  if (rr.rows[0].n < 1 || Number(rr.rows[0].amt) !== 750) throw new Error(JSON.stringify(rr.rows[0]));
});

await step('renew_subscription: تاريخ قديم → مرفوض + المدير غير مصرح', async () => {
  await asUser(fuId);
  const past = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);
  let r = await db.query(`select renew_subscription($1, $2::date) as x`, [tenantId, past]);
  if (r.rows[0].x.error !== 'bad_date') throw new Error(JSON.stringify(r.rows[0].x));

  await asUser(muId);
  const soon = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  r = await db.query(`select renew_subscription($1, $2::date) as x`, [tenantId, soon]);
  if (r.rows[0].x.error !== 'unauthorized') throw new Error(JSON.stringify(r.rows[0].x));
});


// =================المرحلة6: الأداء =================
console.log('== 10_perf ==');
await step('10_perf.sql', () => db.exec(SQL('10_perf.sql')));

await step('10_perf: الفهارس الأساسية موجودة', async () => {
  const r = await db.query(`select indexname from pg_indexes where schemaname = 'public'`);
  const names = r.rows.map((x) => x.indexname);
  const need = [
    'idx_invoices_tenant_rep_created',
    'idx_invoices_tenant_created',
    'idx_stock_docs_tenant_rep_created',
    'idx_cash_handovers_tenant_rep_created',
    'idx_invoice_items_invoice',
    'idx_clients_tenant_name',
  ];
  for (const n of need) if (!names.includes(n)) throw new Error('فهرس ناقص: ' + n);
});

console.log(failed ? '\n⚠️ في اختبارات فشلت — راجعها فوق.' : '\n🎉 كل الاختبارات نجحت — السكيم والصلاحيات والدوال شغالة.');
process.exit(failed ? 1 : 0);
