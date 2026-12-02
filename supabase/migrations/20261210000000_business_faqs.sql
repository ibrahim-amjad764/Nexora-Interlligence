-- P4.3: tenant-scoped business FAQs + bounded prompt-context RPCs.
-- FAQs are ordinary tenant data: members read, owner/admin write (same
-- pattern as businesses_update_owner_admin). Worker reads go through
-- service_role-only SECURITY DEFINER RPCs scoped by ai_jobs.business_id —
-- callers never supply a tenant id.

create table public.business_faqs (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  question    text not null check (char_length(btrim(question)) between 1 and 300),
  answer      text not null check (char_length(btrim(answer)) between 1 and 2000),
  sort_order  integer not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index business_faqs_scope_idx
  on public.business_faqs (business_id, is_active, sort_order);

create trigger business_faqs_set_updated_at
  before update on public.business_faqs
  for each row execute function private.set_updated_at();

alter table public.business_faqs enable row level security;

create policy business_faqs_select_member
  on public.business_faqs for select to authenticated
  using (private.is_business_member(business_id));

create policy business_faqs_insert_owner_admin
  on public.business_faqs for insert to authenticated
  with check (private.business_role(business_id) in ('owner', 'admin'));

create policy business_faqs_update_owner_admin
  on public.business_faqs for update to authenticated
  using (private.business_role(business_id) in ('owner', 'admin'))
  with check (private.business_role(business_id) in ('owner', 'admin'));

create policy business_faqs_delete_owner_admin
  on public.business_faqs for delete to authenticated
  using (private.business_role(business_id) in ('owner', 'admin'));

-- ---------------------------------------------------------------------------
-- ai_job_faqs — active FAQs for the business that owns the job. Bounded and
-- deterministically ordered. Tenant resolved from ai_jobs, never from input.
-- ---------------------------------------------------------------------------

create or replace function public.ai_job_faqs(p_job_id uuid)
returns table (question text, answer text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  select f.question, f.answer
  from public.business_faqs f
  join public.ai_jobs j on j.business_id = f.business_id
  where j.id = p_job_id
    and f.is_active
  order by f.sort_order, f.created_at, f.id
  limit 20;
end;
$$;

revoke all on function public.ai_job_faqs(uuid) from public, anon, authenticated;
grant execute on function public.ai_job_faqs(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- ai_job_history — recent messages of the job's conversation, oldest->newest
-- for prompt building, bodies truncated in SQL to bound payload size.
-- p_limit clamped to [1, 20].
-- ---------------------------------------------------------------------------

create or replace function public.ai_job_history(p_job_id uuid, p_limit integer default 10)
returns table (direction text, body text, created_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conversation_id uuid;
  v_limit integer;
begin
  v_limit := greatest(1, least(coalesce(p_limit, 10), 20));

  select m.conversation_id into v_conversation_id
  from public.ai_jobs j
  join public.messages m on m.id = j.message_id
  where j.id = p_job_id;

  if v_conversation_id is null then
    return;
  end if;

  return query
  select recent.direction, recent.body, recent.created_at
  from (
    select m.direction,
           left(coalesce(m.body, ''), 500) as body,
           m.created_at
    from public.messages m
    where m.conversation_id = v_conversation_id
    order by m.meta_timestamp desc, m.created_at desc
    limit v_limit
  ) recent
  order by recent.created_at asc;
end;
$$;

revoke all on function public.ai_job_history(uuid, integer) from public, anon, authenticated;
grant execute on function public.ai_job_history(uuid, integer) to service_role;

-- ---------------------------------------------------------------------------
-- ai_job_business — business_id + name for the job's business.
-- ---------------------------------------------------------------------------

create or replace function public.ai_job_business(p_job_id uuid)
returns table (business_id uuid, name text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  select j.business_id, b.name
  from public.ai_jobs j
  join public.businesses b on b.id = j.business_id
  where j.id = p_job_id;
end;
$$;

revoke all on function public.ai_job_business(uuid) from public, anon, authenticated;
grant execute on function public.ai_job_business(uuid) to service_role;
