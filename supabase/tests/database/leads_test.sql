-- pgTAP: P6.5 leads RLS. Run: supabase test db
BEGIN;
SELECT plan(15);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('88888888-8888-8888-8888-888888888888','00000000-0000-0000-0000-000000000000','authenticated','authenticated','l-owner@example.com','',now(),now(),now()),
       ('88888888-8888-8888-8888-888888888887','00000000-0000-0000-0000-000000000000','authenticated','authenticated','l-member@example.com','',now(),now(),now()),
       ('88888888-8888-8888-8888-888888888886','00000000-0000-0000-0000-000000000000','authenticated','authenticated','l-other@example.com','',now(),now(),now());

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '88888888-8888-8888-8888-888888888888';
SET LOCAL request.jwt.claims = '{"sub":"88888888-8888-8888-8888-888888888888","role":"authenticated"}';
SELECT public.create_business('Lead Biz');
RESET ROLE;

SET LOCAL ROLE service_role;
INSERT INTO public.business_members (business_id, user_id, role)
VALUES ((SELECT id FROM public.businesses WHERE name='Lead Biz'),'88888888-8888-8888-8888-888888888887','member');
RESET ROLE;

SELECT has_table('public','leads','leads table');
SELECT ok((SELECT count(*) FROM pg_indexes WHERE tablename='leads' AND indexname='leads_scope_idx')=1,'scope index');
SELECT has_trigger('public','leads','leads_set_updated_at','updated_at trigger');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '88888888-8888-8888-8888-888888888888';
SET LOCAL request.jwt.claims = '{"sub":"88888888-8888-8888-8888-888888888888","role":"authenticated"}';
SELECT lives_ok($$INSERT INTO public.leads (business_id,name,status) VALUES ((SELECT id FROM public.businesses WHERE name='Lead Biz'),'Ali','new')$$,'owner insert');
SELECT throws_ok($$INSERT INTO public.leads (business_id,name,status) VALUES ((SELECT id FROM public.businesses WHERE name='Lead Biz'),'Bad','won')$$,'23514',null,'bad status rejected');
SELECT lives_ok($$INSERT INTO public.leads (business_id,name,email,phone) VALUES ((SELECT id FROM public.businesses WHERE name='Lead Biz'),'Sara','S@X.com','123')$$,'second lead defaults');

SET LOCAL request.jwt.claim.sub = '88888888-8888-8888-8888-888888888887';
SET LOCAL request.jwt.claims = '{"sub":"88888888-8888-8888-8888-888888888887","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.leads),2,'member reads');
SELECT throws_ok($$INSERT INTO public.leads (business_id,name) VALUES ((SELECT id FROM public.businesses WHERE name='Lead Biz'),'X')$$,'42501',null,'member insert denied');
SELECT lives_ok($$UPDATE public.leads SET status='lost'$$,'member update no-ops via RLS');
SELECT is((SELECT count(*)::int FROM public.leads WHERE status='lost'),0,'member update had no effect');

SET LOCAL request.jwt.claim.sub = '88888888-8888-8888-8888-888888888886';
SET LOCAL request.jwt.claims = '{"sub":"88888888-8888-8888-8888-888888888886","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.leads),0,'outsider sees nothing');

SET LOCAL request.jwt.claim.sub = '88888888-8888-8888-8888-888888888888';
SET LOCAL request.jwt.claims = '{"sub":"88888888-8888-8888-8888-888888888888","role":"authenticated"}';
SELECT lives_ok($$UPDATE public.leads SET status='qualified' WHERE name='Ali'$$,'owner status update');
SELECT is((SELECT status FROM public.leads WHERE name='Ali'),'qualified','status persisted');
SELECT lives_ok($$DELETE FROM public.leads WHERE name='Sara'$$,'owner delete');
SELECT is((SELECT count(*)::int FROM public.leads),1,'one left');

SELECT * FROM finish();
ROLLBACK;
