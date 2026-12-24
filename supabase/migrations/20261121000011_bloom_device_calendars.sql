-- Existing single-profile and household links continue to work.
ALTER TABLE bloom_web.calendars ADD COLUMN profiles text[]
    CHECK (profiles IS NULL OR cardinality(profiles) BETWEEN 1 AND 50);

CREATE FUNCTION public.bloom_web_create_device_calendar(p_name text, p_profiles text[], p_token text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    family bloom_web.households;
    calendar_id uuid;
BEGIN
    IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 48
        OR p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$'
        OR p_profiles IS NULL OR cardinality(p_profiles) NOT BETWEEN 1 AND 50
        OR coalesce(array_ndims(p_profiles), 0) <> 1
        OR EXISTS (SELECT 1 FROM unnest(p_profiles) AS profile(id) GROUP BY id HAVING id IS NULL OR count(*) > 1)
        OR ('everyone' = ANY(p_profiles) AND cardinality(p_profiles) <> 1)
    THEN RAISE EXCEPTION 'Choose a device name and the profiles it follows' USING ERRCODE = '22023'; END IF;

    SELECT h.* INTO family FROM bloom_web.households AS h
    JOIN bloom_web.members AS m ON m.household_id = h.id WHERE m.user_id = auth.uid() FOR UPDATE OF h;
    IF NOT FOUND THEN RAISE EXCEPTION 'Bloom family access required' USING ERRCODE = '42501'; END IF;
    IF EXISTS (SELECT 1 FROM unnest(p_profiles) AS profile(id)
        WHERE NOT coalesce(bloom_web.has_person(family.people, id), false))
    THEN RAISE EXCEPTION 'Choose profiles in this household' USING ERRCODE = '22023'; END IF;
    IF (SELECT count(*) FROM bloom_web.calendars WHERE household_id = family.id) >= 12
        THEN RAISE EXCEPTION 'Revoke an old link before adding another' USING ERRCODE = '22023';
    END IF;
    INSERT INTO bloom_web.calendars (owner_id, household_id, name, person, profiles, token_hash)
    VALUES (auth.uid(), family.id, btrim(p_name), 'everyone', p_profiles, sha256(convert_to(p_token, 'UTF8')))
    RETURNING id INTO calendar_id;
    RETURN calendar_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.bloom_web_create_device_calendar(text, text[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bloom_web_create_device_calendar(text, text[], text) TO authenticated;

CREATE OR REPLACE FUNCTION public.bloom_web_calendars()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'person', c.person,
        'profiles', coalesce(c.profiles, ARRAY[c.person])) ORDER BY c.name), '[]')
    FROM bloom_web.calendars AS c JOIN bloom_web.members AS m ON m.user_id = c.owner_id AND m.household_id = c.household_id
    WHERE c.owner_id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.bloom_web_calendar_snapshot(p_token text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    WITH feed AS (
        SELECT h.id, h.zone, h.people, coalesce(c.profiles, ARRAY[c.person]) AS profiles,
            'everyone' = ANY(coalesce(c.profiles, ARRAY[c.person])) AS whole_family,
            (now() AT TIME ZONE h.zone)::date AS today
        FROM bloom_web.calendars AS c
        JOIN bloom_web.members AS m ON m.user_id = c.owner_id AND m.household_id = c.household_id
        JOIN bloom_web.households AS h ON h.id = c.household_id
        WHERE p_token ~ '^[0-9a-f]{64}$' AND c.token_hash = sha256(convert_to(p_token, 'UTF8'))
    ), dates AS (
        SELECT f.*, f.today + day AS date FROM feed AS f CROSS JOIN generate_series(0, 6) AS day
    ), occurrences AS (
        SELECT r.id, greatest(r.rev, log.rev, progress.rev) AS rev,
            greatest(r.updated_at, log.updated_at, progress.updated_at) AS updated_at, d.date,
            bloom_web.occurrence_instant(d.date + (r.value->>'time')::time, d.zone) AS starts
        FROM dates AS d JOIN bloom_web.records AS r ON r.household_id = d.id AND r.kind = 'reminder'
        LEFT JOIN bloom_web.records AS log ON log.household_id = d.id
            AND log.id = ('done:' || r.id || ':' || d.date::text)
            AND log.kind = 'completion' AND NOT log.deleted
        LEFT JOIN LATERAL (
            SELECT bool_and(coalesce(mark.value, log.value, '{}'::jsonb) @> '{"done":true}') AS done,
                max(mark.rev) AS rev, max(mark.updated_at) AS updated_at
            FROM jsonb_array_elements(d.people) AS profile(person)
            LEFT JOIN bloom_web.records AS mark ON mark.household_id = d.id
                AND mark.id = ('done:' || r.id || ':' || d.date::text || ':' || (profile.person->>'id'))
                AND mark.kind = 'completion' AND NOT mark.deleted
            WHERE r.value->>'person' = 'everyone'
                AND (d.whole_family OR (profile.person->>'id') = ANY(d.profiles))
        ) AS progress ON true
        WHERE NOT r.deleted AND r.value @> '{"offline":true}'
            AND (d.whole_family OR (r.value->>'person') = ANY(d.profiles) OR r.value->>'person' IN ('everyone', 'anyone'))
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
            AND NOT coalesce(progress.done, log.value @> '{"done":true}', false)
    )
    SELECT coalesce(jsonb_agg(jsonb_build_array(id, date::text, rev,
        to_char(updated_at AT TIME ZONE 'UTC', 'YYYYMMDD"T"HH24MISS"Z"'),
        to_char(starts AT TIME ZONE 'UTC', 'YYYYMMDD"T"HH24MISS"Z"'))
        ORDER BY starts, id), '[]'::jsonb)
    FROM occurrences
    HAVING EXISTS (SELECT 1 FROM feed);
$$;
