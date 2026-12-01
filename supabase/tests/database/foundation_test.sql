-- pgTAP tests for the Phase 1 foundation schema.
-- Run with: supabase test db
--
-- Role simulation: `set local role` + `request.jwt.claims` GUCs mimic what
-- PostgREST sets for real authenticated/anon requests, so auth.uid() and
-- RLS behave exactly as they would in production.

BEGIN;
SELECT plan(19);

-- ---------------------------------------------------------------------------
-- Fixtures: three auth users (created as postgres, before any role switch)
--   A = business owner   B = non-member   M = plain member
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email,
  encrypted_password, email_confirmed_at, created_at, updated_at
) values
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'owner@example.com', '', now(), now(), now()),
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'outsider@example.com', '', now(), now(), now()),
  ('33333333-3333-3333-3333-333333333333', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'member@example.com', '', now(), now(), now());

-- ---------------------------------------------------------------------------
-- 1-3. Tables exist
-- ---------------------------------------------------------------------------

SELECT has_table('public', 'businesses', 'businesses table exists');
SELECT has_table('public', 'business_members', 'business_members table exists');
SELECT has_table('public', 'business_settings', 'business_settings table exists');

-- ---------------------------------------------------------------------------
-- 4-6. RLS enabled on all three tables
-- ---------------------------------------------------------------------------

SELECT ok(
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.businesses'::regclass),
  'RLS enabled on businesses');
SELECT ok(
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.business_members'::regclass),
  'RLS enabled on business_members');
SELECT ok(
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.business_settings'::regclass),
  'RLS enabled on business_settings');

-- ---------------------------------------------------------------------------
-- 7-10. Authenticated user A creates a business via create_business()
-- ---------------------------------------------------------------------------

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
SET LOCAL request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

SELECT lives_ok(
  $$SELECT public.create_business('Acme Corp')$$,
  'authenticated user can create a business');

SELECT is(
  (SELECT count(*)::int FROM public.business_members
    WHERE user_id = '11111111-1111-1111-1111-111111111111'::uuid AND role = 'owner'),
  1,
  'owner membership row auto-created');

SELECT is(
  (SELECT count(*)::int FROM public.business_settings),
  1,
  'business_settings row auto-created');

SELECT is(
  (SELECT name FROM public.businesses),
  'Acme Corp',
  'member can read their own business');

RESET ROLE;

-- ---------------------------------------------------------------------------
-- 11. anon role cannot execute create_business (EXECUTE revoked)
-- ---------------------------------------------------------------------------

SET LOCAL ROLE anon;
SET LOCAL request.jwt.claim.sub = '';
SET LOCAL request.jwt.claims = '{}';

SELECT throws_ok(
  $$SELECT public.create_business('Nope Inc')$$,
  '42501',
  'permission denied for function create_business',
  'anon cannot create a business');

RESET ROLE;

-- ---------------------------------------------------------------------------
-- 12. authenticated role without a JWT identity cannot create a business
-- ---------------------------------------------------------------------------

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '';
SET LOCAL request.jwt.claims = '{}';

SELECT throws_ok(
  $$SELECT public.create_business('Ghost Ltd')$$,
  '28000',
  'Not authenticated',
  'request without auth.uid() cannot create a business');

RESET ROLE;

-- ---------------------------------------------------------------------------
-- 13-15. Non-member user B cannot read another tenant's data
-- ---------------------------------------------------------------------------

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
SET LOCAL request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';

SELECT is_empty(
  $$SELECT * FROM public.businesses$$,
  'non-member cannot read businesses');

SELECT is_empty(
  $$SELECT * FROM public.business_members$$,
  'non-member cannot read business_members');

SELECT is_empty(
  $$SELECT * FROM public.business_settings$$,
  'non-member cannot read another tenant''s settings');

RESET ROLE;

-- ---------------------------------------------------------------------------
-- Fixture: add user M as a plain 'member' of the business (as postgres)
-- ---------------------------------------------------------------------------

INSERT INTO public.business_members (business_id, user_id, role)
SELECT id, '33333333-3333-3333-3333-333333333333'::uuid, 'member'
FROM public.businesses;

-- ---------------------------------------------------------------------------
-- 16-17. Plain member M: can read, but cannot elevate their own role
-- ---------------------------------------------------------------------------

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
SET LOCAL request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}';

SELECT isnt_empty(
  $$SELECT * FROM public.businesses$$,
  'member can read their business');

SELECT throws_ok(
  $$UPDATE public.business_members SET role = 'admin'
    WHERE user_id = '33333333-3333-3333-3333-333333333333'::uuid$$,
  '42501',
  'permission denied for table business_members',
  'member cannot grant themselves an elevated role');

RESET ROLE;

-- ---------------------------------------------------------------------------
-- 18-19. Even an owner cannot rewrite protected columns (column-level grants)
-- ---------------------------------------------------------------------------

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
SET LOCAL request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

SELECT throws_ok(
  $$UPDATE public.businesses SET created_at = now() - interval '1 day'$$,
  '42501',
  'permission denied for table businesses',
  'owner cannot update businesses.created_at');

SELECT throws_ok(
  $$UPDATE public.business_settings SET business_id = gen_random_uuid()$$,
  '42501',
  'permission denied for table business_settings',
  'owner cannot update business_settings.business_id');

RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
