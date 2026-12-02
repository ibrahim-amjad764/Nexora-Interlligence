-- Phase 7: appointments — tenant-scoped scheduling, member read / owner-admin write.

create table public.appointments (
  id             uuid primary key default gen_random_uuid(),
  business_id    uuid not null references public.businesses (id) on delete cascade,
  contact_id     uuid, -- nullable link to whatsapp_contacts (no FK; app-scoped)
  lead_id        uuid, -- nullable link to leads (no FK; app-scoped)
  customer_name  text not null check (char_length(btrim(customer_name)) between 1 and 120),
  customer_phone text check (customer_phone is null or char_length(customer_phone) <= 32),
  starts_at      timestamptz not null,
  ends_at        timestamptz not null,
  status         text not null default 'scheduled'
                 check (status in ('scheduled', 'completed', 'cancelled', 'no_show')),
  notes          text check (notes is null or char_length(notes) <= 2000),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (ends_at > starts_at)
);

create index appointments_starts_idx on public.appointments (business_id, starts_at);
create index appointments_status_idx on public.appointments (business_id, status);

create trigger appointments_set_updated_at
  before update on public.appointments
  for each row execute function private.set_updated_at();

alter table public.appointments enable row level security;

create policy appointments_select_member
  on public.appointments for select to authenticated
  using (private.is_business_member(business_id));

create policy appointments_insert_owner_admin
  on public.appointments for insert to authenticated
  with check (private.business_role(business_id) in ('owner', 'admin'));

create policy appointments_update_owner_admin
  on public.appointments for update to authenticated
  using (private.business_role(business_id) in ('owner', 'admin'))
  with check (private.business_role(business_id) in ('owner', 'admin'));

create policy appointments_delete_owner_admin
  on public.appointments for delete to authenticated
  using (private.business_role(business_id) in ('owner', 'admin'));
