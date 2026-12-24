-- Synthetic users and records run inside one transaction.
BEGIN;
INSERT INTO auth.users (id,email,email_confirmed_at) VALUES
    ('00000000-0000-4000-8000-000000000511','health-owner@example.test',now()),
    ('00000000-0000-4000-8000-000000000512','health-caregiver@example.test',now()),
    ('00000000-0000-4000-8000-000000000513','health-member@example.test',now()),
    ('00000000-0000-4000-8000-000000000514','health-other@example.test',now());
INSERT INTO bloom_web.households (id,name,people) VALUES
    ('00000000-0000-4000-8000-000000000515','Health fixture',
        '[{"id":"alpha","name":"Profile Alpha"},{"id":"beta","name":"Profile Beta"}]'),
    ('00000000-0000-4000-8000-000000000516','Another fixture','[{"id":"alpha","name":"Unrelated Alpha"}]');
INSERT INTO bloom_web.members (user_id,household_id) VALUES
    ('00000000-0000-4000-8000-000000000511','00000000-0000-4000-8000-000000000515'),
    ('00000000-0000-4000-8000-000000000512','00000000-0000-4000-8000-000000000515'),
    ('00000000-0000-4000-8000-000000000513','00000000-0000-4000-8000-000000000515'),
    ('00000000-0000-4000-8000-000000000514','00000000-0000-4000-8000-000000000516');
INSERT INTO bloom_web.family_owners (household_id,owner_id) VALUES
    ('00000000-0000-4000-8000-000000000515','00000000-0000-4000-8000-000000000511'),
    ('00000000-0000-4000-8000-000000000516','00000000-0000-4000-8000-000000000514');

SET LOCAL ROLE anon;
DO $$
BEGIN
    BEGIN
        PERFORM public.bloom_health_profiles();
        RAISE EXCEPTION 'Anonymous access to health RPC unexpectedly succeeded';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END;
$$;

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000511","role":"authenticated"}';
DO $$
DECLARE data jsonb;
    revision bigint;
BEGIN
    data := public.bloom_health_profiles();
    IF (data->>'owner')::boolean IS NOT TRUE OR jsonb_array_length(data->'people') <> 2 THEN
        RAISE EXCEPTION 'Owner did not receive both profiles';
    END IF;
    data := public.bloom_health_save_details('alpha','{"conditions":"Synthetic private fixture","fitnessGoal":"Synthetic private fitness goal"}',0);
    revision := (data #>> '{details,revision}')::bigint;
    IF data #>> '{details,value,conditions}' IS DISTINCT FROM 'Synthetic private fixture'
        OR data #>> '{details,value,fitnessGoal}' IS DISTINCT FROM 'Synthetic private fitness goal'
        OR coalesce(revision,0) <= 0 THEN
        RAISE EXCEPTION 'Owner could not save profile health details';
    END IF;
    BEGIN
        PERFORM public.bloom_health_save_details('alpha','{"conditions":"Stale overwrite"}',0);
        RAISE EXCEPTION 'A stale write overwrote profile details';
    EXCEPTION WHEN serialization_failure THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_health_save_details('alpha','{"doseAmount":100}',revision);
        RAISE EXCEPTION 'A write accepted an unknown health detail field';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_health_save_measurement('alpha',current_date,'{"height":"wrong"}',0);
        RAISE EXCEPTION 'An invalid measurement was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    data := public.bloom_health_save_measurement('alpha',DATE '2025-06-01','{"height":160,"weight":64.25}',0);
    IF data #>> '{measurements,0,value,weight}' IS DISTINCT FROM '64.25' THEN
        RAISE EXCEPTION 'A valid historical measurement was omitted';
    END IF;
    data := public.bloom_health_grant_caregiver('alpha','HEALTH-CAREGIVER@example.test');
    IF data #>> '{caregivers,0,email}' IS DISTINCT FROM 'health-caregiver@example.test' THEN
        RAISE EXCEPTION 'Owner could not grant caregiver access';
    END IF;
    PERFORM public.bloom_health_grant_caregiver('alpha','health-caregiver@example.test');
    BEGIN
        PERFORM public.bloom_health_grant_caregiver('alpha','health-other@example.test');
        RAISE EXCEPTION 'Owner granted access to another household';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    IF (public.bloom_web_sync(0,'[]')->'changes') IS DISTINCT FROM '[]'::jsonb THEN
        RAISE EXCEPTION 'Sensitive health records entered the planner stream';
    END IF;
END;
$$;

SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000512","role":"authenticated"}';
DO $$
DECLARE data jsonb;
    original_revision bigint;
    updated_revision bigint;
BEGIN
    data := public.bloom_health_profiles();
    IF data->>'owner' IS DISTINCT FROM 'false' OR jsonb_array_length(data->'people') <> 1
        OR data #>> '{people,0,id}' IS DISTINCT FROM 'alpha' THEN
        RAISE EXCEPTION 'Scoped caregiver index returned unexpected profiles';
    END IF;
    data := public.bloom_health_profile('alpha');
    IF data->'caregivers' IS DISTINCT FROM '[]'::jsonb OR jsonb_array_length(data->'measurements') <> 1 THEN
        RAISE EXCEPTION 'Caregiver detail response has unexpected access';
    END IF;
    original_revision := (data #>> '{measurements,0,revision}')::bigint;
    data := public.bloom_health_save_measurement('alpha',DATE '2025-06-01','{"height":161,"bodyFat":0}',original_revision);
    updated_revision := (data #>> '{measurements,0,revision}')::bigint;
    BEGIN
        PERFORM public.bloom_health_remove_measurement('alpha',DATE '2025-06-01',original_revision);
        RAISE EXCEPTION 'A stale caregiver deletion removed a newer measurement';
    EXCEPTION WHEN serialization_failure THEN NULL;
    END;
    PERFORM public.bloom_health_remove_measurement('alpha',DATE '2025-06-01',updated_revision);
    PERFORM public.bloom_health_save_measurement('alpha',DATE '2025-06-01','{"height":162}',0);
    BEGIN
        PERFORM public.bloom_health_save_measurement('alpha',DATE '2025-06-01','{"height":161}',updated_revision);
        RAISE EXCEPTION 'Stale revision overwrote a recreated measurement';
    EXCEPTION WHEN serialization_failure THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_health_profile('beta');
        RAISE EXCEPTION 'Caregiver read another profile';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_health_grant_caregiver('alpha','health-member@example.test');
        RAISE EXCEPTION 'Caregiver escalated permissions';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END;
$$;

SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000513","role":"authenticated"}';
DO $$
BEGIN
    IF jsonb_array_length(public.bloom_health_profiles()->'people') <> 0 THEN
        RAISE EXCEPTION 'Ordinary member received health profiles';
    END IF;
    BEGIN
        PERFORM public.bloom_health_save_details('alpha','{"medications":"Unapproved write"}',1);
        RAISE EXCEPTION 'Ordinary member wrote health details';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_health_profile('alpha');
        RAISE EXCEPTION 'Ordinary member read health details';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM count(*) FROM bloom_web.health_details;
        RAISE EXCEPTION 'Ordinary member queried the private table';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END;
$$;

SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000514","role":"authenticated"}';
DO $$
DECLARE data jsonb;
BEGIN
    data := public.bloom_health_profile('alpha');
    IF data #>> '{profile,name}' IS DISTINCT FROM 'Unrelated Alpha'
        OR data #>> '{details,revision}' IS DISTINCT FROM '0' THEN
        RAISE EXCEPTION 'Other household could see original household data';
    END IF;
END;
$$;

SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000511","role":"authenticated"}';
SELECT public.bloom_health_revoke_caregiver('alpha','00000000-0000-4000-8000-000000000512')->'caregivers';
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000512","role":"authenticated"}';
DO $$
BEGIN
    BEGIN
        PERFORM public.bloom_health_profile('alpha');
        RAISE EXCEPTION 'Revoked caregiver retained health access';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END;
$$;

ROLLBACK;
SELECT 'Health owner, caregiver, versioning, revocation, and privacy checks passed' AS result;
