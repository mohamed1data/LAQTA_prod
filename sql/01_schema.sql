-- ============================================================
-- لقطة (Laqta) — 01_schema.sql
-- السكيم الأساسي: شركات، حسابات، أصناف، عملاء، فواتير، مخزن، نقدية.
-- شغّل على مشروع Supabase جديد فاضي (SQL Editor) قبل 02 و03.
-- ============================================================

-- ملاحظة: gen_random_uuid() متوفر في core منذ PostgreSQL 13 — بدون أي extension.

-- ---------- الشركات (multi-tenant) ----------
create table tenants (
  id                   uuid primary key default gen_random_uuid(),
  name                 text not null,
  contact_name         text,
  contact_phone        text,
  status               text not null default 'active' check (status in ('active','suspended')),
  subscription_ends_at timestamptz,               -- null = بدون تاريخ انتهاء (افتراضي للتجربة)
  is_trial             boolean not null default true,
  invoice_seq          bigint not null default 0, -- عدّاد أرقام الفواتير لكل شركة
  created_at           timestamptz not null default now()
);

-- ---------- حسابات المؤسس والمدراء ----------
create table profiles (
  auth_user_id uuid primary key references auth.users(id) on delete cascade,
  role         text not null check (role in ('founder','manager')),
  tenant_id    uuid references tenants(id) on delete cascade, -- المؤسس: null
  email        text not null,
  full_name    text,
  created_at   timestamptz not null default now()
);
create index profiles_tenant on profiles(tenant_id);

-- ---------- المناديب ----------
create table reps (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete cascade,
  name         text not null,
  email        text unique,                        -- إيميل الدخول (يُنشأ مع حساب Auth)
  auth_user_id uuid unique references auth.users(id) on delete set null,
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);
create index reps_tenant on reps(tenant_id);
create index reps_auth on reps(auth_user_id);

-- ---------- الأصناف (اسم الصنف يشمل وحدته: «كرتونة شيبسي») ----------
create table products (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete cascade,
  name       text not null,
  unit       text not null default 'قطعة',
  price      numeric(14,2) not null check (price >= 0),
  active     boolean not null default true,
  sort       integer not null default 0,
  created_at timestamptz not null default now(),
  unique (tenant_id, name)
);
create index products_tenant on products(tenant_id) where active;

-- ---------- العملاء (المحلات) ----------
create table clients (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete cascade,
  rep_id     uuid references reps(id) on delete set null, -- المندوب المرجعي
  name       text not null,
  phone      text,                                     -- لوكيشن الواتساب
  lat        double precision,
  lng        double precision,
  address    text,
  notes      text,
  created_at timestamptz not null default now()
);
create index clients_tenant_name on clients(tenant_id, name);
create index clients_rep on clients(rep_id);

-- ---------- الفواتير (بيع / تحصيل / مرتجع) ----------
create table invoices (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id) on delete cascade,
  rep_id        uuid not null references reps(id),
  client_id     uuid not null references clients(id),
  kind          text not null default 'sale' check (kind in ('sale','collection','return')),
  invoice_no    bigint not null default 0,          -- يتعبّى تلقائيًا بالترجِر (متسلسل لكل شركة)
  lat           double precision,                   -- لوكيشن البيع
  lng           double precision,
  total         numeric(14,2) not null default 0,
  paid          numeric(14,2) not null default 0 check (paid >= 0),
  status        text not null default 'confirmed' check (status in ('draft','confirmed','cancelled')),
  cancel_reason text,
  notes         text,
  created_at    timestamptz not null default now(),
  -- قواعد محسوبة: بيع = مدفوع ≤ الإجمالي · تحصيل = صفر ومدفوع > 0 · مرتجع = بدون دفع
  check (kind <> 'sale' or paid <= total),
  check (kind <> 'collection' or (total = 0 and paid > 0)),
  check (kind <> 'return' or paid = 0)
);
create unique index invoices_no_uniq on invoices(tenant_id, invoice_no);
create index invoices_tenant_created on invoices(tenant_id, created_at desc);
create index invoices_rep_created on invoices(rep_id, created_at desc);
create index invoices_client on invoices(client_id);

-- تسلسل أرقام الفواتير: قفل صف الشركة يكفي لتسلسل بدون تعارض
create or replace function assign_invoice_no() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.invoice_no is null or new.invoice_no = 0 then
    update tenants set invoice_seq = invoice_seq + 1
     where id = new.tenant_id
     returning invoice_seq into new.invoice_no;
  end if;
  return new;
end; $$;

create trigger invoices_no before insert on invoices
for each row execute function assign_invoice_no();

-- ---------- بنود الفاتورة ----------
create table invoice_items (
  id          uuid primary key default gen_random_uuid(),
  invoice_id  uuid not null references invoices(id) on delete cascade,
  product_id  uuid references products(id),
  product_text text,                                 -- الاسم كما جاء من الفاتورة إن لم يُطابَق صنفًا
  quantity    numeric(12,2) not null check (quantity > 0),
  unit_price  numeric(14,2) not null default 0 check (unit_price >= 0),
  line_total  numeric(14,2) generated always as (quantity * unit_price) stored
);
create index invoice_items_invoice on invoice_items(invoice_id);

-- ---------- فواتير المخزن: استلام / مرتجع للمخزن ----------
create table stock_docs (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references tenants(id) on delete cascade,
  rep_id       uuid not null references reps(id),
  kind         text not null default 'receive' check (kind in ('receive','return')),
  photo_path   text,                                 -- مسار الصورة في باكيت invoices
  invoice_no   text,                                 -- رقم فاتورة المخزن كما هي مكتوبة
  invoice_date date,
  status       text not null default 'confirmed' check (status in ('draft','confirmed','cancelled')),
  created_at   timestamptz not null default now()
);
create index stock_docs_rep_created on stock_docs(rep_id, created_at desc);
create index stock_docs_tenant_created on stock_docs(tenant_id, created_at desc);

create table stock_doc_items (
  id         uuid primary key default gen_random_uuid(),
  doc_id     uuid not null references stock_docs(id) on delete cascade,
  product_id uuid references products(id),
  product_text text,
  quantity   numeric(12,2) not null check (quantity > 0),
  unit_price numeric(14,2) check (unit_price >= 0),  -- سعر الكتالوج وقت الاستلام
  line_total numeric(14,2) generated always as (coalesce(unit_price,0) * quantity) stored
);
create index stock_doc_items_doc on stock_doc_items(doc_id);

-- ---------- تسليم نقدية ----------
create table cash_handovers (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references tenants(id) on delete cascade,
  rep_id     uuid not null references reps(id),
  amount     numeric(14,2) not null check (amount > 0),
  note       text,
  created_at timestamptz not null default now()
);
create index cash_handovers_rep_created on cash_handovers(rep_id, created_at desc);

-- ---------- إعدادات الشركة ----------
create table settings (
  tenant_id            uuid primary key references tenants(id) on delete cascade,
  logo_url             text,
  invoice_footer_phone text,
  currency             text not null default 'EGP',
  timezone             text not null default 'Africa/Cairo',
  updated_at           timestamptz not null default now()
);

-- إعدادات افتراضية لكل شركة جديدة
create or replace function tenant_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into settings (tenant_id) values (new.id) on conflict do nothing;
  return new;
end; $$;

create trigger tenants_defaults after insert on tenants
for each row execute function tenant_defaults();

-- ============================================================
-- Views: عهدة المندوب + رصيد العملاء
-- ============================================================

create or replace view rep_stock as
with recv as (
  select d.rep_id, i.product_id, sum(i.quantity) as qty
  from stock_docs d join stock_doc_items i on i.doc_id = d.id
  where d.kind = 'receive' and d.status = 'confirmed' and i.product_id is not null
  group by 1, 2
),
whret as (
  select d.rep_id, i.product_id, sum(i.quantity) as qty
  from stock_docs d join stock_doc_items i on i.doc_id = d.id
  where d.kind = 'return' and d.status = 'confirmed' and i.product_id is not null
  group by 1, 2
),
sold as (
  select v.rep_id, i.product_id, sum(i.quantity) as qty
  from invoices v join invoice_items i on i.invoice_id = v.id
  where v.kind = 'sale' and v.status = 'confirmed' and i.product_id is not null
  group by 1, 2
),
cret as (
  select v.rep_id, i.product_id, sum(i.quantity) as qty
  from invoices v join invoice_items i on i.invoice_id = v.id
  where v.kind = 'return' and v.status = 'confirmed' and i.product_id is not null
  group by 1, 2
),
ids as (
  select rep_id, product_id from recv
  union select rep_id, product_id from whret
  union select rep_id, product_id from sold
  union select rep_id, product_id from cret
)
select ids.rep_id,
       ids.product_id,
       p.name,
       p.unit,
       p.price,
       coalesce(r.qty,0) - coalesce(w.qty,0) - coalesce(s.qty,0) + coalesce(c.qty,0) as on_hand
from ids
join products p on p.id = ids.product_id
left join recv r  on r.rep_id = ids.rep_id and r.product_id = ids.product_id
left join whret w on w.rep_id = ids.rep_id and w.product_id = ids.product_id
left join sold s  on s.rep_id = ids.rep_id and s.product_id = ids.product_id
left join cret c  on c.rep_id = ids.rep_id and c.product_id = ids.product_id;

alter view rep_stock set (security_invoker = true);

-- رصيد كل عميل (بالعميل وليس بالمندوب): بيع (إجمالي − مدفوع) − تحصيل − مرتجع
create or replace view client_balances as
select tenant_id,
       client_id,
       sum(case kind
             when 'sale' then total - paid
             when 'collection' then -paid
             when 'return' then -total
           end) as balance
from invoices
where status = 'confirmed'
group by 1, 2;

alter view client_balances set (security_invoker = true);

-- ============================================================
-- باكيت صور الفواتير (خاص)
-- ============================================================
insert into storage.buckets (id, name, public)
values ('invoices', 'invoices', false)
on conflict (id) do nothing;
