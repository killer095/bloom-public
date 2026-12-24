CREATE TABLE bloom_web.push_subscriptions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES bloom_web.members(user_id) ON DELETE CASCADE,
    household_id uuid NOT NULL REFERENCES bloom_web.households(id) ON DELETE CASCADE,
    endpoint text NOT NULL UNIQUE,
    p256dh text NOT NULL,
    auth_key text NOT NULL,
    profiles text[] NOT NULL
);
CREATE INDEX bloom_push_subscriptions_home ON bloom_web.push_subscriptions(household_id);

CREATE TABLE bloom_web.push_deliveries (
    subscription uuid NOT NULL REFERENCES bloom_web.push_subscriptions(id) ON DELETE CASCADE,
    item text NOT NULL,
    day date NOT NULL,
    lease uuid NOT NULL,
    lease_until timestamptz NOT NULL,
    tries smallint NOT NULL DEFAULT 1,
    finished boolean NOT NULL DEFAULT false,
    PRIMARY KEY (subscription, item, day)
);
ALTER TABLE bloom_web.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE bloom_web.push_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bloom_web.push_subscriptions, bloom_web.push_deliveries FROM PUBLIC, anon, authenticated;

CREATE FUNCTION bloom_web.valid_push_endpoint(p_endpoint text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT coalesce(length(p_endpoint) <= 2048 AND p_endpoint ~
        '^https://(([a-z0-9-]+[.])+push[.]apple[.]com|fcm[.]googleapis[.]com|updates[.]push[.]services[.]mozilla[.]com)/[^[:space:]#]+$', false);
$$;

CREATE FUNCTION public.bloom_web_push_config(p_endpoint text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = '' AS $$
DECLARE public_key text;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM bloom_web.members WHERE user_id = auth.uid())
        THEN RAISE EXCEPTION 'Bloom family access required' USING ERRCODE = '42501'; END IF;
    IF to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
        SELECT decrypted_secret INTO public_key FROM vault.decrypted_secrets WHERE name = 'bloom-push-public-key';
    END IF;
    RETURN jsonb_build_object('key', public_key, 'profiles', (
        SELECT profiles FROM bloom_web.push_subscriptions WHERE user_id = auth.uid() AND endpoint = p_endpoint));
END;
$$;

CREATE FUNCTION public.bloom_web_save_push(p_endpoint text, p256dh text, p_auth text, p_profiles text[])
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE family bloom_web.households;
BEGIN
    SELECT h.* INTO family FROM bloom_web.households h
        JOIN bloom_web.members m ON m.household_id = h.id WHERE m.user_id = auth.uid() FOR UPDATE OF h;
    IF NOT FOUND THEN RAISE EXCEPTION 'Bloom family access required' USING ERRCODE = '42501'; END IF;
    IF NOT bloom_web.valid_push_endpoint(p_endpoint) OR p256dh IS NULL OR p256dh !~ '^B[A-Za-z0-9_-]{86}$'
        OR p_auth IS NULL OR p_auth !~ '^[A-Za-z0-9_-]{22}$'
        OR p_profiles IS NULL OR cardinality(p_profiles) NOT BETWEEN 1 AND 50 OR array_ndims(p_profiles) <> 1
        OR ('everyone' = ANY(p_profiles) AND cardinality(p_profiles) <> 1)
        OR EXISTS (SELECT 1 FROM unnest(p_profiles) AS selected(id) GROUP BY id HAVING id IS NULL OR count(*) > 1)
        OR EXISTS (SELECT 1 FROM unnest(p_profiles) AS selected(id) WHERE NOT coalesce(bloom_web.has_person(family.people, id), false))
    THEN RAISE EXCEPTION 'Choose a supported browser and at least one household profile' USING ERRCODE = '22023'; END IF;
    IF NOT EXISTS (SELECT 1 FROM bloom_web.push_subscriptions WHERE endpoint = p_endpoint AND user_id = auth.uid())
        AND (SELECT count(*) FROM bloom_web.push_subscriptions WHERE household_id = family.id) >= 12
        THEN RAISE EXCEPTION 'This family already has 12 browsers connected' USING ERRCODE = '22023'; END IF;
    INSERT INTO bloom_web.push_subscriptions AS saved (user_id, household_id, endpoint, p256dh, auth_key, profiles)
    VALUES (auth.uid(), family.id, p_endpoint, p256dh, p_auth, p_profiles)
    ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth_key = excluded.auth_key,
        profiles = excluded.profiles, household_id = excluded.household_id WHERE saved.user_id = auth.uid();
    IF NOT FOUND THEN RAISE EXCEPTION 'Turn off the existing browser subscription before connecting this account' USING ERRCODE = '42501'; END IF;
    RETURN true;
END;
$$;

CREATE FUNCTION public.bloom_web_remove_push(p_endpoint text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
    DELETE FROM bloom_web.push_subscriptions WHERE user_id = auth.uid() AND endpoint = p_endpoint;
$$;

CREATE FUNCTION bloom_web.due_push(p_now timestamptz)
RETURNS TABLE (subscription uuid, item text, day date, starts timestamptz)
LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT s.id, r.id, d.day, occurred.starts
    FROM bloom_web.push_subscriptions s
    JOIN bloom_web.members m ON m.user_id = s.user_id AND m.household_id = s.household_id
    JOIN bloom_web.households h ON h.id = s.household_id
    CROSS JOIN LATERAL (
        SELECT (p_now AT TIME ZONE h.zone)::date - offset_day AS day FROM generate_series(0, 1) AS offset_day
    ) d
    JOIN bloom_web.records r ON r.household_id = h.id AND r.kind = 'reminder'
        AND NOT r.deleted AND r.private_for IS NULL AND r.value @> '{"offline":true}'
    CROSS JOIN LATERAL (
        SELECT bloom_web.occurrence_instant(d.day + (r.value->>'time')::time, h.zone) AS starts
    ) occurred
    LEFT JOIN bloom_web.records log ON log.household_id = h.id AND log.id = ('done:' || r.id || ':' || d.day::text)
        AND log.kind = 'completion' AND NOT log.deleted
    LEFT JOIN LATERAL (
        SELECT bool_and(coalesce(mark.value, log.value, '{}'::jsonb) @> '{"done":true}') AS done
        FROM jsonb_array_elements(h.people) AS profile(person)
        LEFT JOIN bloom_web.records mark ON mark.household_id = h.id
            AND mark.id = ('done:' || r.id || ':' || d.day::text || ':' || (profile.person->>'id'))
            AND mark.kind = 'completion' AND NOT mark.deleted
        WHERE r.value->>'person' = 'everyone'
            AND ('everyone' = ANY(s.profiles) OR (profile.person->>'id') = ANY(s.profiles))
    ) progress ON true
    LEFT JOIN bloom_web.push_deliveries delivery ON delivery.subscription = s.id AND delivery.item = r.id AND delivery.day = d.day
    WHERE occurred.starts > p_now - interval '5 minutes' AND occurred.starts <= p_now
        AND ('everyone' = ANY(s.profiles) OR EXISTS (SELECT 1 FROM jsonb_array_elements(h.people) as existing(person)
            WHERE (existing.person->>'id') = ANY(s.profiles)))
        AND ('everyone' = ANY(s.profiles) OR (r.value->>'person') = ANY(s.profiles) OR r.value->>'person' IN ('everyone','anyone'))
        AND d.day >= (r.value->>'date')::date
        AND (r.value->>'end' IS NULL OR d.day <= (r.value->>'end')::date)
        AND CASE r.value->>'repeat'
            WHEN 'daily' THEN true
            WHEN 'weekdays' THEN extract(isodow FROM d.day) BETWEEN 1 AND 5
            WHEN 'weekly' THEN (d.day - (r.value->>'date')::date) % 7 = 0
            WHEN 'custom' THEN r.value->'days' @> jsonb_build_array(extract(dow FROM d.day)::int)
            WHEN 'interval' THEN (d.day - (r.value->>'date')::date) % (r.value->>'every')::int = 0
            ELSE d.day = (r.value->>'date')::date END
        AND NOT coalesce(progress.done, log.value @> '{"done":true}', false)
        AND (delivery.subscription IS NULL OR (NOT delivery.finished AND delivery.tries < 3 AND delivery.lease_until <= p_now));
$$;

CREATE FUNCTION public.bloom_web_claim_push()
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
    WITH candidates AS (
        SELECT subscription, item, day FROM bloom_web.due_push(statement_timestamp()) ORDER BY starts, subscription, item LIMIT 40
    ), claimed AS (
        INSERT INTO bloom_web.push_deliveries AS previous (subscription, item, day, lease, lease_until)
        SELECT subscription, item, day, gen_random_uuid(), statement_timestamp() + interval '45 seconds' FROM candidates
        ON CONFLICT (subscription, item, day) DO UPDATE
            SET lease = excluded.lease, lease_until = excluded.lease_until, tries = previous.tries + 1
            WHERE NOT previous.finished AND previous.tries < 3 AND previous.lease_until <= statement_timestamp()
        RETURNING subscription, item, day, lease
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('lease', c.lease, 'endpoint', s.endpoint,
        'key', s.p256dh, 'auth', s.auth_key, 'tag',
        encode(sha256(convert_to(c.item || ':' || c.day::text, 'UTF8')), 'hex'))), '[]'::jsonb)
    FROM claimed c JOIN bloom_web.push_subscriptions s ON s.id = c.subscription;
$$;

CREATE FUNCTION public.bloom_web_finish_push(p_results jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    DELETE FROM bloom_web.push_subscriptions s USING bloom_web.push_deliveries d,
        jsonb_to_recordset(p_results) AS result(lease uuid, outcome text)
    WHERE s.id = d.subscription AND d.lease = result.lease AND result.outcome = 'gone';
    UPDATE bloom_web.push_deliveries d SET finished = result.outcome IN ('sent', 'discard'),
        lease_until = statement_timestamp() + interval '45 seconds'
    FROM jsonb_to_recordset(p_results) AS result(lease uuid, outcome text)
    WHERE d.lease = result.lease AND result.outcome IN ('sent', 'discard', 'retry') AND NOT d.finished;
END;
$$;

CREATE FUNCTION bloom_web.request_push_tick()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE edge_url text; dispatch_key text;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM bloom_web.due_push(statement_timestamp())) THEN RETURN; END IF;
    SELECT decrypted_secret INTO edge_url FROM vault.decrypted_secrets WHERE name = 'bloom-push-url';
    SELECT decrypted_secret INTO dispatch_key FROM vault.decrypted_secrets WHERE name = 'bloom-push-dispatch-key';
    IF edge_url IS NOT NULL AND dispatch_key IS NOT NULL THEN
        PERFORM net.http_post(url := edge_url,
            headers := jsonb_build_object('Content-Type', 'application/json', 'X-Bloom-Schedule', dispatch_key),
            body := '{}'::jsonb, timeout_milliseconds := 10000);
    END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.bloom_web_push_config(text), public.bloom_web_save_push(text,text,text,text[]),
    public.bloom_web_remove_push(text), public.bloom_web_claim_push(), public.bloom_web_finish_push(jsonb)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_web_push_config(text), public.bloom_web_save_push(text,text,text,text[]),
    public.bloom_web_remove_push(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_web_claim_push(), public.bloom_web_finish_push(jsonb) TO service_role;
REVOKE EXECUTE ON FUNCTION bloom_web.valid_push_endpoint(text), bloom_web.due_push(timestamptz), bloom_web.request_push_tick()
    FROM PUBLIC, anon, authenticated;
