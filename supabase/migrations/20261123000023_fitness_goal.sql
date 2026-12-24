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
            'pastMedications','fitnessGoal','emergencyName','emergencyPhone','emergencyRelationship')
        OR jsonb_typeof(value) <> 'string'
        OR length(value #>> '{}') > CASE key WHEN 'fitnessGoal' THEN 3000 WHEN 'bloodGroup' THEN 16 WHEN 'emergencyName' THEN 100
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
