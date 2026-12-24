-- Health records deliberately live outside the planner revision stream.
CREATE SEQUENCE bloom_web.health_revision;
REVOKE ALL ON SEQUENCE bloom_web.health_revision FROM PUBLIC, anon, authenticated;

CREATE TABLE bloom_web.health_details (
    household_id uuid NOT NULL REFERENCES bloom_web.households(id) ON DELETE CASCADE,
    profile_id text NOT NULL,
    value jsonb NOT NULL CHECK (pg_column_size(value) <= 8192),
    revision bigint NOT NULL CHECK (revision > 0),
    PRIMARY KEY (household_id, profile_id)
);

CREATE TABLE bloom_web.health_measurements (
    household_id uuid NOT NULL REFERENCES bloom_web.households(id) ON DELETE CASCADE,
    profile_id text NOT NULL,
    measured_on date NOT NULL,
    value jsonb NOT NULL CHECK (pg_column_size(value) <= 512),
    revision bigint NOT NULL CHECK (revision > 0),
    PRIMARY KEY (household_id, profile_id, measured_on)
);

CREATE TABLE bloom_web.health_caregivers (
    household_id uuid NOT NULL REFERENCES bloom_web.households(id) ON DELETE CASCADE,
    profile_id text NOT NULL,
    caregiver_id uuid NOT NULL REFERENCES bloom_web.members(user_id) ON DELETE CASCADE,
    PRIMARY KEY (household_id, profile_id, caregiver_id)
);

ALTER TABLE bloom_web.health_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE bloom_web.health_measurements ENABLE ROW LEVEL SECURITY;
ALTER TABLE bloom_web.health_caregivers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bloom_web.health_details, bloom_web.health_measurements, bloom_web.health_caregivers
FROM PUBLIC, anon, authenticated;

CREATE FUNCTION bloom_web.health_family(p_lock boolean)
RETURNS bloom_web.households LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE family bloom_web.households;
BEGIN
    IF p_lock THEN
        SELECT h.* INTO family FROM bloom_web.households h JOIN bloom_web.members m ON m.household_id = h.id
        JOIN auth.users u ON u.id = m.user_id
        WHERE m.user_id = auth.uid() AND u.email_confirmed_at IS NOT NULL
            AND (u.banned_until IS NULL OR u.banned_until <= now()) FOR UPDATE OF h;
    ELSE
        SELECT h.* INTO family FROM bloom_web.households h JOIN bloom_web.members m ON m.household_id = h.id
        JOIN auth.users u ON u.id = m.user_id
        WHERE m.user_id = auth.uid() AND u.email_confirmed_at IS NOT NULL
            AND (u.banned_until IS NULL OR u.banned_until <= now());
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'Bloom family access required' USING ERRCODE = '42501'; END IF;
    RETURN family;
END;
$$;

CREATE FUNCTION bloom_web.health_is_owner()
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = '' AS $$
BEGIN
    PERFORM bloom_web.require_family_owner();
    RETURN true;
EXCEPTION WHEN insufficient_privilege THEN
    RETURN false;
END;
$$;

CREATE FUNCTION bloom_web.require_health_profile(p_family bloom_web.households, p_profile text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE profile jsonb;
BEGIN
    SELECT item INTO profile FROM jsonb_array_elements(p_family.people) AS people(item)
    WHERE item->>'id' = p_profile;
    IF profile IS NULL OR NOT (bloom_web.health_is_owner() OR EXISTS (
        SELECT 1 FROM bloom_web.health_caregivers c
        WHERE c.household_id = p_family.id AND c.profile_id = p_profile AND c.caregiver_id = auth.uid()
    )) THEN
        RAISE EXCEPTION 'Health profile unavailable for this account' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object('id',profile->>'id','name',profile->>'name');
END;
$$;

CREATE FUNCTION public.bloom_health_profiles()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    family bloom_web.households := bloom_web.health_family(false);
    is_owner boolean := bloom_web.health_is_owner();
    visible_profiles jsonb;
BEGIN
    SELECT jsonb_agg(jsonb_build_object('id',item->>'id','name',item->>'name') ORDER BY ordinal)
    INTO visible_profiles
    FROM jsonb_array_elements(family.people) WITH ORDINALITY AS people(item,ordinal)
    WHERE is_owner OR EXISTS (
        SELECT 1 FROM bloom_web.health_caregivers c
        WHERE c.household_id = family.id AND c.profile_id = item->>'id' AND c.caregiver_id = auth.uid()
    );
    RETURN jsonb_build_object('owner',is_owner,'people',coalesce(visible_profiles,'[]'::jsonb));
END;
$$;

CREATE FUNCTION public.bloom_health_profile(p_profile text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    family bloom_web.households := bloom_web.health_family(false);
    profile jsonb := bloom_web.require_health_profile(family,p_profile);
    is_owner boolean := bloom_web.health_is_owner();
BEGIN
    RETURN jsonb_build_object(
        'profile',profile,'owner',is_owner,
        'details',coalesce((
            SELECT jsonb_build_object('value',d.value,'revision',d.revision)
            FROM bloom_web.health_details d WHERE d.household_id = family.id AND d.profile_id = p_profile
        ),'{"value":{},"revision":0}'::jsonb),
        'measurements',coalesce((
            SELECT jsonb_agg(jsonb_build_object('date',d.measured_on,'value',d.value,'revision',d.revision) ORDER BY d.measured_on DESC)
            FROM bloom_web.health_measurements d WHERE d.household_id = family.id AND d.profile_id = p_profile
        ),'[]'::jsonb),
        'caregivers',CASE WHEN is_owner THEN coalesce((
            SELECT jsonb_agg(jsonb_build_object('id',u.id,'email',u.email) ORDER BY lower(u.email))
            FROM bloom_web.health_caregivers c
            JOIN bloom_web.members m ON m.user_id = c.caregiver_id AND m.household_id = c.household_id
            JOIN auth.users u ON u.id = m.user_id
            WHERE c.household_id = family.id AND c.profile_id = p_profile
        ),'[]'::jsonb) ELSE '[]'::jsonb END
    );
END;
$$;

CREATE FUNCTION public.bloom_health_save_details(p_profile text, p_value jsonb, p_revision bigint)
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
        key NOT IN ('bloodGroup','allergies','conditions','medications','emergencyName','emergencyPhone','emergencyRelationship')
        OR jsonb_typeof(value) <> 'string'
        OR length(value #>> '{}') > CASE key WHEN 'bloodGroup' THEN 16 WHEN 'emergencyName' THEN 100
            WHEN 'emergencyPhone' THEN 48 WHEN 'emergencyRelationship' THEN 80 ELSE 1000 END
    ) THEN
        RAISE EXCEPTION 'Invalid health details' USING ERRCODE = '22023';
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

CREATE FUNCTION public.bloom_health_save_measurement(p_profile text, p_date date, p_value jsonb, p_revision bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    family bloom_web.households := bloom_web.health_family(true);
    current_revision bigint;
BEGIN
    PERFORM bloom_web.require_health_profile(family,p_profile);
    IF p_date IS NULL OR p_date NOT BETWEEN DATE '1900-01-01' AND (now() AT TIME ZONE family.zone)::date
        OR jsonb_typeof(p_value) IS DISTINCT FROM 'object' OR p_value = '{}'::jsonb OR pg_column_size(p_value) > 512 THEN
        RAISE EXCEPTION 'Enter a measurement from today or earlier' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(p_value) AS measurements(key,value) WHERE
        CASE WHEN jsonb_typeof(value) <> 'number' THEN true ELSE
            CASE key
                WHEN 'height' THEN (value #>> '{}')::numeric NOT BETWEEN 1 AND 300
                WHEN 'weight' THEN (value #>> '{}')::numeric NOT BETWEEN 0.01 AND 1000
                WHEN 'waist' THEN (value #>> '{}')::numeric NOT BETWEEN 1 AND 500
                WHEN 'bodyFat' THEN (value #>> '{}')::numeric NOT BETWEEN 0 AND 100
                ELSE true
            END OR scale((value #>> '{}')::numeric) > 2
        END
    ) THEN
        RAISE EXCEPTION 'Enter valid body measurements with up to two decimal places' USING ERRCODE = '22023';
    END IF;
    SELECT d.revision INTO current_revision FROM bloom_web.health_measurements d
    WHERE d.household_id = family.id AND d.profile_id = p_profile AND d.measured_on = p_date;
    IF p_revision IS DISTINCT FROM coalesce(current_revision,0) THEN
        RAISE EXCEPTION 'This measurement changed. Reopen the profile to see the latest version.' USING ERRCODE = '40001';
    END IF;
    INSERT INTO bloom_web.health_measurements (household_id,profile_id,measured_on,value,revision)
    VALUES (family.id,p_profile,p_date,p_value,nextval('bloom_web.health_revision'::regclass))
    ON CONFLICT (household_id,profile_id,measured_on) DO UPDATE
    SET value = excluded.value, revision = excluded.revision;
    RETURN public.bloom_health_profile(p_profile);
END;
$$;

CREATE FUNCTION public.bloom_health_remove_measurement(p_profile text, p_date date, p_revision bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE family bloom_web.households := bloom_web.health_family(true);
BEGIN
    PERFORM bloom_web.require_health_profile(family,p_profile);
    DELETE FROM bloom_web.health_measurements
    WHERE household_id = family.id AND profile_id = p_profile AND measured_on = p_date AND revision = p_revision;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'This measurement changed. Reopen the profile to see the latest version.' USING ERRCODE = '40001';
    END IF;
    RETURN public.bloom_health_profile(p_profile);
END;
$$;

CREATE FUNCTION public.bloom_health_grant_caregiver(p_profile text, p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    family bloom_web.households := bloom_web.health_family(true);
    caregiver uuid;
BEGIN
    PERFORM bloom_web.require_family_owner();
    PERFORM bloom_web.require_health_profile(family,p_profile);
    SELECT u.id INTO caregiver FROM bloom_web.members m JOIN auth.users u ON u.id = m.user_id
    WHERE m.household_id = family.id AND lower(u.email) = lower(btrim(p_email)) AND u.email_confirmed_at IS NOT NULL
        AND u.id <> auth.uid() AND (u.banned_until IS NULL OR u.banned_until <= now());
    IF caregiver IS NULL THEN
        RAISE EXCEPTION 'Enter the email of another confirmed member of this household' USING ERRCODE = '22023';
    END IF;
    INSERT INTO bloom_web.health_caregivers (household_id,profile_id,caregiver_id)
    VALUES (family.id,p_profile,caregiver) ON CONFLICT DO NOTHING;
    RETURN public.bloom_health_profile(p_profile);
END;
$$;

CREATE FUNCTION public.bloom_health_revoke_caregiver(p_profile text, p_user uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE family bloom_web.households := bloom_web.health_family(true);
BEGIN
    PERFORM bloom_web.require_family_owner();
    PERFORM bloom_web.require_health_profile(family,p_profile);
    DELETE FROM bloom_web.health_caregivers
    WHERE household_id = family.id AND profile_id = p_profile AND caregiver_id = p_user;
    RETURN public.bloom_health_profile(p_profile);
END;
$$;

REVOKE EXECUTE ON FUNCTION bloom_web.health_family(boolean), bloom_web.health_is_owner(),
    bloom_web.require_health_profile(bloom_web.households,text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.bloom_health_profiles(), public.bloom_health_profile(text),
    public.bloom_health_save_details(text,jsonb,bigint), public.bloom_health_save_measurement(text,date,jsonb,bigint),
    public.bloom_health_remove_measurement(text,date,bigint), public.bloom_health_grant_caregiver(text,text),
    public.bloom_health_revoke_caregiver(text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_health_profiles(), public.bloom_health_profile(text),
    public.bloom_health_save_details(text,jsonb,bigint), public.bloom_health_save_measurement(text,date,jsonb,bigint),
    public.bloom_health_remove_measurement(text,date,bigint), public.bloom_health_grant_caregiver(text,text),
    public.bloom_health_revoke_caregiver(text,uuid) TO authenticated;
