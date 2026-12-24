BEGIN;
INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
 ('84100000-0000-4000-8000-000000000001','control-owner@example.test',now()),
 ('84100000-0000-4000-8000-000000000002','control-admin@example.test',now()),
 ('84100000-0000-4000-8000-000000000003','control-member@example.test',now()),
 ('84100000-0000-4000-8000-000000000004','control-outsider@example.test',now());
INSERT INTO bloom_web.households(id,name,zone,people) VALUES
 ('84100000-0000-4000-8000-000000000005','Controls','Asia/Kolkata','[{"id":"alex","name":"Alex"}]'),
 ('84100000-0000-4000-8000-000000000006','Outside','UTC','[]');
INSERT INTO bloom_web.members(user_id,household_id) VALUES
 ('84100000-0000-4000-8000-000000000001','84100000-0000-4000-8000-000000000005'),
 ('84100000-0000-4000-8000-000000000002','84100000-0000-4000-8000-000000000005'),
 ('84100000-0000-4000-8000-000000000003','84100000-0000-4000-8000-000000000005'),
 ('84100000-0000-4000-8000-000000000004','84100000-0000-4000-8000-000000000006');
INSERT INTO bloom_web.family_owners(household_id,owner_id)
VALUES ('84100000-0000-4000-8000-000000000005','84100000-0000-4000-8000-000000000001'),
       ('84100000-0000-4000-8000-000000000006','84100000-0000-4000-8000-000000000004');

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims"='{"sub":"84100000-0000-4000-8000-000000000001","role":"authenticated"}';
DO $$
BEGIN
    PERFORM public.bloom_family_set_admin('84100000-0000-4000-8000-000000000002',true);
    PERFORM public.bloom_family_set_admin('84100000-0000-4000-8000-000000000002',true);
    IF NOT public.bloom_family_admin()->'accounts' @> '[{"email":"control-admin@example.test","admin":true,"primary":false}]' THEN
        RAISE EXCEPTION 'Household admin grant is missing';
    END IF;
    BEGIN
        PERFORM public.bloom_family_set_admin('84100000-0000-4000-8000-000000000004',true);
        RAISE EXCEPTION 'Outside account received admin';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    PERFORM public.bloom_family_set_drive('control_folder1');
    IF public.bloom_family_set_drive('control_folder2') <> 'control_folder1' THEN
        RAISE EXCEPTION 'Existing Drive root was replaced';
    END IF;
END;
$$;

SET LOCAL "request.jwt.claims"='{"sub":"84100000-0000-4000-8000-000000000003","role":"authenticated"}';
DO $$
DECLARE response jsonb;
        reminder jsonb := '{"title":"Synthetic private reminder","note":"Private note","person":"alex","date":"2030-01-01","time":"19:30","repeat":"once","checked":false,"offline":true,"reminderType":"medication"}';
BEGIN
    response := public.bloom_web_sync_scoped(0,jsonb_build_array(jsonb_build_object(
       'id','private-fixture','kind','reminder','mutation',gen_random_uuid(),'base',0,'deleted',false,'private',true,
       'value',reminder)),false);
    IF NOT response->'changes' @> '[{"id":"private-fixture","private":true,"ownPrivate":true,"value":{"offline":false,"reminderType":"medication"}}]' THEN
        RAISE EXCEPTION 'Private medication reminder or calendar exclusion missing for creator';
    END IF;
    BEGIN
        PERFORM public.bloom_web_sync_scoped(0,jsonb_build_array(jsonb_build_object(
           'id','wrong-type','kind','reminder','mutation',gen_random_uuid(),'base',0,'deleted',false,
           'value',reminder || '{"reminderType":"unsupported"}'::jsonb)),false);
        RAISE EXCEPTION 'An unsupported reminder type was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_web_sync_scoped(0,jsonb_build_array(jsonb_build_object(
           'id','wrong-kind','kind','task','mutation',gen_random_uuid(),'base',0,'deleted',false,
           'value',reminder)),false);
        RAISE EXCEPTION 'A task accepted a reminder type';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    response := public.bloom_web_sync_scoped(0,jsonb_build_array(jsonb_build_object(
       'id','done:private-fixture:2030-01-01','kind','completion','mutation',gen_random_uuid(),'base',0,
       'deleted',false,'value','{"item":"private-fixture","date":"2030-01-01","done":true}'::jsonb)),false);
    IF NOT response->'changes' @> '[{"kind":"completion","private":true,"ownPrivate":true}]' THEN
        RAISE EXCEPTION 'Completion crossed private scope';
    END IF;
    IF jsonb_array_length(public.bloom_web_sync(0,'[]')->'changes') <> 0 THEN
        RAISE EXCEPTION 'Older app sync revealed private records';
    END IF;
    BEGIN
        PERFORM public.bloom_family_drive();
        RAISE EXCEPTION 'Regular member read admin Drive settings';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_drive_request();
        RAISE EXCEPTION 'Regular member could use shared Drive';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END;
$$;

SET LOCAL "request.jwt.claims"='{"sub":"84100000-0000-4000-8000-000000000002","role":"authenticated"}';
DO $$
DECLARE response jsonb := public.bloom_web_sync_scoped(10,'[]',false);
BEGIN
    IF NOT response @> '{"privateAdmin":true,"reset":true,"changes":[{"id":"private-fixture","ownPrivate":false}]}' THEN
        RAISE EXCEPTION 'Granted admin did not see a private scoped reset';
    END IF;
    PERFORM public.bloom_money_positions();
    IF public.bloom_family_drive()->>'folderId' <> 'control_folder1' THEN
        RAISE EXCEPTION 'Co-admin cannot see the connected folder';
    END IF;
    IF NOT public.bloom_drive_request() @> '{"folderId":"control_folder1","managed":false,"canConnect":false}' THEN
        RAISE EXCEPTION 'Shared Drive access did not preserve the legacy link or co-admin role';
    END IF;
    BEGIN
        PERFORM public.bloom_drive_request('outside-expense');
        RAISE EXCEPTION 'Drive accepted an unavailable expense';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_drive_get_secret('84100000-0000-4000-8000-000000000005','control_folder1');
        RAISE EXCEPTION 'Browser role obtained Drive credential access';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_family_set_drive(NULL);
        RAISE EXCEPTION 'Co-admin disconnected primary account Drive';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_family_set_admin('84100000-0000-4000-8000-000000000003',true);
        RAISE EXCEPTION 'Co-admin granted new access';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END;
$$;

RESET ROLE;
DO $$
DECLARE family constant uuid := '84100000-0000-4000-8000-000000000005';
BEGIN
    IF bloom_web.generate_weekly_reviews('2026-11-22 20:00:00+00',family) <> 1 THEN
        RAISE EXCEPTION 'Weekly review did not respect household Monday';
    END IF;
    IF bloom_web.generate_weekly_reviews('2026-11-22 20:00:00+00',family) <> 0 THEN
        RAISE EXCEPTION 'Weekly retry was not idempotent';
    END IF;
END;
$$;

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims"='{"sub":"84100000-0000-4000-8000-000000000001","role":"authenticated"}';
DO $$ BEGIN
    IF NOT public.bloom_weekly_reviews() @> '[{"week":"2026-11-16","summary":{"incomePaise":0,"previous":{"incomePaise":0}}}]' THEN
        RAISE EXCEPTION 'Previous-week review is unavailable';
    END IF;
    PERFORM public.bloom_family_set_admin('84100000-0000-4000-8000-000000000002',false);
END $$;

SET LOCAL "request.jwt.claims"='{"sub":"84100000-0000-4000-8000-000000000002","role":"authenticated"}';
DO $$
DECLARE response jsonb := public.bloom_web_sync_scoped(2,'[]',true);
BEGIN
    IF NOT response @> '{"privateAdmin":false,"reset":true}' OR jsonb_array_length(response->'changes') <> 0 THEN
        RAISE EXCEPTION 'Revoked admin retained private data access';
    END IF;
    response := public.bloom_web_sync_scoped(0,jsonb_build_array(jsonb_build_object('id','private-fixture',
        'kind','reminder','mutation',gen_random_uuid(),'base',1,'deleted',true,'value','{}'::jsonb)),false);
    IF NOT response->'results' @> '[{"id":"private-fixture","status":"unavailable","row":null}]' THEN
        RAISE EXCEPTION 'A former admin modified a private record';
    END IF;
    BEGIN
        PERFORM public.bloom_weekly_reviews();
        RAISE EXCEPTION 'Former admin still has access to weekly reviews';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END;
$$;
SELECT 'Family admin, private planner, weekly review and Drive isolation passed' AS result;

SET LOCAL ROLE service_role;
SELECT public.bloom_drive_save_secret('84100000-0000-4000-8000-000000000005',
    '84100000-0000-4000-8000-000000000001', 'control_folder1', 'control_folder1', repeat('a', 48));
DO $$ BEGIN
    IF public.bloom_drive_get_secret('84100000-0000-4000-8000-000000000005','control_folder1') IS DISTINCT FROM repeat('a', 48) THEN
        RAISE EXCEPTION 'Server did not read the stored credential';
    END IF;
    IF public.bloom_drive_get_secret('84100000-0000-4000-8000-000000000005','outside_folder') IS NOT NULL THEN
        RAISE EXCEPTION 'Server accepted a mismatched folder';
    END IF;
END $$;

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims"='{"sub":"84100000-0000-4000-8000-000000000001","role":"authenticated"}';
DO $$ BEGIN
    IF NOT public.bloom_drive_request() @> '{"folderId":"control_folder1","managed":true,"canConnect":true}'
        OR public.bloom_drive_request()::text LIKE '%' || repeat('a', 48) || '%' THEN
        RAISE EXCEPTION 'Owner did not see the shared connection or received credential material';
    END IF;
    PERFORM public.bloom_family_set_drive(NULL);
END $$;
SET LOCAL ROLE service_role;
DO $$ BEGIN
    IF public.bloom_drive_get_secret('84100000-0000-4000-8000-000000000005','control_folder1') IS NOT NULL THEN
        RAISE EXCEPTION 'Disconnect retained the saved credential';
    END IF;
END $$;
ROLLBACK;
