-- pgTAP: worker_heartbeat. Run: supabase test db
BEGIN;
SELECT plan(7);
SELECT has_table('public','worker_heartbeat','table exists');
SELECT is((SELECT count(*)::int FROM public.worker_heartbeat WHERE id=1),1,'seed row id=1');
SELECT has_trigger('public','worker_heartbeat','worker_heartbeat_set_updated_at','updated_at trigger');
SELECT ok((SELECT beat_at IS NOT NULL FROM public.worker_heartbeat WHERE id=1),'beat_at set');
-- service_role can read+upsert
SET LOCAL ROLE service_role;
SELECT lives_ok($$UPDATE public.worker_heartbeat SET beat_at=now() WHERE id=1$$,'service_role upsert ok');
SELECT is((SELECT beat_at > now() - interval '1 minute' FROM public.worker_heartbeat WHERE id=1),true,'fresh beat');
-- authenticated denied
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
SET LOCAL request.jwt.claims='{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
SELECT throws_ok($$SELECT * FROM public.worker_heartbeat$$,'42501',null,'authenticated select denied');
SELECT * FROM finish();
ROLLBACK;
