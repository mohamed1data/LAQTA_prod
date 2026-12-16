-- ============================================================
-- المرحلة5 — لوحة المؤسس (founder)
-- إنشاء شركات (من السيرفر) · تفعيل/إيقاف · تجديد الاشتراك
-- (تاريخ + مبلغ + ملاحظة) — بدون رؤية مبيعات الشركات
-- ============================================================

-- ---------- سجل التجديدات ----------
create table if not exists subscription_renewals (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete cascade,
  until_date  date not null,
  amount      numeric(12,2),
  note        text,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users(id) on delete set null
);

alter table subscription_renewals enable row level security;

drop policy if exists "founders read renewals" on subscription_renewals;
create policy "founders read renewals"
  on subscription_renewals for select
  to authenticated
  using (is_founder());

-- ---------- كشف المؤسس (شركات + إجماليات — بدون مبيعات) ----------
create or replace function founder_home()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_companies jsonb;
  v_kpis      jsonb;
begin
  if not is_founder() then
    return jsonb_build_object('error', 'unauthorized');
  end if;

  select coalesce(jsonb_agg(c order by c.name), '[]'::jsonb) into v_companies
  from (
    select t.id, t.name, t.status, t.is_trial, t.subscription_ends_at as ends_at,
           case when t.subscription_ends_at is null then null
                else greatest(0, floor(extract(epoch from (t.subscription_ends_at - now())) / 86400))::int
           end as days_left,
           case
             when t.status = 'suspended' then 'suspended'
             when t.subscription_ends_at is not null and t.subscription_ends_at < now() then 'ended'
             when t.subscription_ends_at is not null
                  and t.subscription_ends_at < now() + interval '7 days' then 'expiring'
             else 'active'
           end as state,
           (select count(*) from reps r where r.tenant_id = t.id)::int as reps,
           (select count(*) from invoices i where i.tenant_id = t.id)::int as invoices,
           (select p.email from profiles p
             where p.tenant_id = t.id and p.role = 'manager' limit 1) as manager_email
    from tenants t
  ) c;

  select jsonb_build_object(
    'companies_total', (select count(*) from tenants),
    'active',          (select count(*) from tenants where status = 'active'
                          and (subscription_ends_at is null or subscription_ends_at >= now())),
    'suspended',       (select count(*) from tenants where status = 'suspended'),
    'expiring_soon',   (select count(*) from tenants where status = 'active'
                          and subscription_ends_at is not null
                          and subscription_ends_at between now() and now() + interval '7 days'),
    'trials',          (select count(*) from tenants where is_trial and status = 'active'),
    'reps_total',      (select count(*) from reps)
  ) into v_kpis;

  return jsonb_build_object('kpis', v_kpis, 'companies', v_companies);
end; $$;

-- ---------- إيقاف / تفعيل شركة ----------
create or replace function set_tenant_status(p_tenant_id uuid, p_status text)
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not is_founder() then
    return jsonb_build_object('error', 'unauthorized');
  end if;
  if p_status not in ('active', 'suspended') then
    return jsonb_build_object('error', 'bad_status');
  end if;

  update tenants set status = p_status where id = p_tenant_id;
  if not found then
    return jsonb_build_object('error', 'not_found');
  end if;

  return jsonb_build_object('id', p_tenant_id, 'status', p_status);
end; $$;

-- ---------- تجديد الاشتراك (تاريخ انتهاء + مبلغ + ملاحظة) ----------
create or replace function renew_subscription(
  p_tenant_id uuid,
  p_until     date,
  p_amount    numeric default null,
  p_note      text   default null
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_days int;
begin
  if not is_founder() then
    return jsonb_build_object('error', 'unauthorized');
  end if;
  if p_until is null or p_until < current_date then
    return jsonb_build_object('error', 'bad_date');
  end if;

  update tenants
     set subscription_ends_at = (p_until::timestamptz + interval '23 hours 59 minutes 59 seconds'),
         is_trial = false
   where id = p_tenant_id;
  if not found then
    return jsonb_build_object('error', 'not_found');
  end if;

  insert into subscription_renewals (tenant_id, until_date, amount, note, created_by)
  values (p_tenant_id, p_until, p_amount, p_note, auth.uid());

  v_days := (p_until - current_date)::int;

  return jsonb_build_object(
    'id', p_tenant_id,
    'until', p_until,
    'days_left', v_days,
    'amount', p_amount,
    'note', p_note
  );
end; $$;

grant execute on function founder_home() to authenticated;
grant execute on function set_tenant_status(uuid, text) to authenticated;
grant execute on function renew_subscription(uuid, date, numeric, text) to authenticated;

notify pgrst, 'reload schema';
