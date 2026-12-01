-- pgTAP tests for Step 11.5 WhatsApp connection security hardening.
-- Run with: supabase test db
--
-- Covers: service_role-only creation boundary, trimmed storage, verbatim
-- Vault token, atomic duplicate handling, degraded-only status transitions,
-- and row-locked idempotent activation.

BEGIN;
SELECT plan(47);

-- ---------------------------------------------------------------------------
-- Fixtures (as postgres): A=owner B=outsider M=member of 'WA Hardening Biz'
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email,
  encrypted_password, email_confirmed_at, created_at, updated_at
) values
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'h-owner@example.com', '', now(), now(), now()),
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'h-outsider@example.com', '', now(), now(), now()),
  ('33333333-3333-3333-3333-333333333333', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'h-member@example.com', '', now(), now(), now());

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
SET LOCAL request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
SELECT public.create_business('WA Hardening Biz');
RESET ROLE;

INSERT INTO public.business_members (business_id, user_id, role)
SELECT id, '33333333-3333-3333-3333-333333333333'::uuid, 'member'
FROM public.businesses WHERE name = 'WA Hardening Biz';

-- ---------------------------------------------------------------------------
-- 1-11. Signature & privilege assertions (exact overloads, pgTAP 1.3.3)
-- ---------------------------------------------------------------------------

SELECT has_function(
  'public', 'create_whatsapp_connection',
  ARRAY['uuid','text','text','text','text','uuid','timestamp with time zone'],
  'new 7-arg create_whatsapp_connection exists');

SELECT hasnt_function(
  'public', 'create_whatsapp_connection',
  ARRAY['uuid','text','text','text','text','timestamp with time zone'],
  'old 6-arg create_whatsapp_connection is absent');

SELECT has_function(
  'public', 'activate_whatsapp_connection', ARRAY['text'],
  'activate_whatsapp_connection(text) exists');

SELECT has_function(
  'private', 'business_role_for', ARRAY['uuid','uuid'],
  'private.business_role_for exists');

SELECT function_privs_are(
  'public', 'create_whatsapp_connection',
  ARRAY['uuid','text','text','text','text','uuid','timestamp with time zone'],
  'service_role',
  ARRAY['EXECUTE'],
  'service_role can execute connection creation');

SELECT function_privs_are(
  'public', 'create_whatsapp_connection',
  ARRAY['uuid','text','text','text','text','uuid','timestamp with time zone'],
  'authenticated',
  '{}'::text[],
  'authenticated cannot execute connection creation');

SELECT function_privs_are(
  'public', 'create_whatsapp_connection',
  ARRAY['uuid','text','text','text','text','uuid','timestamp with time zone'],
  'anon',
  '{}'::text[],
  'anon cannot execute connection creation');

SELECT function_privs_are(
  'public', 'activate_whatsapp_connection',
  ARRAY['text'],
  'service_role',
  ARRAY['EXECUTE'],
  'service_role can execute activation');

SELECT function_privs_are(
  'public', 'activate_whatsapp_connection',
  ARRAY['text'],
  'authenticated',
  '{}'::text[],
  'authenticated cannot execute activation');

SELECT function_privs_are(
  'public', 'activate_whatsapp_connection',
  ARRAY['text'],
  'anon',
  '{}'::text[],
  'anon cannot execute activation');

SELECT function_privs_are(
  'public', 'set_whatsapp_connection_status',
  ARRAY['uuid','text'],
  'authenticated',
  ARRAY['EXECUTE'],
  'authenticated retains EXECUTE on status function');

-- ---------------------------------------------------------------------------
-- 12-16. Creation boundary: API roles cannot call it at all
-- ---------------------------------------------------------------------------

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
SET LOCAL request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

SELECT throws_ok(
  $$SELECT public.create_whatsapp_connection(
      (SELECT id FROM public.businesses WHERE name='WA Hardening Biz'),
      'W','P','+1','tok','11111111-1111-1111-1111-111111111111'::uuid,null)$$,
  '42501');

SET LOCAL ROLE anon;
SET LOCAL request.jwt.claim.sub = '';
SET LOCAL request.jwt.claims = '{}';

SELECT throws_ok(
  $$SELECT public.create_whatsapp_connection(
      gen_random_uuid(),'W','P','+1','tok',gen_random_uuid(),null)$$,
  '42501');

RESET ROLE;

SELECT throws_ok(
  $$SELECT public.create_whatsapp_connection(
      gen_random_uuid(),'W','P','+1','tok',now())$$,
  '42883');

-- ---------------------------------------------------------------------------
-- 17-29. service_role creation path: authz re-check, validation, storage
-- ---------------------------------------------------------------------------

SET LOCAL ROLE service_role;

SELECT lives_ok(
  $$SELECT public.create_whatsapp_connection(
      (SELECT id FROM public.businesses WHERE name='WA Hardening Biz'),
      '  WABA-H1  ', '  PNID-H1  ', '  +15550000001  ',
      '  RAW TOKEN H1  ',
      '11111111-1111-1111-1111-111111111111'::uuid, null)$$,
  'service_role creates connection for owner');

SELECT throws_ok(
  $$SELECT public.create_whatsapp_connection(
      (SELECT id FROM public.businesses WHERE name='WA Hardening Biz'),
      'W','PNID-M1','+1','tok','33333333-3333-3333-3333-333333333333'::uuid,null)$$,
  '42501');

SELECT throws_ok(
  $$SELECT public.create_whatsapp_connection(
      (SELECT id FROM public.businesses WHERE name='WA Hardening Biz'),
      'W','PNID-B1','+1','tok','22222222-2222-2222-2222-222222222222'::uuid,null)$$,
  '42501');

SELECT throws_ok(
  $$SELECT public.create_whatsapp_connection(
      (SELECT id FROM public.businesses WHERE name='WA Hardening Biz'),
      'W','PNID-N1','+1','tok',null,null)$$,
  '22023');

SELECT throws_ok(
  $$SELECT public.create_whatsapp_connection(
      null,'W','PNID-N2','+1','tok','11111111-1111-1111-1111-111111111111'::uuid,null)$$,
  '22023');

SELECT throws_ok(
  $$SELECT public.create_whatsapp_connection(
      (SELECT id FROM public.businesses WHERE name='WA Hardening Biz'),
      '   ','PNID-N3','+1','tok','11111111-1111-1111-1111-111111111111'::uuid,null)$$,
  '22023');

SELECT throws_ok(
  $$SELECT public.create_whatsapp_connection(
      (SELECT id FROM public.businesses WHERE name='WA Hardening Biz'),
      'W','  ','+1','tok','11111111-1111-1111-1111-111111111111'::uuid,null)$$,
  '22023');

SELECT throws_ok(
  $$SELECT public.create_whatsapp_connection(
      (SELECT id FROM public.businesses WHERE name='WA Hardening Biz'),
      'W','PNID-N4','  ','tok','11111111-1111-1111-1111-111111111111'::uuid,null)$$,
  '22023');

SELECT throws_ok(
  $$SELECT public.create_whatsapp_connection(
      (SELECT id FROM public.businesses WHERE name='WA Hardening Biz'),
      'W','PNID-N5','+1','   ','11111111-1111-1111-1111-111111111111'::uuid,null)$$,
  '22023');

-- Duplicate PNID: atomic failure, no orphan Vault secret.
SELECT throws_ok(
  $$SELECT public.create_whatsapp_connection(
      (SELECT id FROM public.businesses WHERE name='WA Hardening Biz'),
      'W2','PNID-H1','+2','tok2','11111111-1111-1111-1111-111111111111'::uuid,null)$$,
  '23505');

RESET ROLE;

SELECT is(
  (SELECT count(*)::int FROM vault.secrets WHERE name = 'whatsapp-token:PNID-H1'),
  1,
  'duplicate failure left no extra Vault secret');

-- Trimmed storage + verbatim token (asserted without printing the secret).
SELECT is(
  (SELECT waba_id FROM public.whatsapp_connections WHERE phone_number_id='PNID-H1'),
  'WABA-H1', 'waba_id stored trimmed');

SELECT is(
  (SELECT display_phone_number FROM public.whatsapp_connections WHERE phone_number_id='PNID-H1'),
  '+15550000001', 'display_phone_number stored trimmed');

SELECT is(
  (SELECT decrypted_secret FROM vault.decrypted_secrets ds
     JOIN public.whatsapp_connections c ON c.access_token_secret_id = ds.id
     WHERE c.phone_number_id='PNID-H1'),
  '  RAW TOKEN H1  ',
  'access token stored verbatim in Vault');

-- ---------------------------------------------------------------------------
-- 30-36. Fixture connections for status/activation tests (as service_role)
-- ---------------------------------------------------------------------------

SET LOCAL ROLE service_role;
SELECT public.create_whatsapp_connection(
  (SELECT id FROM public.businesses WHERE name='WA Hardening Biz'),
  'W','PNID-H2','+2','tok','11111111-1111-1111-1111-111111111111'::uuid,null);
SELECT public.create_whatsapp_connection(
  (SELECT id FROM public.businesses WHERE name='WA Hardening Biz'),
  'W','PNID-H3','+3','tok','11111111-1111-1111-1111-111111111111'::uuid,null);
SELECT public.create_whatsapp_connection(
  (SELECT id FROM public.businesses WHERE name='WA Hardening Biz'),
  'W','PNID-H4','+4','tok','11111111-1111-1111-1111-111111111111'::uuid,null);
RESET ROLE;

-- C3 -> disconnected (owner action), C4 stays pending.
UPDATE public.whatsapp_connections SET status='disconnected' WHERE phone_number_id='PNID-H3';

-- Give PNID-H2 a fixed id so non-owner role tests can pass it literally
-- (an RLS-hidden subquery argument would evaluate to NULL for outsiders).
UPDATE public.whatsapp_connections
SET id = '99999999-9999-9999-9999-999999999999'::uuid
WHERE phone_number_id = 'PNID-H2';

-- C1 (PNID-H1) is 'pending' -> owner will degrade it via status function.

-- ---------------------------------------------------------------------------
-- 37-44. Status restriction: owner may only degrade
-- ---------------------------------------------------------------------------

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
SET LOCAL request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

SELECT throws_ok(
  $$SELECT public.set_whatsapp_connection_status(
      (SELECT id FROM public.whatsapp_connections WHERE phone_number_id='PNID-H1'),'active')$$,
  '22023');

SELECT throws_ok(
  $$SELECT public.set_whatsapp_connection_status(
      (SELECT id FROM public.whatsapp_connections WHERE phone_number_id='PNID-H1'),'pending')$$,
  '22023');

SELECT lives_ok(
  $$SELECT public.set_whatsapp_connection_status(
      (SELECT id FROM public.whatsapp_connections WHERE phone_number_id='PNID-H1'),'disconnected')$$,
  'owner can set disconnected');

SELECT lives_ok(
  $$SELECT public.set_whatsapp_connection_status(
      (SELECT id FROM public.whatsapp_connections WHERE phone_number_id='PNID-H1'),'error')$$,
  'owner can set error');

SET LOCAL request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
SET LOCAL request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}';

SELECT throws_ok(
  $$SELECT public.set_whatsapp_connection_status(
      (SELECT id FROM public.whatsapp_connections WHERE phone_number_id='PNID-H2'),'disconnected')$$,
  '42501');

SET LOCAL request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
SET LOCAL request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';

SELECT throws_ok(
  $$SELECT public.set_whatsapp_connection_status(
      '99999999-9999-9999-9999-999999999999'::uuid,'disconnected')$$,
  '42501');

SET LOCAL ROLE anon;
SET LOCAL request.jwt.claim.sub = '';
SET LOCAL request.jwt.claims = '{}';

SELECT throws_ok(
  $$SELECT public.set_whatsapp_connection_status(
      '99999999-9999-9999-9999-999999999999'::uuid,'disconnected')$$,
  '42501');

RESET ROLE;

-- ---------------------------------------------------------------------------
-- 45-50. Activation: service_role-only, idempotent, state-aware
-- ---------------------------------------------------------------------------

SET LOCAL ROLE service_role;

SELECT is(
  public.activate_whatsapp_connection('PNID-H2'),
  true, 'pending connection activates');

SELECT is(
  (SELECT status FROM public.whatsapp_connections WHERE phone_number_id='PNID-H2'),
  'active', 'connection now active');

SELECT is(
  public.activate_whatsapp_connection('PNID-H2'),
  true, 'repeat activation is idempotent');

SELECT is(
  public.activate_whatsapp_connection('PNID-H3'),
  false, 'disconnected connection cannot be reactivated');

SELECT is(
  (SELECT status FROM public.whatsapp_connections WHERE phone_number_id='PNID-H3'),
  'disconnected', 'disconnected status unchanged');

SELECT is(
  public.activate_whatsapp_connection('PNID-NOPE'),
  false, 'unknown phone_number_id returns false');

RESET ROLE;

-- Isolation: H1 (error) and H4 (pending) untouched by H2/H3 activations.
SELECT is(
  (SELECT status FROM public.whatsapp_connections WHERE phone_number_id='PNID-H1'),
  'error', 'unrelated connection H1 unchanged');

SELECT is(
  (SELECT status FROM public.whatsapp_connections WHERE phone_number_id='PNID-H4'),
  'pending', 'unrelated connection H4 still pending');

-- ---------------------------------------------------------------------------
-- 51-53. Ingest gating: pending drops, activated ingests
-- ---------------------------------------------------------------------------

SET LOCAL ROLE service_role;

SELECT ok(
  public.ingest_whatsapp_message(
    'PNID-H4','15550000004',null,'wamid.H4-1','text','hi','inbound','received',now()) IS NULL,
  'pending connection cannot ingest (returns null)');

SELECT is(
  public.activate_whatsapp_connection('PNID-H4'),
  true, 'H4 activated for ingest test');

SELECT ok(
  public.ingest_whatsapp_message(
    'PNID-H4','15550000004',null,'wamid.H4-1','text','hi','inbound','received',now()) IS NOT NULL,
  'activated connection ingests message');

RESET ROLE;

SELECT is(
  (SELECT count(*)::int FROM public.messages WHERE wa_message_id='wamid.H4-1'),
  1, 'ingested message row exists');

SELECT * FROM finish();
ROLLBACK;
