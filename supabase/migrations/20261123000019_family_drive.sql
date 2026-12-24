CREATE TABLE bloom_web.family_drive (
    household_id uuid PRIMARY KEY REFERENCES bloom_web.households(id) ON DELETE CASCADE,
    folder_id text NOT NULL UNIQUE CHECK (folder_id ~ '^[A-Za-z0-9_-]{8,150}$')
);
ALTER TABLE bloom_web.family_drive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bloom_web.family_drive FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.bloom_family_drive()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    RETURN jsonb_build_object('folderId', (SELECT folder_id FROM bloom_web.family_drive WHERE household_id=family),
        'canConnect', bloom_web.is_primary_family_admin(family, auth.uid()));
END;
$$;

CREATE FUNCTION public.bloom_family_set_drive(p_folder text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
        current_folder text;
BEGIN
    IF NOT bloom_web.is_primary_family_admin(family, auth.uid()) THEN
        RAISE EXCEPTION 'Only the family owner can change the Drive connection' USING ERRCODE = '42501';
    END IF;
    PERFORM 1 FROM bloom_web.households WHERE id=family FOR UPDATE;
    SELECT folder_id INTO current_folder FROM bloom_web.family_drive WHERE household_id=family;
    IF p_folder IS NULL THEN
        DELETE FROM bloom_web.family_drive WHERE household_id=family;
        RETURN NULL;
    END IF;
    IF current_folder IS NOT NULL THEN RETURN current_folder; END IF;
    IF p_folder !~ '^[A-Za-z0-9_-]{8,150}$' THEN
        RAISE EXCEPTION 'Invalid Drive folder' USING ERRCODE = '22023';
    END IF;
    INSERT INTO bloom_web.family_drive(household_id,folder_id) VALUES(family,p_folder);
    RETURN p_folder;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.bloom_family_drive(), public.bloom_family_set_drive(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_family_drive(), public.bloom_family_set_drive(text) TO authenticated;
