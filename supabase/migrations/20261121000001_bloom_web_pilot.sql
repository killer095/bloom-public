-- Isolated pilot schema. Existing Android/iOS tables are left in place.
CREATE SCHEMA bloom_web;
REVOKE ALL ON SCHEMA bloom_web FROM PUBLIC, anon, authenticated;

CREATE TABLE bloom_web.households (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
    zone text NOT NULL DEFAULT 'Asia/Kolkata',
    people jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(people) = 'array' AND jsonb_array_length(people) <= 50),
    revision bigint NOT NULL DEFAULT 0
);

CREATE TABLE bloom_web.members (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    household_id uuid NOT NULL REFERENCES bloom_web.households(id) ON DELETE CASCADE
);

CREATE TABLE bloom_web.records (
    household_id uuid NOT NULL REFERENCES bloom_web.households(id) ON DELETE CASCADE,
    id text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('reminder', 'task', 'grocery', 'completion')),
    value jsonb NOT NULL CHECK (pg_column_size(value) <= 4096),
    deleted boolean NOT NULL DEFAULT false,
    rev bigint NOT NULL CHECK (rev > 0),
    mutation uuid NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (household_id, id),
    UNIQUE (household_id, rev)
);

CREATE TABLE bloom_web.calendars (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES bloom_web.members(user_id) ON DELETE CASCADE,
    household_id uuid NOT NULL REFERENCES bloom_web.households(id) ON DELETE CASCADE,
    name text NOT NULL CHECK (length(name) BETWEEN 1 AND 48),
    person text NOT NULL,
    token_hash bytea NOT NULL UNIQUE
);

CREATE INDEX bloom_web_calendars_owner ON bloom_web.calendars (owner_id);
CREATE INDEX bloom_web_calendar_items ON bloom_web.records (household_id)
    WHERE NOT deleted AND kind = 'reminder' AND value @> '{"offline":true}';

ALTER TABLE bloom_web.households ENABLE ROW LEVEL SECURITY;
ALTER TABLE bloom_web.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE bloom_web.records ENABLE ROW LEVEL SECURITY;
ALTER TABLE bloom_web.calendars ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA bloom_web FROM PUBLIC, anon, authenticated;

CREATE FUNCTION bloom_web.public_household(p_row bloom_web.households)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT jsonb_build_object('id', p_row.id, 'name', p_row.name, 'zone', p_row.zone, 'people', p_row.people);
$$;

CREATE FUNCTION bloom_web.public_record(p_row bloom_web.records)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT jsonb_build_object('id', p_row.id, 'kind', p_row.kind, 'value', p_row.value, 'deleted', p_row.deleted, 'rev', p_row.rev);
$$;

CREATE FUNCTION bloom_web.has_person(p_people jsonb, p_person text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT p_person = 'everyone' OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_people) AS person WHERE person->>'id' = p_person
    );
$$;

CREATE FUNCTION public.bloom_web_access()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE family bloom_web.households;
BEGIN
    SELECT h.* INTO family
    FROM bloom_web.households AS h JOIN bloom_web.members AS m ON m.household_id = h.id
    WHERE m.user_id = auth.uid();
    IF NOT FOUND THEN RAISE EXCEPTION 'Bloom family access required' USING ERRCODE = '42501'; END IF;
    RETURN bloom_web.public_household(family);
END;
$$;

CREATE FUNCTION public.bloom_web_sync(p_cursor bigint, p_operations jsonb)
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
        IF item_id IS NULL OR item_id !~ '^[a-zA-Z0-9:-]{1,160}$' OR item_id = 'constructor'
            OR item_kind IS NULL OR item_kind NOT IN ('reminder', 'task', 'grocery', 'completion')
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
        ELSIF item_kind = 'completion' THEN
            item_date := item_value->>'date';
            IF NOT (item_value ? 'item' AND item_value ? 'done') OR item_value - ARRAY['item','date','done'] <> '{}'::jsonb
                OR jsonb_typeof(item_value->'done') IS DISTINCT FROM 'boolean'
                OR item_value->>'item' IS NULL OR item_value->>'item' !~ '^[a-zA-Z0-9-]{1,150}$'
                OR item_id <> ('done:' || (item_value->>'item') || ':' || coalesce(item_date, 'undated'))
                OR (item_date IS NOT NULL AND (item_date !~ '^[2-9][0-9]{3}-[0-9]{2}-[0-9]{2}$' OR item_date::date IS NULL)) THEN
                RAISE EXCEPTION 'Invalid completion' USING ERRCODE = '22023';
            END IF;
            IF NOT EXISTS (SELECT 1 FROM bloom_web.records AS parent
                WHERE parent.household_id = family.id AND parent.id = item_value->>'item'
                AND NOT parent.deleted AND parent.kind IN ('task','reminder')) THEN
                results := results || jsonb_build_object('id', item_id, 'status', 'conflict', 'row',
                    CASE WHEN existing THEN bloom_web.public_record(previous) ELSE NULL END);
                CONTINUE;
            END IF;
        ELSE
            item_date := item_value->>'date';
            IF item_id !~ '^[a-zA-Z0-9-]{1,150}$'
                OR item_value - ARRAY['title','note','person','date','time','repeat','checked','offline','end','days','every'] <> '{}'::jsonb
                OR jsonb_typeof(item_value->'title') IS DISTINCT FROM 'string'
                OR length(btrim(item_value->>'title')) NOT BETWEEN 1 AND 100
                OR jsonb_typeof(item_value->'note') IS DISTINCT FROM 'string' OR length(item_value->>'note') > 240
                OR NOT coalesce(bloom_web.has_person(family.people, item_value->>'person'), FALSE)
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
            THEN RAISE EXCEPTION 'Invalid task or reminder' USING ERRCODE = '22023'; END IF;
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

CREATE FUNCTION public.bloom_web_calendars()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'person', c.person) ORDER BY c.name), '[]')
    FROM bloom_web.calendars AS c JOIN bloom_web.members AS m ON m.user_id = c.owner_id AND m.household_id = c.household_id
    WHERE c.owner_id = auth.uid();
$$;

CREATE FUNCTION public.bloom_web_create_calendar(p_name text, p_person text, p_token text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    family bloom_web.households;
    calendar_id uuid;
BEGIN
    SELECT h.* INTO family FROM bloom_web.households AS h
    JOIN bloom_web.members AS m ON m.household_id = h.id WHERE m.user_id = auth.uid() FOR UPDATE OF h;
    IF NOT FOUND THEN RAISE EXCEPTION 'Bloom family access required' USING ERRCODE = '42501'; END IF;
    IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 48 OR p_person IS NULL
        OR NOT bloom_web.has_person(family.people, p_person) OR p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$'
        THEN RAISE EXCEPTION 'Choose a device name and family member' USING ERRCODE = '22023';
    END IF;
    IF (SELECT count(*) FROM bloom_web.calendars WHERE household_id = family.id) >= 12
        THEN RAISE EXCEPTION 'Revoke an old link before adding another' USING ERRCODE = '22023';
    END IF;
    INSERT INTO bloom_web.calendars (owner_id, household_id, name, person, token_hash)
    VALUES (auth.uid(), family.id, btrim(p_name), p_person, sha256(convert_to(p_token, 'UTF8')))
    RETURNING id INTO calendar_id;
    RETURN calendar_id;
END;
$$;

CREATE FUNCTION public.bloom_web_revoke_calendar(p_id uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
    WITH removed AS (
        DELETE FROM bloom_web.calendars WHERE id = p_id AND owner_id = auth.uid() RETURNING id
    ) SELECT EXISTS (SELECT 1 FROM removed);
$$;

CREATE FUNCTION bloom_web.occurrence_instant(p_local timestamp, p_zone text)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
    nominal timestamptz := p_local AT TIME ZONE 'UTC';
    early_offset interval;
    late_offset interval;
    resolved timestamptz;
BEGIN
    early_offset := ((nominal - interval '36 hours') AT TIME ZONE p_zone) - ((nominal - interval '36 hours') AT TIME ZONE 'UTC');
    late_offset := ((nominal + interval '36 hours') AT TIME ZONE p_zone) - ((nominal + interval '36 hours') AT TIME ZONE 'UTC');
    IF early_offset = late_offset THEN RETURN p_local AT TIME ZONE p_zone; END IF;
    -- First matching minute of a gap, or the earlier instant of a repeated hour.
    SELECT possible INTO resolved FROM (
        SELECT minute, nominal + make_interval(mins => minute) - delta AS possible
        FROM generate_series(0, 360) AS minute CROSS JOIN unnest(ARRAY[early_offset, late_offset]) AS delta
    ) AS candidates
    WHERE possible AT TIME ZONE p_zone = p_local + make_interval(mins => minute)
    ORDER BY minute, possible LIMIT 1;
    RETURN coalesce(resolved, p_local AT TIME ZONE p_zone);
END;
$$;

CREATE FUNCTION public.bloom_web_calendar_snapshot(p_token text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    WITH feed AS (
        SELECT h.id, h.zone, c.person, (now() AT TIME ZONE h.zone)::date AS today
        FROM bloom_web.calendars AS c
        JOIN bloom_web.members AS m ON m.user_id = c.owner_id AND m.household_id = c.household_id
        JOIN bloom_web.households AS h ON h.id = c.household_id
        WHERE p_token ~ '^[0-9a-f]{64}$' AND c.token_hash = sha256(convert_to(p_token, 'UTF8'))
    ), dates AS (
        SELECT f.*, f.today + day AS date FROM feed AS f CROSS JOIN generate_series(0, 6) AS day
    ), occurrences AS (
        SELECT r.id, greatest(r.rev, log.rev) AS rev, greatest(r.updated_at, log.updated_at) AS updated_at, d.date,
            bloom_web.occurrence_instant(d.date + (r.value->>'time')::time, d.zone) AS starts
        FROM dates AS d JOIN bloom_web.records AS r ON r.household_id = d.id AND r.kind = 'reminder'
        LEFT JOIN bloom_web.records AS log ON log.household_id = d.id
            AND log.id = ('done:' || r.id || ':' || d.date::text)
            AND log.kind = 'completion' AND NOT log.deleted
        WHERE NOT r.deleted AND r.value @> '{"offline":true}'
            AND (d.person = 'everyone' OR r.value->>'person' IN (d.person, 'everyone'))
            AND d.date >= (r.value->>'date')::date
            AND (r.value->>'end' IS NULL OR d.date <= (r.value->>'end')::date)
            AND CASE r.value->>'repeat'
                WHEN 'daily' THEN true
                WHEN 'weekdays' THEN extract(isodow FROM d.date) BETWEEN 1 AND 5
                WHEN 'weekly' THEN (d.date - (r.value->>'date')::date) % 7 = 0
                WHEN 'custom' THEN r.value->'days' @> jsonb_build_array(extract(dow FROM d.date)::integer)
                WHEN 'interval' THEN (d.date - (r.value->>'date')::date) % (r.value->>'every')::integer = 0
                ELSE d.date = (r.value->>'date')::date
            END
            AND NOT coalesce(log.value @> '{"done":true}', false)
    )
    SELECT coalesce(jsonb_agg(jsonb_build_array(id, date::text, rev,
        to_char(updated_at AT TIME ZONE 'UTC', 'YYYYMMDD"T"HH24MISS"Z"'),
        to_char(starts AT TIME ZONE 'UTC', 'YYYYMMDD"T"HH24MISS"Z"'))
        ORDER BY starts, id), '[]'::jsonb)
    FROM occurrences
    HAVING EXISTS (SELECT 1 FROM feed);
$$;

REVOKE EXECUTE ON FUNCTION public.bloom_web_access(), public.bloom_web_sync(bigint, jsonb),
    public.bloom_web_calendars(), public.bloom_web_create_calendar(text, text, text),
    public.bloom_web_revoke_calendar(uuid), public.bloom_web_calendar_snapshot(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_web_access(), public.bloom_web_sync(bigint, jsonb),
    public.bloom_web_calendars(), public.bloom_web_create_calendar(text, text, text),
    public.bloom_web_revoke_calendar(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_web_calendar_snapshot(text) TO anon, authenticated;
