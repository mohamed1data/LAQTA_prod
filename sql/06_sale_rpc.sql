-- ============================================================
-- لقطة (Laqta) — 06_sale_rpc.sql
-- فلو البيع: create_sale — السعر من كتالوج الشركة على السيرفر فقط
-- (المتصفح يمرّر الصنف والكمية فقط — راجع docs/spec.md §4.4)
-- + توسيع my_app_context للمندوب: اسم الشركة + تليفون الفاتورة
-- شغّل بعد 04_confirm_rpcs.sql — ثم: notify pgrst, 'reload schema';
-- ============================================================

-- ------------------------------------------------------------ 
-- تأكيد فاتورة بيع: عميل + بنود بأسعار الكتالوج + مدفوع
-- ينقص العهدة تلقائيًا (rep_stock) ويزيد رصيد العميل (client_balances)
-- p_items: [{"product_id": "...", "quantity": 2}]  — بلا سعر
-- ------------------------------------------------------------
create or replace function create_sale(
  p_client_id uuid,
  p_items jsonb,
  p_paid numeric default 0,
  p_lat double precision default null,
  p_lng double precision default null,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant    uuid := current_tenant_id();
  v_rep       uuid := current_rep_id();
  v_client    clients%rowtype;
  v_item      jsonb;
  v_product   products%rowtype;
  v_qty       numeric(12,2);
  v_total     numeric(14,2) := 0;
  v_paid      numeric(14,2);
  v_invoice   uuid;
  v_no        bigint;
  v_created   timestamptz;
begin
  if v_tenant is null or v_rep is null then
    raise exception 'unauthorized';
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'items required';
  end if;

  select * into v_client from clients where id = p_client_id;
  if v_client.id is null or v_client.tenant_id <> v_tenant then
    raise exception 'client not found';
  end if;
  if v_client.rep_id is not null and v_client.rep_id <> v_rep then
    raise exception 'client belongs to another rep';
  end if;

  v_paid := coalesce(p_paid, 0);
  if v_paid < 0 then
    raise exception 'bad paid';
  end if;

  -- تمرّر1: التحقق من البنود وحساب الإجمالي بأسعار الكتالوج
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := nullif(v_item->>'quantity', '')::numeric;
    if v_qty is null or v_qty <= 0 then
      raise exception 'bad quantity';
    end if;
    select * into v_product
      from products
     where id = (v_item->>'product_id')::uuid
       and tenant_id = v_tenant
       and active;
    if v_product.id is null then
      raise exception 'product not found';
    end if;
    v_total := v_total + v_qty * v_product.price;
  end loop;

  if v_paid > v_total then
    raise exception 'paid exceeds total';
  end if;

  insert into invoices (tenant_id, rep_id, client_id, kind, lat, lng, total, paid, notes, status)
  values (v_tenant, v_rep, v_client.id, 'sale',
          p_lat, p_lng, v_total, v_paid,
          nullif(trim(coalesce(p_note, '')), ''), 'confirmed')
  returning id, invoice_no, created_at into v_invoice, v_no, v_created;

  -- تمرّر2: البنود — السعر دائمًا من الكتالوج (أي سعر في الطلب يُتجاهل)
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := nullif(v_item->>'quantity', '')::numeric;
    select * into v_product
      from products
     where id = (v_item->>'product_id')::uuid
       and tenant_id = v_tenant
       and active;
    insert into invoice_items (invoice_id, product_id, quantity, unit_price)
    values (v_invoice, v_product.id, v_qty, v_product.price);
  end loop;

  -- تحديث موقع آخر زيارة للعميل (لو المندوب بعت لوكيشن)
  if p_lat is not null then
    update clients set lat = p_lat, lng = p_lng where id = v_client.id;
  end if;

  return jsonb_build_object(
    'invoice_id', v_invoice,
    'invoice_no', v_no,
    'total', v_total,
    'paid', v_paid,
    'remaining', v_total - v_paid,
    'items', jsonb_array_length(p_items),
    'created_at', v_created
  );
end; $$;

-- ------------------------------------------------------------
-- my_app_context (نسخة محدّثة): المندوب يشوف اسم الشركة + تليفون الفاتورة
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
      'rep', jsonb_build_object('id', v_rep.id, 'name', v_rep.name, 'tenant_id', v_rep.tenant_id),
      'tenant_name', v_tenant.name,
      'invoice_footer_phone', (select s.invoice_footer_phone from settings s where s.tenant_id = v_rep.tenant_id)
    );
  end if;

  return jsonb_build_object('kind', 'none');
end; $$;

grant execute on function create_sale(uuid, jsonb, numeric, double precision, double precision, text) to authenticated;
-- my_app_context يبقى بالصلاحية نفسها (نفس التوقيع — الصلاحيات محفوظة)

notify pgrst, 'reload schema';
