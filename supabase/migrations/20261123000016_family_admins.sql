CREATE TABLE bloom_web.family_admins (
    household_id uuid NOT NULL REFERENCES bloom_web.households(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES bloom_web.members(user_id) ON DELETE CASCADE,
    PRIMARY KEY (household_id, user_id)
);
ALTER TABLE bloom_web.family_admins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bloom_web.family_admins FROM PUBLIC, anon, authenticated;

CREATE FUNCTION bloom_web.is_primary_family_admin(p_household uuid, p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT EXISTS (SELECT 1 FROM bloom_web.family_owners o WHERE o.household_id=p_household AND o.owner_id=p_user);
$$;

CREATE FUNCTION bloom_web.is_family_admin(p_household uuid, p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT bloom_web.is_primary_family_admin(p_household, p_user)
        OR EXISTS (SELECT 1 FROM bloom_web.family_admins a WHERE a.household_id=p_household AND a.user_id=p_user);
$$;

CREATE OR REPLACE FUNCTION bloom_web.require_family_owner()
RETURNS uuid LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE family uuid;
BEGIN
    SELECT m.household_id INTO family FROM bloom_web.members m
    WHERE m.user_id = auth.uid() AND bloom_web.is_family_admin(m.household_id, m.user_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'Approved family admin required' USING ERRCODE = '42501'; END IF;
    RETURN family;
END;
$$;

CREATE OR REPLACE FUNCTION public.bloom_family_admin()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
        manages_admins boolean := bloom_web.is_primary_family_admin(family, auth.uid());
BEGIN
    RETURN jsonb_build_object(
      'people', (SELECT h.people FROM bloom_web.households h WHERE h.id = family),
      'places', (SELECT h.places FROM bloom_web.households h WHERE h.id = family),
      'invites', (SELECT coalesce(jsonb_agg(
        jsonb_build_object('id',i.id,'email',i.email,'expires',i.expires_at) ORDER BY i.expires_at
      ), '[]') FROM bloom_web.family_invites i
      WHERE i.household_id = family AND i.accepted_by IS NULL AND i.expires_at > now()),
      'managesAdmins', manages_admins,
      'accounts', CASE WHEN manages_admins THEN (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', m.user_id, 'email', u.email,
          'primary', bloom_web.is_primary_family_admin(family, m.user_id),
          'admin', bloom_web.is_family_admin(family, m.user_id)
        ) ORDER BY u.email), '[]')
        FROM bloom_web.members m JOIN auth.users u ON u.id = m.user_id
        WHERE m.household_id = family AND u.email_confirmed_at IS NOT NULL
          AND coalesce(u.banned_until, '-infinity'::timestamptz) <= now()
      ) ELSE '[]'::jsonb END
    );
END;
$$;

CREATE FUNCTION public.bloom_family_set_admin(p_user uuid, p_admin boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    PERFORM 1 FROM bloom_web.households WHERE id=family FOR UPDATE;
    IF NOT bloom_web.is_primary_family_admin(family, auth.uid()) THEN
        RAISE EXCEPTION 'Only the family owner can change admin access' USING ERRCODE = '42501';
    END IF;
    IF p_admin IS NULL OR NOT EXISTS (SELECT 1 FROM bloom_web.members m JOIN auth.users u ON u.id=m.user_id
        WHERE m.household_id=family AND m.user_id=p_user AND u.email_confirmed_at IS NOT NULL
        AND (NOT p_admin OR coalesce(u.banned_until, '-infinity'::timestamptz) <= now()))
        OR bloom_web.is_primary_family_admin(family, p_user) THEN
        RAISE EXCEPTION 'Choose a family member whose admin access can change' USING ERRCODE = '22023';
    END IF;
    IF p_admin THEN
        INSERT INTO bloom_web.family_admins (household_id,user_id) VALUES (family,p_user) ON CONFLICT DO NOTHING;
    ELSE
        DELETE FROM bloom_web.family_admins WHERE household_id=family AND user_id=p_user;
    END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION bloom_web.is_primary_family_admin(uuid,uuid), bloom_web.is_family_admin(uuid,uuid),
    public.bloom_family_set_admin(uuid,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_family_set_admin(uuid,boolean) TO authenticated;
