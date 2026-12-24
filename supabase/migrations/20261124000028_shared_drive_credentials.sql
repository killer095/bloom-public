ALTER TABLE bloom_web.family_drive ADD COLUMN credential text
    CHECK (length(credential) BETWEEN 40 AND 6000);

CREATE OR REPLACE FUNCTION public.bloom_family_drive()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    RETURN jsonb_build_object('folderId', (SELECT folder_id FROM bloom_web.family_drive WHERE household_id=family),
        'managed', EXISTS (SELECT 1 FROM bloom_web.family_drive WHERE household_id=family AND credential IS NOT NULL),
        'canConnect', bloom_web.is_primary_family_admin(family, auth.uid()));
END;
$$;

CREATE FUNCTION public.bloom_drive_request(p_record text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    IF p_record IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM bloom_web.records WHERE household_id=family AND id=p_record AND kind='spend'
        AND NOT deleted AND coalesce(value->>'direction', 'expense')='expense'
    ) THEN
        RAISE EXCEPTION 'Expense unavailable' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object('family', family, 'user', auth.uid(),
        'folderId', (SELECT folder_id FROM bloom_web.family_drive WHERE household_id=family),
        'managed', EXISTS (SELECT 1 FROM bloom_web.family_drive WHERE household_id=family AND credential IS NOT NULL),
        'canConnect', bloom_web.is_primary_family_admin(family, auth.uid()));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.bloom_drive_request(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_drive_request(text) TO authenticated;

CREATE FUNCTION public.bloom_drive_get_secret(p_family uuid, p_folder text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT credential FROM bloom_web.family_drive WHERE household_id=p_family AND folder_id=p_folder;
$$;

CREATE FUNCTION public.bloom_drive_save_secret(p_family uuid, p_user uuid, p_previous text, p_folder text, p_credential text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_folder text;
BEGIN
    PERFORM 1 FROM bloom_web.households WHERE id=p_family FOR UPDATE;
    IF NOT EXISTS (SELECT 1 FROM bloom_web.members WHERE household_id=p_family AND user_id=p_user)
        OR NOT bloom_web.is_primary_family_admin(p_family, p_user) THEN
        RAISE EXCEPTION 'Family owner required' USING ERRCODE = '42501';
    END IF;
    SELECT folder_id INTO current_folder FROM bloom_web.family_drive WHERE household_id=p_family;
    IF current_folder IS DISTINCT FROM p_previous OR (current_folder IS NOT NULL AND current_folder <> p_folder) THEN
        RAISE EXCEPTION 'The Drive connection changed. Open Drive again.' USING ERRCODE = '40001';
    END IF;
    IF p_credential IS NULL THEN RAISE EXCEPTION 'Missing Drive credential' USING ERRCODE = '22023'; END IF;
    INSERT INTO bloom_web.family_drive(household_id, folder_id, credential) VALUES(p_family,p_folder,p_credential)
    ON CONFLICT(household_id) DO UPDATE SET credential=excluded.credential;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.bloom_drive_get_secret(uuid,text), public.bloom_drive_save_secret(uuid,uuid,text,text,text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_drive_get_secret(uuid,text), public.bloom_drive_save_secret(uuid,uuid,text,text,text)
    TO service_role;
