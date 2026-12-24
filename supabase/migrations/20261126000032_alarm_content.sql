CREATE FUNCTION public.bloom_web_set_alarm_settings(
    p_device uuid, p_delivery text, p_speech text, p_language text, p_screen text, p_tone boolean, p_lock_details boolean
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE settings jsonb;
BEGIN
    IF p_delivery IS NULL OR p_delivery NOT IN ('notification', 'full-screen')
        OR p_speech IS NULL OR p_speech NOT IN ('off', 'once', 'repeat')
        OR p_language IS NULL OR p_language NOT IN ('en', 'te')
        OR p_screen IS NULL OR p_screen NOT IN ('locked', 'unlocked', 'always')
        OR p_tone IS NULL OR p_lock_details IS NULL THEN
        RAISE EXCEPTION 'Choose valid alarm settings.' USING ERRCODE = '22023';
    END IF;
    settings := jsonb_build_object('delivery', p_delivery, 'speech', p_speech,
        'language', p_language, 'screen', p_screen, 'tone', p_tone, 'lockDetails', p_lock_details);
    UPDATE bloom_web.calendars AS c SET alarm_settings = settings
    WHERE c.id = p_device AND c.delivery = 'android' AND c.owner_id = auth.uid()
        AND EXISTS (SELECT 1 FROM bloom_web.members AS m WHERE m.user_id = c.owner_id AND m.household_id = c.household_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'This Android device is unavailable.' USING ERRCODE = '42501'; END IF;
    RETURN settings;
END;
$$;

REVOKE ALL ON FUNCTION public.bloom_web_set_alarm_settings(uuid,text,text,text,text,boolean,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_web_set_alarm_settings(uuid,text,text,text,text,boolean,boolean) TO authenticated;

-- Only the separately paired Android device can request the larger detail snapshot.
CREATE FUNCTION public.bloom_web_alarm_detail_snapshot(p_token text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT jsonb_build_object('occurrences', (
        SELECT coalesce(jsonb_agg(jsonb_build_array(
            CASE WHEN upcoming.is_private THEN encode(sha256(convert_to(upcoming.item, 'UTF8')), 'hex') ELSE upcoming.item END,
            upcoming.day::text, upcoming.rev,
            to_char(upcoming.updated_at AT TIME ZONE 'UTC', 'YYYYMMDD"T"HH24MISS"Z"'),
            to_char(upcoming.starts AT TIME ZONE 'UTC', 'YYYYMMDD"T"HH24MISS"Z"'), upcoming.speech,
            jsonb_build_object('title', r.value->>'title', 'note', coalesce(r.value->>'note', '')))
            ORDER BY upcoming.starts, upcoming.item), '[]'::jsonb)
        FROM (
            SELECT * FROM bloom_web.phone_occurrences(c.household_id, c.owner_id, coalesce(c.profiles, ARRAY[c.person]),
                statement_timestamp(), statement_timestamp() + interval '7 days')
            ORDER BY starts, item LIMIT 35
        ) upcoming
        JOIN bloom_web.records r ON r.household_id = c.household_id AND r.id = upcoming.item
    ), 'settings', c.alarm_settings, 'deviceId', c.id)
    FROM bloom_web.calendars c
    JOIN bloom_web.members m ON m.user_id = c.owner_id AND m.household_id = c.household_id
    WHERE p_token ~ '^[0-9a-f]{64}$' AND c.token_hash = sha256(convert_to(p_token, 'UTF8')) AND c.delivery = 'android';
$$;

REVOKE ALL ON FUNCTION public.bloom_web_alarm_detail_snapshot(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_web_alarm_detail_snapshot(text) TO anon, authenticated;
