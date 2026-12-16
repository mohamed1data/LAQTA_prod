-- ============================================================
-- لقطة (Laqta) —07_manager.sql
-- نظرة عامة لحساب الشركة: manager_home()
-- مبيعات اليوم/الشهر · محصّل · متبقّي (ديون) · عدد الفواتير
-- · مبيعات كل مندوب (سيملة) · عدد المناديب والأصناف النشطين
-- شغّل بعد06_sale_rpc.sql — ثم: notify pgrst, 'reload schema';
-- ============================================================

create or replace function manager_home(p_timezone text default 'Africa/Cairo')
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid        uuid := auth.uid();
  v_tenant     uuid;
  v_day        timestamptz;
  v_month      timestamptz;
  v_today_sales numeric(14,2) := 0;
  v_today_paid  numeric(14,2) := 0;
  v_month_sales numeric(14,2) := 0;
  v_collected   numeric(14,2) := 0;
  v_outstanding numeric(14,2) := 0;
  v_month_count int := 0;
  v_by_rep      jsonb := '[]'::jsonb;
  v_reps        int := 0;
  v_products    int := 0;
begin
  -- المدير فقط (للمؤسس لوحة منفصلة في المرحلة5)
  select tenant_id into v_tenant
    from profiles
   where auth_user_id = v_uid and role = 'manager';
  if v_tenant is null then
    return jsonb_build_object('error', 'unauthorized');
  end if;

  v_day   := date_trunc('day',   now() at time zone p_timezone) at time zone p_timezone;
  v_month := date_trunc('month', now() at time zone p_timezone) at time zone p_timezone;

  -- مبيعات اليوم/الشهر (فقط فواتير البيع المؤكّدة)
  select
    coalesce(sum(total) filter (where created_at >= v_day),   0),
    coalesce(sum(paid)  filter (where created_at >= v_day),   0),
    coalesce(sum(total) filter (where created_at >= v_month), 0)
    into v_today_sales, v_today_paid, v_month_sales
    from invoices
   where tenant_id = v_tenant and kind = 'sale' and status = 'confirmed';

  -- كل الفواتير الشهر + المحصّل (مدفوع المبيعات + التحصيلات)
  select
    count(*) filter (where created_at >= v_month),
    coalesce(sum(paid) filter (where created_at >= v_month and kind in ('sale', 'collection')), 0)
    into v_month_count, v_collected
    from invoices
   where tenant_id = v_tenant and status = 'confirmed';

  -- إجمالي ديون العملاء الآن
  select coalesce(sum(balance), 0)
    into v_outstanding
    from client_balances
   where tenant_id = v_tenant;

  -- مبيعات الشهر حسب المندوب (سيملة — الأعلى أولًا)
  select coalesce(
           jsonb_agg(
             jsonb_build_object('name', r.name, 'sales', s.sales, 'paid', s.paid)
             order by s.sales desc
           ),
           '[]'::jsonb
         )
    into v_by_rep
    from (
      select rep_id, sum(total) as sales, sum(paid) as paid
        from invoices
       where tenant_id = v_tenant and kind = 'sale' and status = 'confirmed'
         and created_at >= v_month
       group by rep_id
    ) s
    join reps r on r.id = s.rep_id;

  select count(*) into v_reps
    from reps where tenant_id = v_tenant and active;
  select count(*) into v_products
    from products where tenant_id = v_tenant and active;

  return jsonb_build_object(
    'today_sales',     v_today_sales,
    'today_paid',      v_today_paid,
    'month_sales',     v_month_sales,
    'collected_month', v_collected,
    'outstanding',     v_outstanding,
    'invoice_count',   v_month_count,
    'by_rep',          v_by_rep,
    'reps_active',     v_reps,
    'products_active', v_products
  );
end; $$;

grant execute on function manager_home(text) to authenticated;

notify pgrst, 'reload schema';
