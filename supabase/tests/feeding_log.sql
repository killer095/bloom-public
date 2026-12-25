BEGIN;
INSERT INTO auth.users (id,email,email_confirmed_at) VALUES
    ('00000000-0000-4000-8000-000000000801','care-owner@example.test',now()),
    ('00000000-0000-4000-8000-000000000802','care-mother@example.test',now()),
    ('00000000-0000-4000-8000-000000000803','care-helper@example.test',now()),
    ('00000000-0000-4000-8000-000000000804','care-member@example.test',now()),
    ('00000000-0000-4000-8000-000000000805','care-other@example.test',now());
INSERT INTO bloom_web.households (id,name,people) VALUES
    ('00000000-0000-4000-8000-000000000810','Care fixture','[{"id":"baby","name":"Baby"}]'),
    ('00000000-0000-4000-8000-000000000811','Another care fixture','[{"id":"baby","name":"Other baby"}]');
INSERT INTO bloom_web.members (user_id,household_id)
    SELECT id,'00000000-0000-4000-8000-000000000810' FROM auth.users
    WHERE email IN ('care-owner@example.test','care-mother@example.test','care-helper@example.test','care-member@example.test');
INSERT INTO bloom_web.members (user_id,household_id) VALUES
    ('00000000-0000-4000-8000-000000000805','00000000-0000-4000-8000-000000000811');
INSERT INTO bloom_web.family_owners (household_id,owner_id) VALUES
    ('00000000-0000-4000-8000-000000000810','00000000-0000-4000-8000-000000000801');


SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000801","role":"authenticated"}';
SELECT public.bloom_care_journal_grant('baby','00000000-0000-4000-8000-000000000802',true);
SELECT public.bloom_care_journal_grant('baby','00000000-0000-4000-8000-000000000803',true);

SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000802","role":"authenticated"}';
DO $$
DECLARE op jsonb := '{"id":"00000000-0000-4000-8000-000000000825","profile":"baby","mutation":"00000000-0000-4000-8000-000000000826","base":0,"deleted":false,
    "value":{"kind":"feeding","person":"baby","title":"","date":"2026-12-24","time":"06:00","count":null,"createdAt":1798100000000,"note":"",
    "feeding":{"breast":"both","quality":"active","minutes":15,"supplement":"none","expressed":null,"formula":null}}}';
    page jsonb;
    invalid jsonb;
BEGIN
    page := public.bloom_care_journal_sync(0,'{}',jsonb_build_array(op));
    IF page #>> '{results,0,status}' IS DISTINCT FROM 'accepted' THEN RAISE EXCEPTION 'Unable to log feeding'; END IF;
    op := op || '{"id":"00000000-0000-4000-8000-000000000827","mutation":"00000000-0000-4000-8000-000000000828"}';
    FOREACH invalid IN ARRAY ARRAY['{"minutes":-5}'::jsonb,'{"minutes":1441}','{"breast":"bad"}','{"quality":"refused"}',
      '{"formula":10}','{"expr":0}','{"minutes":"30"}','{"minutes":null,"quality":null}'] LOOP
        BEGIN
            PERFORM public.bloom_care_journal_sync(0,'{}',jsonb_build_array(jsonb_set(op,'{value,feeding}',(op#>'{value,feeding}') || invalid)));
            RAISE EXCEPTION 'Invalid feeding accepted';
        EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    END LOOP;
    op := jsonb_set(op,'{value,feeding}','{"breast":"right","quality":"refused","minutes":0,"supplement":"both","expressed":10,"formula":20}');
    PERFORM public.bloom_care_journal_sync(0,'{}',jsonb_build_array(op));
END $$;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000803","role":"authenticated"}';
DO $$ DECLARE page jsonb := public.bloom_care_journal_sync(0,'{}','[]');
BEGIN
    IF page #>> '{changes,0,value,feeding,minutes}' IS DISTINCT FROM '15'
        OR page #>> '{changes,1,value,feeding,minutes}' IS DISTINCT FROM '0'
        OR page #>> '{changes,1,value,feeding,formula}' IS DISTINCT FROM '20'
        OR page #>> '{changes,1,logger}' IS DISTINCT FROM 'care-mother' THEN RAISE EXCEPTION 'Shared feeding data incomplete'; END IF;
END $$;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000801","role":"authenticated"}';
SELECT public.bloom_care_journal_grant('baby','00000000-0000-4000-8000-000000000803',false);
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000803","role":"authenticated"}';
DO $$ BEGIN
    IF public.bloom_care_journal_sync(0,'{}','[]')->'changes' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'Revoked feeding access leaked'; END IF;
END $$;
ROLLBACK;
SELECT 'Feeding log validation, sharing and revocation passed';
