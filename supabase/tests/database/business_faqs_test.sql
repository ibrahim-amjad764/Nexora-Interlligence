-- pgTAP: P4.3 business_faqs RLS + context RPCs. Run: supabase test db
BEGIN;
SELECT plan(26);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('99999999-9999-9999-9999-999999999999','00000000-0000-0000-0000-000000000000','authenticated','authenticated','faq-owner@example.com','',now(),now(),now()),
       ('99999999-9999-9999-9999-999999999998','00000000-0000-0000-0000-000000000000','authenticated','authenticated','faq-other@example.com','',now(),now(),now());

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';
SET LOCAL request.jwt.claims = '{"sub":"99999999-9999-9999-9999-999999999999","role":"authenticated"}';
SELECT public.create_business('FAQ Biz A');
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '99999999-9999-9999-9999-999999999998';
SET LOCAL request.jwt.claims = '{"sub":"99999999-9999-9999-9999-999999999998","role":"authenticated"}';
SELECT public.create_business('FAQ Biz B');
RESET ROLE;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';
SET LOCAL request.jwt.claims = '{"sub":"99999999-9999-9999-9999-999999999999","role":"authenticated"}';

-- 1-6 table + RLS + write policies
SELECT has_table('public','business_faqs','business_faqs exists');
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid='public.business_faqs'::regclass),'RLS enabled');
SELECT lives_ok($$INSERT INTO public.business_faqs (business_id,question,answer,sort_order) VALUES ((SELECT id FROM public.businesses WHERE name='FAQ Biz A'),'Hours?','9-6',1)$$,'owner insert ok');
SELECT lives_ok($$INSERT INTO public.business_faqs (business_id,question,answer,is_active) VALUES ((SELECT id FROM public.businesses WHERE name='FAQ Biz A'),'Wifi?','Free wifi',true)$$,'second faq');
SELECT throws_ok($$INSERT INTO public.business_faqs (business_id,question,answer) VALUES ((SELECT id FROM public.businesses WHERE name='FAQ Biz B'),'x','y')$$,'42501',null,'cross-tenant insert denied');
SELECT is((SELECT count(*)::int FROM public.business_faqs), 2, 'owner sees own 2 faqs');

-- 7-10 member of A cannot write B's faqs even if member — simulate by checking B invisible
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '99999999-9999-9999-9999-999999999998';
SET LOCAL request.jwt.claims = '{"sub":"99999999-9999-9999-9999-999999999998","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.business_faqs), 0, 'biz B owner sees none of A');
RESET ROLE;

-- 11-14 length checks
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';
SET LOCAL request.jwt.claims = '{"sub":"99999999-9999-9999-9999-999999999999","role":"authenticated"}';
SELECT throws_ok($$INSERT INTO public.business_faqs (business_id,question,answer) VALUES ((SELECT id FROM public.businesses WHERE name='FAQ Biz A'),'','ans')$$,'23514',null,'empty question rejected');
SELECT throws_ok($$INSERT INTO public.business_faqs (business_id,question,answer) VALUES ((SELECT id FROM public.businesses WHERE name='FAQ Biz A'),'q',repeat('x',2001))$$,'23514',null,'answer >2000 rejected');
SELECT lives_ok($$UPDATE public.business_faqs SET is_active=false WHERE question='Wifi?'$$,'owner update ok');
SELECT is((SELECT count(*)::int FROM public.business_faqs WHERE is_active), 1, 'inactive filtered in count');

-- fixture: whatsapp conn + inbound message -> ai_job for context RPCs
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT public.create_whatsapp_connection((SELECT id FROM public.businesses WHERE name='FAQ Biz A'),'WABA-F','PNID-F','+1','TOK','99999999-9999-9999-9999-999999999999'::uuid,null);
UPDATE public.whatsapp_connections SET status='active' WHERE phone_number_id='PNID-F';
SELECT public.ingest_whatsapp_message('PNID-F','1555',null,'wamid.F1','text','hello','inbound','received',now());
SELECT public.enqueue_ai_job('wamid.F1');
SELECT lives_ok($$INSERT INTO public.business_faqs (business_id,question,answer,sort_order) VALUES ((SELECT id FROM public.businesses WHERE name='FAQ Biz A'),'Active Q','Active A',2)$$,'svc faq insert');
RESET ROLE;

-- 15-22 context RPCs (service_role only)
SET LOCAL ROLE service_role;
SELECT is((SELECT count(*)::int FROM public.ai_job_faqs((SELECT id FROM public.ai_jobs LIMIT 1))), 2, 'ai_job_faqs returns only active');
SELECT is((SELECT question FROM public.ai_job_faqs((SELECT id FROM public.ai_jobs LIMIT 1)) LIMIT 1), 'Hours?', 'faq order by sort_order');
SELECT is((SELECT count(*)::int FROM public.ai_job_history((SELECT id FROM public.ai_jobs LIMIT 1))), 1, 'history returns message');
SELECT is((SELECT direction FROM public.ai_job_history((SELECT id FROM public.ai_jobs LIMIT 1)) LIMIT 1), 'inbound', 'history direction');
SELECT is((SELECT name FROM public.ai_job_business((SELECT id FROM public.ai_jobs LIMIT 1))), 'FAQ Biz A', 'business name resolved');
SELECT is((SELECT business_id FROM public.ai_job_business((SELECT id FROM public.ai_jobs LIMIT 1))), (SELECT business_id FROM public.ai_jobs LIMIT 1), 'business_id matches job');
SELECT function_privs_are('public','ai_job_faqs',ARRAY['uuid'],'authenticated','{}'::text[],'faqs rpc auth denied');
SELECT function_privs_are('public','ai_job_history',ARRAY['uuid','integer'],'service_role',ARRAY['EXECUTE'],'history svc exec');

-- 23-28 history bound + truncation + grants
SELECT lives_ok($$SELECT public.ai_job_history((SELECT id FROM public.ai_jobs LIMIT 1), 999)$$,'limit clamped no error');
SELECT lives_ok($$SELECT public.ai_job_history((SELECT id FROM public.ai_jobs LIMIT 1), -5)$$,'negative limit clamped');
SELECT is((SELECT count(*)::int FROM public.ai_job_faqs('00000000-0000-0000-0000-000000000000')), 0, 'unknown job -> empty faqs');
SELECT is((SELECT count(*)::int FROM public.ai_job_business('00000000-0000-0000-0000-000000000000')), 0, 'unknown job -> empty business');
SELECT function_privs_are('public','ai_job_business',ARRAY['uuid'],'anon','{}'::text[],'business rpc anon denied');
SELECT function_privs_are('public','ai_job_faqs',ARRAY['uuid'],'service_role',ARRAY['EXECUTE'],'faqs svc exec');

SELECT * FROM finish();
ROLLBACK;
