-- Escalate the admin-code pause instead of repeating a 5-minute one forever.
-- Each run of 5 wrong codes counts as a lockout: the first pauses 5 minutes, the second 30 minutes,
-- and every later one 24 hours. A correct code or a new code clears the count.
ALTER TABLE bloom_web.admin_codes ADD COLUMN lockouts integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION bloom_web.write_admin_code(p_family uuid,p_user uuid,p_code text)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF p_code IS NULL OR p_code !~ '^[!-~]{8,64}$' THEN
        RAISE EXCEPTION 'Use an admin code of 8 to 64 characters without spaces' USING ERRCODE='22023';
    END IF;
    INSERT INTO bloom_web.admin_codes(user_id,household_id,code_hash)
    VALUES (p_user,p_family,extensions.crypt(p_code,extensions.gen_salt('bf',11)))
    ON CONFLICT(user_id) DO UPDATE SET household_id=excluded.household_id,code_hash=excluded.code_hash,
      failures=0,blocked_until=NULL,lockouts=0;
    DELETE FROM bloom_web.admin_unlocks WHERE user_id=p_user;
END;
$$;

CREATE OR REPLACE FUNCTION public.bloom_admin_unlock(p_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE code bloom_web.admin_codes; token text; expires timestamptz := statement_timestamp()+interval '15 minutes';
    tries integer; pause interval;
BEGIN
    SELECT c.* INTO code FROM bloom_web.admin_codes c JOIN bloom_web.members m ON m.user_id=c.user_id AND m.household_id=c.household_id
      JOIN auth.users u ON u.id=c.user_id
    WHERE c.user_id=auth.uid() AND bloom_web.is_family_admin(c.household_id,c.user_id)
      AND u.email_confirmed_at IS NOT NULL AND coalesce(u.banned_until,'-infinity'::timestamptz)<=now()
    FOR UPDATE OF c;
    IF NOT FOUND THEN RETURN '{"ok":false}'::jsonb; END IF;
    IF code.blocked_until>now() THEN
        RETURN jsonb_build_object('ok',false,'blocked',true,'until',code.blocked_until);
    END IF;
    IF p_code IS NULL OR p_code !~ '^[!-~]{8,64}$' OR extensions.crypt(p_code,code.code_hash)<>code.code_hash THEN
        -- An expired pause starts a fresh run of attempts; the lockout count carries over.
        tries := CASE WHEN code.blocked_until IS NOT NULL THEN 1 ELSE code.failures+1 END;
        IF tries>=5 THEN
            pause := CASE code.lockouts WHEN 0 THEN interval '5 minutes' WHEN 1 THEN interval '30 minutes' ELSE interval '24 hours' END;
            UPDATE bloom_web.admin_codes SET failures=tries,lockouts=code.lockouts+1,blocked_until=now()+pause
            WHERE user_id=code.user_id;
        ELSE
            UPDATE bloom_web.admin_codes SET failures=tries,blocked_until=NULL WHERE user_id=code.user_id;
        END IF;
        RETURN '{"ok":false}'::jsonb;
    END IF;
    UPDATE bloom_web.admin_codes SET failures=0,blocked_until=NULL,lockouts=0 WHERE user_id=code.user_id;
    DELETE FROM bloom_web.admin_unlocks WHERE user_id=code.user_id AND expires_at<=now();
    token := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
    INSERT INTO bloom_web.admin_unlocks VALUES (sha256(convert_to(token,'UTF8')),code.user_id,coalesce(auth.jwt()->>'session_id',''),expires);
    RETURN jsonb_build_object('ok',true,'token',token,'expires',expires);
END;
$$;
