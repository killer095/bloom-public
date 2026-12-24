ALTER FUNCTION bloom_web.valid_meal_record(text, text, jsonb, jsonb) RENAME TO valid_meal_record_before_weekly_menus;

CREATE FUNCTION bloom_web.valid_meal_record(p_id text, p_kind text, p_value jsonb, p_people jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
    entry jsonb;
    recipe_ids text[] := '{}';
    profile_id text := p_value->>'person';
BEGIN
    IF p_kind = 'meal_template' AND p_value ? 'weekEntries' THEN
        IF NOT bloom_web.valid_money_id(p_id) OR NOT bloom_web.valid_meal_text(p_value->'title', 100, true)
            OR p_value - ARRAY['title','weekEntries'] <> '{}'::jsonb
            OR jsonb_typeof(p_value->'weekEntries') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
        IF jsonb_array_length(p_value->'weekEntries') NOT BETWEEN 1 AND 36 THEN RETURN false; END IF;
        FOR entry IN SELECT value FROM jsonb_array_elements(p_value->'weekEntries') LOOP
            IF jsonb_typeof(entry) IS DISTINCT FROM 'object'
                OR entry - ARRAY['day','recipe'] <> '{}'::jsonb
                OR jsonb_typeof(entry->'day') IS DISTINCT FROM 'number'
                OR NOT coalesce(entry->>'day' ~ '^[0-6]$', false)
                OR jsonb_typeof(entry->'recipe') IS DISTINCT FROM 'string'
                OR NOT coalesce(bloom_web.valid_money_id(entry->>'recipe'), false)
                OR entry->>'recipe' = ANY(recipe_ids) THEN RETURN false; END IF;
            recipe_ids := array_append(recipe_ids, entry->>'recipe');
        END LOOP;
        RETURN true;
    END IF;
    IF p_kind = 'meal_template' AND p_value ? 'weekRecipe' THEN
        RETURN p_value->'weekRecipe' = 'true'::jsonb
            AND bloom_web.valid_meal_record_before_weekly_menus(p_id, p_kind, p_value - 'weekRecipe', p_people);
    END IF;
    IF p_kind = 'meal_plan' AND p_value ? 'replacesHousehold' THEN
        RETURN p_value->'replacesHousehold' = 'true'::jsonb
            AND p_value->>'person' <> 'everyone'
            AND bloom_web.valid_meal_record_before_weekly_menus(p_id, p_kind, p_value - 'replacesHousehold', p_people);
    END IF;
    IF p_kind = 'meal_log' AND (p_value ? 'person' OR p_value ? 'portions') THEN
        IF p_value ? 'person' AND (jsonb_typeof(p_value->'person') IS DISTINCT FROM 'string'
            OR profile_id = 'everyone' OR NOT coalesce(bloom_web.has_person(p_people, profile_id), false)
            OR p_value->>'prep' IS DISTINCT FROM 'pending') THEN RETURN false; END IF;
        IF p_value ? 'portions' AND (jsonb_typeof(p_value->'portions') IS DISTINCT FROM 'number'
            OR NOT coalesce(p_value->>'portions' ~ '^([1-9]|[1-4][0-9]|50)$', false)
            OR p_value->>'meal' IS DISTINCT FROM 'done') THEN RETURN false; END IF;
        IF p_value ? 'person' THEN
            IF p_id IS DISTINCT FROM 'meal-log-' || (p_value->>'plan') || '-' || (p_value->>'date') || '-' || profile_id THEN RETURN false; END IF;
            p_id := 'meal-log-' || (p_value->>'plan') || '-' || (p_value->>'date');
        END IF;
        RETURN bloom_web.valid_meal_record_before_weekly_menus(p_id, p_kind, p_value - ARRAY['person','portions'], p_people);
    END IF;
    RETURN bloom_web.valid_meal_record_before_weekly_menus(p_id, p_kind, p_value, p_people);
END;
$$;

REVOKE EXECUTE ON FUNCTION bloom_web.valid_meal_record(text,text,jsonb,jsonb) FROM PUBLIC, anon, authenticated;
