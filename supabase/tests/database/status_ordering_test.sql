-- pgTAP tests for B3.2 message-status ordering + failure details.
-- Run with: supabase test db
--
-- Transition contract under test (atomic, inside update_whatsapp_message_status):
--   received < sent < delivered < read   (strict advance only)
--   failed: terminal alternative — may replace received/sent, never overwritten,
--   repeated failed events refresh status_error idempotently.

BEGIN;
SELECT plan(47);

-- ---------------------------------------------------------------------------
-- Fixtures (as postgres): one user, one business, one ACTIVE connection
-- ---------------------------------------------------------------------------

insert into auth.users (
  id, instance_id, aud, role, email,
  encrypted_password, email_confirmed_at, created_at, updated_at
) values
  ('77777777-7777-7777-7777-777777777777', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'so-owner@example.com', '', now(), now(), now());

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '77777777-7777-7777-7777-777777777777';
SET LOCAL request.jwt.claims = '{"sub":"77777777-7777-7777-7777-777777777777","role":"authenticated"}';
SELECT public.create_business('SO Test Biz');
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT public.create_whatsapp_connection(
  (SELECT id FROM public.businesses WHERE name = 'SO Test Biz'),
  'WABA-SO', 'PNID-SO', '+15550002222', 'TOK_SO',
  '77777777-7777-7777-7777-777777777777'::uuid, null);
RESET ROLE;

UPDATE public.whatsapp_connections SET status = 'active'
WHERE phone_number_id = 'PNID-SO';

-- Six outbound 'sent' messages to drive the transition matrix.
SET LOCAL ROLE service_role;
SELECT lives_ok($$SELECT public.ingest_whatsapp_message('PNID-SO','15550000001',null,'wamid.SO_A','text','a','outbound','sent',now())$$, 'fixture mA ingested');
SELECT lives_ok($$SELECT public.ingest_whatsapp_message('PNID-SO','15550000002',null,'wamid.SO_B','text','b','outbound','sent',now())$$, 'fixture mB ingested');
SELECT lives_ok($$SELECT public.ingest_whatsapp_message('PNID-SO','15550000003',null,'wamid.SO_C','text','c','outbound','sent',now())$$, 'fixture mC ingested');
SELECT lives_ok($$SELECT public.ingest_whatsapp_message('PNID-SO','15550000004',null,'wamid.SO_D','text','d','outbound','sent',now())$$, 'fixture mD ingested');
SELECT lives_ok($$SELECT public.ingest_whatsapp_message('PNID-SO','15550000005',null,'wamid.SO_E','text','e','outbound','sent',now())$$, 'fixture mE ingested');
SELECT lives_ok($$SELECT public.ingest_whatsapp_message('PNID-SO','15550000006',null,'wamid.SO_F','text','f','outbound','sent',now())$$, 'fixture mF ingested');
RESET ROLE;

-- ---------------------------------------------------------------------------
-- 1-6. Schema & signature & privileges
-- ---------------------------------------------------------------------------

SELECT has_column('public', 'messages', 'status_error',
  'messages.status_error column exists');

SELECT has_function(
  'public', 'update_whatsapp_message_status',
  ARRAY['text','text','text'],
  'update_whatsapp_message_status(text,text,text) exists');

SELECT hasnt_function(
  'public', 'update_whatsapp_message_status',
  ARRAY['text','text'],
  'old 2-arg overload is absent');

SELECT function_privs_are(
  'public', 'update_whatsapp_message_status',
  ARRAY['text','text','text'],
  'service_role', ARRAY['EXECUTE'],
  'service_role can execute status update');

SELECT function_privs_are(
  'public', 'update_whatsapp_message_status',
  ARRAY['text','text','text'],
  'authenticated', '{}'::text[],
  'authenticated cannot execute status update');

SELECT function_privs_are(
  'public', 'update_whatsapp_message_status',
  ARRAY['text','text','text'],
  'anon', '{}'::text[],
  'anon cannot execute status update');

-- ---------------------------------------------------------------------------
-- 7-16. Successful-path ordering (mA chain + mB direct + mC regression)
-- ---------------------------------------------------------------------------

SET LOCAL ROLE service_role;

SELECT is(
  public.update_whatsapp_message_status('wamid.SO_A','delivered'),
  true, 'sent -> delivered accepted');
SELECT is(
  (SELECT status FROM public.messages WHERE wa_message_id='wamid.SO_A'),
  'delivered', 'mA now delivered');
SELECT is(
  public.update_whatsapp_message_status('wamid.SO_A','read'),
  true, 'delivered -> read accepted');
SELECT is(
  public.update_whatsapp_message_status('wamid.SO_B','read'),
  true, 'sent -> read direct accepted');
SELECT is(
  (SELECT status FROM public.messages WHERE wa_message_id='wamid.SO_B'),
  'read', 'mB now read');

-- mA is 'read': regressions must be ignored (return false, status unchanged).
SELECT is(
  public.update_whatsapp_message_status('wamid.SO_A','delivered'),
  false, 'read -> delivered rejected');
SELECT is(
  (SELECT status FROM public.messages WHERE wa_message_id='wamid.SO_A'),
  'read', 'mA still read after delivered attempt');
SELECT is(
  public.update_whatsapp_message_status('wamid.SO_A','sent'),
  false, 'read -> sent rejected');
SELECT is(
  (SELECT status FROM public.messages WHERE wa_message_id='wamid.SO_A'),
  'read', 'mA still read after sent attempt');

-- mC: sent -> delivered, then delayed sent must not regress it.
SELECT is(
  public.update_whatsapp_message_status('wamid.SO_C','delivered'),
  true, 'mC sent -> delivered accepted');
SELECT is(
  public.update_whatsapp_message_status('wamid.SO_C','sent'),
  false, 'delivered -> sent rejected');
SELECT is(
  (SELECT status FROM public.messages WHERE wa_message_id='wamid.SO_C'),
  'delivered', 'mC still delivered');

-- ---------------------------------------------------------------------------
-- 17-31. failed terminal semantics + failure details (mD, mE, mF)
-- ---------------------------------------------------------------------------

SELECT is(
  public.update_whatsapp_message_status('wamid.SO_D','failed','131026: Message undeliverable'),
  true, 'sent -> failed accepted');
SELECT is(
  (SELECT status FROM public.messages WHERE wa_message_id='wamid.SO_D'),
  'failed', 'mD now failed');
SELECT is(
  (SELECT status_error FROM public.messages WHERE wa_message_id='wamid.SO_D'),
  '131026: Message undeliverable', 'failure detail stored');

SELECT is(
  public.update_whatsapp_message_status('wamid.SO_D','delivered'),
  false, 'failed -> delivered rejected');
SELECT is(
  (SELECT status_error FROM public.messages WHERE wa_message_id='wamid.SO_D'),
  '131026: Message undeliverable', 'rejected regression preserves detail');
SELECT is(
  public.update_whatsapp_message_status('wamid.SO_D','read'),
  false, 'failed -> read rejected');
SELECT is(
  public.update_whatsapp_message_status('wamid.SO_D','sent'),
  false, 'failed -> sent rejected');
SELECT is(
  (SELECT status FROM public.messages WHERE wa_message_id='wamid.SO_D'),
  'failed', 'mD still failed after success attempts');

-- Repeated failed refreshes detail without regressing.
SELECT is(
  public.update_whatsapp_message_status('wamid.SO_D','failed','131049: Per-user marketing limit'),
  true, 'repeated failed accepted (idempotent refresh)');
SELECT is(
  (SELECT status_error FROM public.messages WHERE wa_message_id='wamid.SO_D'),
  '131049: Per-user marketing limit', 'failure detail refreshed');

-- Repeated failed with NULL / blank detail must PRESERVE the stored detail.
SELECT public.update_whatsapp_message_status('wamid.SO_D','failed', null);
SELECT is(
  (SELECT status_error FROM public.messages WHERE wa_message_id='wamid.SO_D'),
  '131049: Per-user marketing limit', 'NULL-detail retry preserves detail');
SELECT public.update_whatsapp_message_status('wamid.SO_D','failed', '   ');
SELECT is(
  (SELECT status_error FROM public.messages WHERE wa_message_id='wamid.SO_D'),
  '131049: Per-user marketing limit', 'blank-detail retry preserves detail');

-- delivered/read must not be overwritten by failed.
SELECT is(
  public.update_whatsapp_message_status('wamid.SO_C','failed','late failure'),
  false, 'delivered -> failed rejected');
SELECT is(
  (SELECT status FROM public.messages WHERE wa_message_id='wamid.SO_C'),
  'delivered', 'mC still delivered');
SELECT is(
  public.update_whatsapp_message_status('wamid.SO_A','failed','late failure'),
  false, 'read -> failed rejected');
SELECT is(
  (SELECT status FROM public.messages WHERE wa_message_id='wamid.SO_A'),
  'read', 'mA still read');

-- Failed without detail -> null error, still processed.
SELECT is(
  public.update_whatsapp_message_status('wamid.SO_E','failed'),
  true, 'failed without detail accepted');
SELECT is(
  (SELECT status_error FROM public.messages WHERE wa_message_id='wamid.SO_E'),
  null, 'no detail -> status_error null');

-- Overlong detail is bounded to 500 chars.
SELECT public.update_whatsapp_message_status(
  'wamid.SO_F','failed', repeat('x', 600));
SELECT ok(
  (SELECT char_length(status_error) <= 500 FROM public.messages WHERE wa_message_id='wamid.SO_F'),
  'status_error bounded to 500 chars');

-- Unknown wamid: safe false, no error.
SELECT is(
  public.update_whatsapp_message_status('wamid.DOES_NOT_EXIST','delivered'),
  false, 'unknown wa_message_id returns false');

-- Stale failure detail cannot survive a successful update.
RESET ROLE;
UPDATE public.messages SET status_error = 'stale detail'
WHERE wa_message_id = 'wamid.SO_B';
SET LOCAL ROLE service_role;
-- mB is 'read'; a same-status repeat is idempotent and clears stale detail.
SELECT public.update_whatsapp_message_status('wamid.SO_B','read');
SELECT is(
  (SELECT status_error FROM public.messages WHERE wa_message_id='wamid.SO_B'),
  null, 'successful status clears stale status_error');

-- ---------------------------------------------------------------------------
-- 32-33. API roles cannot execute the RPC at all
-- ---------------------------------------------------------------------------

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '77777777-7777-7777-7777-777777777777';
SET LOCAL request.jwt.claims = '{"sub":"77777777-7777-7777-7777-777777777777","role":"authenticated"}';

SELECT throws_ok(
  $$SELECT public.update_whatsapp_message_status('wamid.SO_A','read')$$,
  '42501');

SET LOCAL ROLE anon;
SELECT throws_ok(
  $$SELECT public.update_whatsapp_message_status('wamid.SO_A','read')$$,
  '42501');

SELECT * FROM finish();
ROLLBACK;
