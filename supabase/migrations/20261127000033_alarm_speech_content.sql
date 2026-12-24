CREATE FUNCTION public.bloom_web_set_alarm_settings(
    p_device uuid, p_delivery text, p_speech text, p_language text, p_screen text, p_tone boolean, p_lock_details boolean, p_speech_content text
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE settings jsonb;
BEGIN
    IF p_delivery IS NULL OR p_delivery NOT IN ('notification', 'full-screen')
        OR p_speech IS NULL OR p_speech NOT IN ('off', 'once', 'repeat')
        OR p_language IS NULL OR p_language NOT IN ('en', 'te')
        OR p_screen IS NULL OR p_screen NOT IN ('locked', 'unlocked', 'always')
        OR p_tone IS NULL OR p_lock_details IS NULL
        OR p_speech_content IS NULL OR p_speech_content NOT IN ('announcement','item') THEN
        RAISE EXCEPTION 'Choose valid alarm settings.' USING ERRCODE = '22023';
    END IF;
    settings := jsonb_build_object('delivery', p_delivery, 'speech', p_speech,
        'language', p_language, 'screen', p_screen, 'tone', p_tone, 'lockDetails', p_lock_details, 'speechContent', p_speech_content);
    UPDATE bloom_web.calendars AS c SET alarm_settings = settings
    WHERE c.id = p_device AND c.delivery = 'android' AND c.owner_id = auth.uid()
        AND EXISTS (SELECT 1 FROM bloom_web.members AS m WHERE m.user_id = c.owner_id AND m.household_id = c.household_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'This Android device is unavailable.' USING ERRCODE = '42501'; END IF;
    RETURN settings;
END;
$$;

REVOKE ALL ON FUNCTION public.bloom_web_set_alarm_settings(uuid,text,text,text,text,boolean,boolean,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_web_set_alarm_settings(uuid,text,text,text,text,boolean,boolean,text) TO authenticated;
