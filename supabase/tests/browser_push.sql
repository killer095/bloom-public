BEGIN;
INSERT INTO auth.users (id, email, email_confirmed_at)
VALUES ('00000000-0000-4000-8000-000000000701', 'fixture-browser-push@example.test', now()),
       ('00000000-0000-4000-8000-000000000703', 'fixture-browser-other@example.test', now());
INSERT INTO bloom_web.households (id, name, people)
VALUES ('00000000-0000-4000-8000-000000000702', 'Push fixture',
    '[{"id":"alex","name":"Alex"},{"id":"sam","name":"Sam"}]');
INSERT INTO bloom_web.members (user_id, household_id)
VALUES ('00000000-0000-4000-8000-000000000701', '00000000-0000-4000-8000-000000000702'),
       ('00000000-0000-4000-8000-000000000703', '00000000-0000-4000-8000-000000000702');

INSERT INTO bloom_web.records (household_id, id, kind, value, rev, mutation, private_for)
SELECT '00000000-0000-4000-8000-000000000702', 'push-fixture-' || offset_id, kind,
    jsonb_build_object('title','Private fixture title','note','Another secret fixture value',
        'date',local_time::date,'time',to_char(local_time,'HH24:MI'),'person',person,
        'repeat','once','offline',false,'phoneAlert',enabled,'checked',false),
    offset_id, gen_random_uuid(), private_for
FROM (VALUES (1,'reminder','alex',true,0,NULL::uuid),(2,'reminder','sam',true,0,NULL::uuid),
    (3,'reminder','alex',true,0,'00000000-0000-4000-8000-000000000701'::uuid),
    (4,'task','alex',true,15,NULL::uuid),(5,'reminder','alex',false,0,NULL::uuid),
    (6,'task','alex',true,0,NULL::uuid),
    (7,'task','alex',true,0,'00000000-0000-4000-8000-000000000703'::uuid)
) AS fixture(offset_id, kind, person, enabled, delay, private_for)
CROSS JOIN LATERAL (SELECT (now() AT TIME ZONE 'Asia/Kolkata') + make_interval(mins => delay) AS local_time) t;

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000701","role":"authenticated"}';
DO $$
DECLARE destination text := 'https://web.push.apple.com/bloom-fixture-disabled';
BEGIN
    PERFORM public.bloom_web_save_push(destination, 'B' || repeat('A',86), repeat('Z',22), ARRAY['alex']);
    IF public.bloom_web_push_config(destination)->'profiles' IS DISTINCT FROM '["alex"]'::jsonb
        THEN RAISE EXCEPTION 'Browser profiles were not saved'; END IF;
    BEGIN
        PERFORM public.bloom_web_save_push('https://web.push.apple.com.bad.example/test', 'B' || repeat('A',86), repeat('Z',22), ARRAY['alex']);
        RAISE EXCEPTION 'Unknown destination accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_web_claim_push();
        RAISE EXCEPTION 'An ordinary member received delivery credentials';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END $$;

SET LOCAL ROLE service_role;
DO $$
DECLARE delivery jsonb := public.bloom_web_claim_push();
BEGIN
    IF jsonb_array_length(delivery) IS DISTINCT FROM 3
        OR delivery #>> '{0,endpoint}' IS DISTINCT FROM 'https://web.push.apple.com/bloom-fixture-disabled'
        OR delivery::text LIKE '%Private fixture title%' OR delivery::text LIKE '%Another secret fixture value%'
        THEN RAISE EXCEPTION 'The claim contained the wrong reminders or exposed their text'; END IF;
    IF public.bloom_web_claim_push() <> '[]'::jsonb THEN RAISE EXCEPTION 'The active lease was claimed twice'; END IF;
    PERFORM public.bloom_web_finish_push((SELECT jsonb_agg(jsonb_build_object('lease', claim->>'lease', 'outcome','sent'))
        FROM jsonb_array_elements(delivery) claim));
    IF public.bloom_web_claim_push() <> '[]'::jsonb THEN RAISE EXCEPTION 'A finished notification was claimed again'; END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT public.bloom_web_remove_push('https://web.push.apple.com/bloom-fixture-disabled');
DO $$
BEGIN
    IF public.bloom_web_push_config('https://web.push.apple.com/bloom-fixture-disabled')->>'profiles' IS NOT NULL
        THEN RAISE EXCEPTION 'Browser removal did not take effect'; END IF;
END $$;
ROLLBACK;
SELECT 'Scheduled push profile privacy, browser opt-out, and delivery deduplication passed' AS result;
