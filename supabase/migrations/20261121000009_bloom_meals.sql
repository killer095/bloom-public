-- Meals use the same bounded household sync as tasks and shopping.
ALTER TABLE bloom_web.records DROP CONSTRAINT records_kind_check;
ALTER TABLE bloom_web.records ADD CONSTRAINT records_kind_check
    CHECK (kind IN ('reminder', 'task', 'grocery', 'completion', 'money_tag', 'payment_method',
        'money_category', 'subscription', 'spend', 'meal_plan', 'meal_template', 'meal_target', 'meal_log'));

CREATE FUNCTION bloom_web.valid_bloom_timestamp(p_value jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
    IF jsonb_typeof(p_value) IS DISTINCT FROM 'string'
        OR (p_value #>> '{}') !~ '^[2-9][0-9]{3}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\.[0-9]{3}Z$' THEN
        RETURN false;
    END IF;
    RETURN (p_value #>> '{}')::timestamptz IS NOT NULL;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RETURN false;
END;
$$;

CREATE FUNCTION bloom_web.valid_meal_text(p_value jsonb, p_max integer, p_required boolean)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT coalesce(jsonb_typeof(p_value) = 'string' AND length(p_value #>> '{}') <= p_max
        AND (NOT p_required OR length(btrim(p_value #>> '{}')) > 0), false)
$$;

CREATE FUNCTION bloom_web.valid_meal_macros(p_value jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
    metric text;
    amount jsonb;
BEGIN
    FOREACH metric IN ARRAY ARRAY['calories','protein','carbs','fat'] LOOP
        amount := p_value->metric;
        IF amount = 'null'::jsonb THEN CONTINUE; END IF;
        IF jsonb_typeof(amount) IS DISTINCT FROM 'number' OR (amount #>> '{}') !~ '^[0-9]{1,5}$' THEN
            RETURN false;
        END IF;
        IF (amount #>> '{}')::integer > (CASE WHEN metric = 'calories' THEN 10000 ELSE 3000 END) THEN
            RETURN false;
        END IF;
    END LOOP;
    RETURN true;
END;
$$;

CREATE FUNCTION bloom_web.valid_meal_status(p_status jsonb, p_time jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT coalesce(CASE p_status
        WHEN '"pending"'::jsonb THEN p_time = 'null'::jsonb
        WHEN '"done"'::jsonb THEN bloom_web.valid_bloom_timestamp(p_time)
        WHEN '"skipped"'::jsonb THEN bloom_web.valid_bloom_timestamp(p_time)
    END, false)
$$;

CREATE FUNCTION bloom_web.valid_meal_record(p_id text, p_kind text, p_value jsonb, p_people jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
    recipe_keys constant text[] := ARRAY['title','mealType','mealTime','prepTime','servings',
        'calories','protein','carbs','fat','ingredients','note'];
    plan_keys constant text[] := ARRAY['person','date','repeat'];
    ingredient jsonb;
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
        OR NOT coalesce(p_value->>'mealTime' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$', false)
        OR (p_value->'prepTime' <> 'null'::jsonb AND (NOT coalesce(
            p_value->>'prepTime' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$', false)
            OR p_value->>'prepTime' > p_value->>'mealTime'))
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

    IF p_kind = 'meal_template' THEN RETURN p_value - recipe_keys = '{}'::jsonb; END IF;
    RETURN coalesce(p_kind = 'meal_plan' AND p_value ?& plan_keys
        AND p_value - (recipe_keys || plan_keys) = '{}'::jsonb
        AND bloom_web.has_person(p_people, p_value->>'person') AND bloom_web.valid_money_date(p_value->'date')
        AND p_value->>'repeat' IN ('once','weekly'), false);
END;
$$;

REVOKE EXECUTE ON FUNCTION bloom_web.valid_bloom_timestamp(jsonb), bloom_web.valid_meal_text(jsonb,integer,boolean),
    bloom_web.valid_meal_macros(jsonb), bloom_web.valid_meal_status(jsonb,jsonb),
    bloom_web.valid_meal_record(text,text,jsonb,jsonb) FROM PUBLIC, anon, authenticated;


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

        IF item_deleted THEN
            item_value := '{}'::jsonb;
        ELSIF item_kind IN ('money_tag', 'payment_method', 'money_category', 'subscription', 'spend') THEN
            IF NOT bloom_web.valid_money_record(item_id, item_kind, item_value) THEN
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
                    AND (item_value->>'date' = parent.value->>'date'
                        OR (parent.value->>'repeat' = 'weekly'
                            AND (item_value->>'date')::date >= (parent.value->>'date')::date
                            AND ((item_value->>'date')::date - (parent.value->>'date')::date) % 7 = 0))
                    AND (parent.value->>'prepTime' IS NOT NULL OR item_value->>'prep' = 'pending'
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
                    item_value - ARRAY['title','note','person','date','time','repeat','checked','offline','end','days','every'] <> '{}'::jsonb)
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
