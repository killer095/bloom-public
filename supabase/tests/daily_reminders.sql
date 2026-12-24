BEGIN;
INSERT INTO auth.users(id,email,email_confirmed_at)
VALUES ('00000000-0000-4000-8000-000000001801','fixture-daily-reminder@example.test',now());
INSERT INTO bloom_web.households(id,name,zone,people)
VALUES ('00000000-0000-4000-8000-000000001802','Daily reminder fixture','Asia/Kolkata',
    '[{"id":"alex","name":"Alex"},{"id":"sam","name":"Sam"}]');
INSERT INTO bloom_web.members(user_id,household_id)
VALUES ('00000000-0000-4000-8000-000000001801','00000000-0000-4000-8000-000000001802');

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000001801","role":"authenticated"}';
DO $$
DECLARE
    date_value date := (now() AT TIME ZONE 'Asia/Kolkata')::date + 1;
    item jsonb := jsonb_build_object('title','Water','note','', 'date', date_value,
        'person','everyone','repeat','once','time','08:00','checked',false,'offline',true,
        'times','["08:00","10:00","12:00"]'::jsonb,'slotInterval',120,'slotUntil','12:00','leadMinutes',30);
    result jsonb;
BEGIN
    PERFORM public.bloom_web_create_device_calendar('Daily reminder calendar', ARRAY['alex'], repeat('18',32));
    PERFORM public.bloom_web_create_alarm_device('Daily reminder phone', ARRAY['alex'], repeat('19',32));
    result := public.bloom_web_sync_scoped(0, jsonb_build_array(jsonb_build_object(
        'id','fixture-daily','kind','reminder','value',item,'base',0,'deleted',false,'mutation',gen_random_uuid())), false);
    IF result #>> '{results,0,status}' <> 'accepted' THEN RAISE EXCEPTION 'Daily reminders not accepted'; END IF;
    result := public.bloom_web_sync_scoped(0, jsonb_build_array(jsonb_build_object(
        'id','done:fixture-daily:' || date_value::text || ':alex:t0800','kind','completion',
        'value',jsonb_build_object('item','fixture-daily','date',date_value,'person','alex','slot','08:00','done',true,
            'completedAt', to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
        'base',0,'deleted',false,'mutation',gen_random_uuid())), false);
    IF result #>> '{results,0,status}' <> 'accepted' THEN RAISE EXCEPTION 'Timed completion not accepted'; END IF;
    BEGIN
        PERFORM public.bloom_web_sync_scoped(0, jsonb_build_array(jsonb_build_object(
            'id','fixture-invalid-daily','kind','reminder',
            'value', item || '{"times":["08:00","09:00","12:00"]}',
            'base',0,'deleted',false,'mutation',gen_random_uuid())), false);
        RAISE EXCEPTION 'Mismatched daily interval accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
END;
$$;

SET LOCAL ROLE anon;
SET LOCAL "request.jwt.claims" = '{"role":"anon"}';
DO $$
DECLARE calendar jsonb := public.bloom_web_calendar_snapshot_v2(repeat('18',32));
        phone jsonb := public.bloom_web_alarm_detail_snapshot_v2(repeat('19',32));
BEGIN
    IF jsonb_array_length(calendar) IS DISTINCT FROM 2 OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(calendar) entry WHERE entry->>5 IS DISTINCT FROM '30'
    ) THEN RAISE EXCEPTION 'Calendar did not retain independent time and advance alerts'; END IF;
    IF jsonb_array_length(phone->'occurrences') IS DISTINCT FROM 4 OR phone->>'truncated' <> 'false'
        OR (SELECT count(DISTINCT entry->>0) FROM jsonb_array_elements(phone->'occurrences') entry) <> 4
        OR (SELECT count(*) FROM jsonb_array_elements(phone->'occurrences') entry WHERE entry #>> '{6,title}' LIKE 'Upcoming:%') <> 2
        THEN RAISE EXCEPTION 'Phone did not retain independent due and advance alarm identities'; END IF;
    IF jsonb_array_length(public.bloom_web_alarm_snapshot(repeat('19',32))) <> 4
        OR public.bloom_web_calendar_snapshot_v2(repeat('19',32)) IS NOT NULL
        OR public.bloom_web_alarm_detail_snapshot_v2(repeat('18',32)) IS NOT NULL
        THEN RAISE EXCEPTION 'Legacy compatibility or feed isolation failed'; END IF;
END;
$$;

RESET ROLE;
DO $$
DECLARE slots integer;
BEGIN
    SELECT count(*) INTO slots FROM bloom_web.daily_reminder_occurrences(
        '00000000-0000-4000-8000-000000001802','00000000-0000-4000-8000-000000001801',
        ARRAY['sam'],now(),now() + interval '7 days',false);
    IF slots <> 6 THEN RAISE EXCEPTION 'Completion for Alex affected Sam'; END IF;
END;
$$;
ROLLBACK;
SELECT 'Daily reminders, independent completions, advance alerts and feed compatibility passed' AS result;
