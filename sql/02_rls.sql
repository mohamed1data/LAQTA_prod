-- ============================================================
-- لقطة (Laqta) — 02_rls.sql
-- عزل الشركات + صلاحيات الأدوار + وصول الصور.
-- شغّل بعد 01_schema.sql مباشرة.
-- ============================================================

alter table tenants          enable row level security;
alter table profiles         enable row level security;
alter table reps             enable row level security;
alter table products         enable row level security;
alter table clients          enable row level security;
alter table invoices         enable row level security;
alter table invoice_items    enable row level security;
alter table stock_docs       enable row level security;
alter table stock_doc_items  enable row level security;
alter table cash_handovers   enable row level security;
alter table settings         enable row level security;

-- ------------------------------------------------------------
-- دوال مساعدة (security definer: تقرأ صف الحساب الحالي بأمان)
-- ------------------------------------------------------------
create or replace function current_rep_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from reps where auth_user_id = auth.uid() and active limit 1;
$$;

create or replace function current_tenant_id() returns uuid
language sql stable security definer set search_path = public as $$
  select tenant_id from profiles where auth_user_id = auth.uid() and tenant_id is not null
  union all
  select tenant_id from reps where auth_user_id = auth.uid() and active
  limit 1;
$$;

create or replace function is_founder() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from profiles where auth_user_id = auth.uid() and role = 'founder');
$$;

create or replace function is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from profiles where auth_user_id = auth.uid() and role = 'manager');
$$;

-- ------------------------------------------------------------
-- tenants
-- ------------------------------------------------------------
create policy tenants_select on tenants for select
  using (is_founder() or id = current_tenant_id());

create policy tenants_insert on tenants for insert
  with check (is_founder());

create policy tenants_update on tenants for update
  using (is_founder())
  with check (is_founder());

-- ------------------------------------------------------------
-- profiles (المؤسس ينشئ حسابات المدراء)
-- ------------------------------------------------------------
create policy profiles_select on profiles for select
  using (auth_user_id = auth.uid() or is_founder());

create policy profiles_insert on profiles for insert
  with check (is_founder() and role = 'manager');

-- لا update ولا delete: تعديل الحسابات عبر أدوات Auth + المؤسس

-- ------------------------------------------------------------
-- reps
-- ------------------------------------------------------------
create policy reps_select on reps for select
  using (is_founder() or tenant_id = current_tenant_id());

create policy reps_insert on reps for insert
  with check (is_manager() and tenant_id = current_tenant_id());

create policy reps_update on reps for update
  using (is_manager() and tenant_id = current_tenant_id())
  with check (tenant_id = current_tenant_id());

-- لا حذف للمندوبين (إيقاف فقط)

-- ------------------------------------------------------------
-- products
-- ------------------------------------------------------------
create policy products_select on products for select
  using (is_founder() or tenant_id = current_tenant_id());

create policy products_insert on products for insert
  with check (is_manager() and tenant_id = current_tenant_id());

create policy products_update on products for update
  using (is_manager() and tenant_id = current_tenant_id())
  with check (tenant_id = current_tenant_id());

create policy products_delete on products for delete
  using (is_manager() and tenant_id = current_tenant_id());

-- ------------------------------------------------------------
-- clients
-- ------------------------------------------------------------
create policy clients_select on clients for select
  using (
    is_founder()
    or (tenant_id = current_tenant_id() and is_manager())
    or (rep_id is not null and rep_id = current_rep_id())
  );

create policy clients_insert on clients for insert
  with check (
    (is_manager() and tenant_id = current_tenant_id())
    or (rep_id = current_rep_id() and tenant_id = current_tenant_id())
  );

create policy clients_update on clients for update
  using (
    (is_manager() and tenant_id = current_tenant_id())
    or (rep_id = current_rep_id() and tenant_id = current_tenant_id())
  )
  with check (tenant_id = current_tenant_id());

create policy clients_delete on clients for delete
  using (is_manager() and tenant_id = current_tenant_id());

-- ------------------------------------------------------------
-- invoices: القراءة حسب الدور — الكتابة عبر RPCs فقط (بلا إدراج مباشر)
-- حتى لا يستطيع أحد تزوير الأسعار/المجاميع من المتصفح.
-- ------------------------------------------------------------
create policy invoices_select on invoices for select
  using (
    is_founder()
    or (tenant_id = current_tenant_id() and (is_manager() or rep_id = current_rep_id()))
  );

create policy invoices_update on invoices for update
  using (is_manager() and tenant_id = current_tenant_id())
  with check (tenant_id = current_tenant_id());

-- لا insert (RPCs بس) · لا delete (إلغاء بسبب فقط)

-- ------------------------------------------------------------
-- invoice_items: تُقرأ مع الفاتورة الأب — الإدراج عبر RPC فقط
-- ------------------------------------------------------------
create policy invoice_items_select on invoice_items for select
  using (exists (
    select 1 from invoices v
    where v.id = invoice_id
      and (is_founder() or (v.tenant_id = current_tenant_id() and (is_manager() or v.rep_id = current_rep_id())))
  ));

-- ------------------------------------------------------------
-- stock_docs + بنودها
-- ------------------------------------------------------------
create policy stock_docs_select on stock_docs for select
  using (
    is_founder()
    or (tenant_id = current_tenant_id() and (is_manager() or rep_id = current_rep_id()))
  );

create policy stock_docs_update on stock_docs for update
  using (is_manager() and tenant_id = current_tenant_id())
  with check (tenant_id = current_tenant_id());

-- الإدراج عبر RPC فقط

create policy stock_doc_items_select on stock_doc_items for select
  using (exists (
    select 1 from stock_docs d
    where d.id = doc_id
      and (is_founder() or (d.tenant_id = current_tenant_id() and (is_manager() or d.rep_id = current_rep_id())))
  ));

-- ------------------------------------------------------------
-- cash_handovers: قراءة فقط (الكتابة عبر RPC) — سجل غير قابل للتعديل
-- ------------------------------------------------------------
create policy cash_handovers_select on cash_handovers for select
  using (
    is_founder()
    or (tenant_id = current_tenant_id() and (is_manager() or rep_id = current_rep_id()))
  );

-- ------------------------------------------------------------
-- settings
-- ------------------------------------------------------------
create policy settings_select on settings for select
  using (is_founder() or tenant_id = current_tenant_id());

create policy settings_upsert on settings for insert
  with check (is_founder() or (is_manager() and tenant_id = current_tenant_id()));

create policy settings_update on settings for update
  using (is_founder() or (is_manager() and tenant_id = current_tenant_id()))
  with check (tenant_id = current_tenant_id());

-- ------------------------------------------------------------
-- باكيت صور الفواتير: المسار = tenant_id/rep_id/اسمالملف
-- ------------------------------------------------------------
create policy invoices_photo_select on storage.objects for select to authenticated
  using (
    bucket_id = 'invoices' and (
      is_founder()
      or (
        (storage.foldername(name))[1] = current_tenant_id()::text
        and (is_manager() or (storage.foldername(name))[2] = current_rep_id()::text)
      )
    )
  );

create policy invoices_photo_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'invoices'
    and (storage.foldername(name))[1] = current_tenant_id()::text
    and (storage.foldername(name))[2] = current_rep_id()::text
  );
