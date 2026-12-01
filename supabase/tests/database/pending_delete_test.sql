-- pgTAP tests for Step B2.3: delete_pending_whatsapp_connection.
-- Run with: supabase test db
--
-- Covers: signature/grants, auth + owner/admin authorization, pending-only
-- deletion (active/disconnected/error never deleted), Vault secret cleanup
-- atomicity, and lock-ordering vs activate_whatsapp_connection.

BEGIN;
SELECT plan(22);

-- ---------------------------------------------------------------------------
-- Fixtures: O=owner M=member X=outsider of 'PD Biz'
-- Connections (service_role 7-arg): PD-PEND pending, PD-ACT active,
-- PD-DISC disconnected, PD-ERR error.
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email,
  encrypted_password, email_confirmed_at, created_at, updated_at
) values
  ('aaaaaaaa-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'pd-owner@example.com', '', now(), now(), now()),
  ('aaaaaaaa-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'pd-member@example.com', '', now(), now(), now()),
  ('aaaaaaaa-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'pd-outsider@example.com', '', now(), now(), now());

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}';
SELECT public.create_business('PD Biz');
RESET ROLE;

INSERT INTO public.business_members (business_id, user_id, role)
SELECT id, 'aaaaaaaa-0000-0000-0000-000000000002'::uuid, 'member'
FROM public.businesses WHERE name = 'PD Biz';

SET LOCAL ROLE service_role;
SELECT public.create_whatsapp_connection(
  (SELECT id FROM public.businesses WHERE name = 'PD Biz'),
  'WABA-PD', 'PD-PEND', '+15550000001', 'tok-pend',
  'aaaaaaaa-0000-0000-0000-000000000001'::uuid, null);
SELECT public.create_whatsapp_connection(
  (SELECT id FROM public.businesses WHERE name = 'PD Biz'),
  'WABA-PD', 'PD-ACT', '+15550000002', 'tok-act',
  'aaaaaaaa-0000-0000-0000-000000000001'::uuid, null);
SELECT public.create_whatsapp_connection(
  (SELECT id FROM public.businesses WHERE name = 'PD Biz'),
  'WABA-PD', 'PD-DISC', '+15550000003', 'tok-disc',
  'aaaaaaaa-0000-0000-0000-000000000001'::uuid, null);
SELECT public.create_whatsapp_connection(
  (SELECT id FROM public.businesses WHERE name = 'PD Biz'),
  'WABA-PD', 'PD-ERR', '+15550000004', 'tok-err',
  'aaaaaaaa-0000-0000-0000-000000000001'::uuid, null);
SELECT public.activate_whatsapp_connection('PD-ACT');
RESET ROLE;

-- Owner degrades PD-DISC -> disconnected, PD-ERR -> error.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}';
SELECT public.set_whatsapp_connection_status(
  (SELECT id FROM public.whatsapp_connections WHERE phone_number_id='PD-DISC'), 'disconnected');
SELECT public.set_whatsapp_connection_status(
  (SELECT id FROM public.whatsapp_connections WHERE phone_number_id='PD-ERR'), 'error');
RESET ROLE;

-- Capture ids + secret ids as postgres (RLS bypassed) for later assertions.
SELECT id AS pend_id, access_token_secret_id AS pend_secret
  FROM public.whatsapp_connections WHERE phone_number_id='PD-PEND' \gset
SELECT id AS act_id, access_token_secret_id AS act_secret
  FROM public.whatsapp_connections WHERE phone_number_id='PD-ACT' \gset
SELECT id AS disc_id
  FROM public.whatsapp_connections WHERE phone_number_id='PD-DISC' \gset
SELECT id AS err_id
  FROM public.whatsapp_connections WHERE phone_number_id='PD-ERR' \gset

-- ---------------------------------------------------------------------------
-- 1-4. Signature & privilege assertions
-- ---------------------------------------------------------------------------

SELECT has_function(
  'public', 'delete_pending_whatsapp_connection', ARRAY['uuid'],
  'delete_pending_whatsapp_connection(uuid) exists');

SELECT function_privs_are(
  'public', 'delete_pending_whatsapp_connection', ARRAY['uuid'],
  'authenticated', ARRAY['EXECUTE'],
  'authenticated can execute pending delete');

SELECT function_privs_are(
  'public', 'delete_pending_whatsapp_connection', ARRAY['uuid'],
  'anon', '{}'::text[],
  'anon cannot execute pending delete');

SELECT function_privs_are(
  'public', 'delete_pending_whatsapp_connection', ARRAY['uuid'],
  'service_role', '{}'::text[],
  'service_role cannot execute pending delete (revoked in 20261204000000)');

SELECT ok(
  NOT has_function_privilege(
    'public', 'public.delete_pending_whatsapp_connection(uuid)', 'EXECUTE'),
  'PUBLIC cannot execute pending delete');

-- ---------------------------------------------------------------------------
-- 5-8. Authorization rejections
-- ---------------------------------------------------------------------------

SET LOCAL ROLE anon;
SELECT throws_ok(
  $$SELECT public.delete_pending_whatsapp_connection(
      'aaaaaaaa-0000-0000-0000-00000000dead'::uuid)$$,
  '42501');
RESET ROLE;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000002';
SET LOCAL request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000002","role":"authenticated"}';
SELECT throws_ok(
  format('SELECT public.delete_pending_whatsapp_connection(%L::uuid)', :'pend_id'),
  '42501');
RESET ROLE;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000003';
SET LOCAL request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000003","role":"authenticated"}';
SELECT throws_ok(
  format('SELECT public.delete_pending_whatsapp_connection(%L::uuid)', :'pend_id'),
  '42501');
RESET ROLE;

-- unauthenticated: clear claims so auth.uid() is NULL -> 28000
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '';
SET LOCAL request.jwt.claims = '{}';
SELECT throws_ok(
  $$SELECT public.delete_pending_whatsapp_connection(
      'aaaaaaaa-0000-0000-0000-00000000dead'::uuid)$$,
  '28000');
RESET ROLE;

-- ---------------------------------------------------------------------------
-- 9-16. Behavior as owner
-- ---------------------------------------------------------------------------

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}';

SELECT is(
  public.delete_pending_whatsapp_connection('aaaaaaaa-0000-0000-0000-00000000dead'::uuid),
  false, 'nonexistent connection -> false');

SELECT is(
  public.delete_pending_whatsapp_connection(:'pend_id'::uuid),
  true, 'owner deletes pending connection -> true');
RESET ROLE;

SELECT is(
  (SELECT count(*) FROM public.whatsapp_connections WHERE id = :'pend_id'::uuid),
  0::bigint, 'pending connection row deleted');

SELECT is(
  (SELECT count(*) FROM vault.secrets WHERE id = :'pend_secret'::uuid),
  0::bigint, 'pending connection Vault secret deleted atomically');

SET LOCAL ROLE service_role;
SELECT is(public.activate_whatsapp_connection('PD-PEND'), false,
  'activate after pending delete -> false (delete won the lock)');
RESET ROLE;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}';

SELECT is(
  public.delete_pending_whatsapp_connection(:'pend_id'::uuid),
  false, 're-delete of removed connection -> false');

SELECT is(
  public.delete_pending_whatsapp_connection(:'act_id'::uuid),
  false, 'active connection NOT deleted -> false');

SELECT is(
  public.delete_pending_whatsapp_connection(:'disc_id'::uuid),
  false, 'disconnected connection NOT deleted -> false');

SELECT is(
  public.delete_pending_whatsapp_connection(:'err_id'::uuid),
  false, 'error connection NOT deleted -> false');
RESET ROLE;

SELECT is(
  (SELECT count(*) FROM public.whatsapp_connections
   WHERE id IN (:'act_id'::uuid, :'disc_id'::uuid, :'err_id'::uuid)),
  3::bigint, 'non-pending connection rows all preserved');

SELECT is(
  (SELECT count(*) FROM vault.secrets
   WHERE id IN (:'act_secret'::uuid) OR id IN (
     SELECT access_token_secret_id FROM public.whatsapp_connections
     WHERE id IN (:'disc_id'::uuid, :'err_id'::uuid))),
  3::bigint, 'Vault secrets preserved for non-pending connections');

-- ---------------------------------------------------------------------------
-- 17-18. Lock ordering: activation wins -> pending delete returns false
-- ---------------------------------------------------------------------------

SET LOCAL ROLE service_role;
SELECT public.create_whatsapp_connection(
  (SELECT id FROM public.businesses WHERE name = 'PD Biz'),
  'WABA-PD', 'PD-RACE', '+15550000005', 'tok-race',
  'aaaaaaaa-0000-0000-0000-000000000001'::uuid, null);
SELECT public.activate_whatsapp_connection('PD-RACE');
RESET ROLE;

SELECT id AS race_id FROM public.whatsapp_connections
WHERE phone_number_id='PD-RACE' \gset

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
SET LOCAL request.jwt.claims = '{"sub":"aaaaaaaa-0000-0000-0000-000000000001","role":"authenticated"}';
SELECT is(
  public.delete_pending_whatsapp_connection(:'race_id'::uuid),
  false, 'activation won the lock -> pending delete returns false');
RESET ROLE;

SELECT is(
  (SELECT status FROM public.whatsapp_connections WHERE phone_number_id='PD-RACE'),
  'active', 'raced connection remains active (not deleted)');

SELECT * FROM finish();
ROLLBACK;
