BEGIN;
INSERT INTO auth.users (id,email,email_confirmed_at) VALUES
    ('00000000-0000-4000-8000-000000000801','care-owner@example.test',now()),
    ('00000000-0000-4000-8000-000000000802','care-mother@example.test',now()),
    ('00000000-0000-4000-8000-000000000803','care-helper@example.test',now()),
    ('00000000-0000-4000-8000-000000000804','care-member@example.test',now()),
    ('00000000-0000-4000-8000-000000000805','care-other@example.test',now());
INSERT INTO bloom_web.households (id,name,people) VALUES
    ('00000000-0000-4000-8000-000000000810','Care fixture','[{"id":"baby","name":"Baby"}]'),
    ('00000000-0000-4000-8000-000000000811','Another care fixture','[{"id":"baby","name":"Other baby"}]');
INSERT INTO bloom_web.members (user_id,household_id)
    SELECT id,'00000000-0000-4000-8000-000000000810' FROM auth.users
    WHERE email IN ('care-owner@example.test','care-mother@example.test','care-helper@example.test','care-member@example.test');
INSERT INTO bloom_web.members (user_id,household_id) VALUES
    ('00000000-0000-4000-8000-000000000805','00000000-0000-4000-8000-000000000811');
INSERT INTO bloom_web.family_owners (household_id,owner_id) VALUES
    ('00000000-0000-4000-8000-000000000810','00000000-0000-4000-8000-000000000801');



INSERT INTO bloom_web.records(household_id,id,kind,value,rev,mutation) VALUES
 ('00000000-0000-4000-8000-000000000810','bag','task','{"title":"Pack bag","date":null,"person":"everyone","repeat":"once"}',1,gen_random_uuid());

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000801","role":"authenticated"}';
SELECT public.bloom_care_journal_grant('baby','00000000-0000-4000-8000-000000000802',true);
SELECT public.bloom_care_journal_grant('baby','00000000-0000-4000-8000-000000000803',true);
SELECT public.bloom_guide_editor('baby','00000000-0000-4000-8000-000000000802',true);

SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000802","role":"authenticated"}';
DO $$
DECLARE
    draft jsonb := '{"action":"save","id":"00000000-0000-4000-8000-000000000821","profile":"baby","title":"Baby bag","steps":["Diapers","Wipes"],"category":"feeding","base":0}';
    page jsonb;
BEGIN
    page := public.bloom_guide_sync(jsonb_build_array(draft),0,'{}');
    IF page #>> '{guides,0,title}' IS DISTINCT FROM 'Baby bag' THEN RAISE EXCEPTION 'Editor could not save a guide'; END IF;
    BEGIN
        PERFORM public.bloom_guide_sync(jsonb_build_array(draft || '{"profile":"","id":"00000000-0000-4000-8000-000000000822"}'),0,'{}');
        RAISE EXCEPTION 'Child editor changed a household guide';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000803","role":"authenticated"}';
DO $$
DECLARE page jsonb := public.bloom_guide_sync('[]',0,'{}');
BEGIN
    IF page #>> '{guides,0,title}' IS DISTINCT FROM 'Baby bag' THEN RAISE EXCEPTION 'Caregiver could not use the guide'; END IF;
    BEGIN
        PERFORM public.bloom_guide_sync(jsonb_build_array(page #> '{guides,0}' || '{"action":"save","title":"Replaced"}'),0,'{}');
        RAISE EXCEPTION 'Reader changed instructions';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000804","role":"authenticated"}';
DO $$ BEGIN
    IF public.bloom_guide_sync('[]',0,'{}')->'guides' IS DISTINCT FROM '[]'::jsonb THEN
        RAISE EXCEPTION 'Unselected family member received a child guide';
    END IF;
END $$;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000801","role":"authenticated"}';
DO $$
DECLARE draft jsonb := '{"action":"save","id":"00000000-0000-4000-8000-000000000822","profile":"","title":"Pack","steps":["Check bag","Keys"],"base":0}';
    link jsonb := '{"action":"link","id":"00000000-0000-4000-8000-000000000822","profile":"","item":"bag","required":true}';
    first_step jsonb := '{"action":"mark","id":"00000000-0000-4000-8000-000000000822","profile":"","instance":"done:bag:undated","version":1,"step":0,"status":"done","mutation":"00000000-0000-4000-8000-000000000881"}';
    page jsonb;
BEGIN
    page := public.bloom_guide_sync(jsonb_build_array(draft,link,first_step),0,'{}');
    IF page #>> '{runs,0,marks,0,status}' IS DISTINCT FROM 'done' THEN RAISE EXCEPTION 'First check missing'; END IF;
    PERFORM public.bloom_guide_sync(jsonb_build_array(draft || '{"base":1,"steps":["Updated"]}'),0,'{}');
END $$;
RESET ROLE;
DO $$ BEGIN
    BEGIN
        INSERT INTO bloom_web.records(household_id,id,kind,value,rev,mutation) VALUES
        ('00000000-0000-4000-8000-000000000810','done:bag:undated','completion','{"item":"bag","done":true}',2,gen_random_uuid());
        RAISE EXCEPTION 'Premature completion allowed';
    EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000804","role":"authenticated"}';
DO $$ DECLARE page jsonb;
BEGIN
    page := public.bloom_guide_sync('[{"action":"mark","id":"00000000-0000-4000-8000-000000000822","profile":"","instance":"done:bag:undated","version":1,"step":1,"status":"skip","reason":"Already packed","mutation":"00000000-0000-4000-8000-000000000882"}]',0,'{}');
    IF page #>> '{runs,0,marks,1,reason}' IS DISTINCT FROM 'Already packed' OR page #>> '{runs,0,steps,0}' IS DISTINCT FROM 'Check bag'
        OR page #>> '{guides,0,steps,0}' IS DISTINCT FROM 'Updated' OR page #>> '{runs,0,marks,0,status}' IS DISTINCT FROM 'done'
    THEN RAISE EXCEPTION 'Handoff did not preserve the original steps'; END IF;
END $$;
RESET ROLE;
INSERT INTO bloom_web.records(household_id,id,kind,value,rev,mutation) VALUES
    ('00000000-0000-4000-8000-000000000810','done:bag:undated','completion','{"item":"bag","done":true}',2,gen_random_uuid());
ROLLBACK;
SELECT 'Guide roles, privacy, handoff, versions and completion checks passed';
