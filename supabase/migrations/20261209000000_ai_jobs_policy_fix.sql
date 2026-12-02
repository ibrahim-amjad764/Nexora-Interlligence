-- P4.2 fix: ai_jobs member-SELECT policy used private.business_role_for,
-- which authenticated cannot execute. The established member-read pattern
-- across WhatsApp tables is private.is_business_member(business_id).

drop policy ai_jobs_member_select on public.ai_jobs;

create policy ai_jobs_member_select on public.ai_jobs
  for select to authenticated
  using (private.is_business_member(business_id));
