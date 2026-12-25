-- Older free-text records continue through the original validator.
ALTER FUNCTION bloom_web.valid_care_journal_entry(jsonb,text) RENAME TO valid_plain_care_entry;
CREATE FUNCTION bloom_web.valid_care_journal_entry(entry jsonb, profile_id text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE feed jsonb := entry->'feeding'; field text;
BEGIN
    IF NOT entry ? 'feeding' THEN RETURN bloom_web.valid_plain_care_entry(entry,profile_id); END IF;
    IF entry->>'kind' IS DISTINCT FROM 'feeding' OR coalesce(entry->>'date','')='' OR coalesce(entry->>'time','')=''
        OR NOT coalesce(bloom_web.valid_plain_care_entry((entry - 'feeding') || '{"title":"Feeding"}',profile_id),false)
        OR jsonb_typeof(entry->'title') IS DISTINCT FROM 'string' OR length(entry->>'title')>100
        OR jsonb_typeof(feed) IS DISTINCT FROM 'object'
        OR feed - ARRAY['breast','quality','minutes','supplement','expressed','formula'] <> '{}'::jsonb
        OR NOT coalesce(feed->>'breast' IN ('left','right','both','neither'),false)
        OR NOT coalesce(feed->>'quality' IN ('active','sleepy','refused','drowsy','bottle'),false)
        OR NOT coalesce(feed->>'supplement' IN ('none','expressed','formula','both'),false)
        OR (feed->>'breast'='neither') <> (feed->>'quality'='bottle') THEN RETURN false; END IF;
    FOREACH field IN ARRAY ARRAY['minutes','expressed','formula'] LOOP
        IF jsonb_typeof(feed->field) IS DISTINCT FROM 'null'
            AND (jsonb_typeof(feed->field) IS DISTINCT FROM 'number' OR (feed->>field) !~ '^[0-9]{1,4}$') THEN RETURN false; END IF;
    END LOOP;
    IF feed->>'breast'='neither' AND (feed->>'minutes' IS NOT NULL OR feed->>'supplement'='none') THEN RETURN false; END IF;
    IF (feed->>'minutes')::integer > 1440 OR ((feed->>'minutes')::integer>0 AND feed->>'quality' IN ('refused','drowsy'))
       OR (feed->>'expressed' IS NOT NULL AND feed->>'supplement' NOT IN ('expressed','both'))
       OR (feed->>'formula' IS NOT NULL AND feed->>'supplement' NOT IN ('formula','both')) THEN RETURN false; END IF;
    RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION bloom_web.care_journal_row(entry bloom_web.care_journal_entries, caller uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT jsonb_build_object('id',entry.id,'profile',entry.profile,'own',entry.author=caller,'value',entry.value,
      'deleted',entry.deleted,'revision',entry.revision,'logger',
      (SELECT split_part(u.email,'@',1) FROM auth.users u WHERE u.id=entry.author));
$$;

REVOKE EXECUTE ON FUNCTION bloom_web.valid_care_journal_entry(jsonb,text) FROM PUBLIC, anon, authenticated;
