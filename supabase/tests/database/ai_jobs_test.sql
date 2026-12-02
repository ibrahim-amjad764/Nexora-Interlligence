-- pgTAP tests for P4.2 ai_jobs queue. Run: supabase test db
BEGIN;
SELECT plan(35);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('88888888-8888-8888-8888-888888888888','00000000-0000-0000-0000-000000000000','authenticated','authenticated','aj-owner@example.com','',now(),now(),now());

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '88888888-8888-8888-8888-888888888888';
SET LOCAL request.jwt.claims = '{"sub":"88888888-8888-8888-8888-888888888888","role":"authenticated"}';
SELECT public.create_business('AJ Test Biz');
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT public.create_whatsapp_connection(
  (SELECT id FROM public.businesses WHERE name='AJ Test Biz'),'WABA-AJ','PNID-AJ','+1555','TOK','88888888-8888-8888-8888-888888888888'::uuid,null);
RESET ROLE;
UPDATE public.whatsapp_connections SET status='active' WHERE phone_number_id='PNID-AJ';

SET LOCAL ROLE service_role;
SELECT lives_ok($$SELECT public.ingest_whatsapp_message('PNID-AJ','15550000001',null,'wamid.AJ1','text','hi','inbound','received',now())$$,'fixture msg');
SELECT lives_ok($$SELECT public.ingest_whatsapp_message('PNID-AJ','15550000002',null,'wamid.AJ2','text','yo','inbound','received',now())$$,'fixture msg2');
SELECT lives_ok($$SELECT public.ingest_whatsapp_message('PNID-AJ','15550000003',null,'wamid.AJ3','text','sup','inbound','received',now())$$,'fixture msg3');
RESET ROLE;

-- 1-7 schema & privileges
SELECT has_table('public','ai_jobs','ai_jobs exists');
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid='public.ai_jobs'::regclass),'RLS enabled');
SELECT function_privs_are('public','enqueue_ai_job',ARRAY['text'],'service_role',ARRAY['EXECUTE'],'enqueue svc exec');
SELECT function_privs_are('public','claim_ai_job',ARRAY[]::text[],'service_role',ARRAY['EXECUTE'],'claim svc exec');
SELECT function_privs_are('public','claim_ai_job',ARRAY[]::text[],'authenticated','{}'::text[],'claim auth denied');
SELECT function_privs_are('public','enqueue_ai_job',ARRAY['text'],'authenticated','{}'::text[],'enqueue auth denied');
SELECT function_privs_are('public','enqueue_ai_job',ARRAY['text'],'anon','{}'::text[],'enqueue anon denied');

-- 8-14 enqueue
SET LOCAL ROLE service_role;
SELECT isnt(public.enqueue_ai_job('wamid.AJ1'), null, 'enqueue returns job id');
SELECT is(public.enqueue_ai_job('wamid.AJ1'), (SELECT id FROM public.ai_jobs LIMIT 1), 'dup enqueue idempotent same job');
SELECT is((SELECT count(*)::int FROM public.ai_jobs), 1, 'still one job');
SELECT isnt(public.enqueue_ai_job('wamid.AJ2'), null, 'enqueue msg2 returns a job id');
SELECT isnt(public.enqueue_ai_job('wamid.AJ3'), null, 'enqueue msg3 returns a job id');
RESET ROLE;
SELECT is(public.enqueue_ai_job('wamid.NOPE'), null, 'unknown wamid -> null');
SELECT is(public.enqueue_ai_job(''), null, 'empty wamid -> null');
SELECT is((SELECT count(*)::int FROM public.ai_jobs), 3, 'three jobs total');

-- member SELECT visibility
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '88888888-8888-8888-8888-888888888888';
SET LOCAL request.jwt.claims = '{"sub":"88888888-8888-8888-8888-888888888888","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.ai_jobs), 3, 'owner member can SELECT jobs');
RESET ROLE;

-- 15-24 claim + complete (status-filtered — two jobs exist)
SET LOCAL ROLE service_role;
SELECT is((SELECT count(*)::int FROM public.claim_ai_job()), 1, 'claim returns 1 job');
SELECT is((SELECT count(*)::int FROM public.ai_jobs WHERE status='processing'), 1, 'one job processing');
SELECT ok((SELECT attempts FROM public.ai_jobs WHERE status='processing' LIMIT 1) = 1, 'attempts incremented');
SELECT lives_ok($$SELECT public.complete_ai_job((SELECT id FROM public.ai_jobs WHERE status='processing' LIMIT 1),'reply text','{"totalTokens":5}'::jsonb)$$,'complete ok');
SELECT is((SELECT status FROM public.ai_jobs WHERE status='generated' LIMIT 1), 'generated', '-> generated');
SELECT is((SELECT result_text FROM public.ai_jobs WHERE status='generated' LIMIT 1), 'reply text', 'result stored');
SELECT is((SELECT usage->>'totalTokens' FROM public.ai_jobs WHERE status='generated' LIMIT 1), '5', 'usage stored');
SELECT is((SELECT count(*)::int FROM public.claim_ai_job()), 1, 'second claim gets other job');

-- 25-32 fail + stale requeue
SELECT lives_ok($$SELECT public.fail_ai_job((SELECT id FROM public.ai_jobs WHERE status='processing' LIMIT 1),'rate_limited',true)$$,'fail retryable');
SELECT is((SELECT count(*)::int FROM public.ai_jobs WHERE status='queued' AND last_error='rate_limited'), 1, 'retryable -> requeued');
SELECT ok((SELECT bool_and(run_after > now()) FROM public.ai_jobs WHERE status='queued' AND last_error='rate_limited'), 'backoff run_after future');
SELECT is((SELECT count(*)::int FROM public.claim_ai_job()), 1, 'third claim for terminal-fail job');
SELECT lives_ok($$SELECT public.fail_ai_job((SELECT id FROM public.ai_jobs WHERE status='processing' LIMIT 1),'invalid_key',false)$$,'fail terminal');
SELECT is((SELECT count(*)::int FROM public.ai_jobs WHERE status='failed' AND last_error='invalid_key'), 1, 'non-retryable -> failed');
UPDATE public.ai_jobs SET status='processing' WHERE status='queued';
SELECT is(public.requeue_stale_ai_jobs(interval '-1 hour'), 1, 'stale requeue count');
SELECT is((SELECT count(*)::int FROM public.ai_jobs WHERE status='queued' AND last_error='rate_limited'), 1, 'stale -> queued');

SELECT * FROM finish();
ROLLBACK;
