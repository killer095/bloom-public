-- Owners are explicitly approved by the database operator.
CREATE TABLE bloom_web.family_owners (
    household_id uuid PRIMARY KEY REFERENCES bloom_web.households(id) ON DELETE CASCADE,
    owner_id uuid NOT NULL REFERENCES bloom_web.members(user_id) ON DELETE CASCADE
);

CREATE TABLE bloom_web.family_invites (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id uuid NOT NULL REFERENCES bloom_web.households(id) ON DELETE CASCADE,
    email text NOT NULL CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
    token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
    expires_at timestamptz NOT NULL,
    accepted_by uuid REFERENCES auth.users(id) ON DELETE CASCADE
);

CREATE INDEX bloom_web_family_invites_household ON bloom_web.family_invites (household_id);
ALTER TABLE bloom_web.family_owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE bloom_web.family_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bloom_web.family_owners, bloom_web.family_invites FROM PUBLIC, anon, authenticated;

CREATE FUNCTION bloom_web.require_family_owner()
RETURNS uuid LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE family uuid;
BEGIN
    SELECT m.household_id INTO family
    FROM bloom_web.members m
    WHERE m.user_id = auth.uid()
      AND (
        EXISTS (SELECT 1 FROM bloom_web.family_owners o
          WHERE o.household_id = m.household_id AND o.owner_id = m.user_id)
      );
    IF NOT FOUND THEN RAISE EXCEPTION 'Approved family owner required' USING ERRCODE = '42501'; END IF;
    RETURN family;
END;
$$;
REVOKE EXECUTE ON FUNCTION bloom_web.require_family_owner() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.bloom_family_admin()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    RETURN jsonb_build_object(
      'people', (SELECT h.people FROM bloom_web.households h WHERE h.id = family),
      'invites', (SELECT coalesce(jsonb_agg(
        jsonb_build_object('id',i.id,'email',i.email,'expires',i.expires_at) ORDER BY i.expires_at
      ), '[]') FROM bloom_web.family_invites i
      WHERE i.household_id = family AND i.accepted_by IS NULL AND i.expires_at > now())
    );
END;
$$;

CREATE FUNCTION public.bloom_family_save_profile(p_id text, p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    family uuid := bloom_web.require_family_owner();
    profiles jsonb;
    display_name text := btrim(p_name);
BEGIN
    IF display_name IS NULL OR length(display_name) NOT BETWEEN 1 AND 80 OR display_name ~ '[[:cntrl:]]'
    THEN RAISE EXCEPTION 'Enter a profile name between 1 and 80 characters' USING ERRCODE = '22023'; END IF;

    SELECT h.people INTO profiles FROM bloom_web.households h WHERE h.id = family FOR UPDATE;
    IF p_id IS NULL THEN
        IF jsonb_array_length(profiles) >= 50 THEN
            RAISE EXCEPTION 'This family already has 50 profiles' USING ERRCODE = '22023';
        END IF;
        profiles := profiles || jsonb_build_array(jsonb_build_object('id',gen_random_uuid()::text,'name',display_name));
    ELSE
        IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(profiles) AS person(item) WHERE item->>'id' = p_id) THEN
            RAISE EXCEPTION 'That profile is unavailable' USING ERRCODE = '22023';
        END IF;
        SELECT jsonb_agg(CASE WHEN item->>'id' = p_id THEN item || jsonb_build_object('name',display_name) ELSE item END ORDER BY position)
        INTO profiles FROM jsonb_array_elements(profiles) WITH ORDINALITY AS person(item,position);
    END IF;
    UPDATE bloom_web.households SET people = profiles WHERE id = family;
    RETURN profiles;
END;
$$;

CREATE FUNCTION public.bloom_family_create_invite(p_email text, p_token text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    family uuid := bloom_web.require_family_owner();
    invite_id uuid;
    email_address text := lower(btrim(p_email));
BEGIN
    IF email_address IS NULL OR length(email_address) > 254 OR email_address !~ '^[^@[:space:]]+@[^@[:space:]]+$'
        OR p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$'
    THEN RAISE EXCEPTION 'Invalid invitation' USING ERRCODE = '22023'; END IF;

    -- Serialize issuance within this family and replace old pending tokens for
    -- this address. The caller supplies 256 random bits and sees the link once.
    PERFORM 1 FROM bloom_web.households WHERE id = family FOR UPDATE;
    DELETE FROM bloom_web.family_invites
    WHERE household_id = family AND (
      (accepted_by IS NULL AND email = email_address) OR expires_at <= now()
    );
    IF (SELECT count(*) FROM bloom_web.family_invites WHERE household_id = family AND accepted_by IS NULL) >= 12 THEN
        RAISE EXCEPTION 'Revoke a pending invitation before creating another' USING ERRCODE = '22023';
    END IF;
    INSERT INTO bloom_web.family_invites (household_id,email,token_hash,expires_at)
    VALUES (family,email_address,sha256(convert_to(p_token,'UTF8')),now() + interval '7 days')
    RETURNING id INTO invite_id;
    RETURN invite_id;
END;
$$;

CREATE FUNCTION public.bloom_family_revoke_invite(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    DELETE FROM bloom_web.family_invites WHERE id = p_id AND household_id = family AND accepted_by IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'That pending invitation is unavailable' USING ERRCODE = '22023'; END IF;
END;
$$;

CREATE FUNCTION public.bloom_family_accept_invite(p_token text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    member_id uuid := auth.uid();
    invite bloom_web.family_invites;
    member_email text;
BEGIN
    IF member_id IS NULL OR p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'Invitation is unavailable for this account' USING ERRCODE = '42501';
    END IF;

    SELECT lower(btrim(u.email)) INTO member_email FROM auth.users u
    WHERE u.id = member_id AND u.email_confirmed_at IS NOT NULL;
    SELECT i.* INTO invite FROM bloom_web.family_invites i
    WHERE i.token_hash = sha256(convert_to(p_token,'UTF8'))
      AND i.email = member_email AND i.expires_at > now()
    FOR UPDATE;
    IF NOT FOUND OR (invite.accepted_by IS NOT NULL AND invite.accepted_by <> member_id) THEN
        RAISE EXCEPTION 'Invitation is unavailable for this account' USING ERRCODE = '42501';
    END IF;

    IF invite.accepted_by IS NULL THEN
        INSERT INTO bloom_web.members (user_id,household_id)
        VALUES (member_id,invite.household_id) ON CONFLICT (user_id) DO NOTHING;
        IF NOT EXISTS (SELECT 1 FROM bloom_web.members WHERE user_id = member_id AND household_id = invite.household_id) THEN
            RAISE EXCEPTION 'Invitation is unavailable for this account' USING ERRCODE = '42501';
        END IF;
        UPDATE bloom_web.family_invites SET accepted_by = member_id WHERE id = invite.id;
    ELSIF NOT EXISTS (SELECT 1 FROM bloom_web.members WHERE user_id = member_id AND household_id = invite.household_id) THEN
        -- Retry the same successful enrollment without reinstating a revoked member.
        RAISE EXCEPTION 'Invitation is unavailable for this account' USING ERRCODE = '42501';
    END IF;
    RETURN invite.household_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.bloom_family_admin(), public.bloom_family_save_profile(text,text),
    public.bloom_family_create_invite(text,text), public.bloom_family_revoke_invite(uuid),
    public.bloom_family_accept_invite(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_family_admin(), public.bloom_family_save_profile(text,text),
    public.bloom_family_create_invite(text,text), public.bloom_family_revoke_invite(uuid),
    public.bloom_family_accept_invite(text) TO authenticated;
