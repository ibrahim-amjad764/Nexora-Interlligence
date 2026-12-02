-- P6.5: leads pipeline — tenant-scoped CRUD, member read / owner-admin write.

create table public.leads (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  contact_id  uuid, -- nullable link to whatsapp_contacts (no FK; app-scoped)
  name        text not null check (char_length(btrim(name)) between 1 and 120),
  phone       text check (phone is null or char_length(phone) <= 32),
  email       text check (email is null or char_length(email) <= 200),
  notes       text check (notes is null or char_length(notes) <= 2000),
  status      text not null default 'new'
              check (status in ('new', 'contacted', 'qualified', 'converted', 'lost')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index leads_scope_idx on public.leads (business_id, status);

create trigger leads_set_updated_at
  before update on public.leads
  for each row execute function private.set_updated_at();

alter table public.leads enable row level security;

create policy leads_select_member
  on public.leads for select to authenticated
  using (private.is_business_member(business_id));

create policy leads_insert_owner_admin
  on public.leads for insert to authenticated
  with check (private.business_role(business_id) in ('owner', 'admin'));

create policy leads_update_owner_admin
  on public.leads for update to authenticated
  using (private.business_role(business_id) in ('owner', 'admin'))
  with check (private.business_role(business_id) in ('owner', 'admin'));

create policy leads_delete_owner_admin
  on public.leads for delete to authenticated
  using (private.business_role(business_id) in ('owner', 'admin'));
