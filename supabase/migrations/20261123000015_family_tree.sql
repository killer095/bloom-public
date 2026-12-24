ALTER TABLE bloom_web.households ADD COLUMN relationships jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(relationships) = 'array' AND jsonb_array_length(relationships) <= 200),
    ADD COLUMN relationships_version integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION bloom_web.public_household(p_row bloom_web.households)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT jsonb_build_object('id', p_row.id, 'name', p_row.name, 'zone', p_row.zone,
        'people', p_row.people, 'places', p_row.places, 'relationships', p_row.relationships,
        'relationshipsVersion', p_row.relationships_version);
$$;

CREATE FUNCTION public.bloom_family_save_relationship(p_from text, p_to text, p_type text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    family_id uuid := bloom_web.require_family_owner();
    family bloom_web.households;
    origin text := CASE WHEN p_type = 'child' THEN p_to ELSE p_from END;
    target text := CASE WHEN p_type = 'child' THEN p_from ELSE p_to END;
    relationship_type text := CASE WHEN p_type = 'child' THEN 'parent' ELSE p_type END;
BEGIN
    SELECT * INTO family FROM bloom_web.households WHERE id = family_id FOR UPDATE;
    IF p_from IS NULL OR p_to IS NULL OR p_from = p_to OR 'everyone' IN (p_from, p_to)
        OR NOT bloom_web.has_person(family.people, p_from) OR NOT bloom_web.has_person(family.people, p_to)
        OR (p_type IS NOT NULL AND p_type NOT IN ('parent', 'mother', 'father', 'child', 'partner', 'sibling', 'relative')) THEN
        RAISE EXCEPTION 'Choose two different profiles in this family and a valid relationship.' USING ERRCODE = '22023';
    END IF;

    SELECT coalesce(jsonb_agg(item ORDER BY position), '[]'::jsonb)
    INTO family.relationships FROM jsonb_array_elements(family.relationships) WITH ORDINALITY AS links(item, position)
    WHERE NOT (item->>'from' = p_from AND item->>'to' = p_to OR item->>'from' = p_to AND item->>'to' = p_from);

    IF relationship_type IN ('parent', 'mother', 'father') AND EXISTS (
        WITH RECURSIVE descendants(profile) AS (
            SELECT target
            UNION
            SELECT item->>'to' FROM descendants d
            JOIN jsonb_array_elements(family.relationships) AS links(item) ON item->>'from' = d.profile
            WHERE item->>'type' IN ('parent', 'mother', 'father')
        )
        SELECT FROM descendants WHERE profile = origin
    ) THEN
        RAISE EXCEPTION 'This parent link would create a loop in the family tree.' USING ERRCODE = '22023';
    END IF;

    IF relationship_type IS NOT NULL THEN
        IF jsonb_array_length(family.relationships) >= 200 THEN
            RAISE EXCEPTION 'This family tree already has 200 links.' USING ERRCODE = '22023';
        END IF;
        family.relationships := family.relationships ||
            jsonb_build_array(jsonb_build_object('from', origin, 'to', target, 'type', relationship_type));
    END IF;
    family.relationships_version := family.relationships_version + 1;
    UPDATE bloom_web.households SET relationships = family.relationships,
        relationships_version = family.relationships_version WHERE id = family_id;
    RETURN bloom_web.public_household(family);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.bloom_family_save_relationship(text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_family_save_relationship(text, text, text) TO authenticated;
