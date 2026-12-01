-- pgTAP tests for the Phase 2 WhatsApp foundation schema.
-- Run with: supabase test db
--
-- Same role-simulation technique as foundation_test.sql:
-- `set local role` + request.jwt.claims GUCs mimic PostgREST-authenticated
-- requests; service_role blocks mimic the webhook server path.

BEGIN;
SELECT plan(33);

-- ---------------------------------------------------------------------------
-- Fixtures (as postgres): users A(owner) B(outsider) M(member) D(admin)
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email,
  encrypted_password, email_confirmed_at, created_at, updated_at
) values
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'wa-owner@example.com', '', now(), now(), now()),
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'wa-outsider@example.com', '', now(), now(), now()),
  ('33333333-3333-3333-3333-333333333333', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'wa-member@example.com', '', now(), now(), now()),
  ('44444444-4444-4444-4444-444444444444', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'wa-admin@example.com', '', now(), now(), now());

-- A creates a business through the approved RPC.
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
SET LOCAL request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
SELECT public.create_business('WA Test Biz');
RESET ROLE;

-- M = member, D = admin of A's business (fixture inserts as postgres).
INSERT INTO public.business_members (business_id, user_id, role)
SELECT id, '33333333-3333-3333-3333-333333333333'::uuid, 'member' FROM public.businesses WHERE name = 'WA Test Biz';
INSERT INTO public.business_members (business_id, user_id, role)
SELECT id, '44444444-4444-4444-4444-444444444444'::uuid, 'admin'  FROM public.businesses WHERE name = 'WA Test Biz';

-- ---------------------------------------------------------------------------
-- 1-4. Tables exist
-- ---------------------------------------------------------------------------

SELECT has_table('public', 'whatsapp_connections', 'whatsapp_connections exists');
SELECT has_table('public', 'whatsapp_contacts', 'whatsapp_contacts exists');
SELECT has_table('public', 'conversations', 'conversations exists');
SELECT has_table('public', 'messages', 'messages exists');

-- ---------------------------------------------------------------------------
-- 5-8. RLS enabled on all four tables
-- ---------------------------------------------------------------------------

SELECT ok(
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.whatsapp_connections'::regclass),
  'RLS enabled on whatsapp_connections');
SELECT ok(
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.whatsapp_contacts'::regclass),
  'RLS enabled on whatsapp_contacts');
SELECT ok(
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.conversations'::regclass),
  'RLS enabled on conversations');
SELECT ok(
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.messages'::regclass),
  'RLS enabled on messages');

-- ---------------------------------------------------------------------------
-- 9-12. Owner creates a connection; token goes to Vault, not the table
-- ---------------------------------------------------------------------------

-- 9-12. Connection creation is service_role-only (Step 11.5): the trusted
-- server path calls the 7-arg function with the verified owner's user id.

SET LOCAL ROLE service_role;

SELECT lives_ok(
  $$SELECT public.create_whatsapp_connection(
      (SELECT id FROM public.businesses WHERE name = 'WA Test Biz'),
      'WABA-TEST-1', 'PNID-TEST-1', '+15550001111', 'TEST_TOKEN_ABC',
      '11111111-1111-1111-1111-111111111111'::uuid, null)$$,
  'service_role creates a WhatsApp connection for the owner');

RESET ROLE;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
SET LOCAL request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

SELECT is(
  (SELECT status FROM public.whatsapp_connections WHERE phone_number_id = 'PNID-TEST-1'),
  'pending',
  'new connection starts as pending');

RESET ROLE;

SELECT ok(
  (SELECT access_token_secret_id IS NOT NULL FROM public.whatsapp_connections
    WHERE phone_number_id = 'PNID-TEST-1'),
  'connection stores a Vault secret reference, not the token');

SELECT is(
  (SELECT count(*)::int FROM vault.secrets
    WHERE name = 'whatsapp-token:PNID-TEST-1'),
  1,
  'access token stored as a Vault secret');

-- ---------------------------------------------------------------------------
-- 13-14. Member and outsider cannot create connections
-- ---------------------------------------------------------------------------

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
SET LOCAL request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}';

SELECT throws_ok(
  $$SELECT public.create_whatsapp_connection(
      (SELECT id FROM public.businesses WHERE name = 'WA Test Biz'),
      'WABA-X', 'PNID-X', '+1000', 'tok',
      '33333333-3333-3333-3333-333333333333'::uuid, null)$$,
  '42501');

SET LOCAL request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
SET LOCAL request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';

SELECT throws_ok(
  $$SELECT public.create_whatsapp_connection(
      (SELECT id FROM public.businesses WHERE name = 'WA Test Biz'),
      'WABA-X', 'PNID-X', '+1000', 'tok',
      '22222222-2222-2222-2222-222222222222'::uuid, null)$$,
  '42501');

-- ---------------------------------------------------------------------------
-- 15-16. Read visibility: member sees, outsider does not
-- ---------------------------------------------------------------------------

SELECT is_empty(
  $$SELECT * FROM public.whatsapp_connections$$,
  'outsider cannot read whatsapp_connections');

SET LOCAL request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
SET LOCAL request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}';

SELECT isnt_empty(
  $$SELECT * FROM public.whatsapp_connections$$,
  'member can read whatsapp_connections');

RESET ROLE;

-- ---------------------------------------------------------------------------
-- 17. Member cannot write messages directly (no table grant / no policy)
-- ---------------------------------------------------------------------------

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
SET LOCAL request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}';

SELECT throws_ok(
  $$INSERT INTO public.messages (business_id, conversation_id, direction, type)
    VALUES (gen_random_uuid(), gen_random_uuid(), 'inbound', 'text')$$,
  '42501');

RESET ROLE;

-- ---------------------------------------------------------------------------
-- Fixture: activate the connection (as postgres) so ingest accepts it
-- ---------------------------------------------------------------------------

UPDATE public.whatsapp_connections SET status = 'active'
WHERE phone_number_id = 'PNID-TEST-1';

-- ---------------------------------------------------------------------------
-- 18-23. service_role webhook ingestion: creates rows, idempotent on wamid
-- ---------------------------------------------------------------------------

SET LOCAL ROLE service_role;

SELECT lives_ok(
  $$SELECT public.ingest_whatsapp_message(
      'PNID-TEST-1', '15557654321', 'Jane Doe',
      'wamid.TEST001', 'text', 'Hello there', 'inbound', 'received', now())$$,
  'service_role can ingest an inbound message');

SELECT is(
  (SELECT count(*)::int FROM public.whatsapp_contacts WHERE wa_id = '15557654321'),
  1, 'contact auto-created');

SELECT is(
  (SELECT count(*)::int FROM public.conversations
    WHERE business_id = (SELECT id FROM public.businesses WHERE name = 'WA Test Biz')),
  1, 'conversation auto-created');

SELECT is(
  (SELECT count(*)::int FROM public.messages WHERE wa_message_id = 'wamid.TEST001'),
  1, 'message stored');

-- Duplicate delivery of the same wamid must be a no-op.
SELECT ok(
  public.ingest_whatsapp_message(
    'PNID-TEST-1', '15557654321', 'Jane Doe',
    'wamid.TEST001', 'text', 'Hello there', 'inbound', 'received', now()) IS NULL,
  'duplicate wamid ingest returns null (idempotent)');

SELECT is(
  (SELECT count(*)::int FROM public.messages WHERE wa_message_id = 'wamid.TEST001'),
  1, 'duplicate wamid did not create a second message');

-- Unknown phone number is acknowledged-but-dropped.
SELECT ok(
  public.ingest_whatsapp_message(
    'PNID-UNKNOWN', '15550000000', null,
    'wamid.OTHER', 'text', 'hi', 'inbound', 'received', now()) IS NULL,
  'unknown phone_number_id is dropped safely');

RESET ROLE;

-- ---------------------------------------------------------------------------
-- 24. Composite FK: a conversation cannot reference another tenant's contact
-- ---------------------------------------------------------------------------

INSERT INTO public.businesses (id, name)
VALUES ('55555555-5555-5555-5555-555555555555', 'Other Tenant');

SELECT throws_ok(
  $$INSERT INTO public.conversations (business_id, contact_id)
    SELECT '55555555-5555-5555-5555-555555555555'::uuid, id
    FROM public.whatsapp_contacts LIMIT 1$$,
  '23503');

-- ---------------------------------------------------------------------------
-- 25-26. Status updates via service_role function
-- ---------------------------------------------------------------------------

SET LOCAL ROLE service_role;

SELECT is(
  public.update_whatsapp_message_status('wamid.TEST001', 'delivered'),
  true,
  'status update finds the message');

RESET ROLE;

SELECT is(
  (SELECT status FROM public.messages WHERE wa_message_id = 'wamid.TEST001'),
  'delivered',
  'message status updated to delivered');

-- ---------------------------------------------------------------------------
-- 27-28. Browser-facing roles cannot call webhook/token functions
-- ---------------------------------------------------------------------------

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
SET LOCAL request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

SELECT throws_ok(
  $$SELECT public.ingest_whatsapp_message(
      'PNID-TEST-1', '1', null, 'w', 'text', 'b')$$,
  '42501');

SELECT throws_ok(
  $$SELECT private.get_whatsapp_access_token(
      (SELECT id FROM public.whatsapp_connections LIMIT 1))$$,
  '42501');

RESET ROLE;

-- ---------------------------------------------------------------------------
-- 29. service_role CAN decrypt the token (webhook/API server path only)
-- ---------------------------------------------------------------------------

SET LOCAL ROLE service_role;

SELECT is(
  private.get_whatsapp_access_token(
    (SELECT id FROM public.whatsapp_connections WHERE phone_number_id = 'PNID-TEST-1')),
  'TEST_TOKEN_ABC',
  'service_role can decrypt the stored access token');

RESET ROLE;

-- ---------------------------------------------------------------------------
-- 30-32. Owner removes connection: row + Vault secret both gone
-- ---------------------------------------------------------------------------

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
SET LOCAL request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

SELECT lives_ok(
  $$SELECT public.remove_whatsapp_connection(
      (SELECT id FROM public.whatsapp_connections WHERE phone_number_id = 'PNID-TEST-1'))$$,
  'owner can remove a WhatsApp connection');

RESET ROLE;

SELECT is_empty(
  $$SELECT * FROM public.whatsapp_connections WHERE phone_number_id = 'PNID-TEST-1'$$,
  'connection row deleted');

SELECT is(
  (SELECT count(*)::int FROM vault.secrets WHERE name = 'whatsapp-token:PNID-TEST-1'),
  0,
  'Vault secret deleted with the connection');

SELECT * FROM finish();
ROLLBACK;
