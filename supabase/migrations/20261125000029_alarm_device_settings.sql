ALTER TABLE bloom_web.calendars ADD COLUMN alarm_settings jsonb
    CHECK (alarm_settings IS NULL OR delivery = 'android');

CREATE OR REPLACE FUNCTION public.bloom_web_calendars()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'person', c.person, 'delivery', c.delivery,
        'profiles', coalesce(c.profiles, ARRAY[c.person]), 'settings', c.alarm_settings) ORDER BY c.name), '[]')
    FROM bloom_web.calendars AS c JOIN bloom_web.members AS m ON m.user_id = c.owner_id AND m.household_id = c.household_id
    WHERE c.owner_id = auth.uid();
$$;

CREATE FUNCTION public.bloom_web_set_alarm_settings(
    p_device uuid, p_delivery text, p_speech text, p_language text, p_screen text, p_tone boolean
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE settings jsonb;
BEGIN
    IF p_delivery IS NULL OR p_delivery NOT IN ('notification', 'full-screen')
        OR p_speech IS NULL OR p_speech NOT IN ('off', 'once', 'repeat')
        OR p_language IS NULL OR p_language NOT IN ('en', 'te')
        OR p_screen IS NULL OR p_screen NOT IN ('locked', 'unlocked', 'always')
        OR p_tone IS NULL THEN
        RAISE EXCEPTION 'Choose valid alarm settings.' USING ERRCODE = '22023';
    END IF;
    settings := jsonb_build_object('delivery', p_delivery, 'speech', p_speech,
        'language', p_language, 'screen', p_screen, 'tone', p_tone);
    UPDATE bloom_web.calendars AS c SET alarm_settings = settings
    WHERE c.id = p_device AND c.delivery = 'android' AND c.owner_id = auth.uid()
        AND EXISTS (SELECT 1 FROM bloom_web.members AS m WHERE m.user_id = c.owner_id AND m.household_id = c.household_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'This Android device is unavailable.' USING ERRCODE = '42501'; END IF;
    RETURN settings;
END;
$$;

CREATE FUNCTION public.bloom_web_alarm_device_snapshot(p_token text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT jsonb_build_object('occurrences', public.bloom_web_alarm_snapshot(p_token),
        'settings', c.alarm_settings, 'deviceId', c.id)
    FROM bloom_web.calendars AS c
    JOIN bloom_web.members AS m ON m.user_id = c.owner_id AND m.household_id = c.household_id
    WHERE p_token ~ '^[0-9a-f]{64}$' AND c.token_hash = sha256(convert_to(p_token, 'UTF8')) AND c.delivery = 'android';
$$;

REVOKE ALL ON FUNCTION public.bloom_web_set_alarm_settings(uuid,text,text,text,text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_web_set_alarm_settings(uuid,text,text,text,text,boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.bloom_web_alarm_device_snapshot(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_web_alarm_device_snapshot(text) TO anon, authenticated;
