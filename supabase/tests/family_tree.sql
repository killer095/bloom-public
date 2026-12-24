BEGIN;
INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
 ('83100000-0000-4000-8000-000000000001','tree-owner@example.test',now()),
 ('83100000-0000-4000-8000-000000000002','tree-member@example.test',now()),
 ('83100000-0000-4000-8000-000000000003','tree-outsider@example.test',now());
INSERT INTO bloom_web.households(id,name,people) VALUES
 ('83100000-0000-4000-8000-000000000004','Synthetic Tree','[{"id":"grandma","name":"Grandma"},{"id":"mother","name":"Mother"},{"id":"child","name":"Child"},{"id":"father","name":"Father"}]'),
 ('83100000-0000-4000-8000-000000000005','Outside Tree','[{"id":"outsider","name":"Outside"}]');
INSERT INTO bloom_web.members(user_id,household_id) VALUES
 ('83100000-0000-4000-8000-000000000001','83100000-0000-4000-8000-000000000004'),
 ('83100000-0000-4000-8000-000000000002','83100000-0000-4000-8000-000000000004'),
 ('83100000-0000-4000-8000-000000000003','83100000-0000-4000-8000-000000000005');
INSERT INTO bloom_web.family_owners(household_id,owner_id)
VALUES ('83100000-0000-4000-8000-000000000004','83100000-0000-4000-8000-000000000001'),
       ('83100000-0000-4000-8000-000000000005','83100000-0000-4000-8000-000000000003');

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims"='{"sub":"83100000-0000-4000-8000-000000000001","role":"authenticated"}';
DO $$
DECLARE saved jsonb;
BEGIN
    PERFORM public.bloom_family_save_relationship('grandma','mother','parent');
    PERFORM public.bloom_family_save_relationship('child','mother','child');
    PERFORM public.bloom_family_save_relationship('father','child','father');
    PERFORM public.bloom_family_save_relationship('father','mother','partner');
    saved := public.bloom_family_save_relationship('mother','child','mother');
    IF jsonb_array_length(saved->'relationships') <> 4 OR saved->>'relationshipsVersion' <> '5'
        OR NOT saved->'relationships' @> '[{"from":"mother","to":"child","type":"mother"}]' THEN
        RAISE EXCEPTION 'The link was not normalized or updated';
    END IF;
    BEGIN
        PERFORM public.bloom_family_save_relationship('child','grandma','parent');
        RAISE EXCEPTION 'A cycle was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_family_save_relationship('child','outsider','sibling');
        RAISE EXCEPTION 'A foreign profile was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    saved := public.bloom_family_save_relationship('mother','father','wife');
    IF NOT saved->'relationships' @> '[{"from":"mother","to":"father","type":"wife"}]'
        OR jsonb_array_length(saved->'relationships') <> 4 THEN
        RAISE EXCEPTION 'A directional wife link did not replace the existing partner link';
    END IF;
    saved := public.bloom_family_save_relationship('father','mother','husband');
    IF NOT saved->'relationships' @> '[{"from":"father","to":"mother","type":"husband"}]'
        OR jsonb_array_length(saved->'relationships') <> 4 THEN
        RAISE EXCEPTION 'Editing a spouse link duplicated it or lost its direction';
    END IF;
    saved := public.bloom_family_save_relationship('mother','father',NULL);
    IF jsonb_array_length(saved->'relationships') <> 3 OR saved->>'relationshipsVersion' <> '8' THEN
        RAISE EXCEPTION 'The symmetric relationship was not removed';
    END IF;
END;
$$;

SET LOCAL "request.jwt.claims"='{"sub":"83100000-0000-4000-8000-000000000002","role":"authenticated"}';
DO $$
BEGIN
    IF jsonb_array_length(public.bloom_web_sync(0,'[]')->'household'->'relationships') <> 3 THEN
        RAISE EXCEPTION 'An approved member cannot see this household tree';
    END IF;
    BEGIN
        PERFORM public.bloom_family_save_relationship('mother','child',NULL);
        RAISE EXCEPTION 'A regular member edited the tree';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END;
$$;

SET LOCAL "request.jwt.claims"='{"sub":"83100000-0000-4000-8000-000000000003","role":"authenticated"}';
DO $$
BEGIN
    IF public.bloom_web_access()->'relationships' <> '[]' THEN
        RAISE EXCEPTION 'The tree was exposed to a different household';
    END IF;
    BEGIN
        PERFORM public.bloom_family_save_relationship('mother','child',NULL);
        RAISE EXCEPTION 'An outside owner edited the tree';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
END;
$$;

SELECT 'Family tree updates, cycle detection, owner authorization, and household isolation passed' AS result;
ROLLBACK;
