-- ============================================================
-- لقطة (Laqta) — 05_demo_seed.sql — بيانات تجربة
-- يبني: شركة تجريبية + مندوب + أصناف (آمن للتكرار).
--
-- قبل تشغيله:
--   1) من Supabase → Authentication → Users → Add user:
--      الإيميل: rep@test.com   (وأي كلمة سر)   ✅ Auto Confirm User
--   2) شغّل هذا الملف في SQL Editor.
--   3) سجّل دخول على التطبيق بـ rep@test.com → «📦 استلام بضاعة».
-- ============================================================

-- 1) الشركة (لو مش موجودة) — تجربة14 يوم
insert into tenants (name, is_trial, subscription_ends_at)
select 'شركة النور للتوزيع', true, now() + interval '14 days'
where not exists (select 1 from tenants where name = 'شركة النور للتوزيع');

-- 2) المندوب (لو حساب Auth جاهز ومش مرتبط لمندوب تاني)
insert into reps (tenant_id, name, email, auth_user_id)
select t.id, 'مندوب تجريبي', 'rep@test.com', u.id
from tenants t
join auth.users u on lower(u.email) = 'rep@test.com'
where t.name = 'شركة النور للتوزيع'
  and not exists (select 1 from reps where email = 'rep@test.com');

-- 3) أصناف الكتالوج (لو الشركة فاضية من أصناف)
insert into products (tenant_id, name, unit, price)
select t.id, v.name, v.unit, v.price
from tenants t
cross join (values
  ('كرتونة شيبسي',   'كرتونة', 120),
  ('علبة لبان',      'علبة',    15),
  ('كرتونة كراتيه',  'كرتونة',  90),
  ('كرتونة مشروب',   'كرتونة',  96)
) as v(name, unit, price)
where t.name = 'شركة النور للتوزيع'
  and not exists (select 1 from products where tenant_id = t.id);

-- 4) تأكيد النتيجة (لازم:1 شركة · 1 مندوب · 4 أصناف)
select
  (select count(*) from tenants  where name = 'شركة النور للتوزيع') as tenants,
  (select count(*) from reps     where email = 'rep@test.com')       as reps,
  (select count(*) from products)                                    as products;
