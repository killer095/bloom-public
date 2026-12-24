CREATE FUNCTION bloom_web.valid_appointment_details(details jsonb, people jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE field text; attendee jsonb; attendees jsonb;
BEGIN
    IF jsonb_typeof(details) IS DISTINCT FROM 'object' OR details = '{}'::jsonb
        OR details - ARRAY['with','guests','venue','attendees'] <> '{}'::jsonb THEN RETURN false; END IF;
    FOREACH field IN ARRAY ARRAY['with','guests','venue'] LOOP
        IF details ? field AND (jsonb_typeof(details->field) IS DISTINCT FROM 'string'
            OR length(details->>field) > 120 OR btrim(details->>field) = '') THEN RETURN false; END IF;
    END LOOP;
    IF NOT details ? 'attendees' THEN RETURN true; END IF;
    attendees := details->'attendees';
    IF jsonb_typeof(attendees) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    IF jsonb_array_length(attendees) NOT BETWEEN 1 AND 20 THEN RETURN false; END IF;
    FOR attendee IN SELECT * FROM jsonb_array_elements(attendees) LOOP
        IF jsonb_typeof(attendee) IS DISTINCT FROM 'string' OR attendee #>> '{}' = 'everyone'
            OR NOT coalesce(bloom_web.has_person(people, attendee #>> '{}'), false) THEN RETURN false; END IF;
    END LOOP;
    RETURN (SELECT count(DISTINCT value) = jsonb_array_length(attendees) FROM jsonb_array_elements(attendees));
END;
$$;
REVOKE EXECUTE ON FUNCTION bloom_web.valid_appointment_details(jsonb,jsonb) FROM PUBLIC, anon, authenticated;

DO $sync$
DECLARE fn text := pg_get_functiondef('bloom_web.sync_planner(bigint,jsonb,boolean,boolean)'::regprocedure);
    kind_check text := $$NOT IN ('general','medication','appointment')$$;
    field_marker text := $$'reminderType','alarmSpeech','alarmMessage','phoneAlert'$$;
    note_check text := $$length(item_value->>'note') > 240$$;
BEGIN
    IF position(kind_check IN fn) = 0 OR position(field_marker IN fn) = 0 OR position(note_check IN fn) = 0 THEN
        RAISE EXCEPTION 'Reminder detail sync patch no longer matches';
    END IF;
    fn := replace(fn, kind_check, $$NOT IN ('general','meal','medication','appointment')$$);
    fn := replace(fn, field_marker, $$'reminderType','appointment','alarmSpeech','alarmMessage','phoneAlert'$$);
    fn := replace(fn, note_check, $$length(item_value->>'note') > 1000
        OR (item_kind <> 'reminder' AND length(item_value->>'note') > 240)
        OR (item_value ? 'appointment' AND (item_kind <> 'reminder'
            OR item_value->>'reminderType' IS DISTINCT FROM 'appointment'
            OR NOT bloom_web.valid_appointment_details(item_value->'appointment', family.people)))$$);
    EXECUTE fn;
END;
$sync$;
