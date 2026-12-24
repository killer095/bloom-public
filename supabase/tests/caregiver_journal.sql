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

SET LOCAL ROLE anon;
DO $$ BEGIN
    BEGIN
        PERFORM public.bloom_care_journal_sync(0,'{}','[]');
        RAISE EXCEPTION 'Anonymous care sync was allowed';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END $$;

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000801","role":"authenticated"}';
SELECT public.bloom_care_journal_grant('baby','00000000-0000-4000-8000-000000000802',true);
SELECT public.bloom_care_journal_grant('baby','00000000-0000-4000-8000-000000000803',true);
DO $$ BEGIN
    BEGIN
        PERFORM public.bloom_care_journal_grant('baby','00000000-0000-4000-8000-000000000805',true);
        RAISE EXCEPTION 'A different household received a grant';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
END $$;

SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000802","role":"authenticated"}';
DO $$
DECLARE op jsonb := '{"id":"00000000-0000-4000-8000-000000000820","profile":"baby","mutation":"00000000-0000-4000-8000-000000000821","base":0,"deleted":false,"value":{"kind":"feeding","person":"baby","title":"","note":"Bottle","date":"2026-12-24","time":"12:30","count":1,"createdAt":1798100000000}}';
    result jsonb;
    revision bigint;
BEGIN
    result := public.bloom_care_journal_sync(0,'{}',jsonb_build_array(op));
    revision := (result #>> '{results,0,row,revision}')::bigint;
    IF revision IS NULL OR result #>> '{results,0,status}' IS DISTINCT FROM 'accepted' THEN
        RAISE EXCEPTION 'A selected caregiver could not create a note';
    END IF;
    result := public.bloom_care_journal_sync(revision,ARRAY['baby'],jsonb_build_array(op));
    IF (result #>> '{results,0,row,revision}')::bigint IS DISTINCT FROM revision OR result->'changes' <> '[]' THEN
        RAISE EXCEPTION 'Retry duplicated an offline write';
    END IF;
    op := op || jsonb_build_object('base',revision,'mutation','00000000-0000-4000-8000-000000000822');
    op := jsonb_set(op,'{value,count}','2');
    result := public.bloom_care_journal_sync(revision,ARRAY['baby'],jsonb_build_array(op));
    IF result #>> '{results,0,status}' IS DISTINCT FROM 'accepted' OR result #>> '{changes,0,value,count}' IS DISTINCT FROM '2' THEN
        RAISE EXCEPTION 'Offline update did not produce a new delta';
    END IF;
    result := public.bloom_care_journal_sync(0,ARRAY['baby'],jsonb_build_array(op || '{"mutation":"00000000-0000-4000-8000-000000000823"}'));
    IF result #>> '{results,0,status}' IS DISTINCT FROM 'conflict' THEN RAISE EXCEPTION 'Stale revision was accepted'; END IF;
    IF (public.bloom_web_sync(0,'[]')->'changes') IS DISTINCT FROM '[]'::jsonb THEN
        RAISE EXCEPTION 'Care notes entered the general family sync stream';
    END IF;
END $$;

SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000803","role":"authenticated"}';
DO $$
DECLARE result jsonb := public.bloom_care_journal_sync(0,'{}','[]');
    entry jsonb := result #> '{changes,0}';
BEGIN
    IF entry #>> '{value,count}' IS DISTINCT FROM '2' OR entry->>'own' IS DISTINCT FROM 'false' THEN
        RAISE EXCEPTION 'The second caregiver did not receive the note';
    END IF;
    result := public.bloom_care_journal_sync(0,ARRAY['baby'],jsonb_build_array(
      jsonb_build_object('id',entry->>'id','profile','baby','base',entry->'revision',
        'mutation','00000000-0000-4000-8000-000000000824','deleted',true)));
    IF result #>> '{results,0,status}' IS DISTINCT FROM 'unavailable' THEN
        RAISE EXCEPTION 'Another caregiver could delete the note';
    END IF;
    BEGIN
        PERFORM public.bloom_care_journal_sharing('baby');
        RAISE EXCEPTION 'Non-admin could see the caregiver access list';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_health_profile('baby');
        RAISE EXCEPTION 'A shared care note grant unlocked the separate health profile';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END $$;

SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000801","role":"authenticated"}';
SELECT public.bloom_care_journal_grant('baby','00000000-0000-4000-8000-000000000803',false);
DO $$
DECLARE who uuid; result jsonb;
BEGIN
    FOREACH who IN ARRAY ARRAY['00000000-0000-4000-8000-000000000801'::uuid,
        '00000000-0000-4000-8000-000000000803'::uuid,'00000000-0000-4000-8000-000000000804'::uuid,
        '00000000-0000-4000-8000-000000000805'::uuid] LOOP
        PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true);
        result := public.bloom_care_journal_sync(100,ARRAY['baby'],'[]');
        IF result->'changes' IS DISTINCT FROM '[]'::jsonb OR result->'profiles' IS DISTINCT FROM '[]'::jsonb
            OR result->>'reset' IS DISTINCT FROM 'true' THEN
            RAISE EXCEPTION 'An unselected or revoked sign-in received care notes';
        END IF;
    END LOOP;
END $$;
ROLLBACK;
SELECT 'Caregiver grants, offline retries, revision conflicts, revocation, and privacy passed';
