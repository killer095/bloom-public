BEGIN;
INSERT INTO auth.users(id,email,email_confirmed_at)
VALUES ('84200000-0000-4000-8000-000000000042','reminder-details@example.test',now());
INSERT INTO bloom_web.households(id,name,zone,people)
VALUES ('84200000-0000-4000-8000-000000000043','Details test','Asia/Kolkata','[{"id":"sam","name":"Sam"}]');
INSERT INTO bloom_web.members(user_id,household_id)
VALUES ('84200000-0000-4000-8000-000000000042','84200000-0000-4000-8000-000000000043');
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"84200000-0000-4000-8000-000000000042","role":"authenticated"}';
DO $$
DECLARE
    item jsonb := jsonb_build_object('title','Fixture','note',repeat('a',650),'date','2026-12-20',
      'time','09:30','person','sam','repeat','once','checked',false,'offline',false);
    op jsonb := jsonb_build_object('kind','reminder','base',0,'deleted',false);
    reply jsonb;
BEGIN
    reply := public.bloom_web_sync_scoped(0,jsonb_build_array(op || jsonb_build_object('id','meal-details','mutation',gen_random_uuid(),
        'value',item || '{"reminderType":"meal"}'::jsonb)),false);
    IF reply #>> '{results,0,row,value,reminderType}' IS DISTINCT FROM 'meal'
        OR length(reply #>> '{results,0,row,value,note}') IS DISTINCT FROM 650 THEN RAISE EXCEPTION 'Meal or full note was lost'; END IF;
    reply := public.bloom_web_sync_scoped(0,jsonb_build_array(op || jsonb_build_object('id','appointment-details','mutation',gen_random_uuid(),
        'value',item || '{"reminderType":"appointment","appointment":{"with":"Clinic","attendees":["sam"],"venue":"Lobby"}}'::jsonb)),false);
    IF reply #>> '{results,0,row,value,appointment,attendees,0}' IS DISTINCT FROM 'sam' THEN RAISE EXCEPTION 'Appointment fields were lost'; END IF;
    BEGIN
        PERFORM public.bloom_web_sync_scoped(0,jsonb_build_array(op || jsonb_build_object('id','bad-appointment','mutation',gen_random_uuid(),
          'value',item || '{"reminderType":"appointment","appointment":{"attendees":["outside"]}}'::jsonb)),false);
        RAISE EXCEPTION 'Appointment accepted an unknown attendee';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
END;
$$;
RESET ROLE;
ROLLBACK;
SELECT 'Meal reminders, full notes, and scoped appointment attendees passed' AS result;
