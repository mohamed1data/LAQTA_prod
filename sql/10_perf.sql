-- ============================================================
-- المرحلة6 — الأداء (35 × 8 ساعات): فهارس التحميل السريع
-- (spec §8.4) — آمنة للتكرار على قاعدة فيها بيانات
-- ============================================================

-- الفواتير: كشف المندوب/الشركة بالأحدث أولًا
create index if not exists idx_invoices_tenant_rep_created
  on invoices (tenant_id, rep_id, created_at desc);
create index if not exists idx_invoices_tenant_created
  on invoices (tenant_id, created_at desc);
create index if not exists idx_invoices_tenant_kind_created
  on invoices (tenant_id, kind, created_at desc);

-- بنود الفواتير (التفاصيل)
create index if not exists idx_invoice_items_invoice
  on invoice_items (invoice_id);

-- فواتير الاستلام/المرتجع المخزني
create index if not exists idx_stock_docs_tenant_rep_created
  on stock_docs (tenant_id, rep_id, created_at desc);

-- التسليمات النقدية
create index if not exists idx_cash_handovers_tenant_rep_created
  on cash_handovers (tenant_id, rep_id, created_at desc);

-- قوائم العملاء/الأصناف/المناديب
create index if not exists idx_clients_tenant_name
  on clients (tenant_id, name);
create index if not exists idx_products_tenant_active
  on products (tenant_id) where active;
create index if not exists idx_reps_tenant
  on reps (tenant_id);

-- (rep_stock و client_balances = views — الجداول المغذية مفهرسة فوق)

-- سجل تجديدات المؤسس
create index if not exists idx_subscription_renewals_tenant
  on subscription_renewals (tenant_id, created_at desc);
