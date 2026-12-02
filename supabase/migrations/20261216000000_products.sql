-- P6.4: products catalog — tenant-scoped CRUD, member read / owner-admin write.

create table public.products (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 120),
  description text check (description is null or char_length(description) <= 1000),
  price       numeric(12,2) check (price is null or price >= 0),
  currency    text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index products_scope_idx on public.products (business_id, is_active);

create trigger products_set_updated_at
  before update on public.products
  for each row execute function private.set_updated_at();

alter table public.products enable row level security;

create policy products_select_member
  on public.products for select to authenticated
  using (private.is_business_member(business_id));

create policy products_insert_owner_admin
  on public.products for insert to authenticated
  with check (private.business_role(business_id) in ('owner', 'admin'));

create policy products_update_owner_admin
  on public.products for update to authenticated
  using (private.business_role(business_id) in ('owner', 'admin'))
  with check (private.business_role(business_id) in ('owner', 'admin'));

create policy products_delete_owner_admin
  on public.products for delete to authenticated
  using (private.business_role(business_id) in ('owner', 'admin'));
