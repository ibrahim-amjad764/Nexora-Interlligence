-- pgTAP: P6.1 manual reply RPCs. Run: supabase test db
BEGIN;
SELECT plan(21);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('55555555-5555-5555-5555-555555555555','00000000-0000-0000-0000-000000000000','authenticated','authenticated','mr-owner@example.com','',now(),now(),now()),
       ('55555555-5555-5555-5555-555555555554','00000000-0000-0000-0000-000000000000','authenticated','authenticated','mr-member@example.com','',now(),now(),now()),
       ('55555555-5555-5555-5555-555555555553','00000000-0000-0000-0000-000000000000','authenticated','authenticated','mr-other@example.com','',now(),now(),now());

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
SET LOCAL request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","role":"authenticated"}';
SELECT public.create_business('MR Biz');
RESET ROLE;

SET LOCAL ROLE service_role;
INSERT INTO public.business_members (business_id, user_id, role)
VALUES ((SELECT id FROM public.businesses WHERE name='MR Biz'),'55555555-5555-5555-5555-555555555554','member');
SELECT public.create_whatsapp_connection((SELECT id FROM public.businesses WHERE name='MR Biz'),'WABA-M','PNID-M','+1','TOK','55555555-5555-5555-5555-555555555555'::uuid,null);
UPDATE public.whatsapp_connections SET status='active' WHERE phone_number_id='PNID-M';
SELECT public.ingest_whatsapp_message('PNID-M','777',null,'wamid.M1','text','hi','inbound','received',now());
RESET ROLE;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
SET LOCAL request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","role":"authenticated"}';

-- 1-7 send context
SELECT is((SELECT wa_id FROM public.conversation_send_context((SELECT id FROM public.conversations LIMIT 1))), '777', 'ctx wa_id');
SELECT is((SELECT phone_number_id FROM public.conversation_send_context((SELECT id FROM public.conversations LIMIT 1))), 'PNID-M', 'ctx pnid');
SELECT ok((SELECT access_token IS NOT NULL FROM public.conversation_send_context((SELECT id FROM public.conversations LIMIT 1))), 'ctx token resolved');
SELECT is((SELECT handoff_status FROM public.conversation_send_context((SELECT id FROM public.conversations LIMIT 1))), 'ai', 'ctx handoff=ai');

-- member denied
SET LOCAL request.jwt.claim.sub = '55555555-5555-5555-5555-555555555554';
SET LOCAL request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555554","role":"authenticated"}';
SELECT throws_ok($$SELECT * FROM public.conversation_send_context((SELECT id FROM public.conversations LIMIT 1))$$,'42501',null,'member ctx denied');
SELECT throws_ok($$SELECT public.record_manual_reply((SELECT id FROM public.conversations LIMIT 1),'w1','hi')$$,'42501',null,'member record denied');

-- outsider denied
SET LOCAL request.jwt.claim.sub = '55555555-5555-5555-5555-555555555553';
SET LOCAL request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555553","role":"authenticated"}';
SELECT throws_ok($$SELECT * FROM public.conversation_send_context((SELECT id FROM public.conversations LIMIT 1))$$,'P0002',null,'outsider ctx denied (RLS hides row)');

-- owner ok
SET LOCAL request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
SET LOCAL request.jwt.claims = '{"sub":"55555555-5555-5555-5555-555555555555","role":"authenticated"}';

-- 8-14 record manual reply
SELECT lives_ok($$SELECT public.record_manual_reply((SELECT id FROM public.conversations LIMIT 1),'wamid.OUT.M1','hello agent')$$,'record ok');
SELECT is((SELECT handoff_status FROM public.conversations LIMIT 1), 'human', 'auto-handoff to human');
SELECT ok((SELECT handoff_by='55555555-5555-5555-5555-555555555555'::uuid FROM public.conversations LIMIT 1), 'handoff_by set');
SELECT is((SELECT count(*)::int FROM public.messages WHERE direction='outbound' AND wa_message_id='wamid.OUT.M1'), 1, 'outbound row');
SELECT is((SELECT body FROM public.messages WHERE wa_message_id='wamid.OUT.M1'), 'hello agent', 'body stored');
SELECT ok((SELECT last_message_preview='hello agent' FROM public.conversations LIMIT 1), 'preview updated');
SELECT lives_ok($$SELECT public.record_manual_reply((SELECT id FROM public.conversations LIMIT 1),'wamid.OUT.M1','hello agent')$$,'replay same wamid ok');
SELECT is((SELECT count(*)::int FROM public.messages WHERE wa_message_id='wamid.OUT.M1'), 1, 'wamid conflict no dup');

-- 15-17 validation
SELECT throws_ok($$SELECT public.record_manual_reply((SELECT id FROM public.conversations LIMIT 1),'','x')$$,'22023',null,'empty wamid rejected');
SELECT throws_ok($$SELECT public.record_manual_reply((SELECT id FROM public.conversations LIMIT 1),'w2','  ')$$,'22023',null,'blank body rejected');
SELECT throws_ok($$SELECT public.record_manual_reply('00000000-0000-0000-0000-000000000000','w3','x')$$,'P0002',null,'unknown conv rejected');

-- 18-20 grants
SELECT function_privs_are('public','conversation_send_context',ARRAY['uuid'],'authenticated',ARRAY['EXECUTE'],'ctx auth exec');
SELECT function_privs_are('public','record_manual_reply',ARRAY['uuid','text','text'],'anon','{}'::text[],'record anon denied');
SELECT function_privs_are('public','record_manual_reply',ARRAY['uuid','text','text'],'service_role','{}'::text[],'record svc denied (user-scoped)');

SELECT * FROM finish();
ROLLBACK;
