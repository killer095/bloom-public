BEGIN;
INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
 ('e8300000-0000-4000-8000-000000000001','evidence-owner@example.test',now()),
 ('e8300000-0000-4000-8000-000000000002','evidence-member@example.test',now()),
 ('e8300000-0000-4000-8000-000000000003','evidence-outsider@example.test',now());
INSERT INTO bloom_web.households(id,name,people) VALUES
 ('e8300000-0000-4000-8000-000000000004','Evidence fixture','[{"id":"alex","name":"Alex"}]'),
 ('e8300000-0000-4000-8000-000000000005','Other fixture','[{"id":"alex","name":"Alex"}]');
INSERT INTO bloom_web.members(user_id,household_id) VALUES
 ('e8300000-0000-4000-8000-000000000001','e8300000-0000-4000-8000-000000000004'),
 ('e8300000-0000-4000-8000-000000000002','e8300000-0000-4000-8000-000000000004'),
 ('e8300000-0000-4000-8000-000000000003','e8300000-0000-4000-8000-000000000005');
INSERT INTO bloom_web.family_owners(household_id,owner_id) VALUES
 ('e8300000-0000-4000-8000-000000000004','e8300000-0000-4000-8000-000000000001'),
 ('e8300000-0000-4000-8000-000000000005','e8300000-0000-4000-8000-000000000003');

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims"='{"sub":"e8300000-0000-4000-8000-000000000002","role":"authenticated"}';
DO $$
DECLARE task text := 'e8300000-0000-4000-8000-000000000006';
    proof uuid := 'e8300000-0000-4000-8000-000000000007'; occurrence text := 'done:' || task || ':2026-12-18';
    entry jsonb := '{"title":"Synthetic check-in","note":"","person":"alex","date":"2026-12-18","time":null,
      "repeat":"once","checked":false,"offline":false,"evidence":"gps"}';
    completion jsonb := jsonb_build_object('id',occurrence,'kind','completion','value',jsonb_build_object('item',task,'date','2026-12-18','done',true),
        'base',0,'mutation',gen_random_uuid(),'deleted',false);
    response jsonb;
BEGIN
    response := public.bloom_web_sync_scoped(0,jsonb_build_array(jsonb_build_object('id',task,'kind','task','value',entry,
        'base',0,'mutation',gen_random_uuid(),'deleted',false)),null);
    IF response#>>'{results,0,status}' IS DISTINCT FROM 'accepted' THEN RAISE EXCEPTION 'Evidence task was not accepted'; END IF;
    BEGIN
        PERFORM public.bloom_web_sync_scoped(0,jsonb_build_array(completion),null);
        RAISE EXCEPTION 'A required proof task completed without proof';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
        PERFORM public.bloom_web_sync_scoped(0,jsonb_build_array(completion || jsonb_build_object('value',completion->'value' || jsonb_build_object('proofId',proof))),null);
        RAISE EXCEPTION 'A forged proof was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    IF public.bloom_evidence_request(task,proof,occurrence,'upload')->>'requirement' IS DISTINCT FROM 'gps' THEN
        RAISE EXCEPTION 'Evidence upload scope failed'; END IF;
    BEGIN
        PERFORM public.bloom_evidence_request(task,proof,'done:' || task || ':2026-12-19','upload');
        RAISE EXCEPTION 'One-time task accepted the wrong occurrence';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM public.bloom_evidence_save('e8300000-0000-4000-8000-000000000004','e8300000-0000-4000-8000-000000000002',
            task,proof,occurrence,now(),1,2,3,NULL,0,NULL,NULL);
        RAISE EXCEPTION 'Authenticated caller could manufacture evidence';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$$;
RESET ROLE;
DO $$
DECLARE task text := 'e8300000-0000-4000-8000-000000000006';
    proof uuid := 'e8300000-0000-4000-8000-000000000007'; occurrence text := 'done:' || task || ':2026-12-18';
    family uuid := 'e8300000-0000-4000-8000-000000000004'; member uuid := 'e8300000-0000-4000-8000-000000000002';
    captured timestamptz := now(); proof_data jsonb;
BEGIN
    BEGIN
        PERFORM public.bloom_evidence_save(family,member,task,proof,occurrence,captured,NULL,NULL,NULL,NULL,0,NULL,NULL);
        RAISE EXCEPTION 'Required GPS missing but evidence accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    proof_data := public.bloom_evidence_save(family,member,task,proof,occurrence,captured,17.4,78.5,15,NULL,0,NULL,NULL);
    IF proof_data->>'id' IS DISTINCT FROM proof::text OR proof_data->>'latitude' IS DISTINCT FROM '17.4' THEN
        RAISE EXCEPTION 'GPS-only evidence was not saved correctly'; END IF;
    IF public.bloom_evidence_save(family,member,task,proof,occurrence,captured,17.4,78.5,15,NULL,0,NULL,NULL) IS DISTINCT FROM proof_data THEN
        RAISE EXCEPTION 'Evidence retry was not idempotent'; END IF;
END;
$$;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims"='{"sub":"e8300000-0000-4000-8000-000000000002","role":"authenticated"}';
DO $$
DECLARE task text := 'e8300000-0000-4000-8000-000000000006';
    proof uuid := 'e8300000-0000-4000-8000-000000000007'; occurrence text := 'done:' || task || ':2026-12-18';
    response jsonb;
BEGIN
    response := public.bloom_web_sync_scoped(0,jsonb_build_array(jsonb_build_object('id',occurrence,'kind','completion',
        'value',jsonb_build_object('item',task,'date','2026-12-18','done',true,'proofId',proof),'base',0,'mutation',gen_random_uuid(),'deleted',false)),null);
    IF response#>>'{results,0,status}' IS DISTINCT FROM 'accepted' THEN RAISE EXCEPTION 'Verified proof did not permit completion'; END IF;
    IF jsonb_array_length(public.bloom_task_evidence(task)) <> 1 THEN RAISE EXCEPTION 'Submitter cannot see proof'; END IF;
END;
$$;
SET LOCAL "request.jwt.claims"='{"sub":"e8300000-0000-4000-8000-000000000001","role":"authenticated"}';
DO $$
BEGIN
    IF jsonb_array_length(public.bloom_task_evidence('e8300000-0000-4000-8000-000000000006')) <> 1 THEN
        RAISE EXCEPTION 'Family owner cannot review proof'; END IF;
END;
$$;
SET LOCAL "request.jwt.claims"='{"sub":"e8300000-0000-4000-8000-000000000003","role":"authenticated"}';
DO $$
BEGIN
    BEGIN
        PERFORM public.bloom_task_evidence('e8300000-0000-4000-8000-000000000006');
        RAISE EXCEPTION 'Other family could view evidence';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM public.bloom_evidence_request('e8300000-0000-4000-8000-000000000006','e8300000-0000-4000-8000-000000000007',NULL,'preview');
        RAISE EXCEPTION 'Other family could preview evidence';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$$;
ROLLBACK;
SELECT 'Task evidence scope, GPS proof, idempotent retry and completion enforcement passed' AS result;
