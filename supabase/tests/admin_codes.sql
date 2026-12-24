BEGIN;
INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
 ('84200000-0000-4000-8000-000000000001','code-owner@example.test',now()),
 ('84200000-0000-4000-8000-000000000002','code-admin@example.test',now()),
 ('84200000-0000-4000-8000-000000000003','code-member@example.test',now());
INSERT INTO bloom_web.households(id,name,zone,people) VALUES
 ('84200000-0000-4000-8000-000000000005','Admin codes','Asia/Kolkata','[{"id":"alex","name":"Alex"}]');
INSERT INTO bloom_web.members(user_id,household_id) VALUES
 ('84200000-0000-4000-8000-000000000001','84200000-0000-4000-8000-000000000005'),
 ('84200000-0000-4000-8000-000000000002','84200000-0000-4000-8000-000000000005'),
 ('84200000-0000-4000-8000-000000000003','84200000-0000-4000-8000-000000000005');
INSERT INTO bloom_web.family_owners(household_id,owner_id)
VALUES ('84200000-0000-4000-8000-000000000005','84200000-0000-4000-8000-000000000001');

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims"='{"sub":"84200000-0000-4000-8000-000000000001","role":"authenticated","session_id":"owner-test"}';
SET LOCAL "request.headers"='{}';
DO $$
DECLARE grant_data jsonb;
BEGIN
    PERFORM public.bloom_admin_set_code('84200000-0000-4000-8000-000000000001','test-owner-code');
    IF NOT public.bloom_admin_status() @> '{"admin":true,"configured":true,"unlocked":false}' THEN
        RAISE EXCEPTION 'Owner code did not lock access';
    END IF;
    BEGIN
        PERFORM public.bloom_money_positions();
        RAISE EXCEPTION 'Locked owner accessed protected money';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_drive_request();
        RAISE EXCEPTION 'Locked owner accessed Drive';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    grant_data := public.bloom_admin_unlock('test-owner-code');
    IF NOT (grant_data->>'ok')::boolean THEN RAISE EXCEPTION 'Correct owner code was refused'; END IF;
    PERFORM set_config('request.headers',jsonb_build_object('x-bloom-admin',grant_data->>'token')::text,true);
    PERFORM public.bloom_money_positions();
    PERFORM public.bloom_family_grant_admin('84200000-0000-4000-8000-000000000002','test-admin-code');
    BEGIN
        PERFORM public.bloom_family_set_admin('84200000-0000-4000-8000-000000000003',true);
        RAISE EXCEPTION 'Code-free grant succeeded in a protected family';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    PERFORM public.bloom_admin_lock();
    IF (public.bloom_admin_status()->>'unlocked')::boolean THEN RAISE EXCEPTION 'Revoked owner token remained active'; END IF;
END;
$$;
SET LOCAL "request.jwt.claims"='{"sub":"84200000-0000-4000-8000-000000000002","role":"authenticated","session_id":"admin-test"}';
SET LOCAL "request.headers"='{}';
DO $$
DECLARE grant_data jsonb;
BEGIN
    IF NOT public.bloom_admin_status() @> '{"admin":true,"configured":true,"unlocked":false}' THEN
        RAISE EXCEPTION 'New admin lacked locked code protection';
    END IF;
    grant_data := public.bloom_admin_unlock('test-admin-code');
    IF NOT (grant_data->>'ok')::boolean THEN RAISE EXCEPTION 'Assigned code was refused'; END IF;
    PERFORM set_config('request.headers',jsonb_build_object('x-bloom-admin',grant_data->>'token')::text,true);
    PERFORM public.bloom_money_positions();
    PERFORM set_config('request.jwt.claims','{"sub":"84200000-0000-4000-8000-000000000002","role":"authenticated","session_id":"other"}',true);
    IF (public.bloom_admin_status()->>'unlocked')::boolean THEN RAISE EXCEPTION 'Token crossed auth sessions'; END IF;
    PERFORM set_config('request.headers','{}',true);
    FOR n IN 1..5 LOOP
        IF (public.bloom_admin_unlock('incorrect-code')->>'ok')::boolean THEN RAISE EXCEPTION 'Incorrect code unlocked access'; END IF;
    END LOOP;
    IF NOT public.bloom_admin_unlock('test-admin-code') @> '{"ok":false,"blocked":true}' THEN
        RAISE EXCEPTION 'Rate limit did not block further attempts';
    END IF;
END;
$$;
-- Repeated lockouts escalate: 5 minutes, then 30 minutes, then 24 hours. A correct code clears the count.
RESET ROLE;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM bloom_web.admin_codes WHERE user_id='84200000-0000-4000-8000-000000000002'
        AND lockouts=1 AND blocked_until=now()+interval '5 minutes') THEN
        RAISE EXCEPTION 'First lockout was not a 5-minute pause';
    END IF;
END;
$$;
UPDATE bloom_web.admin_codes SET blocked_until=now()-interval '1 second' WHERE user_id='84200000-0000-4000-8000-000000000002';
SET LOCAL ROLE authenticated;
DO $$
DECLARE result jsonb;
BEGIN
    FOR n IN 1..5 LOOP PERFORM public.bloom_admin_unlock('incorrect-code'); END LOOP;
    result := public.bloom_admin_unlock('test-admin-code');
    IF NOT result @> '{"ok":false,"blocked":true}' OR (result->>'until')::timestamptz<>now()+interval '30 minutes' THEN
        RAISE EXCEPTION 'Second lockout was not a 30-minute pause: %', result;
    END IF;
END;
$$;
RESET ROLE;
UPDATE bloom_web.admin_codes SET blocked_until=now()-interval '1 second' WHERE user_id='84200000-0000-4000-8000-000000000002';
SET LOCAL ROLE authenticated;
DO $$
DECLARE result jsonb;
BEGIN
    FOR n IN 1..5 LOOP PERFORM public.bloom_admin_unlock('incorrect-code'); END LOOP;
    result := public.bloom_admin_unlock('test-admin-code');
    IF (result->>'until')::timestamptz<>now()+interval '24 hours' THEN
        RAISE EXCEPTION 'Third lockout was not a 24-hour pause: %', result;
    END IF;
END;
$$;
RESET ROLE;
UPDATE bloom_web.admin_codes SET blocked_until=now()-interval '1 second' WHERE user_id='84200000-0000-4000-8000-000000000002';
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    IF NOT (public.bloom_admin_unlock('test-admin-code')->>'ok')::boolean THEN
        RAISE EXCEPTION 'Correct code was refused after the pause ended';
    END IF;
END;
$$;
RESET ROLE;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM bloom_web.admin_codes WHERE user_id='84200000-0000-4000-8000-000000000002'
        AND lockouts=0 AND failures=0 AND blocked_until IS NULL) THEN
        RAISE EXCEPTION 'Correct code did not clear the lockout count';
    END IF;
END;
$$;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims"='{"sub":"84200000-0000-4000-8000-000000000003","role":"authenticated"}';
SET LOCAL "request.headers"='{}';
DO $$
BEGIN
    IF (public.bloom_admin_unlock('test-admin-code')->>'ok')::boolean THEN
        RAISE EXCEPTION 'Regular member acquired admin privilege';
    END IF;
END;
$$;
RESET ROLE;
ROLLBACK;
SELECT 'Admin codes, throttling, protected RPCs, session isolation and lock passed' AS result;
