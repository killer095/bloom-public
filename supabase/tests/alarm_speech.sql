BEGIN;
INSERT INTO auth.users (id, email, email_confirmed_at)
VALUES ('00000000-0000-4000-8000-000000000601', 'fixture-alarm-speech@example.test', now()),
       ('00000000-0000-4000-8000-000000000603', 'fixture-alarm-other@example.test', now());
INSERT INTO bloom_web.households (id, name, people)
VALUES ('00000000-0000-4000-8000-000000000602', 'Alarm fixture',
    '[{"id":"alex","name":"Alex"},{"id":"sam","name":"Sam"}]');
INSERT INTO bloom_web.members (user_id, household_id)
VALUES ('00000000-0000-4000-8000-000000000601', '00000000-0000-4000-8000-000000000602'),
       ('00000000-0000-4000-8000-000000000603', '00000000-0000-4000-8000-000000000602');

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000601","role":"authenticated"}';
DO $$
DECLARE
    base jsonb := jsonb_build_object('title','Title-only speech','note','Private note',
        'date', (now() AT TIME ZONE 'Asia/Kolkata')::date + 1,
        'person','alex','repeat','once','time','08:00','checked',false,'offline',true);
    results jsonb;
    device uuid;
    calendar uuid;
BEGIN
    calendar := public.bloom_web_create_device_calendar('Calendar', ARRAY['alex'], repeat('6',64));
    device := public.bloom_web_create_alarm_device('Android', ARRAY['alex'], repeat('7',64));
    PERFORM public.bloom_web_set_alarm_settings(device, 'notification', 'repeat', 'en', 'always', false, true, 'announcement');
    BEGIN
        PERFORM public.bloom_web_set_alarm_settings(device, 'notification', 'repeat', 'en', 'always', false, true, 'invalid');
        RAISE EXCEPTION 'Invalid spoken content was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    PERFORM public.bloom_web_set_alarm_settings(device, 'notification', 'repeat', 'en', 'always', false, true, 'item');
    BEGIN
        PERFORM public.bloom_web_set_alarm_settings(calendar, 'notification', 'repeat', 'en', 'always', false, true, 'item');
        RAISE EXCEPTION 'Calendar accepted Android controls';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000603","role":"authenticated"}',true);
    BEGIN
        PERFORM public.bloom_web_set_alarm_settings(device, 'full-screen', 'once', 'en', 'locked', false, true, 'item');
        RAISE EXCEPTION 'Another account changed this device';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM public.bloom_web_create_alarm_device('Other paired account', ARRAY['alex'], repeat('8',64));
    PERFORM set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000601","role":"authenticated"}',true);
    SELECT public.bloom_web_sync_scoped(0, jsonb_agg(jsonb_build_object(
        'id',id,'kind',kind,'value',item,'private',hidden,'base',0,'deleted',false,'mutation',gen_random_uuid())), false)->'results'
    INTO results FROM (VALUES
        ('fixture-title','reminder',base || '{"alarmSpeech":"title"}',false),
        ('fixture-custom','reminder',base || '{"alarmSpeech":"custom","alarmMessage":"Custom spoken text"}',false),
        ('fixture-generic','reminder',base,false),
        ('fixture-other-profile','reminder',base || '{"person":"sam","alarmSpeech":"title"}',false),
        ('fixture-private','reminder',base || '{"alarmSpeech":"custom","alarmMessage":"Hidden on lock screen"}',true),
        ('fixture-phone-only','reminder',base || '{"offline":false}',false),
        ('fixture-timed-task','task',base || '{"offline":false}',false),
        ('fixture-untimed-task','task',base || '{"offline":false,"time":null}',false),
        ('fixture-muted-task','task',base || '{"offline":false,"phoneAlert":false}',false)
    ) AS items(id,kind,item,hidden);
    IF jsonb_array_length(results) <> 9 OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(results) AS item WHERE item->>'status' <> 'accepted'
    ) THEN RAISE EXCEPTION 'The alarm fixtures did not sync'; END IF;
    BEGIN
        PERFORM public.bloom_web_sync_scoped(0, jsonb_build_array(jsonb_build_object(
            'id','fixture-invalid','kind','reminder','value',base || '{"alarmSpeech":"custom"}',
            'base',0,'deleted',false,'mutation',gen_random_uuid())), false);
        RAISE EXCEPTION 'A custom alarm without text was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
END $$;

SET LOCAL ROLE anon;
SET LOCAL "request.jwt.claims" = '{"role":"anon"}';
DO $$
DECLARE
    appointments jsonb := public.bloom_web_calendar_snapshot(repeat('6',64));
    alarms jsonb := public.bloom_web_alarm_snapshot(repeat('7',64));
    other_alarms jsonb := public.bloom_web_alarm_snapshot(repeat('8',64));
    device jsonb := public.bloom_web_alarm_device_snapshot(repeat('7',64));
    detailed jsonb := public.bloom_web_alarm_detail_snapshot(repeat('7',64));
    other_detailed jsonb := public.bloom_web_alarm_detail_snapshot(repeat('8',64));
BEGIN
    IF jsonb_array_length(appointments) IS DISTINCT FROM 3 OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(appointments) item WHERE jsonb_array_length(item) <> 5
    ) OR public.bloom_web_calendar_snapshot(repeat('7',64)) IS NOT NULL
      OR public.bloom_web_alarm_snapshot(repeat('6',64)) IS NOT NULL THEN
        RAISE EXCEPTION 'Calendar and Android credentials were not isolated';
    END IF;
    IF jsonb_array_length(alarms) IS DISTINCT FROM 6
        OR jsonb_array_length(other_alarms) IS DISTINCT FROM 5
        OR alarms::text LIKE '%fixture-private%' OR alarms::text LIKE '%Hidden on lock screen%'
        OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(alarms) item WHERE item->>0 = 'fixture-timed-task')
        OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(alarms) item WHERE item->>0 = 'fixture-phone-only')
        OR NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(alarms) item WHERE item->>0 = 'fixture-title' AND item->>5 = 'Title-only speech'
    ) OR NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(alarms) item WHERE item->>0 = 'fixture-custom' AND item->>5 = 'Custom spoken text'
    ) OR NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(alarms) item WHERE item->>0 = 'fixture-generic' AND item->>5 IS NULL
    ) THEN RAISE EXCEPTION 'The alarm feed included the wrong profiles or spoken text'; END IF;
    IF device->'occurrences' IS DISTINCT FROM alarms OR NOT device->'settings' @>
        '{"delivery":"notification","speech":"repeat","language":"en","screen":"always","tone":false,"lockDetails":true,"speechContent":"item"}'
        OR public.bloom_web_alarm_device_snapshot(repeat('6',64)) IS NOT NULL THEN
        RAISE EXCEPTION 'The Android feed did not deliver its private settings';
    END IF;
    IF detailed->'settings' IS DISTINCT FROM device->'settings'
        OR jsonb_array_length(detailed->'occurrences') IS DISTINCT FROM 6
        OR jsonb_array_length(other_detailed->'occurrences') IS DISTINCT FROM 5
        OR NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements(detailed->'occurrences') item
            WHERE item->>0 = encode(sha256(convert_to('fixture-private', 'UTF8')), 'hex')
                AND item->6 = '{"title":"Title-only speech","note":"Private note"}'::jsonb
                AND item->>5 IS NULL
        ) OR EXISTS (
            SELECT 1 FROM jsonb_array_elements(other_detailed->'occurrences') item
            WHERE item->>0 = encode(sha256(convert_to('fixture-private', 'UTF8')), 'hex')
        ) OR public.bloom_web_alarm_detail_snapshot(repeat('6',64)) IS NOT NULL THEN
        RAISE EXCEPTION 'Detailed alarm feed exposed items to the wrong recipient';
    END IF;
END $$;
ROLLBACK;
SELECT 'Android spoken text, profile scope, private items, and calendar isolation passed' AS result;
