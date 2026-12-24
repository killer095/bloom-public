BEGIN;
INSERT INTO auth.users(id,email,email_confirmed_at)
VALUES ('00000000-0000-4000-8000-000000000801','routine-fixture@example.test',now()),
       ('00000000-0000-4000-8000-000000000802','routine-other@example.test',now());
INSERT INTO bloom_web.households(id,name,people)
VALUES ('00000000-0000-4000-8000-000000000803','Routine fixture','[{"id":"sam","name":"Sam"}]'),
       ('00000000-0000-4000-8000-000000000804','Other household','[]');
INSERT INTO bloom_web.members VALUES
    ('00000000-0000-4000-8000-000000000801','00000000-0000-4000-8000-000000000803'),
    ('00000000-0000-4000-8000-000000000802','00000000-0000-4000-8000-000000000804');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000801","role":"authenticated"}';
DO $$
DECLARE response jsonb;
    routine constant jsonb := '{"title":"Morning","tasks":[{"offset":0,"task":{"title":"Walk","note":"","person":"sam","time":"08:00","activity":"exercise","exercise":"walking","minutes":30}},
        {"offset":2,"task":{"title":"Garden","note":"","person":"everyone","time":null,"evidence":"photo","evidenceGps":true}}]}';
BEGIN
    response := public.bloom_web_sync(0,jsonb_build_array(jsonb_build_object(
        'id','00000000-0000-4000-8000-000000000805','kind','routine_template','value',routine,
        'mutation',gen_random_uuid(),'deleted',false,'base',0)));
    IF response->'results'->0->>'status' <> 'accepted' THEN RAISE EXCEPTION 'Routine did not sync'; END IF;
    BEGIN
        PERFORM public.bloom_web_sync(1,jsonb_build_array(jsonb_build_object(
            'id','00000000-0000-4000-8000-000000000806','kind','routine_template',
            'value',jsonb_set(routine,'{tasks,0,offset}','31'),'mutation',gen_random_uuid(),'deleted',false,'base',0)));
        RAISE EXCEPTION 'Invalid routine offset was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_web_sync(1,jsonb_build_array(jsonb_build_object(
            'id','00000000-0000-4000-8000-000000000807','kind','routine_template',
            'value',jsonb_set(routine,'{tasks,0,task,person}','"outsider"'),'mutation',gen_random_uuid(),'deleted',false,'base',0)));
        RAISE EXCEPTION 'Invalid routine assignee was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
END;
$$;
SET LOCAL request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000802","role":"authenticated"}';
DO $$
BEGIN
    IF public.bloom_web_sync(0,'[]'::jsonb)->'changes' <> '[]'::jsonb THEN RAISE EXCEPTION 'Routine household isolation failed'; END IF;
END;
$$;
ROLLBACK;
SELECT 'Routine template validation passed' AS result;
