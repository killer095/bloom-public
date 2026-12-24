ALTER TABLE bloom_web.records DROP CONSTRAINT records_kind_check;
ALTER TABLE bloom_web.records ADD CONSTRAINT records_kind_check CHECK (kind IN ('reminder', 'task', 'grocery',
    'completion', 'money_tag', 'payment_method', 'money_category', 'subscription', 'spend',
    'meal_plan', 'meal_template', 'meal_target', 'meal_log', 'routine_template'));

CREATE FUNCTION bloom_web.valid_routine_template(p_id text, p_value jsonb, p_people jsonb, p_places jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE entry jsonb; task jsonb;
BEGIN
    IF NOT bloom_web.valid_money_id(p_id) OR jsonb_typeof(p_value->'title') IS DISTINCT FROM 'string'
        OR length(btrim(p_value->>'title')) NOT BETWEEN 1 AND 100
        OR p_value - ARRAY['title','tasks'] <> '{}'::jsonb
        OR jsonb_typeof(p_value->'tasks') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
    IF jsonb_array_length(p_value->'tasks') NOT BETWEEN 1 AND 8 THEN RETURN false; END IF;
    FOR entry IN SELECT value FROM jsonb_array_elements(p_value->'tasks') LOOP
        IF jsonb_typeof(entry) IS DISTINCT FROM 'object'
            OR entry - ARRAY['offset','task'] <> '{}'::jsonb
            OR jsonb_typeof(entry->'offset') IS DISTINCT FROM 'number'
            OR NOT coalesce(entry->>'offset' ~ '^([0-9]|[12][0-9]|30)$',false)
            OR jsonb_typeof(entry->'task') IS DISTINCT FROM 'object' THEN RETURN false; END IF;
        task := entry->'task';
        IF task - ARRAY['title','note','person','place','time','activity','exercise','minutes','phoneAlert','evidence','evidenceGps'] <> '{}'::jsonb
            OR jsonb_typeof(task->'title') IS DISTINCT FROM 'string' OR length(btrim(task->>'title')) NOT BETWEEN 1 AND 100
            OR jsonb_typeof(task->'note') IS DISTINCT FROM 'string' OR length(task->>'note') > 240
            OR jsonb_typeof(task->'person') IS DISTINCT FROM 'string' OR NOT coalesce(bloom_web.has_person(p_people, task->>'person'),false)
            OR NOT task ? 'time' OR (task->'time' <> 'null'::jsonb AND (jsonb_typeof(task->'time') IS DISTINCT FROM 'string'
                OR NOT coalesce(task->>'time' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$',false)))
            OR (task ? 'place' AND (jsonb_typeof(task->'place') IS DISTINCT FROM 'string' OR NOT coalesce(bloom_web.household_has_place(p_places,task->>'place'),false)))
            OR (task ? 'phoneAlert' AND task->'phoneAlert' <> 'false'::jsonb)
            OR (task ? 'evidence' AND NOT coalesce(task->>'evidence' IN ('photo','video','gps'),false))
            OR (task ? 'evidenceGps' AND (task->'evidenceGps' <> 'true'::jsonb OR NOT task ? 'evidence'))
            OR (task ?| ARRAY['activity','exercise','minutes'] AND (task->>'activity' IS DISTINCT FROM 'exercise'
                OR NOT coalesce(task->>'exercise' IN ('walking','yoga','cycling','strength','stretching','other'),false)
                OR jsonb_typeof(task->'minutes') IS DISTINCT FROM 'number'
                OR NOT coalesce(task->>'minutes' ~ '^([1-9]|[1-9][0-9]|[1-5][0-9]{2}|600)$',false)))
        THEN RETURN false; END IF;
    END LOOP;
    RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION bloom_web.valid_routine_template(text,jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated;

-- Extend the current sync implementation after the reminder and evidence migrations.
DO $$
DECLARE fn text := pg_get_functiondef('bloom_web.sync_planner(bigint,jsonb,boolean,boolean)'::regprocedure);
    -- Match the kind list by tokens, not bytes: production's copy of this function differs from
    -- Bloom Dev's in whitespace or line breaks, so an exact multi-line match fails there.
    kinds text := $re$(item_kind NOT IN \('reminder',\s+'task',\s+'grocery',\s+'completion',\s+'money_tag',\s+'payment_method',\s+'money_category',\s+'subscription',\s+'spend',\s+'meal_plan',\s+'meal_template',\s+'meal_target',\s+'meal_log')\)$re$;
    branch text := $old$ELSIF item_kind IN ('meal_plan', 'meal_template', 'meal_target', 'meal_log') THEN$old$;
BEGIN
    IF fn !~ kinds OR position(branch IN fn)=0 THEN RAISE EXCEPTION 'Routine sync patch no longer matches'; END IF;
    fn := regexp_replace(fn,kinds,'\1,''routine_template'')','g');
    fn := replace(fn,branch,$new$ELSIF item_kind = 'routine_template' THEN
            IF NOT coalesce(bloom_web.valid_routine_template(item_id,item_value,family.people,family.places),false) THEN
                RAISE EXCEPTION 'Invalid routine template' USING ERRCODE='22023';
            END IF;
        ELSIF item_kind IN ('meal_plan', 'meal_template', 'meal_target', 'meal_log') THEN$new$);
    EXECUTE fn;
END;
$$;
