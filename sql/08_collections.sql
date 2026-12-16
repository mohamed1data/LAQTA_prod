-- ============================================================
-- لقطة (Laqta) —08_collections.sql
-- المرحلة4: التحصيل · المرتجع من العميل · تسليم النقدية
-- + تحديث rep_home: محصّل / سلّمت / باقي عندي (خزينة)
-- شغّل بعد07_manager.sql — ثم: notify pgrst, 'reload schema';
-- ============================================================

-- ------------------------------------------------------------
-- تحصيل: قبض مبلغ من عميل (يقلّص رصيده) — إيصال برقم تسلسلي
-- ------------------------------------------------------------
create or replace function create_collection(
  p_client_id uuid,
  p_amount numeric,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := current_tenant_id();
  v_rep    uuid := current_rep_id();
  v_client clients%rowtype;
  v_amount numeric(14,2);
  v_id     uuid;
  v_no     bigint;
  v_created timestamptz;
begin
  if v_tenant is null or v_rep is null then
    raise exception 'unauthorized';
  end if;
  v_amount := coalesce(p_amount, 0);
  if v_amount <= 0 then
    raise exception 'bad amount';
  end if;

  select * into v_client from clients where id = p_client_id;
  if v_client.id is null or v_client.tenant_id <> v_tenant then
    raise exception 'client not found';
  end if;
  if v_client.rep_id is not null and v_client.rep_id <> v_rep then
    raise exception 'client belongs to another rep';
  end if;

  insert into invoices (tenant_id, rep_id, client_id, kind, total, paid, notes, status)
  values (v_tenant, v_rep, v_client.id, 'collection', 0, v_amount,
          nullif(trim(coalesce(p_note, '')), ''), 'confirmed')
  returning id, invoice_no, created_at into v_id, v_no, v_created;

  return jsonb_build_object(
    'invoice_id', v_id,
    'invoice_no', v_no,
    'amount', v_amount,
    'created_at', v_created
  );
end; $$;

-- ------------------------------------------------------------
-- مرتجع من عميل: أصناف بأسعار الكتالوج →
-- عهدته تزيد (rep_stock cret) ورصيد العميل يقلّ (client_balances)
-- ------------------------------------------------------------
create or replace function create_return(
  p_client_id uuid,
  p_items jsonb,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant  uuid := current_tenant_id();
  v_rep     uuid := current_rep_id();
  v_client  clients%rowtype;
  v_item    jsonb;
  v_product products%rowtype;
  v_qty     numeric(12,2);
  v_total   numeric(14,2) := 0;
  v_id      uuid;
  v_no      bigint;
  v_created timestamptz;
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

  -- تمرّر1: التحقق + الإجمالي بأسعار الكتالوج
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

  insert into invoices (tenant_id, rep_id, client_id, kind, total, paid, notes, status)
  values (v_tenant, v_rep, v_client.id, 'return', v_total, 0,
          nullif(trim(coalesce(p_note, '')), ''), 'confirmed')
  returning id, invoice_no, created_at into v_id, v_no, v_created;

  -- تمرّر2: البنود بأسعار الكتالوج
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := nullif(v_item->>'quantity', '')::numeric;
    select * into v_product
      from products
     where id = (v_item->>'product_id')::uuid
       and tenant_id = v_tenant
       and active;
    insert into invoice_items (invoice_id, product_id, quantity, unit_price)
    values (v_id, v_product.id, v_qty, v_product.price);
  end loop;

  return jsonb_build_object(
    'invoice_id', v_id,
    'invoice_no', v_no,
    'total', v_total,
    'items', jsonb_array_length(p_items),
    'created_at', v_created
  );
end; $$;

-- ------------------------------------------------------------
-- تسليم نقدية للصندوق/المخزن — سجل غير قابل للتعديل
-- ------------------------------------------------------------
create or replace function handover_cash(
  p_amount numeric,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := current_tenant_id();
  v_rep    uuid := current_rep_id();
  v_amount numeric(14,2);
  v_id     uuid;
  v_created timestamptz;
begin
  if v_tenant is null or v_rep is null then
    raise exception 'unauthorized';
  end if;
  v_amount := coalesce(p_amount, 0);
  if v_amount <= 0 then
    raise exception 'bad amount';
  end if;

  insert into cash_handovers (tenant_id, rep_id, amount, note)
  values (v_tenant, v_rep, v_amount, nullif(trim(coalesce(p_note, '')), ''))
  returning id, created_at into v_id, v_created;

  return jsonb_build_object('id', v_id, 'amount', v_amount, 'created_at', v_created);
end; $$;

-- ------------------------------------------------------------
-- rep_home (نسخة محدّثة): + محصّل اليوم · سلّمت · باقي عندي
-- ------------------------------------------------------------
create or replace function rep_home(p_timezone text default 'Africa/Cairo')
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_rep         uuid := current_rep_id();
  v_today_start timestamptz;
  v_sales       numeric(14,2) := 0;
  v_paid        numeric(14,2) := 0;
  v_custody     numeric(14,2) := 0;
  v_debt        numeric(14,2) := 0;
  v_collected   numeric(14,2) := 0;
  v_handed      numeric(14,2) := 0;
  v_cash_left   numeric(14,2) := 0;
  v_stock       jsonb := '[]'::jsonb;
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

  -- محصّل اليوم = مدفوع المبيعات + التحصيلات
  select coalesce(sum(paid), 0)
    into v_collected
    from invoices
   where rep_id = v_rep
     and status = 'confirmed'
     and kind in ('sale', 'collection')
     and created_at >= v_today_start;

  -- سلّمت النهارده + باقي عندي (كل الفترات: محصّل − مسلَّم)
  select coalesce(sum(amount), 0)
    into v_handed
    from cash_handovers
   where rep_id = v_rep and created_at >= v_today_start;

  select coalesce((
    select sum(paid) from invoices
     where rep_id = v_rep and status = 'confirmed' and kind in ('sale', 'collection')
  ), 0) - coalesce((
    select sum(amount) from cash_handovers where rep_id = v_rep
  ), 0) into v_cash_left;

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
    'today_sales',   v_sales,
    'today_paid',    v_paid,
    'custody_value', v_custody,
    'clients_debt',  v_debt,
    'collected_today', v_collected,
    'handed_today',    v_handed,
    'cash_left',       v_cash_left,
    'stock', v_stock
  );
end; $$;

grant execute on function create_collection(uuid, numeric, text) to authenticated;
grant execute on function create_return(uuid, jsonb, text) to authenticated;
grant execute on function handover_cash(numeric, text) to authenticated;
-- rep_home بنفس التوقيع — الصلاحيات محفوظة

notify pgrst, 'reload schema';
