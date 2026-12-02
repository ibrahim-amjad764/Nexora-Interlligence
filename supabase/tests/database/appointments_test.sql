-- pgTAP: Phase 7 appointments RLS. Run: supabase test db
BEGIN;
SELECT plan(14);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('99999999-9999-9999-9999-999999999999','00000000-0000-0000-0000-000000000000','authenticated','authenticated','ap-owner@example.com','',now(),now(),now()),
       ('99999999-9999-9999-9999-999999999998','00000000-0000-0000-0000-000000000000','authenticated','authenticated','ap-member@example.com','',now(),now(),now()),
       ('99999999-9999-9999-9999-999999999997','00000000-0000-0000-0000-000000000000','authenticated','authenticated','ap-other@example.com','',now(),now(),now());

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';
SET LOCAL request.jwt.claims = '{"sub":"99999999-9999-9999-9999-999999999999","role":"authenticated"}';
SELECT public.create_business('Appt Biz');
RESET ROLE;

SET LOCAL ROLE service_role;
INSERT INTO public.business_members (business_id, user_id, role)
VALUES ((SELECT id FROM public.businesses WHERE name='Appt Biz'),'99999999-9999-9999-9999-999999999998','member');
RESET ROLE;

SELECT has_table('public','appointments','appointments table');
SELECT ok((SELECT count(*) FROM pg_indexes WHERE tablename='appointments' AND indexname='appointments_starts_idx')=1,'starts index');
SELECT has_trigger('public','appointments','appointments_set_updated_at','updated_at trigger');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';
SET LOCAL request.jwt.claims = '{"sub":"99999999-9999-9999-9999-999999999999","role":"authenticated"}';
SELECT lives_ok($$INSERT INTO public.appointments (business_id,customer_name,starts_at,ends_at) VALUES ((SELECT id FROM public.businesses WHERE name='Appt Biz'),'Ali','2026-12-10 10:00+00','2026-12-10 11:00+00')$$,'owner insert');
SELECT throws_ok($$INSERT INTO public.appointments (business_id,customer_name,starts_at,ends_at) VALUES ((SELECT id FROM public.businesses WHERE name='Appt Biz'),'Bad','2026-12-10 11:00+00','2026-12-10 10:00+00')$$,'23514',null,'ends<=starts rejected');
SELECT throws_ok($$INSERT INTO public.appointments (business_id,customer_name,starts_at,ends_at,status) VALUES ((SELECT id FROM public.businesses WHERE name='Appt Biz'),'Bad2','2026-12-11 10:00+00','2026-12-11 11:00+00','pending')$$,'23514',null,'bad status rejected');

SET LOCAL request.jwt.claim.sub = '99999999-9999-9999-9999-999999999998';
SET LOCAL request.jwt.claims = '{"sub":"99999999-9999-9999-9999-999999999998","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.appointments),1,'member reads');
SELECT throws_ok($$INSERT INTO public.appointments (business_id,customer_name,starts_at,ends_at) VALUES ((SELECT id FROM public.businesses WHERE name='Appt Biz'),'X','2026-12-12 10:00+00','2026-12-12 11:00+00')$$,'42501',null,'member insert denied');
SELECT lives_ok($$UPDATE public.appointments SET status='cancelled'$$,'member update no-ops');
SELECT is((SELECT count(*)::int FROM public.appointments WHERE status='cancelled'),0,'member update no effect');

SET LOCAL request.jwt.claim.sub = '99999999-9999-9999-9999-999999999997';
SET LOCAL request.jwt.claims = '{"sub":"99999999-9999-9999-9999-999999999997","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.appointments),0,'outsider sees nothing');

SET LOCAL request.jwt.claim.sub = '99999999-9999-9999-9999-999999999999';
SET LOCAL request.jwt.claims = '{"sub":"99999999-9999-9999-9999-999999999999","role":"authenticated"}';
SELECT lives_ok($$UPDATE public.appointments SET status='completed'$$,'owner status update');
SELECT lives_ok($$DELETE FROM public.appointments$$,'owner delete');
SELECT is((SELECT count(*)::int FROM public.appointments),0,'empty after delete');

SELECT * FROM finish();
ROLLBACK;
