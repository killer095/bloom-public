-- Reference links, photos and short videos on tasks, reminders, meal plans and meal templates.
-- Links live in the record's `refs`; photo and video bytes live in the family's private Drive folder.

CREATE FUNCTION bloom_web.valid_item_refs(p_refs jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT jsonb_typeof(p_refs) = 'array' AND jsonb_array_length(p_refs) BETWEEN 1 AND 6
        AND NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements(p_refs) ref
            WHERE NOT coalesce(jsonb_typeof(ref) = 'object' AND CASE
                WHEN ref->>'type' = 'link' THEN ref - ARRAY['type','url','label'] = '{}'::jsonb
                    AND jsonb_typeof(ref->'url') = 'string' AND length(ref->>'url') <= 500
                    AND ref->>'url' ~ '^https://[^[:space:]<>"]+$'
                    AND (NOT ref ? 'label' OR (jsonb_typeof(ref->'label') = 'string' AND length(btrim(ref->>'label')) BETWEEN 1 AND 60))
                WHEN ref->>'type' IN ('photo','video') THEN ref - ARRAY['type','id','name'] = '{}'::jsonb
                    AND jsonb_typeof(ref->'id') = 'string'
                    AND ref->>'id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                    AND (NOT ref ? 'name' OR (jsonb_typeof(ref->'name') = 'string' AND length(ref->>'name') BETWEEN 1 AND 120))
                ELSE false END, false))
        AND (SELECT count(DISTINCT ref->>'id') = count(ref->>'id') FROM jsonb_array_elements(p_refs) ref);
$$;
REVOKE EXECUTE ON FUNCTION bloom_web.valid_item_refs(jsonb) FROM PUBLIC, anon, authenticated;

-- Validate `refs` once, hide it from the per-kind allowlists, then store it with the record.
DO $$
DECLARE fn text := pg_get_functiondef('bloom_web.sync_planner(bigint,jsonb,boolean,boolean)'::regprocedure);
    declared text := 'item_value jsonb;';
    validate text := 'IF item_deleted THEN';
    restore text := 'family.revision := family.revision + 1;';
BEGIN
    IF position(declared IN fn) = 0 OR position(validate IN fn) = 0 OR position(restore IN fn) = 0
        OR position('item_refs' IN fn) > 0 THEN
        RAISE EXCEPTION 'Item reference sync patch no longer matches';
    END IF;
    fn := replace(fn, declared, 'item_value jsonb; item_refs jsonb;');
    fn := replace(fn, validate, $new$item_refs := NULL; IF NOT item_deleted AND item_value ? 'refs' THEN IF item_kind NOT IN ('task','reminder','meal_plan','meal_template') OR NOT bloom_web.valid_item_refs(item_value->'refs') THEN RAISE EXCEPTION 'Invalid item references' USING ERRCODE = '22023'; END IF; item_refs := item_value->'refs'; item_value := item_value - 'refs'; END IF;
        IF item_deleted THEN$new$);
    fn := replace(fn, restore, $new$IF item_refs IS NOT NULL THEN item_value := item_value || jsonb_build_object('refs', item_refs); END IF;
        family.revision := family.revision + 1;$new$);
    EXECUTE fn;
END;
$$;

CREATE TABLE bloom_web.item_media (
    household_id uuid NOT NULL REFERENCES bloom_web.households(id) ON DELETE CASCADE,
    id uuid NOT NULL,
    record text NOT NULL,
    uploaded_by uuid NOT NULL,
    media_type text NOT NULL CHECK (media_type IN ('image/jpeg','image/png','image/webp','video/mp4','video/webm','video/quicktime')),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 12000000),
    drive_root text NOT NULL,
    drive_id text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    PRIMARY KEY (household_id, id)
);
CREATE INDEX bloom_item_media_record ON bloom_web.item_media(household_id, record);
ALTER TABLE bloom_web.item_media ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bloom_web.item_media FROM PUBLIC, anon, authenticated;

CREATE FUNCTION bloom_web.item_media_metadata(p_m bloom_web.item_media)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT jsonb_build_object('id', p_m.id, 'record', p_m.record, 'mediaType', p_m.media_type,
        'size', p_m.size_bytes, 'createdAt', p_m.created_at);
$$;

-- The Edge Function receives scoped Drive connection information only after item authorization.
CREATE FUNCTION public.bloom_reference_request(p_record text, p_id uuid, p_action text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid; item bloom_web.records; media bloom_web.item_media; admin boolean;
BEGIN
    SELECT m.household_id INTO family FROM bloom_web.members m JOIN auth.users u ON u.id = m.user_id WHERE m.user_id = auth.uid()
        AND u.email_confirmed_at IS NOT NULL AND coalesce(u.banned_until, '-infinity'::timestamptz) <= now();
    IF NOT FOUND OR p_id IS NULL OR p_action IS NULL OR p_action NOT IN ('upload','preview') THEN
        RAISE EXCEPTION 'Item reference unavailable' USING ERRCODE = '42501'; END IF;
    admin := bloom_web.has_family_admin_access(family, auth.uid());
    SELECT r.* INTO item FROM bloom_web.records r WHERE r.household_id = family AND r.id = p_record
        AND r.kind IN ('task','reminder','meal_plan','meal_template') AND NOT r.deleted;
    IF NOT FOUND OR (item.private_for IS NOT NULL AND item.private_for <> auth.uid() AND NOT admin) THEN
        RAISE EXCEPTION 'Item reference unavailable' USING ERRCODE = '42501'; END IF;
    SELECT m.* INTO media FROM bloom_web.item_media m WHERE m.household_id = family AND m.id = p_id;
    IF p_action = 'upload' THEN
        IF item.private_for IS NOT NULL AND item.private_for <> auth.uid() THEN
            RAISE EXCEPTION 'Item reference unavailable' USING ERRCODE = '42501'; END IF;
        IF media.id IS NOT NULL AND (media.record <> p_record OR media.uploaded_by <> auth.uid()) THEN
            RAISE EXCEPTION 'Item reference unavailable' USING ERRCODE = '42501'; END IF;
        IF media.id IS NULL AND (SELECT count(*) FROM bloom_web.item_media m WHERE m.household_id = family AND m.record = p_record) >= 12 THEN
            RAISE EXCEPTION 'Reference limit reached for this item' USING ERRCODE = '22023'; END IF;
    ELSIF media.id IS NULL OR media.record <> p_record
        OR NOT coalesce(item.value->'refs' @> jsonb_build_array(jsonb_build_object('id', p_id::text)), false) THEN
        RAISE EXCEPTION 'Item reference unavailable' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object('family', family, 'user', auth.uid(),
        'folderId', (SELECT folder_id FROM bloom_web.family_drive WHERE household_id = family),
        'managed', EXISTS (SELECT 1 FROM bloom_web.family_drive WHERE household_id = family AND credential IS NOT NULL),
        'canConnect', false,
        'existing', CASE WHEN media.id IS NULL THEN NULL ELSE bloom_web.item_media_metadata(media) END,
        'driveId', CASE WHEN p_action = 'preview' THEN media.drive_id ELSE NULL END,
        'driveRoot', CASE WHEN p_action = 'preview' THEN media.drive_root ELSE NULL END);
END;
$$;

-- The service-only save runs after a verified Drive upload and rechecks authorization.
CREATE FUNCTION public.bloom_reference_save(p_family uuid, p_user uuid, p_record text, p_id uuid,
    p_media_type text, p_size integer, p_drive_root text, p_drive_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE item bloom_web.records; media bloom_web.item_media;
BEGIN
    PERFORM 1 FROM bloom_web.households WHERE id = p_family FOR UPDATE;
    IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM bloom_web.members m JOIN auth.users u ON u.id = m.user_id
        WHERE m.household_id = p_family AND m.user_id = p_user
        AND u.email_confirmed_at IS NOT NULL AND coalesce(u.banned_until, '-infinity'::timestamptz) <= now()) THEN
        RAISE EXCEPTION 'Item reference unavailable' USING ERRCODE = '42501'; END IF;
    SELECT r.* INTO item FROM bloom_web.records r WHERE r.household_id = p_family AND r.id = p_record
        AND r.kind IN ('task','reminder','meal_plan','meal_template') AND NOT r.deleted;
    IF NOT FOUND OR (item.private_for IS NOT NULL AND item.private_for <> p_user) THEN
        RAISE EXCEPTION 'Item reference unavailable' USING ERRCODE = '42501'; END IF;
    IF p_drive_root IS DISTINCT FROM (SELECT folder_id FROM bloom_web.family_drive WHERE household_id = p_family) THEN
        RAISE EXCEPTION 'The family Drive connection changed. Try again.' USING ERRCODE = '40001'; END IF;
    INSERT INTO bloom_web.item_media(household_id, id, record, uploaded_by, media_type, size_bytes, drive_root, drive_id)
    VALUES (p_family, p_id, p_record, p_user, p_media_type, p_size, p_drive_root, p_drive_id)
    ON CONFLICT (household_id, id) DO NOTHING;
    SELECT m.* INTO media FROM bloom_web.item_media m WHERE m.household_id = p_family AND m.id = p_id;
    IF media.record <> p_record OR media.uploaded_by <> p_user OR media.media_type <> p_media_type OR media.size_bytes <> p_size THEN
        RAISE EXCEPTION 'This reference has already been uploaded' USING ERRCODE = '22023'; END IF;
    RETURN bloom_web.item_media_metadata(media);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.bloom_reference_request(text,uuid,text),
    public.bloom_reference_save(uuid,uuid,text,uuid,text,integer,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_reference_request(text,uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_reference_save(uuid,uuid,text,uuid,text,integer,text,text) TO service_role;
