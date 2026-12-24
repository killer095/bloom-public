BEGIN;
INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
 ('e8400000-0000-4000-8000-000000000001','refs-owner@example.test',now()),
 ('e8400000-0000-4000-8000-000000000002','refs-member@example.test',now()),
 ('e8400000-0000-4000-8000-000000000003','refs-outsider@example.test',now());
INSERT INTO bloom_web.households(id,name,people) VALUES
 ('e8400000-0000-4000-8000-000000000004','References fixture','[{"id":"alex","name":"Alex"}]'),
 ('e8400000-0000-4000-8000-000000000005','Other fixture','[{"id":"alex","name":"Alex"}]');
INSERT INTO bloom_web.members(user_id,household_id) VALUES
 ('e8400000-0000-4000-8000-000000000001','e8400000-0000-4000-8000-000000000004'),
 ('e8400000-0000-4000-8000-000000000002','e8400000-0000-4000-8000-000000000004'),
 ('e8400000-0000-4000-8000-000000000003','e8400000-0000-4000-8000-000000000005');
INSERT INTO bloom_web.family_owners(household_id,owner_id) VALUES
 ('e8400000-0000-4000-8000-000000000004','e8400000-0000-4000-8000-000000000001'),
 ('e8400000-0000-4000-8000-000000000005','e8400000-0000-4000-8000-000000000003');
INSERT INTO bloom_web.family_drive(household_id,folder_id) VALUES ('e8400000-0000-4000-8000-000000000004','fixture-root');

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims"='{"sub":"e8400000-0000-4000-8000-000000000002","role":"authenticated"}';
DO $$
DECLARE task text := 'e8400000-0000-4000-8000-000000000006';
    media uuid := 'e8400000-0000-4000-8000-000000000007';
    entry jsonb := '{"title":"Fix the tap","note":"","person":"alex","date":"2026-12-19","time":null,
      "repeat":"once","checked":false,"offline":false}';
    response jsonb;
    sync jsonb;
BEGIN
    sync := jsonb_build_object('id',task,'kind','task','base',0,'mutation',gen_random_uuid(),'deleted',false);
    response := public.bloom_web_sync_scoped(0,jsonb_build_array(sync || jsonb_build_object('value',entry ||
        '{"refs":[{"type":"link","url":"https://example.test/how-to","label":"How-to video"}]}')),null);
    IF response#>>'{results,0,status}' IS DISTINCT FROM 'accepted'
        OR response#>>'{results,0,row,value,refs,0,url}' IS DISTINCT FROM 'https://example.test/how-to' THEN
        RAISE EXCEPTION 'Task with a reference link was not stored: %', response; END IF;
    BEGIN
        PERFORM public.bloom_web_sync_scoped(0,jsonb_build_array(sync || jsonb_build_object('id','e8400000-0000-4000-8000-000000000009','mutation',gen_random_uuid(),
            'value',entry || '{"refs":[{"type":"link","url":"javascript:alert(1)"}]}')),null);
        RAISE EXCEPTION 'A non-https reference link was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    BEGIN
        PERFORM public.bloom_web_sync_scoped(0,jsonb_build_array(jsonb_build_object('id','e8400000-0000-4000-8000-000000000008',
            'kind','grocery','base',0,'mutation',gen_random_uuid(),'deleted',false,'value',
            '{"title":"Milk","note":"","person":"anyone","date":null,"time":null,"repeat":"once","checked":false,"offline":false,
              "refs":[{"type":"link","url":"https://example.test"}]}'::jsonb)),null);
        RAISE EXCEPTION 'A grocery item accepted references';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
    IF public.bloom_reference_request(task,media,'upload')->>'folderId' IS DISTINCT FROM 'fixture-root' THEN
        RAISE EXCEPTION 'Reference upload scope failed'; END IF;
    BEGIN
        PERFORM public.bloom_reference_request(task,media,'preview');
        RAISE EXCEPTION 'Preview worked before the media existed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN
        PERFORM public.bloom_reference_save('e8400000-0000-4000-8000-000000000004','e8400000-0000-4000-8000-000000000002',
            task,media,'image/jpeg',10,'fixture-root','drive-file');
        RAISE EXCEPTION 'Authenticated caller could record Drive media';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$$;
RESET ROLE;
DO $$
DECLARE saved jsonb;
BEGIN
    saved := public.bloom_reference_save('e8400000-0000-4000-8000-000000000004','e8400000-0000-4000-8000-000000000002',
        'e8400000-0000-4000-8000-000000000006','e8400000-0000-4000-8000-000000000007','image/jpeg',10,'fixture-root','drive-file');
    IF saved->>'mediaType' IS DISTINCT FROM 'image/jpeg' THEN RAISE EXCEPTION 'Reference media was not saved'; END IF;
    IF public.bloom_reference_save('e8400000-0000-4000-8000-000000000004','e8400000-0000-4000-8000-000000000002',
        'e8400000-0000-4000-8000-000000000006','e8400000-0000-4000-8000-000000000007','image/jpeg',10,'fixture-root','drive-file') IS DISTINCT FROM saved THEN
        RAISE EXCEPTION 'Reference retry was not idempotent'; END IF;
    -- Authenticated callers cannot read bloom_web directly; hand the stored row to the next block.
    PERFORM set_config('bloom_test.row_value', value::text, true), set_config('bloom_test.row_rev', rev::text, true)
        FROM bloom_web.records WHERE id = 'e8400000-0000-4000-8000-000000000006';
END;
$$;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims"='{"sub":"e8400000-0000-4000-8000-000000000001","role":"authenticated"}';
DO $$
DECLARE task text := 'e8400000-0000-4000-8000-000000000006';
    media uuid := 'e8400000-0000-4000-8000-000000000007';
    row_value jsonb;
    response jsonb;
BEGIN
    BEGIN
        PERFORM public.bloom_reference_request(task,media,'preview');
        RAISE EXCEPTION 'Media not listed on the item could be previewed';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    row_value := current_setting('bloom_test.row_value')::jsonb;
    response := public.bloom_web_sync_scoped(0,jsonb_build_array(jsonb_build_object('id',task,'kind','task',
        'base',current_setting('bloom_test.row_rev')::bigint,'mutation',gen_random_uuid(),'deleted',false,
        'value',row_value || jsonb_build_object('refs',row_value->'refs' || jsonb_build_array(
            jsonb_build_object('type','photo','id',media::text,'name','Tap photo'))))),null);
    IF response#>>'{results,0,status}' IS DISTINCT FROM 'accepted' THEN
        RAISE EXCEPTION 'Photo reference was not accepted: %', response; END IF;
    IF public.bloom_reference_request(task,media,'preview')->>'driveId' IS DISTINCT FROM 'drive-file' THEN
        RAISE EXCEPTION 'Family owner cannot preview the listed photo'; END IF;
END;
$$;
SET LOCAL "request.jwt.claims"='{"sub":"e8400000-0000-4000-8000-000000000003","role":"authenticated"}';
DO $$
BEGIN
    BEGIN
        PERFORM public.bloom_reference_request('e8400000-0000-4000-8000-000000000006','e8400000-0000-4000-8000-000000000007','preview');
        RAISE EXCEPTION 'Other family could preview a reference';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END;
$$;
ROLLBACK;
SELECT 'Item reference links, private media scope, idempotent save and family isolation passed' AS result;
