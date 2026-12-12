-- ============================================================
-- لقطة (Laqta) — 03_rpcs.sql
-- دوال جاهزة: سياق الدخول + نظرة المندوب + إنشاء عميل.
-- شغّل بعد 02_rls.sql — ثم:
--   notify pgrst, 'reload schema';
-- ============================================================

-- ------------------------------------------------------------
-- سياق الدخول: طلب واحد يعرف كل الدور والاشتراك
-- ------------------------------------------------------------
create or replace function my_app_context()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_profile profiles%rowtype;
  v_rep     reps%rowtype;
  v_tenant  tenants%rowtype;
begin
  if v_uid is null then
    return jsonb_build_object('kind', 'anon');
  end if;

  select * into v_profile from profiles where auth_user_id = v_uid;
  if found then
    if v_profile.role = 'founder' then
      return jsonb_build_object('kind', 'founder', 'role', 'founder', 'full_name', v_profile.full_name);
    end if;
    -- مدير شركة
    select * into v_tenant from tenants where id = v_profile.tenant_id;
    if v_tenant.id is null
       or v_tenant.status <> 'active'
       or (v_tenant.subscription_ends_at is not null and v_tenant.subscription_ends_at < now()) then
      return jsonb_build_object(
        'kind', 'expired',
        'tenant_name', coalesce(v_tenant.name, ''),
        'ends_at', v_tenant.subscription_ends_at,
        'suspended', coalesce(v_tenant.status, '') = 'suspended'
      );
    end if;
    return jsonb_build_object(
      'kind', 'manager',
      'role', v_profile.role,
      'tenant_id', v_tenant.id,
      'tenant_name', v_tenant.name,
      'full_name', v_profile.full_name,
      'subscription_ends_at', v_tenant.subscription_ends_at,
      'is_trial', v_tenant.is_trial,
      'days_left', case
        when v_tenant.subscription_ends_at is null then null
        else greatest(0, floor(extract(epoch from (v_tenant.subscription_ends_at - now())) / 86400))::int
      end
    );
  end if;

  select * into v_rep from reps where auth_user_id = v_uid;
  if found then
    if not v_rep.active then
      return jsonb_build_object('kind', 'suspended_rep', 'name', v_rep.name);
    end if;
    select * into v_tenant from tenants where id = v_rep.tenant_id;
    if v_tenant.id is null
       or v_tenant.status <> 'active'
       or (v_tenant.subscription_ends_at is not null and v_tenant.subscription_ends_at < now()) then
      return jsonb_build_object(
        'kind', 'expired',
        'tenant_name', coalesce(v_tenant.name, ''),
        'ends_at', case when v_tenant.id is null then null else v_tenant.subscription_ends_at end,
        'suspended', coalesce(v_tenant.status, '') = 'suspended'
      );
    end if;
    return jsonb_build_object(
      'kind', 'rep',
      'rep', jsonb_build_object('id', v_rep.id, 'name', v_rep.name, 'tenant_id', v_rep.tenant_id)
    );
  end if;

  return jsonb_build_object('kind', 'none');
end; $$;

-- ------------------------------------------------------------
-- نظرة المندوب: طلب واحد = (بعنا النهارده + بضاعتي + عليه عملائي + المربعات)
-- ------------------------------------------------------------
create or replace function rep_home(p_timezone text default 'Africa/Cairo')
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_rep        uuid := current_rep_id();
  v_today_start timestamptz;
  v_sales      numeric(14,2) := 0;
  v_paid       numeric(14,2) := 0;
  v_custody    numeric(14,2) := 0;
  v_debt       numeric(14,2) := 0;
  v_stock      jsonb := '[]'::jsonb;
begin
  if v_rep is null then
    return jsonb_build_object('error', 'no_rep');
  end if;

  v_today_start := date_trunc('day', now() at time zone p_timezone) at time zone p_timezone;

  select coalesce(sum(total), 0), coalesce(sum(paid), 0)
    into v_sales, v_paid
    from invoices
   where rep_id = v_rep
     and status = 'confirmed'
     and kind = 'sale'
     and created_at >= v_today_start;

  -- قيمة العهدة بسعر الكتالوج الحالي
  select coalesce(sum(s.on_hand * p.price), 0)
    into v_custody
    from (select product_id, sum(on_hand) as on_hand
            from rep_stock
           where rep_id = v_rep and on_hand <> 0
           group by 1) s
    join products p on p.id = s.product_id;

  -- إجمالي ديون عملائه (عملاؤه المرجعيون فقط)
  select coalesce(sum(cb.balance), 0)
    into v_debt
    from client_balances cb
    join clients c on c.id = cb.client_id
   where c.rep_id = v_rep and cb.balance > 0;

  -- مربعات البضاعة
  select coalesce(jsonb_agg(
           jsonb_build_object('product_id', product_id, 'name', name, 'unit', unit, 'on_hand', on_hand)
           order by name), '[]'::jsonb)
    into v_stock
    from rep_stock
   where rep_id = v_rep and on_hand <> 0;

  return jsonb_build_object(
    'today_sales', v_sales,
    'today_paid', v_paid,
    'custody_value', v_custody,
    'clients_debt', v_debt,
    'stock', v_stock
  );
end; $$;

-- ------------------------------------------------------------
-- إنشاء عميل (من الميدان أو من لوحة الشركة) — يعيد المعرّف
-- ------------------------------------------------------------
create or replace function create_client(
  p_name text,
  p_phone text default null,
  p_lat double precision default null,
  p_lng double precision default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := current_tenant_id();
  v_rep    uuid := current_rep_id();
  v_id     uuid;
begin
  if v_tenant is null then
    raise exception 'unauthorized';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'client name required';
  end if;

  insert into clients (tenant_id, rep_id, name, phone, lat, lng)
  values (v_tenant, coalesce(v_rep, null), trim(p_name), nullif(trim(coalesce(p_phone, '')), ''), p_lat, p_lng)
  returning id into v_id;

  return v_id;
end; $$;

-- ------------------------------------------------------------
-- صلاحيات تشغيل + إعادة تحميل مخطط PostgREST
-- ------------------------------------------------------------
grant execute on function my_app_context() to authenticated;
grant execute on function rep_home(text) to authenticated;
grant execute on function create_client(text, text, double precision, double precision) to authenticated;
grant execute on function current_rep_id() to authenticated;
grant execute on function current_tenant_id() to authenticated;
grant execute on function is_founder() to authenticated;
grant execute on function is_manager() to authenticated;

notify pgrst, 'reload schema';
