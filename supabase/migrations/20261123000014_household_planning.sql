ALTER TABLE bloom_web.households ADD COLUMN places jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(places) = 'array' AND jsonb_array_length(places) <= 24);

CREATE OR REPLACE FUNCTION bloom_web.public_household(p_row bloom_web.households)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT jsonb_build_object('id', p_row.id, 'name', p_row.name, 'zone', p_row.zone,
        'people', p_row.people, 'places', p_row.places);
$$;

CREATE FUNCTION bloom_web.household_has_place(p_places jsonb, p_place text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(p_places) AS place WHERE place->>'id' = p_place);
$$;

CREATE FUNCTION public.bloom_family_save_place(p_id uuid, p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    family bloom_web.households;
    family_id uuid := bloom_web.require_family_owner();
    display_name text := btrim(p_name);
BEGIN
    IF display_name IS NULL OR length(display_name) NOT BETWEEN 1 AND 60 OR display_name ~ '[[:cntrl:]]' THEN
        RAISE EXCEPTION 'Enter a location name between 1 and 60 characters' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO family FROM bloom_web.households WHERE id = family_id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(family.places) AS place
        WHERE lower(place->>'name') = lower(display_name) AND place->>'id' IS DISTINCT FROM p_id::text) THEN
        RAISE EXCEPTION 'This location name is already in use' USING ERRCODE = '22023';
    END IF;
    IF p_id IS NULL THEN
        IF jsonb_array_length(family.places) >= 24 THEN
            RAISE EXCEPTION 'This family already has 24 locations' USING ERRCODE = '22023';
        END IF;
        family.places := family.places || jsonb_build_array(jsonb_build_object('id', gen_random_uuid()::text, 'name', display_name));
    ELSE
        IF NOT bloom_web.household_has_place(family.places, p_id::text) THEN
            RAISE EXCEPTION 'That location is unavailable' USING ERRCODE = '22023';
        END IF;
        SELECT jsonb_agg(CASE WHEN item->>'id' = p_id::text THEN item || jsonb_build_object('name', display_name) ELSE item END ORDER BY position)
        INTO family.places FROM jsonb_array_elements(family.places) WITH ORDINALITY AS place(item, position);
    END IF;
    UPDATE bloom_web.households SET places = family.places WHERE id = family_id;
    RETURN bloom_web.public_household(family);
END;
$$;

CREATE FUNCTION public.bloom_family_assign_place(p_profile text, p_place uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    family bloom_web.households;
    family_id uuid := bloom_web.require_family_owner();
BEGIN
    SELECT * INTO family FROM bloom_web.households WHERE id = family_id FOR UPDATE;
    IF p_profile IS NULL OR p_profile = 'everyone' OR NOT bloom_web.has_person(family.people, p_profile)
        OR (p_place IS NOT NULL AND NOT bloom_web.household_has_place(family.places, p_place::text)) THEN
        RAISE EXCEPTION 'Choose a profile and location in this family' USING ERRCODE = '22023';
    END IF;
    SELECT jsonb_agg(CASE WHEN item->>'id' = p_profile THEN item - 'place' ||
        CASE WHEN p_place IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('place', p_place::text) END
        ELSE item END ORDER BY position)
    INTO family.people FROM jsonb_array_elements(family.people) WITH ORDINALITY AS person(item, position);
    UPDATE bloom_web.households SET people = family.people WHERE id = family_id;
    RETURN bloom_web.public_household(family);
END;
$$;

REVOKE EXECUTE ON FUNCTION bloom_web.household_has_place(jsonb, text),
    public.bloom_family_save_place(uuid, text), public.bloom_family_assign_place(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_family_save_place(uuid, text), public.bloom_family_assign_place(text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.bloom_family_admin()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    RETURN jsonb_build_object(
      'people', (SELECT h.people FROM bloom_web.households h WHERE h.id = family),
      'places', (SELECT h.places FROM bloom_web.households h WHERE h.id = family),
      'invites', (SELECT coalesce(jsonb_agg(
        jsonb_build_object('id',i.id,'email',i.email,'expires',i.expires_at) ORDER BY i.expires_at
      ), '[]') FROM bloom_web.family_invites i
      WHERE i.household_id = family AND i.accepted_by IS NULL AND i.expires_at > now())
    );
END;
$$;

CREATE FUNCTION bloom_web.valid_meal_timing(p_value jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT coalesce(
        p_value->>'mealTime' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        AND (NOT p_value ? 'prepDaysBefore' OR (jsonb_typeof(p_value->'prepDaysBefore') = 'number'
            AND p_value->>'prepDaysBefore' ~ '^[0-7]$'))
        AND CASE WHEN p_value->'prepTime' = 'null'::jsonb
            THEN coalesce(p_value->>'prepDaysBefore', '0') = '0'
            ELSE p_value->>'prepTime' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
                AND (coalesce(p_value->>'prepDaysBefore', '0') <> '0' OR p_value->>'prepTime' <= p_value->>'mealTime')
            END, false);
$$;

CREATE FUNCTION bloom_web.meal_timing_on(p_value jsonb, p_date date)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT CASE
        WHEN p_date < (p_value->>'date')::date THEN NULL
        WHEN p_value->>'repeat' = 'custom' THEN (
            SELECT slot FROM jsonb_array_elements(p_value->'slots') AS slot
            WHERE slot->>'day' = extract(dow FROM p_date)::integer::text)
        WHEN p_date = (p_value->>'date')::date OR (p_value->>'repeat' = 'weekly'
            AND (p_date - (p_value->>'date')::date) % 7 = 0) THEN p_value
        END;
$$;

REVOKE EXECUTE ON FUNCTION bloom_web.valid_meal_timing(jsonb), bloom_web.meal_timing_on(jsonb, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION bloom_web.valid_meal_record(p_id text, p_kind text, p_value jsonb, p_people jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
    recipe_keys constant text[] := ARRAY['title','mealType','mealTime','prepTime','servings',
        'calories','protein','carbs','fat','ingredients','note'];
    plan_keys constant text[] := ARRAY['person','date','repeat'];
    ingredient jsonb;
    slot jsonb;
    days text[] := '{}';
    name text;
    seen text[] := '{}';
BEGIN
    IF p_kind = 'meal_log' THEN
        RETURN bloom_web.valid_money_id(p_value->>'plan')
            AND bloom_web.valid_money_date(p_value->'date')
            AND p_id = 'meal-log-' || (p_value->>'plan') || '-' || (p_value->>'date')
            AND p_value - ARRAY['plan','date','prep','meal','prepAt','mealAt'] = '{}'::jsonb
            AND bloom_web.valid_meal_status(p_value->'prep', p_value->'prepAt')
            AND bloom_web.valid_meal_status(p_value->'meal', p_value->'mealAt');
    END IF;

    IF NOT bloom_web.valid_meal_macros(p_value) THEN RETURN false; END IF;
    IF p_kind = 'meal_target' THEN
        RETURN coalesce(p_id = 'meal-target-' || (p_value->>'person')
            AND p_value->>'person' <> 'everyone' AND bloom_web.has_person(p_people, p_value->>'person')
            AND p_value - ARRAY['person','calories','protein','carbs','fat'] = '{}'::jsonb, false);
    END IF;

    IF NOT bloom_web.valid_money_id(p_id) OR NOT p_value ?& recipe_keys
        OR NOT bloom_web.valid_meal_text(p_value->'title', 100, true)
        OR NOT bloom_web.valid_meal_text(p_value->'note', 240, false)
        OR NOT coalesce(p_value->>'mealType' IN ('breakfast','lunch','dinner','snack'), false)
        OR NOT bloom_web.valid_meal_timing(p_value)
        OR NOT coalesce(jsonb_typeof(p_value->'servings') = 'number' AND p_value->>'servings' ~ '^[0-9]{1,2}$', false)
        OR jsonb_typeof(p_value->'ingredients') IS DISTINCT FROM 'array' THEN
        RETURN false;
    END IF;

    IF (p_value->>'servings')::integer NOT BETWEEN 1 AND 50 OR jsonb_array_length(p_value->'ingredients') > 12 THEN
        RETURN false;
    END IF;
    FOR ingredient IN SELECT value FROM jsonb_array_elements(p_value->'ingredients') LOOP
        IF jsonb_typeof(ingredient) <> 'object' OR ingredient - ARRAY['title','quantity'] <> '{}'::jsonb
            OR NOT bloom_web.valid_meal_text(ingredient->'title', 70, true)
            OR NOT bloom_web.valid_meal_text(ingredient->'quantity', 28, false) THEN
            RETURN false;
        END IF;
        name := lower(regexp_replace(btrim(normalize(ingredient->>'title', NFKC)), '[[:space:]]+', ' ', 'g'));
        IF name = ANY(seen) THEN RETURN false; END IF;
        seen := array_append(seen, name);
    END LOOP;

    IF p_kind = 'meal_template' THEN
        RETURN p_value - recipe_keys - 'prepDaysBefore' = '{}'::jsonb;
    END IF;
    IF p_kind <> 'meal_plan' OR NOT p_value ?& plan_keys
        OR p_value - (recipe_keys || plan_keys || ARRAY['prepDaysBefore','slots','place']) <> '{}'::jsonb
        OR NOT coalesce(bloom_web.has_person(p_people, p_value->>'person'), false)
        OR NOT bloom_web.valid_money_date(p_value->'date') THEN RETURN false; END IF;

    IF p_value->>'repeat' = 'custom' THEN
        IF jsonb_typeof(p_value->'slots') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
        IF jsonb_array_length(p_value->'slots') NOT BETWEEN 1 AND 7 THEN RETURN false; END IF;
        FOR slot IN SELECT value FROM jsonb_array_elements(p_value->'slots') LOOP
            IF jsonb_typeof(slot) <> 'object' OR slot - ARRAY['day','mealTime','prepTime','prepDaysBefore'] <> '{}'::jsonb
                OR jsonb_typeof(slot->'day') IS DISTINCT FROM 'number' OR NOT coalesce(slot->>'day' ~ '^[0-6]$', false)
                OR slot->>'day' = ANY(days) OR NOT bloom_web.valid_meal_timing(slot) THEN RETURN false; END IF;
            days := array_append(days, slot->>'day');
        END LOOP;
        RETURN true;
    END IF;
    RETURN coalesce(p_value->>'repeat' IN ('once','weekly'), false) AND NOT p_value ? 'slots';
END;
$$;

CREATE OR REPLACE FUNCTION public.bloom_web_sync(p_cursor bigint, p_operations jsonb)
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
BEGIN
    SELECT h.* INTO family
    FROM bloom_web.households AS h JOIN bloom_web.members AS m ON m.household_id = h.id
    WHERE m.user_id = auth.uid()
    FOR UPDATE OF h;
    IF NOT FOUND THEN RAISE EXCEPTION 'Bloom family access required' USING ERRCODE = '42501'; END IF;
    IF p_cursor IS NULL OR p_cursor < 0 OR p_operations IS NULL OR jsonb_typeof(p_operations) <> 'array'
        OR jsonb_array_length(p_operations) > 30 THEN RAISE EXCEPTION 'Invalid request' USING ERRCODE = '22023';
    END IF;
    resetting := p_cursor > family.revision;
    IF resetting THEN p_cursor := 0; END IF;
    family_today := (now() AT TIME ZONE family.zone)::date;

    FOR operation IN SELECT v FROM jsonb_array_elements(p_operations) AS input(v) LOOP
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
            IF NOT EXISTS (SELECT 1 FROM bloom_web.records AS parent
                WHERE parent.household_id = family.id AND parent.id = item_value->>'item'
                AND NOT parent.deleted AND parent.kind IN ('task','reminder')
                AND (completion_person IS NULL OR (parent.kind = 'reminder' AND parent.value->>'person' = 'everyone'))) THEN
                results := results || jsonb_build_object('id', item_id, 'status', 'conflict', 'row',
                    CASE WHEN existing THEN bloom_web.public_record(previous) ELSE NULL END);
                CONTINUE;
            END IF;
        ELSE
            item_date := item_value->>'date';
            IF item_id !~ '^[a-zA-Z0-9-]{1,150}$'
                OR (item_kind <> 'grocery' AND
                    item_value - ARRAY['title','note','person','date','time','repeat','checked','offline','end','days','every',
                        'place','activity','exercise','minutes'] <> '{}'::jsonb)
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
        INSERT INTO bloom_web.records AS record (household_id, id, kind, value, deleted, rev, mutation)
        VALUES (family.id, item_id, item_kind, item_value, item_deleted, family.revision, item_mutation)
        ON CONFLICT (household_id, id) DO UPDATE SET value = excluded.value, deleted = excluded.deleted,
            rev = excluded.rev, mutation = excluded.mutation, updated_at = excluded.updated_at
        RETURNING record.* INTO previous;
        results := results || jsonb_build_object('id', item_id, 'status', 'accepted', 'row', bloom_web.public_record(previous),
            'warning', CASE WHEN calendar_limit_hit THEN 'calendar-limit' END);
    END LOOP;

    UPDATE bloom_web.households SET revision = family.revision WHERE id = family.id AND revision <> family.revision;
    SELECT coalesce(jsonb_agg(bloom_web.public_record(changed) ORDER BY changed.rev), '[]'::jsonb),
        coalesce(max(changed.rev), family.revision)
    INTO changes, next_cursor
    FROM (
        SELECT record.* FROM bloom_web.records AS record
        WHERE record.household_id = family.id AND record.rev > p_cursor
        ORDER BY record.rev LIMIT 150
    ) AS changed;

    RETURN jsonb_build_object('household', bloom_web.public_household(family), 'results', results, 'changes', changes,
        'cursor', next_cursor, 'more', next_cursor < family.revision, 'reset', resetting);
END;
$$;

CREATE OR REPLACE FUNCTION public.bloom_health_save_details(p_profile text, p_value jsonb, p_revision bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    family bloom_web.households := bloom_web.health_family(true);
    current_revision bigint;
BEGIN
    PERFORM bloom_web.require_health_profile(family,p_profile);
    IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' OR pg_column_size(p_value) > 8192 THEN
        RAISE EXCEPTION 'Invalid health details' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(p_value) AS details(key,value) WHERE
        key NOT IN ('birthDate','gender','relationship','phone','email','bloodGroup','allergies','conditions','medications','currentMedications',
            'pastMedications','emergencyName','emergencyPhone','emergencyRelationship')
        OR jsonb_typeof(value) <> 'string'
        OR length(value #>> '{}') > CASE key WHEN 'bloodGroup' THEN 16 WHEN 'emergencyName' THEN 100
            WHEN 'emergencyPhone' THEN 48 WHEN 'emergencyRelationship' THEN 80 WHEN 'birthDate' THEN 10 WHEN 'gender' THEN 32
            WHEN 'relationship' THEN 60 WHEN 'phone' THEN 48 WHEN 'email' THEN 254 ELSE 1000 END
    ) THEN
        RAISE EXCEPTION 'Invalid health details' USING ERRCODE = '22023';
    END IF;
    IF p_value ? 'birthDate' AND (p_value->>'birthDate' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        OR (p_value->>'birthDate')::date NOT BETWEEN DATE '1900-01-01' AND (now() AT TIME ZONE family.zone)::date) THEN
        RAISE EXCEPTION 'Enter a valid date of birth' USING ERRCODE = '22023';
    END IF;
    IF p_value ? 'gender' AND p_value->>'gender' NOT IN ('female','male','nonbinary','other','undisclosed') THEN
        RAISE EXCEPTION 'Choose a gender from the list' USING ERRCODE = '22023';
    END IF;
    IF p_value ? 'email' AND p_value->>'email' !~ '^[^@[:space:]]+@[^@[:space:]]+$' THEN
        RAISE EXCEPTION 'Enter a valid profile email' USING ERRCODE = '22023';
    END IF;

    SELECT d.revision INTO current_revision FROM bloom_web.health_details d
    WHERE d.household_id = family.id AND d.profile_id = p_profile;
    IF p_revision IS DISTINCT FROM coalesce(current_revision,0) THEN
        RAISE EXCEPTION 'Health details changed. Reopen the profile to see the latest version.' USING ERRCODE = '40001';
    END IF;
    INSERT INTO bloom_web.health_details (household_id,profile_id,value,revision)
    VALUES (family.id,p_profile,p_value,nextval('bloom_web.health_revision'::regclass))
    ON CONFLICT (household_id,profile_id) DO UPDATE SET value = excluded.value, revision = excluded.revision;
    RETURN public.bloom_health_profile(p_profile);
END;
$$;
