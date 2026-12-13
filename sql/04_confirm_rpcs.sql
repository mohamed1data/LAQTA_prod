-- ============================================================
-- لقطة (Laqta) — 04_confirm_rpcs.sql
-- دوال الكتابة الآمنة: الأسعار تُؤخذ من كتالوج الشركة على السيرفر
-- (المتصفح لا يمرر سعرًا أبدًا — راجع docs/spec.md §4.3).
-- شغّل بعد 03_rpcs.sql — ثم: notify pgrst, 'reload schema';
-- ============================================================

-- ------------------------------------------------------------
-- تأكيد فاتورة استلام (من المخزن): صورة + بنود بأسعار الكتالوج
-- p_items: [{"product_id": "...", "quantity": 5}, {"product_text": "اسم حر", "quantity": 2}]
-- ------------------------------------------------------------
create or replace function confirm_receive(
  p_items jsonb,
  p_photo_path text default null,
  p_invoice_no text default null,
  p_invoice_date date default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant  uuid := current_tenant_id();
  v_rep     uuid := current_rep_id();
  v_doc_id  uuid;
  v_total   numeric(14,2) := 0;
  v_item    jsonb;
  v_product products%rowtype;
  v_qty     numeric(12,2);
  v_price   numeric(14,2);
  v_unmatched int := 0;
begin
  if v_tenant is null or v_rep is null then
    raise exception 'unauthorized';
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'items required';
  end if;

  insert into stock_docs (tenant_id, rep_id, kind, photo_path, invoice_no, invoice_date, status)
  values (v_tenant, v_rep, 'receive',
          nullif(trim(coalesce(p_photo_path, '')), ''),
          nullif(trim(coalesce(p_invoice_no, '')), ''),
          p_invoice_date,
          'confirmed')
  returning id into v_doc_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := nullif(v_item->>'quantity', '')::numeric;
    if v_qty is null or v_qty <= 0 then
      raise exception 'bad quantity';
    end if;

    v_product := null;
    v_price := null;
    if coalesce(v_item->>'product_id', '') <> '' then
      select * into v_product
        from products
       where id = (v_item->>'product_id')::uuid
         and tenant_id = v_tenant
         and active;
      if v_product.id is null then
        raise exception 'product not found';
      end if;
      v_price := v_product.price;           -- سعر الكتالوج — من هنا بس
    else
      v_unmatched := v_unmatched + 1;       -- سطر غير مطابق (يُسجَّل نصًا بدون سعر)
    end if;

    insert into stock_doc_items (doc_id, product_id, product_text, quantity, unit_price)
    values (v_doc_id,
            v_product.id,
            coalesce(nullif(trim(v_item->>'product_text'), ''), v_product.name),
            v_qty,
            v_price);

    v_total := v_total + v_qty * coalesce(v_price, 0);
  end loop;

  return jsonb_build_object(
    'doc_id', v_doc_id,
    'total', v_total,
    'items', jsonb_array_length(p_items),
    'unmatched', v_unmatched
  );
end; $$;

-- ------------------------------------------------------------
-- إلغاء فاتورة استلام (من الشركة فقط) — يُلغى أثرها على العهدة
-- ------------------------------------------------------------
create or replace function cancel_doc(p_doc_id uuid, p_reason text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_doc stock_docs%rowtype;
begin
  if not is_manager() and not is_founder() then
    raise exception 'unauthorized';
  end if;
  select * into v_doc from stock_docs where id = p_doc_id;
  if v_doc.id is null then
    raise exception 'doc not found';
  end if;
  if not is_founder() and v_doc.tenant_id <> current_tenant_id() then
    raise exception 'unauthorized';
  end if;
  update stock_docs
     set status = 'cancelled'
   where id = p_doc_id
     and status <> 'cancelled';
end; $$;

grant execute on function confirm_receive(jsonb, text, text, date) to authenticated;
grant execute on function cancel_doc(uuid, text) to authenticated;

notify pgrst, 'reload schema';
