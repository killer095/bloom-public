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
                        'place','activity','exercise','minutes','reminderType','alarmSpeech','alarmMessage','phoneAlert'] <> '{}'::jsonb)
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
                OR (item_value ? 'phoneAlert' AND (item_kind NOT IN ('reminder','task')
                    OR jsonb_typeof(item_value->'phoneAlert') IS DISTINCT FROM 'boolean'))
                OR (item_kind = 'task' AND item_value->>'time' IS NOT NULL
                    AND (item_date IS NULL OR item_value->>'time' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'))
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

-- Calendar subscriptions retain their explicit opt-in and reminder-only feed.
CREATE FUNCTION bloom_web.phone_occurrences(
    p_household uuid, p_recipient uuid, p_profiles text[], p_after timestamptz, p_through timestamptz
)
RETURNS TABLE (item text, day date, rev bigint, updated_at timestamptz, starts timestamptz, speech text, is_private boolean)
LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT r.id, d.day, greatest(r.rev, log.rev, progress.rev),
        greatest(r.updated_at, log.updated_at, progress.updated_at), occurred.starts,
        CASE WHEN r.private_for IS NULL THEN CASE r.value->>'alarmSpeech'
            WHEN 'title' THEN r.value->>'title'
            WHEN 'custom' THEN r.value->>'alarmMessage'
        END END, r.private_for IS NOT NULL
    FROM bloom_web.households h
    JOIN bloom_web.records r ON r.household_id = h.id AND r.kind IN ('reminder','task')
        AND NOT r.deleted AND (r.private_for IS NULL OR r.private_for = p_recipient) AND NOT r.value @> '{"phoneAlert":false}'
    CROSS JOIN LATERAL (
        SELECT (p_after AT TIME ZONE h.zone)::date + offset_day AS day
        FROM generate_series(0, (p_through AT TIME ZONE h.zone)::date - (p_after AT TIME ZONE h.zone)::date) AS offset_day
    ) d
    CROSS JOIN LATERAL (
        -- Older tasks may contain an arbitrary time value. Only usable time values are eligible.
        SELECT CASE WHEN (r.value->>'time') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
            THEN bloom_web.occurrence_instant(d.day + (r.value->>'time')::time, h.zone) END AS starts
    ) occurred
    LEFT JOIN bloom_web.records log ON log.household_id = h.id AND log.id = ('done:' || r.id || ':' || d.day::text)
        AND log.kind = 'completion' AND NOT log.deleted
    LEFT JOIN LATERAL (
        SELECT bool_and(coalesce(mark.value, log.value, '{}'::jsonb) @> '{"done":true}') AS done,
            max(mark.rev) AS rev, max(mark.updated_at) AS updated_at
        FROM jsonb_array_elements(h.people) AS profile(person)
        LEFT JOIN bloom_web.records mark ON mark.household_id = h.id
            AND mark.id = ('done:' || r.id || ':' || d.day::text || ':' || (profile.person->>'id'))
            AND mark.kind = 'completion' AND NOT mark.deleted
        WHERE r.kind = 'reminder' AND r.value->>'person' = 'everyone'
            AND ('everyone' = ANY(p_profiles) OR (profile.person->>'id') = ANY(p_profiles))
    ) progress ON true
    WHERE h.id = p_household AND occurred.starts > p_after AND occurred.starts <= p_through
        AND ('everyone' = ANY(p_profiles) OR EXISTS (
            SELECT 1 FROM jsonb_array_elements(h.people) AS existing(person) WHERE (existing.person->>'id') = ANY(p_profiles)))
        AND ('everyone' = ANY(p_profiles) OR (r.value->>'person') = ANY(p_profiles) OR r.value->>'person' IN ('everyone','anyone'))
        AND d.day >= (r.value->>'date')::date
        AND (r.value->>'end' IS NULL OR d.day <= (r.value->>'end')::date)
        AND CASE r.value->>'repeat'
            WHEN 'daily' THEN true
            WHEN 'weekdays' THEN extract(isodow FROM d.day) BETWEEN 1 AND 5
            WHEN 'weekly' THEN (d.day - (r.value->>'date')::date) % 7 = 0
            WHEN 'custom' THEN r.value->'days' @> jsonb_build_array(extract(dow FROM d.day)::int)
            WHEN 'interval' THEN (d.day - (r.value->>'date')::date) % (r.value->>'every')::int = 0
            ELSE d.day = (r.value->>'date')::date
        END
        AND NOT coalesce(progress.done, log.value @> '{"done":true}', false);
$$;

REVOKE EXECUTE ON FUNCTION bloom_web.phone_occurrences(uuid, uuid, text[], timestamptz, timestamptz)
    FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.bloom_web_alarm_snapshot(p_token text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT (
        SELECT coalesce(jsonb_agg(jsonb_build_array(
            CASE WHEN is_private THEN encode(sha256(convert_to(item, 'UTF8')), 'hex') ELSE item END, day::text, rev,
            to_char(updated_at AT TIME ZONE 'UTC', 'YYYYMMDD"T"HH24MISS"Z"'),
            to_char(starts AT TIME ZONE 'UTC', 'YYYYMMDD"T"HH24MISS"Z"'), speech)
            ORDER BY starts, item), '[]'::jsonb)
        FROM (
            -- Existing companions accept at most 35 occurrences. Keep the nearest upcoming ones.
            SELECT * FROM bloom_web.phone_occurrences(c.household_id, c.owner_id, coalesce(c.profiles, ARRAY[c.person]),
                statement_timestamp(), statement_timestamp() + interval '7 days')
            ORDER BY starts, item LIMIT 35
        ) upcoming
    )
    FROM bloom_web.calendars c
    JOIN bloom_web.members m ON m.user_id = c.owner_id AND m.household_id = c.household_id
    WHERE p_token ~ '^[0-9a-f]{64}$' AND c.token_hash = sha256(convert_to(p_token, 'UTF8')) AND c.delivery = 'android';
$$;

CREATE OR REPLACE FUNCTION bloom_web.due_push(p_now timestamptz)
RETURNS TABLE (subscription uuid, item text, day date, starts timestamptz)
LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT s.id, occurrence.item, occurrence.day, occurrence.starts
    FROM bloom_web.push_subscriptions s
    JOIN bloom_web.members m ON m.user_id = s.user_id AND m.household_id = s.household_id
    CROSS JOIN LATERAL bloom_web.phone_occurrences(s.household_id, s.user_id, s.profiles, p_now - interval '5 minutes', p_now) occurrence
    LEFT JOIN bloom_web.push_deliveries delivery
        ON delivery.subscription = s.id AND delivery.item = occurrence.item AND delivery.day = occurrence.day
    WHERE delivery.subscription IS NULL OR (NOT delivery.finished AND delivery.tries < 3 AND delivery.lease_until <= p_now);
$$;
