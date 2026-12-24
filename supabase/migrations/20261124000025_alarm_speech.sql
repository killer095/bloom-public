CREATE OR REPLACE FUNCTION bloom_web.sync_planner(p_cursor bigint, p_operations jsonb, p_scoped boolean, p_last_admin boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    family bloom_web.households;
    previous bloom_web.records;
    operation jsonb;
    item_id text;
    item_kind text;
    item_value jsonb;
    item_deleted boolean;
    item_mutation uuid;
    item_base bigint;
    existing boolean;
    item_date text;
    completion_person text;
    calendar_limit_hit boolean;
    family_today date;
    results jsonb := '[]';
    changes jsonb;
    next_cursor bigint;
    resetting boolean;
    caller uuid := auth.uid();
    caller_admin boolean;
    item_private_for uuid;
    requested_private boolean;
BEGIN
    SELECT h.* INTO family
    FROM bloom_web.households AS h JOIN bloom_web.members AS m ON m.household_id = h.id
    WHERE m.user_id = auth.uid()
    FOR UPDATE OF h;
    IF NOT FOUND THEN RAISE EXCEPTION 'Bloom family access required' USING ERRCODE = '42501'; END IF;
    IF p_cursor IS NULL OR p_cursor < 0 OR p_operations IS NULL OR jsonb_typeof(p_operations) <> 'array'
        OR jsonb_array_length(p_operations) > 30 THEN RAISE EXCEPTION 'Invalid request' USING ERRCODE = '22023';
    END IF;
    caller_admin := p_scoped AND bloom_web.is_family_admin(family.id, caller);
    resetting := p_cursor > family.revision OR (p_scoped AND p_last_admin IS DISTINCT FROM caller_admin);
    IF resetting THEN p_cursor := 0; END IF;
    family_today := (now() AT TIME ZONE family.zone)::date;

    FOR operation IN SELECT v FROM jsonb_array_elements(p_operations) AS input(v) LOOP
        item_private_for := NULL;
        requested_private := coalesce(operation->'private' = 'true'::jsonb, false);
        item_id := operation->>'id';
        item_kind := operation->>'kind';
        item_value := operation->'value';
        item_deleted := (operation->>'deleted')::boolean;
        item_mutation := (operation->>'mutation')::uuid;
        item_base := (operation->>'base')::bigint;
        IF item_id IS NULL OR item_id !~ '^[a-zA-Z0-9:-]{1,212}$' OR item_id = 'constructor'
            OR item_kind IS NULL OR item_kind NOT IN ('reminder', 'task', 'grocery', 'completion',
                'money_tag', 'payment_method', 'money_category', 'subscription', 'spend',
                'meal_plan', 'meal_template', 'meal_target', 'meal_log')
            OR item_value IS NULL OR jsonb_typeof(item_value) <> 'object' OR pg_column_size(item_value) > 4096
            OR item_mutation IS NULL OR item_base IS NULL OR item_base < 0 OR item_deleted IS NULL
        THEN RAISE EXCEPTION 'Invalid Bloom record' USING ERRCODE = '22023'; END IF;

        SELECT * INTO previous FROM bloom_web.records AS r WHERE r.household_id = family.id AND r.id = item_id;
        existing := FOUND;
        IF existing AND previous.private_for IS NOT NULL
            AND (NOT p_scoped OR (previous.private_for <> caller AND NOT caller_admin)) THEN
            results := results || jsonb_build_object('id', item_id, 'status', 'unavailable', 'row', NULL);
            CONTINUE;
        END IF;
        IF existing THEN
            item_private_for := previous.private_for;
        ELSIF requested_private AND item_kind IN ('task','reminder') AND NOT item_deleted THEN
            IF NOT p_scoped THEN RAISE EXCEPTION 'Update Bloom to add private items' USING ERRCODE = '22023'; END IF;
            item_private_for := caller;
        END IF;
        IF NOT item_deleted AND item_private_for IS NOT NULL AND item_kind = 'reminder' THEN
            item_value := jsonb_set(item_value, '{offline}', 'false'::jsonb);
        END IF;

        IF existing AND previous.mutation = item_mutation THEN
            results := results || jsonb_build_object('id', item_id, 'status', 'accepted', 'row', bloom_web.public_record(previous),
                'warning', CASE WHEN item_kind = 'reminder' AND NOT item_deleted AND item_value @> '{"offline":true}'
                    AND previous.value @> '{"offline":false}' THEN 'calendar-limit' END);
            CONTINUE;
        END IF;
        IF coalesce(previous.rev, 0) <> item_base OR (existing AND previous.kind <> item_kind)
            OR (item_deleted AND NOT existing AND item_base <> 0) THEN
            results := results || jsonb_build_object('id', item_id, 'status', 'conflict', 'row',
                CASE WHEN existing THEN bloom_web.public_record(previous) ELSE NULL END);
            CONTINUE;
        END IF;

        IF NOT item_deleted AND item_value ? 'place' AND (item_kind NOT IN ('task','reminder','meal_plan')
            OR NOT bloom_web.household_has_place(family.places, item_value->>'place')) THEN
            RAISE EXCEPTION 'Invalid planner location' USING ERRCODE = '22023';
        END IF;

        IF item_deleted THEN
            item_value := '{}'::jsonb;
        ELSIF item_kind IN ('money_tag', 'payment_method', 'money_category', 'subscription', 'spend') THEN
            IF NOT bloom_web.valid_money_record(item_id, item_kind, item_value)
                OR (item_kind IN ('subscription', 'spend') AND item_value->>'mode' = 'cash'
                    AND item_value->>'paymentMethod' IS NOT NULL) THEN
                RAISE EXCEPTION 'Invalid money record' USING ERRCODE = '22023';
            END IF;
        ELSIF item_kind IN ('meal_plan', 'meal_template', 'meal_target', 'meal_log') THEN
            IF NOT coalesce(bloom_web.valid_meal_record(item_id, item_kind, item_value, family.people), false) THEN
                RAISE EXCEPTION 'Invalid meal record' USING ERRCODE = '22023';
            END IF;
            IF item_kind = 'meal_log' AND NOT EXISTS (
                SELECT 1 FROM bloom_web.records AS parent
                WHERE parent.household_id = family.id AND parent.id = item_value->>'plan'
                    AND parent.kind = 'meal_plan' AND NOT parent.deleted
                    AND bloom_web.meal_timing_on(parent.value, (item_value->>'date')::date) IS NOT NULL
                    AND ((bloom_web.meal_timing_on(parent.value, (item_value->>'date')::date))->>'prepTime' IS NOT NULL
                        OR item_value->>'prep' = 'pending'
                        OR (existing AND previous.value->'prep' = item_value->'prep'
                            AND previous.value->'prepAt' = item_value->'prepAt'))
            ) THEN
                results := results || jsonb_build_object('id', item_id, 'status', 'conflict', 'row',
                    CASE WHEN existing THEN bloom_web.public_record(previous) ELSE NULL END);
                CONTINUE;
            END IF;
        ELSIF item_kind = 'completion' THEN
            item_date := item_value->>'date';
            completion_person := item_value->>'person';
            IF NOT (item_value ? 'item' AND item_value ? 'done') OR item_value - ARRAY['item','date','done','person','completedAt'] <> '{}'::jsonb
                OR jsonb_typeof(item_value->'done') IS DISTINCT FROM 'boolean'
                OR (item_value ? 'completedAt' AND item_value->'completedAt' <> 'null'::jsonb
                    AND (item_value->'done' <> 'true'::jsonb OR NOT bloom_web.valid_bloom_timestamp(item_value->'completedAt')))
                OR item_value->>'item' IS NULL OR item_value->>'item' !~ '^[a-zA-Z0-9-]{1,150}$'
                OR item_id <> ('done:' || (item_value->>'item') || ':' || coalesce(item_date, 'undated')
                    || coalesce(':' || completion_person, ''))
                OR (item_value ? 'person' AND (jsonb_typeof(item_value->'person') IS DISTINCT FROM 'string'
                    OR item_date IS NULL OR completion_person = 'everyone'
                    OR NOT coalesce(bloom_web.has_person(family.people, completion_person), false)))
                OR (item_date IS NOT NULL AND (item_date !~ '^[2-9][0-9]{3}-[0-9]{2}-[0-9]{2}$' OR item_date::date IS NULL)) THEN
                RAISE EXCEPTION 'Invalid completion' USING ERRCODE = '22023';
            END IF;
            SELECT parent.private_for INTO item_private_for FROM bloom_web.records AS parent
            WHERE parent.household_id = family.id AND parent.id = item_value->>'item'
              AND NOT parent.deleted AND parent.kind IN ('task','reminder')
              AND (completion_person IS NULL OR (parent.kind = 'reminder' AND parent.value->>'person' = 'everyone'))
              AND (parent.private_for IS NULL OR (p_scoped AND (parent.private_for = caller OR caller_admin)));
            IF NOT FOUND THEN
                IF requested_private THEN
                    results := results || jsonb_build_object('id', item_id, 'status', 'unavailable', 'row', NULL);
                    CONTINUE;
                END IF;
                results := results || jsonb_build_object('id', item_id, 'status', 'conflict', 'row',
                    CASE WHEN existing THEN bloom_web.public_record(previous) ELSE NULL END);
                CONTINUE;
            END IF;
        ELSE
            item_date := item_value->>'date';
            IF item_id !~ '^[a-zA-Z0-9-]{1,150}$'
                OR (item_kind <> 'grocery' AND
                    item_value - ARRAY['title','note','person','date','time','repeat','checked','offline','end','days','every',
                        'place','activity','exercise','minutes','reminderType','alarmSpeech','alarmMessage'] <> '{}'::jsonb)
                OR (item_value ? 'alarmSpeech' AND (item_kind <> 'reminder'
                    OR jsonb_typeof(item_value->'alarmSpeech') IS DISTINCT FROM 'string'
                    OR item_value->>'alarmSpeech' NOT IN ('title','custom')))
                OR (item_value ? 'alarmMessage' AND (item_value->>'alarmSpeech' IS DISTINCT FROM 'custom'
                    OR jsonb_typeof(item_value->'alarmMessage') IS DISTINCT FROM 'string'
                    OR length(btrim(item_value->>'alarmMessage')) NOT BETWEEN 1 AND 180
                    OR length(item_value->>'alarmMessage') > 180))
                OR (item_value->>'alarmSpeech' = 'custom' AND NOT (item_value ? 'alarmMessage'))
                OR (item_value ? 'reminderType' AND (item_kind <> 'reminder'
                    OR jsonb_typeof(item_value->'reminderType') IS DISTINCT FROM 'string'
                    OR item_value->>'reminderType' NOT IN ('general','medication','appointment')))
                OR (item_value ?| ARRAY['activity','exercise','minutes'] AND (item_kind <> 'task'
                    OR item_value->>'activity' IS DISTINCT FROM 'exercise' OR item_date IS NULL
                    OR NOT coalesce(item_value->>'exercise' IN ('walking','yoga','cycling','strength','stretching','other'), false)
                    OR NOT coalesce(jsonb_typeof(item_value->'minutes') = 'number'
                        AND item_value->>'minutes' ~ '^[0-9]{1,3}$'
                        AND item_value->>'minutes' <> '0'
                        AND (length(item_value->>'minutes') < 3 OR item_value->>'minutes' <= '600'), false)
                    OR (item_value->>'time' IS NOT NULL AND item_value->>'time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')))
                OR (item_kind = 'grocery' AND
                    (item_value - ARRAY['title','note','person','date','time','repeat','checked','offline','end','days','every',
                        'quantity','category','costPaise','bundleId','bundleName','templateItems',
                        'tags','paymentMethod'] <> '{}'::jsonb
                    OR NOT bloom_web.valid_grocery_details(item_value)
                    OR NOT bloom_web.valid_money_references(item_value)
                    OR (item_value ? 'templateItems' AND item_value ?| ARRAY['tags','paymentMethod'])))
                OR jsonb_typeof(item_value->'title') IS DISTINCT FROM 'string'
                OR length(btrim(item_value->>'title')) NOT BETWEEN 1 AND 100
                OR jsonb_typeof(item_value->'note') IS DISTINCT FROM 'string' OR length(item_value->>'note') > 240
                OR NOT (coalesce(bloom_web.has_person(family.people, item_value->>'person'), false)
                    OR coalesce(item_kind = 'reminder' AND item_value->>'person' = 'anyone', false))
                OR item_value->>'repeat' IS NULL OR item_value->>'repeat' NOT IN ('once','daily','weekdays','weekly','custom','interval')
                OR (item_date IS NULL AND item_value->>'repeat' <> 'once')
                OR (item_date IS NOT NULL AND (item_date !~ '^[2-9][0-9]{3}-[0-9]{2}-[0-9]{2}$' OR item_date::date IS NULL))
                OR (item_value->>'end' IS NOT NULL AND (item_date IS NULL
                    OR item_value->>'end' !~ '^[2-9][0-9]{3}-[0-9]{2}-[0-9]{2}$'
                    OR (item_value->>'end')::date < item_date::date))
                OR (item_value->>'repeat' = 'custom' AND NOT coalesce(
                    jsonb_typeof(item_value->'days') = 'array' AND item_value->'days' <@ '[0,1,2,3,4,5,6]'::jsonb
                    AND item_value->'days' <> '[]'::jsonb, false))
                OR (item_value->>'repeat' = 'interval' AND NOT coalesce(
                    item_value->>'every' ~ '^[0-9]{1,3}$' AND (item_value->>'every')::integer BETWEEN 1 AND 366, false))
                OR (item_kind = 'reminder' AND (item_date IS NULL OR item_value->>'time' IS NULL
                    OR item_value->>'time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'))
                OR jsonb_typeof(item_value->'checked') IS DISTINCT FROM 'boolean'
                OR jsonb_typeof(item_value->'offline') IS DISTINCT FROM 'boolean'
            THEN RAISE EXCEPTION 'Invalid planner item' USING ERRCODE = '22023'; END IF;
        END IF;

        calendar_limit_hit := NOT item_deleted AND item_kind = 'reminder' AND item_value @> '{"offline":true}'
            AND (item_value->>'end' IS NULL OR (item_value->>'end')::date >= family_today)
            AND (item_value->>'repeat' <> 'once' OR item_date::date >= family_today)
            AND (SELECT count(*) FROM bloom_web.records AS scheduled WHERE scheduled.household_id = family.id
                AND scheduled.id <> item_id AND NOT scheduled.deleted AND scheduled.kind = 'reminder'
                AND scheduled.value @> '{"offline":true}'
                AND (scheduled.value->>'end' IS NULL OR (scheduled.value->>'end')::date >= family_today)
                AND (scheduled.value->>'repeat' <> 'once'
                    OR (scheduled.value->>'date')::date >= family_today)) >= 5;
        IF calendar_limit_hit THEN item_value := jsonb_set(item_value, '{offline}', 'false'); END IF;

        family.revision := family.revision + 1;
        INSERT INTO bloom_web.records AS record (household_id, id, kind, value, deleted, rev, mutation, private_for)
        VALUES (family.id, item_id, item_kind, item_value, item_deleted, family.revision, item_mutation, item_private_for)
        ON CONFLICT (household_id, id) DO UPDATE SET value = excluded.value, deleted = excluded.deleted,
            rev = excluded.rev, mutation = excluded.mutation, updated_at = excluded.updated_at
        RETURNING record.* INTO previous;
        results := results || jsonb_build_object('id', item_id, 'status', 'accepted', 'row', bloom_web.public_record(previous),
            'warning', CASE WHEN calendar_limit_hit THEN 'calendar-limit' END);
    END LOOP;

    UPDATE bloom_web.households SET revision = family.revision WHERE id = family.id AND revision <> family.revision;
    SELECT coalesce(jsonb_agg(bloom_web.public_record(changed) ORDER BY changed.rev), '[]'::jsonb),
        CASE WHEN count(*) < 150 THEN family.revision ELSE max(changed.rev) END
    INTO changes, next_cursor
    FROM (
        SELECT record.* FROM bloom_web.records AS record
        WHERE record.household_id = family.id AND record.rev > p_cursor
          AND (record.private_for IS NULL OR (p_scoped AND (record.private_for = caller OR caller_admin)))
        ORDER BY record.rev LIMIT 150
    ) AS changed;

    RETURN jsonb_build_object('household', bloom_web.public_household(family), 'results', results, 'changes', changes,
        'cursor', next_cursor, 'more', next_cursor < family.revision, 'reset', resetting, 'privateAdmin', caller_admin);
END;
$$;

-- Pairing credentials for Android are scoped separately from calendar subscriptions.
ALTER TABLE bloom_web.calendars ADD COLUMN delivery text NOT NULL DEFAULT 'calendar'
    CHECK (delivery IN ('calendar', 'android'));

CREATE FUNCTION public.bloom_web_create_alarm_device(p_name text, p_profiles text[], p_token text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE device_id uuid;
BEGIN
    device_id := public.bloom_web_create_device_calendar(p_name, p_profiles, p_token);
    UPDATE bloom_web.calendars SET delivery = 'android' WHERE id = device_id;
    RETURN device_id;
END;
$$;
REVOKE ALL ON FUNCTION public.bloom_web_create_alarm_device(text, text[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bloom_web_create_alarm_device(text, text[], text) TO authenticated;

CREATE OR REPLACE FUNCTION public.bloom_web_calendars()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'person', c.person, 'delivery', c.delivery,
        'profiles', coalesce(c.profiles, ARRAY[c.person])) ORDER BY c.name), '[]')
    FROM bloom_web.calendars AS c JOIN bloom_web.members AS m ON m.user_id = c.owner_id AND m.household_id = c.household_id
    WHERE c.owner_id = auth.uid();
$$;

ALTER FUNCTION public.bloom_web_calendar_snapshot(text) SET SCHEMA bloom_web;
ALTER FUNCTION bloom_web.bloom_web_calendar_snapshot(text) RENAME TO reminder_occurrences;
REVOKE ALL ON FUNCTION bloom_web.reminder_occurrences(text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.bloom_web_calendar_snapshot(p_token text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT bloom_web.reminder_occurrences(p_token)
    WHERE p_token ~ '^[0-9a-f]{64}$'
        AND EXISTS (SELECT 1 FROM bloom_web.calendars AS c
            WHERE c.token_hash = sha256(convert_to(p_token, 'UTF8')) AND c.delivery = 'calendar');
$$;

CREATE FUNCTION public.bloom_web_alarm_snapshot(p_token text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT (
        SELECT coalesce(jsonb_agg(entry.occurrence || jsonb_build_array(CASE r.value->>'alarmSpeech'
            WHEN 'title' THEN r.value->>'title'
            WHEN 'custom' THEN r.value->>'alarmMessage'
            ELSE NULL END) ORDER BY entry.position), '[]'::jsonb)
        FROM jsonb_array_elements(bloom_web.reminder_occurrences(p_token)) WITH ORDINALITY AS entry(occurrence, position)
        JOIN bloom_web.records AS r ON r.household_id = c.household_id AND r.id = entry.occurrence->>0
            AND r.kind = 'reminder' AND NOT r.deleted AND r.private_for IS NULL
    )
    FROM bloom_web.calendars AS c
    JOIN bloom_web.members AS m ON m.user_id = c.owner_id AND m.household_id = c.household_id
    WHERE p_token ~ '^[0-9a-f]{64}$' AND c.token_hash = sha256(convert_to(p_token, 'UTF8')) AND c.delivery = 'android';
$$;

REVOKE ALL ON FUNCTION public.bloom_web_calendar_snapshot(text), public.bloom_web_alarm_snapshot(text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_web_calendar_snapshot(text), public.bloom_web_alarm_snapshot(text)
    TO anon, authenticated;
