-- pgTAP: P5.1 conversation handoff. Run: supabase test db
BEGIN;
SELECT plan(21);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('66666666-6666-6666-6666-666666666666','00000000-0000-0000-0000-000000000000','authenticated','authenticated','ho-owner@example.com','',now(),now(),now()),
       ('66666666-6666-6666-6666-666666666665','00000000-0000-0000-0000-000000000000','authenticated','authenticated','ho-member@example.com','',now(),now(),now());

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '66666666-6666-6666-6666-666666666666';
SET LOCAL request.jwt.claims = '{"sub":"66666666-6666-6666-6666-666666666666","role":"authenticated"}';
SELECT public.create_business('Handoff Biz');
RESET ROLE;

-- member (non-admin) joins same business — direct insert needs service_role
SET LOCAL ROLE service_role;
INSERT INTO public.business_members (business_id, user_id, role)
VALUES ((SELECT id FROM public.businesses WHERE name='Handoff Biz'),'66666666-6666-6666-6666-666666666665','member');
RESET ROLE;

-- fixture: connection + two inbound messages (two contacts -> two conversations)
SET LOCAL ROLE service_role;
SELECT public.create_whatsapp_connection((SELECT id FROM public.businesses WHERE name='Handoff Biz'),'WABA-H','PNID-H','+1','TOK','66666666-6666-6666-6666-666666666666'::uuid,null);
UPDATE public.whatsapp_connections SET status='active' WHERE phone_number_id='PNID-H';
SELECT public.ingest_whatsapp_message('PNID-H','111',null,'wamid.H1','text','hi','inbound','received',now());
SELECT public.ingest_whatsapp_message('PNID-H','222',null,'wamid.H2','text','yo','inbound','received',now());
RESET ROLE;

-- 1-6 schema defaults
SELECT has_column('public','conversations','handoff_status','handoff_status col');
SELECT is((SELECT handoff_status FROM public.conversations LIMIT 1), 'ai', 'default handoff_status=ai');
SELECT ok((SELECT handoff_updated_at IS NULL FROM public.conversations LIMIT 1), 'handoff_updated_at null initially');
SELECT ok((SELECT handoff_by IS NULL FROM public.conversations LIMIT 1), 'handoff_by null initially');
SELECT ok((SELECT count(*) FROM public.conversations WHERE business_id=(SELECT id FROM public.businesses WHERE name='Handoff Biz')) = 2, 'two conversations');
SELECT ok((SELECT count(*) FROM public.conversations WHERE business_id=(SELECT id FROM public.businesses WHERE name='Handoff Biz') AND handoff_status='ai') = 2, 'all ai');

-- 7-10 enqueue works while ai
SET LOCAL ROLE service_role;
SELECT isnt(public.enqueue_ai_job('wamid.H1'), null, 'enqueue ok when ai');
SELECT isnt(public.enqueue_ai_job('wamid.H2'), null, 'enqueue ok conv2');
RESET ROLE;
SELECT is((SELECT count(*)::int FROM public.ai_jobs), 2, 'two jobs');

-- 11-15 handoff RPC: member denied, owner ok
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '66666666-6666-6666-6666-666666666665';
SET LOCAL request.jwt.claims = '{"sub":"66666666-6666-6666-6666-666666666665","role":"authenticated"}';
SELECT throws_ok($$SELECT public.set_conversation_handoff((SELECT id FROM public.conversations LIMIT 1),'human')$$,'42501',null,'member role denied');
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '66666666-6666-6666-6666-666666666666';
SET LOCAL request.jwt.claims = '{"sub":"66666666-6666-6666-6666-666666666666","role":"authenticated"}';
SELECT lives_ok($$SELECT public.set_conversation_handoff((SELECT id FROM public.conversations WHERE contact_id=(SELECT id FROM public.whatsapp_contacts WHERE wa_id='111')),'human')$$,'owner handoff ok');
SELECT is((SELECT handoff_status FROM public.conversations WHERE contact_id=(SELECT id FROM public.whatsapp_contacts WHERE wa_id='111')), 'human', 'status=human');
SELECT ok((SELECT handoff_by='66666666-6666-6666-6666-666666666666'::uuid AND handoff_updated_at IS NOT NULL FROM public.conversations WHERE contact_id=(SELECT id FROM public.whatsapp_contacts WHERE wa_id='111')), 'audit fields set');
SELECT throws_ok($$SELECT public.set_conversation_handoff((SELECT id FROM public.conversations LIMIT 1),'bogus')$$,'22023',null,'invalid status rejected');

-- 16-19 enqueue skips human, conv2 unaffected; resume re-enables
SET LOCAL ROLE service_role;
SELECT public.ingest_whatsapp_message('PNID-H','111',null,'wamid.H3','text','more','inbound','received',now());
SELECT is(public.enqueue_ai_job('wamid.H3'), null, 'enqueue skipped when human');
SELECT is((SELECT count(*)::int FROM public.ai_jobs), 2, 'no new job for human thread');
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '66666666-6666-6666-6666-666666666666';
SET LOCAL request.jwt.claims = '{"sub":"66666666-6666-6666-6666-666666666666","role":"authenticated"}';
SELECT lives_ok($$SELECT public.set_conversation_handoff((SELECT id FROM public.conversations WHERE contact_id=(SELECT id FROM public.whatsapp_contacts WHERE wa_id='111')),'ai')$$,'resume ok');
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT isnt(public.enqueue_ai_job('wamid.H3'), null, 'enqueue works after resume');

-- 20-22 context exposes handoff_status
SELECT lives_ok($$SELECT * FROM public.ai_job_context((SELECT id FROM public.ai_jobs LIMIT 1))$$,'context callable');
SELECT is((SELECT handoff_status FROM public.ai_job_context((SELECT id FROM public.ai_jobs LIMIT 1)) LIMIT 1), 'ai', 'context shows ai');
SELECT function_privs_are('public','set_conversation_handoff',ARRAY['uuid','text'],'authenticated',ARRAY['EXECUTE'],'handoff auth exec');

SELECT * FROM finish();
ROLLBACK;
