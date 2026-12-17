-- ============================================================
-- ربط الأصناف المحفوظة «بالنص» (غير المربوطة) من واجهة المدير
-- شغّل مرة واحدة على Supabase بعد02
-- ============================================================
create policy stock_doc_items_update on stock_doc_items for update
  using (
    is_manager()
    and exists (
      select 1 from stock_docs d
      where d.id = stock_doc_items.doc_id and d.tenant_id = current_tenant_id()
    )
  )
  with check (
    exists (
      select 1 from stock_docs d
      where d.id = stock_doc_items.doc_id and d.tenant_id = current_tenant_id()
    )
    and (
      product_id is null
      or exists (
        select 1 from products p
        where p.id = stock_doc_items.product_id and p.tenant_id = current_tenant_id()
      )
    )
  );
