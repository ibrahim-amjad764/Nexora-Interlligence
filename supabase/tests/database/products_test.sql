-- pgTAP: P6.4 products RLS. Run: supabase test db
BEGIN;
SELECT plan(14);

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values ('77777777-7777-7777-7777-777777777777','00000000-0000-0000-0000-000000000000','authenticated','authenticated','p-owner@example.com','',now(),now(),now()),
       ('77777777-7777-7777-7777-777777777776','00000000-0000-0000-0000-000000000000','authenticated','authenticated','p-member@example.com','',now(),now(),now()),
       ('77777777-7777-7777-7777-777777777775','00000000-0000-0000-0000-000000000000','authenticated','authenticated','p-other@example.com','',now(),now(),now());

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '77777777-7777-7777-7777-777777777777';
SET LOCAL request.jwt.claims = '{"sub":"77777777-7777-7777-7777-777777777777","role":"authenticated"}';
SELECT public.create_business('Prod Biz');
RESET ROLE;

SET LOCAL ROLE service_role;
INSERT INTO public.business_members (business_id, user_id, role)
VALUES ((SELECT id FROM public.businesses WHERE name='Prod Biz'),'77777777-7777-7777-7777-777777777776','member');
RESET ROLE;

-- 1-4 schema
SELECT has_table('public','products','products table');
SELECT has_column('public','products','is_active','is_active col');
SELECT ok((SELECT count(*) FROM pg_indexes WHERE tablename='products' AND indexname='products_scope_idx')=1,'scope index');

-- 5-8 owner write + constraints
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '77777777-7777-7777-7777-777777777777';
SET LOCAL request.jwt.claims = '{"sub":"77777777-7777-7777-7777-777777777777","role":"authenticated"}';
SELECT throws_ok($$INSERT INTO public.products (business_id,name,price,currency) VALUES ((SELECT id FROM public.businesses WHERE name='Prod Biz'),'Latte',4.50,'usd')$$,'23514',null,'lowercase currency rejected');
RESET ROLE;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '77777777-7777-7777-7777-777777777777';
SET LOCAL request.jwt.claims = '{"sub":"77777777-7777-7777-7777-777777777777","role":"authenticated"}';
SELECT lives_ok($$INSERT INTO public.products (business_id,name,price,currency) VALUES ((SELECT id FROM public.businesses WHERE name='Prod Biz'),'Latte',4.50,'USD')$$,'owner insert ok');
SELECT lives_ok($$INSERT INTO public.products (business_id,name) VALUES ((SELECT id FROM public.businesses WHERE name='Prod Biz'),'Cake')$$,'second insert ok (defaults)');
SELECT throws_ok($$INSERT INTO public.products (business_id,name,price) VALUES ((SELECT id FROM public.businesses WHERE name='Prod Biz'),'Bad',-5)$$,'23514',null,'negative price rejected');

-- member read ok, write denied
SET LOCAL request.jwt.claim.sub = '77777777-7777-7777-7777-777777777776';
SET LOCAL request.jwt.claims = '{"sub":"77777777-7777-7777-7777-777777777776","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.products),2,'member can read');
SELECT throws_ok($$INSERT INTO public.products (business_id,name) VALUES ((SELECT id FROM public.businesses WHERE name='Prod Biz'),'X')$$,'42501',null,'member insert denied');

-- outsider isolation
SET LOCAL request.jwt.claim.sub = '77777777-7777-7777-7777-777777777775';
SET LOCAL request.jwt.claims = '{"sub":"77777777-7777-7777-7777-777777777775","role":"authenticated"}';
SELECT is((SELECT count(*)::int FROM public.products),0,'outsider sees nothing');
RESET ROLE;

-- updated_at trigger
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '77777777-7777-7777-7777-777777777777';
SET LOCAL request.jwt.claims = '{"sub":"77777777-7777-7777-7777-777777777777","role":"authenticated"}';
SELECT lives_ok($$UPDATE public.products SET name='Latte Large' WHERE name='Latte'$$,'owner update ok');
SELECT has_trigger('public','products','products_set_updated_at','updated_at trigger exists');
SELECT lives_ok($$DELETE FROM public.products WHERE name='Cake'$$,'owner delete ok');
SELECT is((SELECT count(*)::int FROM public.products),1,'one product left');

SELECT * FROM finish();
ROLLBACK;
