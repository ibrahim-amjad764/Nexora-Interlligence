-- F-13/F-15: product context for AI prompts + per-business monthly AI spend cap.
--
-- 1) business_settings.ai_monthly_spend_cap_usd — NULL = unlimited (default,
--    backward compatible). Owner/admin update via existing RLS policy.
-- 2) ai_job_products — active catalog items for the job's business, bounded.
-- 3) ai_job_budget_check — service_role-only spend gate evaluated by the
--    worker BEFORE calling OpenRouter. Sums usage.cost of the business's
--    ai_jobs created in the current calendar month.

alter table public.business_settings
  add column ai_monthly_spend_cap_usd numeric(12,2)
    check (ai_monthly_spend_cap_usd is null or ai_monthly_spend_cap_usd >= 0);

comment on column public.business_settings.ai_monthly_spend_cap_usd is
  'Monthly OpenRouter spend cap in USD for AI replies. NULL = unlimited.';

-- ---------------------------------------------------------------------------
-- ai_job_products — active products for the business that owns the job.
-- Bounded (50), deterministic order, service_role only. Tenant resolved from
-- ai_jobs, never from caller input.
-- ---------------------------------------------------------------------------

create or replace function public.ai_job_products(p_job_id uuid)
returns table (name text, description text, price numeric, currency text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  select p.name,
         left(coalesce(p.description, ''), 300) as description,
         p.price,
         p.currency
  from public.products p
  join public.ai_jobs j on j.business_id = p.business_id
  where j.id = p_job_id
    and p.is_active
  order by p.name, p.id
  limit 50;
end;
$$;

revoke all on function public.ai_job_products(uuid) from public, anon, authenticated;
grant execute on function public.ai_job_products(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- ai_job_budget_check — returns whether the job's business may run another
-- paid AI generation this month. spent = sum of usage->>'cost' across the
-- business's ai_jobs created since month start (UTC). cap NULL => allowed.
-- ---------------------------------------------------------------------------

create or replace function public.ai_job_budget_check(p_job_id uuid)
returns table (allowed boolean, spent numeric, cap numeric)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business_id uuid;
  v_cap numeric;
  v_spent numeric;
begin
  select j.business_id into v_business_id
  from public.ai_jobs j
  where j.id = p_job_id;

  if v_business_id is null then
    return query select false, 0::numeric, null::numeric;
    return;
  end if;

  select s.ai_monthly_spend_cap_usd into v_cap
  from public.business_settings s
  where s.business_id = v_business_id;

  select coalesce(sum((j2.usage->>'cost')::numeric), 0) into v_spent
  from public.ai_jobs j2
  where j2.business_id = v_business_id
    and j2.usage is not null
    and j2.created_at >= date_trunc('month', now());

  return query
  select (v_cap is null or v_spent < v_cap), v_spent, v_cap;
end;
$$;

revoke all on function public.ai_job_budget_check(uuid) from public, anon, authenticated;
grant execute on function public.ai_job_budget_check(uuid) to service_role;
