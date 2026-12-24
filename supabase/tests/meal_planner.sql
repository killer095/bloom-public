-- Run against Bloom Dev or a local database. No fixture survives this transaction.
BEGIN;

INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
    ('00000000-0000-4000-8000-000000000701', 'meal-fixture@example.test', now()),
    ('00000000-0000-4000-8000-000000000702', 'meal-other@example.test', now());
INSERT INTO bloom_web.households (id, name, people) VALUES
    ('00000000-0000-4000-8000-000000000703', 'Meal fixture', '[{"id":"fixture","name":"Fixture"}]'),
    ('00000000-0000-4000-8000-000000000704', 'Other fixture', '[]');
INSERT INTO bloom_web.members VALUES
    ('00000000-0000-4000-8000-000000000701', '00000000-0000-4000-8000-000000000703'),
    ('00000000-0000-4000-8000-000000000702', '00000000-0000-4000-8000-000000000704');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000701","role":"authenticated"}';
DO $$
DECLARE
    plan_id constant text := '00000000-0000-4000-8000-000000000705';
    template_id constant text := '00000000-0000-4000-8000-000000000706';
    recipe constant jsonb := '{"title":"Chickpea stew","mealType":"dinner","mealTime":"18:30","prepTime":"17:30",
        "servings":4,"calories":320,"protein":null,"carbs":40,"fat":0,
        "ingredients":[{"title":"Rice","quantity":"1 cup"}],"note":""}';
    planned constant jsonb := recipe || '{"person":"fixture","date":"2026-11-23","repeat":"weekly"}';
    log constant jsonb := jsonb_build_object('plan',plan_id,'date','2026-11-30','prep','done','meal','skipped',
        'prepAt','2026-11-30T12:32:05.000Z','mealAt','2026-11-30T13:20:00.000Z');
    ops jsonb;
    response jsonb;
    invalid jsonb;
BEGIN
    SELECT jsonb_agg(jsonb_build_object('kind',input.kind,'id',input.id,'value',input.value,
        'deleted',false,'mutation',gen_random_uuid(),'base',0) ORDER BY input.position)
    INTO ops FROM (VALUES
        (1,'meal_plan',plan_id,planned),
        (2,'meal_template',template_id,recipe),
        (3,'meal_target','meal-target-fixture','{"person":"fixture","calories":1800,"protein":100,"carbs":null,"fat":null}'::jsonb),
        (4,'meal_log','meal-log-' || plan_id || '-2026-11-30',log),
        (5,'task','fixture-meal-task','{"title":"Fixture task","note":"","person":"fixture","date":null,
           "time":null,"repeat":"once","checked":false,"offline":false}'::jsonb),
        (6,'completion','done:fixture-meal-task:undated',
           '{"item":"fixture-meal-task","date":null,"done":true,"completedAt":"2026-11-30T12:32:05.000Z"}'::jsonb)
    ) AS input(position,kind,id,value);
    response := public.bloom_web_sync(0, ops);
    IF jsonb_array_length(response->'changes') <> 6 OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(response->'results') AS result
        WHERE result->>'status' <> 'accepted'
    ) THEN
        RAISE EXCEPTION 'Meal plan, template, target or check-off did not sync';
    END IF;

    response := public.bloom_web_sync(6, jsonb_build_array(jsonb_build_object(
        'kind','meal_log','id','meal-log-' || plan_id || '-2026-12-01',
        'value',log || '{"date":"2026-12-01"}','mutation',gen_random_uuid(),'deleted',false,'base',0)));
    IF response->'results'->0->>'status' <> 'conflict' THEN
        RAISE EXCEPTION 'Off-schedule meal check-off was accepted';
    END IF;

    FOREACH invalid IN ARRAY ARRAY[
        recipe || '{"offline":true}',
        recipe || '{"servings":51}',
        recipe || '{"prepTime":"19:00"}',
        recipe || '{"protein":99999}',
        recipe || '{"ingredients":[{"title":"Rice","quantity":""},{"title":"rice","quantity":""}]}'
    ] LOOP
        BEGIN
            PERFORM public.bloom_web_sync(6, jsonb_build_array(jsonb_build_object(
                'kind','meal_template','id','00000000-0000-4000-8000-000000000707',
                'value',invalid,'mutation',gen_random_uuid(),'deleted',false,'base',0)));
            RAISE EXCEPTION 'Malformed meal record was accepted';
        EXCEPTION WHEN invalid_parameter_value THEN NULL;
        END;
    END LOOP;

    BEGIN
        PERFORM public.bloom_web_sync(6, jsonb_build_array(jsonb_build_object(
            'kind','completion','id','done:fixture-meal-task:2026-11-30','mutation',gen_random_uuid(),
            'deleted',false,'base',0,'value','{"item":"fixture-meal-task","date":"2026-11-30","done":true,
              "completedAt":"2026-02-30T13:20:00.000Z"}'::jsonb)));
        RAISE EXCEPTION 'Malformed completion timestamp was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;

    response := public.bloom_web_sync(6, jsonb_build_array(
        jsonb_build_object('kind','meal_plan','id','00000000-0000-4000-8000-000000000708',
            'value',planned || '{"person":"everyone"}','mutation',gen_random_uuid(),'deleted',false,'base',0),
        jsonb_build_object('kind','meal_log','id','meal-log-00000000-0000-4000-8000-000000000708-2026-11-30-fixture',
            'value','{"plan":"00000000-0000-4000-8000-000000000708","date":"2026-11-30","person":"fixture",
                "prep":"pending","prepAt":null,"meal":"done","mealAt":"2026-11-30T13:20:00.000Z","portions":2}'::jsonb,
            'mutation',gen_random_uuid(),'deleted',false,'base',0),
        jsonb_build_object('kind','meal_template','id','00000000-0000-4000-8000-000000000709','value',recipe || '{"weekRecipe":true}',
            'mutation',gen_random_uuid(),'deleted',false,'base',0),
        jsonb_build_object('kind','meal_template','id','00000000-0000-4000-8000-000000000710',
            'value','{"title":"Weekly menu","weekEntries":[{"day":0,"recipe":"00000000-0000-4000-8000-000000000709"}]}'::jsonb,
            'mutation',gen_random_uuid(),'deleted',false,'base',0)));
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(response->'results') AS result WHERE result->>'status' <> 'accepted') THEN
        RAISE EXCEPTION 'Weekly menu and individual household meal consumption did not sync';
    END IF;
    BEGIN
        PERFORM public.bloom_web_sync(10, jsonb_build_array(jsonb_build_object(
            'kind','meal_template','id','00000000-0000-4000-8000-000000000711',
            'value','{"title":"Invalid weekly menu","weekEntries":[{"day":7,"recipe":"00000000-0000-4000-8000-000000000709"}]}'::jsonb,
            'mutation',gen_random_uuid(),'deleted',false,'base',0)));
        RAISE EXCEPTION 'Invalid weekly menu was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_web_sync(10, jsonb_build_array(jsonb_build_object(
            'kind','meal_log','id','meal-log-00000000-0000-4000-8000-000000000708-2026-11-30-fixture',
            'value','{"plan":"00000000-0000-4000-8000-000000000708","date":"2026-11-30","person":"fixture",
                "prep":"pending","prepAt":null,"meal":"done","mealAt":"2026-11-30T13:20:00.000Z","portions":51}'::jsonb,
            'mutation',gen_random_uuid(),'deleted',false,'base',8)));
        RAISE EXCEPTION 'Invalid meal portion was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
END;
$$;

SET LOCAL request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000702","role":"authenticated"}';
DO $$
BEGIN
    IF public.bloom_web_sync(0, '[]'::jsonb)->'changes' <> '[]'::jsonb THEN
        RAISE EXCEPTION 'A different household can read the meal fixture';
    END IF;
END;
$$;

ROLLBACK;
SELECT 'Meal plans, templates, targets, prep and timestamps passed' AS result;
