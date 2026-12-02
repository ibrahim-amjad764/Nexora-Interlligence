-- pgTAP: P4.4 ai_jobs send lifecycle. Run: supabase test db
BEGIN;
SELECT plan(29);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('77777777-7777-7777-7777-777777777777','00000000-0000-0000-0000-000000000000','authenticated','authenticated','send-owner@example.com','',now(),now(),now());

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '77777777-7777-7777-7777-777777777777';
SET LOCAL request.jwt.claims = '{"sub":"77777777-7777-7777-7777-777777777777","role":"authenticated"}';
SELECT public.create_business('Send Biz');
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT public.create_whatsapp_connection((SELECT id FROM public.businesses WHERE name='Send Biz'),'WABA-S','PNID-S','+1','TOK','77777777-7777-7777-7777-777777777777'::uuid,null);
UPDATE public.whatsapp_connections SET status='active' WHERE phone_number_id='PNID-S';
SELECT public.ingest_whatsapp_message('PNID-S','1555',null,'wamid.S1','text','hi','inbound','received',now());
SELECT public.enqueue_ai_job('wamid.S1');
SELECT public.claim_ai_job();
SELECT public.complete_ai_job((SELECT id FROM public.ai_jobs LIMIT 1),'AI reply','{"totalTokens":9}'::jsonb);
RESET ROLE;

-- 1-6 schema
SELECT has_column('public','ai_jobs','send_attempts','send_attempts col');
SELECT has_column('public','ai_jobs','send_run_after','send_run_after col');
SELECT ok((SELECT send_attempts FROM public.ai_jobs LIMIT 1) = 0, 'send_attempts starts 0');
SELECT ok((SELECT status FROM public.ai_jobs LIMIT 1) = 'generated', 'job is generated');
SELECT ok((SELECT result_text FROM public.ai_jobs LIMIT 1) = 'AI reply', 'result_text stored');
SELECT ok((SELECT send_run_after <= now() FROM public.ai_jobs LIMIT 1), 'send lease initially claimable');

-- 7-13 send context + claim
SET LOCAL ROLE service_role;
SELECT is((SELECT wa_id FROM public.ai_job_send_context((SELECT id FROM public.ai_jobs LIMIT 1))), '1555', 'send ctx wa_id');
SELECT is((SELECT phone_number_id FROM public.ai_job_send_context((SELECT id FROM public.ai_jobs LIMIT 1))), 'PNID-S', 'send ctx pnid');
SELECT ok((SELECT access_token IS NOT NULL FROM public.ai_job_send_context((SELECT id FROM public.ai_jobs LIMIT 1))), 'vault token resolved');
SELECT is((SELECT count(*)::int FROM public.claim_send_ai_job()), 1, 'claim send returns 1');
SELECT ok((SELECT send_attempts FROM public.ai_jobs LIMIT 1) = 1, 'send_attempts incremented');
SELECT ok((SELECT send_run_after > now() FROM public.ai_jobs LIMIT 1), 'lease pushed 2min');
SELECT is((SELECT count(*)::int FROM public.claim_send_ai_job()), 0, 'in-flight lease blocks second claim');

-- 14-18 record sent (atomic) + replay
SELECT lives_ok($$SELECT public.record_ai_reply_sent((SELECT id FROM public.ai_jobs LIMIT 1),'wamid.OUT1')$$,'record sent ok');
SELECT is((SELECT status FROM public.ai_jobs LIMIT 1), 'completed', '-> completed');
SELECT ok((SELECT sent_at IS NOT NULL FROM public.ai_jobs LIMIT 1), 'sent_at set');
SELECT is((SELECT count(*)::int FROM public.messages WHERE direction='outbound' AND wa_message_id='wamid.OUT1'), 1, 'outbound row persisted');
SELECT is((SELECT body FROM public.messages WHERE wa_message_id='wamid.OUT1'), 'AI reply', 'outbound body = result_text');

-- replay safety on a fresh generated job
SELECT public.ingest_whatsapp_message('PNID-S','1555',null,'wamid.S2','text','again','inbound','received',now());
SELECT public.enqueue_ai_job('wamid.S2');
SELECT public.claim_ai_job();
SELECT public.complete_ai_job((SELECT id FROM public.ai_jobs WHERE status='processing' LIMIT 1),'reply2',null);
SELECT lives_ok($$SELECT public.record_ai_reply_sent((SELECT id FROM public.ai_jobs WHERE status='generated' LIMIT 1),'wamid.OUT1')$$,'replay same wamid ok');
SELECT is((SELECT count(*)::int FROM public.messages WHERE wa_message_id='wamid.OUT1'), 1, 'wamid conflict -> no dup row');
SELECT is((SELECT count(*)::int FROM public.ai_jobs WHERE status='completed'), 2, 'replayed job still completed');

-- 19-24 fail_send paths on third job
SELECT public.ingest_whatsapp_message('PNID-S','1555',null,'wamid.S3','text','x','inbound','received',now());
SELECT public.enqueue_ai_job('wamid.S3');
SELECT public.claim_ai_job();
SELECT public.complete_ai_job((SELECT id FROM public.ai_jobs WHERE status='processing' LIMIT 1),'r3',null);
UPDATE public.ai_jobs SET send_run_after=now() WHERE status='generated' AND result_text='r3';
SELECT lives_ok($$SELECT public.fail_send_ai_job((SELECT id FROM public.ai_jobs WHERE result_text='r3'),'rate_limited',true)$$,'fail send retryable');
SELECT is((SELECT status FROM public.ai_jobs WHERE result_text='r3'), 'generated', 'retryable stays generated');
SELECT lives_ok($$SELECT public.fail_send_ai_job((SELECT id FROM public.ai_jobs WHERE result_text='r3'),'invalid_token',false)$$,'fail send terminal');
SELECT is((SELECT status FROM public.ai_jobs WHERE result_text='r3'), 'failed', 'non-retryable -> failed');
SELECT ok((SELECT last_error='invalid_token' FROM public.ai_jobs WHERE result_text='r3'), 'last_error recorded');

SELECT function_privs_are('public','claim_send_ai_job',ARRAY[]::text[],'authenticated','{}'::text[],'claim send auth denied');
SELECT function_privs_are('public','record_ai_reply_sent',ARRAY['uuid','text'],'service_role',ARRAY['EXECUTE'],'record svc exec');
SELECT function_privs_are('public','ai_job_send_context',ARRAY['uuid'],'anon','{}'::text[],'ctx anon denied');

SELECT * FROM finish();
ROLLBACK;
