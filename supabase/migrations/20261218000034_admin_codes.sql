CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE bloom_web.admin_codes (
    user_id uuid PRIMARY KEY REFERENCES bloom_web.members(user_id) ON DELETE CASCADE,
    household_id uuid NOT NULL REFERENCES bloom_web.households(id) ON DELETE CASCADE,
    code_hash text NOT NULL,
    failures integer NOT NULL DEFAULT 0,
    blocked_until timestamptz
);
CREATE TABLE bloom_web.admin_unlocks (
    token_hash bytea PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES bloom_web.admin_codes(user_id) ON DELETE CASCADE,
    auth_session text NOT NULL,
    expires_at timestamptz NOT NULL
);
ALTER TABLE bloom_web.admin_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE bloom_web.admin_unlocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bloom_web.admin_codes, bloom_web.admin_unlocks FROM PUBLIC, anon, authenticated;

CREATE FUNCTION bloom_web.admin_header()
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb->>'x-bloom-admin';
$$;

CREATE FUNCTION bloom_web.has_family_admin_access(p_household uuid, p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT bloom_web.is_family_admin(p_household,p_user)
      AND (NOT EXISTS (SELECT 1 FROM bloom_web.admin_codes c WHERE c.user_id=p_user AND c.household_id=p_household)
        OR (p_user=auth.uid() AND bloom_web.admin_header() ~ '^[0-9a-f]{64}$'
          AND EXISTS (SELECT 1 FROM bloom_web.admin_unlocks u
            WHERE u.user_id=p_user AND u.auth_session=coalesce(auth.jwt()->>'session_id','')
              AND u.token_hash=sha256(convert_to(bloom_web.admin_header(),'UTF8'))
              AND u.expires_at > now())));
$$;

CREATE OR REPLACE FUNCTION bloom_web.require_family_owner()
RETURNS uuid LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE family uuid;
BEGIN
    SELECT m.household_id INTO family FROM bloom_web.members m
    JOIN auth.users u ON u.id=m.user_id
    WHERE m.user_id=auth.uid() AND u.email_confirmed_at IS NOT NULL
      AND coalesce(u.banned_until,'-infinity'::timestamptz) <= now()
      AND bloom_web.has_family_admin_access(m.household_id,m.user_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'Unlock family admin access first' USING ERRCODE='42501'; END IF;
    RETURN family;
END;
$$;

CREATE FUNCTION public.bloom_admin_status()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT coalesce((SELECT jsonb_build_object(
      'admin',bloom_web.is_family_admin(m.household_id,m.user_id),
      'configured',EXISTS (SELECT 1 FROM bloom_web.admin_codes c WHERE c.user_id=m.user_id AND c.household_id=m.household_id),
      'unlocked',bloom_web.has_family_admin_access(m.household_id,m.user_id))
      FROM bloom_web.members m JOIN auth.users u ON u.id=m.user_id
      WHERE m.user_id=auth.uid() AND u.email_confirmed_at IS NOT NULL
        AND coalesce(u.banned_until,'-infinity'::timestamptz)<=now()),'{"admin":false,"configured":false,"unlocked":false}'::jsonb);
$$;

CREATE FUNCTION bloom_web.write_admin_code(p_family uuid,p_user uuid,p_code text)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF p_code IS NULL OR p_code !~ '^[!-~]{8,64}$' THEN
        RAISE EXCEPTION 'Use an admin code of 8 to 64 characters without spaces' USING ERRCODE='22023';
    END IF;
    INSERT INTO bloom_web.admin_codes(user_id,household_id,code_hash)
    VALUES (p_user,p_family,extensions.crypt(p_code,extensions.gen_salt('bf',11)))
    ON CONFLICT(user_id) DO UPDATE SET household_id=excluded.household_id,code_hash=excluded.code_hash,failures=0,blocked_until=NULL;
    DELETE FROM bloom_web.admin_unlocks WHERE user_id=p_user;
END;
$$;

CREATE FUNCTION public.bloom_admin_set_code(p_user uuid,p_code text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    PERFORM 1 FROM bloom_web.households WHERE id=family FOR UPDATE;
    IF NOT EXISTS (SELECT 1 FROM bloom_web.members WHERE household_id=family AND user_id=p_user)
        OR NOT bloom_web.is_family_admin(family,p_user)
        OR (p_user<>auth.uid() AND NOT bloom_web.is_primary_family_admin(family,auth.uid())) THEN
        RAISE EXCEPTION 'Choose an authorized family admin' USING ERRCODE='42501';
    END IF;
    PERFORM bloom_web.write_admin_code(family,p_user,p_code);
END;
$$;

CREATE FUNCTION public.bloom_admin_unlock(p_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE code bloom_web.admin_codes; token text; expires timestamptz := statement_timestamp()+interval '15 minutes';
BEGIN
    SELECT c.* INTO code FROM bloom_web.admin_codes c JOIN bloom_web.members m ON m.user_id=c.user_id AND m.household_id=c.household_id
      JOIN auth.users u ON u.id=c.user_id
    WHERE c.user_id=auth.uid() AND bloom_web.is_family_admin(c.household_id,c.user_id)
      AND u.email_confirmed_at IS NOT NULL AND coalesce(u.banned_until,'-infinity'::timestamptz)<=now()
    FOR UPDATE OF c;
    IF NOT FOUND THEN RETURN '{"ok":false}'::jsonb; END IF;
    IF code.blocked_until>now() THEN RETURN '{"ok":false,"blocked":true}'::jsonb; END IF;
    IF p_code IS NULL OR p_code !~ '^[!-~]{8,64}$' OR extensions.crypt(p_code,code.code_hash)<>code.code_hash THEN
        UPDATE bloom_web.admin_codes SET failures=CASE WHEN code.blocked_until IS NOT NULL THEN 1 ELSE failures+1 END,
          blocked_until=CASE WHEN code.blocked_until IS NULL AND failures>=4 THEN now()+interval '5 minutes' ELSE NULL END
        WHERE user_id=code.user_id;
        RETURN '{"ok":false}'::jsonb;
    END IF;
    UPDATE bloom_web.admin_codes SET failures=0,blocked_until=NULL WHERE user_id=code.user_id;
    DELETE FROM bloom_web.admin_unlocks WHERE user_id=code.user_id AND expires_at<=now();
    token := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
    INSERT INTO bloom_web.admin_unlocks VALUES (sha256(convert_to(token,'UTF8')),code.user_id,coalesce(auth.jwt()->>'session_id',''),expires);
    RETURN jsonb_build_object('ok',true,'token',token,'expires',expires);
END;
$$;

CREATE FUNCTION public.bloom_admin_lock()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
    DELETE FROM bloom_web.admin_unlocks WHERE user_id=auth.uid() AND auth_session=coalesce(auth.jwt()->>'session_id','')
      AND token_hash=sha256(convert_to(bloom_web.admin_header(),'UTF8'));
$$;

-- Code-enabled families must assign an access code when granting a new admin role.
CREATE OR REPLACE FUNCTION public.bloom_family_set_admin(p_user uuid,p_admin boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    PERFORM 1 FROM bloom_web.households WHERE id=family FOR UPDATE;
    IF NOT bloom_web.is_primary_family_admin(family,auth.uid()) THEN
        RAISE EXCEPTION 'Only the family owner can change admin access' USING ERRCODE='42501';
    END IF;
    IF p_admin IS NULL OR NOT EXISTS (SELECT 1 FROM bloom_web.members m JOIN auth.users u ON u.id=m.user_id
      WHERE m.household_id=family AND m.user_id=p_user AND u.email_confirmed_at IS NOT NULL
        AND (NOT p_admin OR coalesce(u.banned_until,'-infinity'::timestamptz)<=now()))
      OR bloom_web.is_primary_family_admin(family,p_user) THEN
        RAISE EXCEPTION 'Choose a family member whose admin access can change' USING ERRCODE='22023';
    END IF;
    IF p_admin THEN
        IF EXISTS (SELECT 1 FROM bloom_web.admin_codes WHERE household_id=family) THEN
            RAISE EXCEPTION 'Assign an admin code to grant access' USING ERRCODE='22023';
        END IF;
        INSERT INTO bloom_web.family_admins VALUES (family,p_user) ON CONFLICT DO NOTHING;
    ELSE
        DELETE FROM bloom_web.family_admins WHERE household_id=family AND user_id=p_user;
        DELETE FROM bloom_web.admin_codes WHERE household_id=family AND user_id=p_user;
    END IF;
END;
$$;

CREATE FUNCTION public.bloom_family_grant_admin(p_user uuid,p_code text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    PERFORM 1 FROM bloom_web.households WHERE id=family FOR UPDATE;
    IF NOT bloom_web.is_primary_family_admin(family,auth.uid()) THEN
        RAISE EXCEPTION 'Only the family owner can grant admin access' USING ERRCODE='42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM bloom_web.members m JOIN auth.users u ON u.id=m.user_id
        WHERE m.household_id=family AND m.user_id=p_user AND u.email_confirmed_at IS NOT NULL
          AND coalesce(u.banned_until,'-infinity'::timestamptz)<=now())
      OR bloom_web.is_primary_family_admin(family,p_user) THEN
        RAISE EXCEPTION 'Choose a family member' USING ERRCODE='22023';
    END IF;
    INSERT INTO bloom_web.family_admins VALUES (family,p_user) ON CONFLICT DO NOTHING;
    PERFORM bloom_web.write_admin_code(family,p_user,p_code);
END;
$$;

REVOKE EXECUTE ON FUNCTION bloom_web.admin_header(), bloom_web.has_family_admin_access(uuid,uuid),
    bloom_web.write_admin_code(uuid,uuid,text), public.bloom_admin_status(),
    public.bloom_admin_set_code(uuid,text), public.bloom_admin_unlock(text), public.bloom_admin_lock(),
    public.bloom_family_grant_admin(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_admin_status(), public.bloom_admin_set_code(uuid,text),
    public.bloom_admin_unlock(text), public.bloom_admin_lock(), public.bloom_family_grant_admin(uuid,text) TO authenticated;
