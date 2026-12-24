CREATE TABLE bloom_web.task_evidence (
    household_id uuid NOT NULL REFERENCES bloom_web.households(id) ON DELETE CASCADE,
    id uuid NOT NULL,
    task text NOT NULL,
    occurrence text NOT NULL,
    submitted_by uuid NOT NULL,
    captured_at timestamptz NOT NULL,
    received_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    latitude numeric,
    longitude numeric,
    accuracy numeric,
    media_type text,
    size_bytes integer NOT NULL DEFAULT 0,
    drive_root text,
    drive_id text,
    PRIMARY KEY (household_id,id),
    CHECK ((latitude IS NULL AND longitude IS NULL AND accuracy IS NULL) OR
        (latitude IS NOT NULL AND longitude IS NOT NULL AND accuracy IS NOT NULL AND
         latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180 AND accuracy BETWEEN 0 AND 1000000)),
    CHECK ((media_type IS NULL AND size_bytes=0 AND drive_root IS NULL AND drive_id IS NULL) OR
        (media_type IN ('image/jpeg','image/png','image/webp','image/heic','image/heif','video/mp4','video/webm','video/quicktime')
         AND size_bytes BETWEEN 1 AND 12000000 AND drive_root IS NOT NULL AND drive_id IS NOT NULL))
);
CREATE INDEX bloom_task_evidence_record ON bloom_web.task_evidence(household_id,task,occurrence,submitted_by);
ALTER TABLE bloom_web.task_evidence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bloom_web.task_evidence FROM PUBLIC, anon, authenticated;

CREATE FUNCTION bloom_web.evidence_metadata(p_e bloom_web.task_evidence)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
    SELECT jsonb_build_object('id',p_e.id,'task',p_e.task,'occurrence',p_e.occurrence,
        'capturedAt',p_e.captured_at,'receivedAt',p_e.received_at,'latitude',p_e.latitude,
        'longitude',p_e.longitude,'accuracy',p_e.accuracy,'mediaType',p_e.media_type,'size',p_e.size_bytes);
$$;

CREATE FUNCTION bloom_web.valid_evidence_occurrence(p_task bloom_web.records,p_occurrence text)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE prefix text := 'done:' || p_task.id || ':';
    day_string text; day date; first_day date; repeat_rule text := p_task.value->>'repeat';
BEGIN
    IF p_occurrence IS NULL OR left(p_occurrence,length(prefix)) <> prefix THEN RETURN false; END IF;
    day_string := substr(p_occurrence,length(prefix)+1);
    IF p_task.value->>'date' IS NULL THEN RETURN day_string='undated'; END IF;
    IF NOT bloom_web.valid_money_date(to_jsonb(day_string)) THEN RETURN false; END IF;
    day := day_string::date;
    first_day := (p_task.value->>'date')::date;
    IF day < first_day OR (p_task.value->>'end' IS NOT NULL AND day > (p_task.value->>'end')::date) THEN RETURN false; END IF;
    RETURN CASE repeat_rule
        WHEN 'once' THEN day=first_day
        WHEN 'daily' THEN true
        WHEN 'weekdays' THEN extract(isodow FROM day) BETWEEN 1 AND 5
        WHEN 'weekly' THEN (day-first_day)%7=0
        WHEN 'custom' THEN p_task.value->'days' @> jsonb_build_array(extract(dow FROM day)::integer)
        WHEN 'interval' THEN (day-first_day)%(p_task.value->>'every')::integer=0
        ELSE false END;
END;
$$;

-- The Edge Function receives scoped Drive connection information only after task authorization.
CREATE FUNCTION public.bloom_evidence_request(p_record text,p_id uuid,p_occurrence text,p_action text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid; task bloom_web.records; proof bloom_web.task_evidence; admin boolean;
BEGIN
    SELECT m.household_id INTO family FROM bloom_web.members m JOIN auth.users u ON u.id=m.user_id WHERE m.user_id=auth.uid()
        AND u.email_confirmed_at IS NOT NULL AND coalesce(u.banned_until,'-infinity'::timestamptz)<=now();
    IF NOT FOUND OR p_id IS NULL OR p_action IS NULL OR p_action NOT IN ('upload','preview') THEN
        RAISE EXCEPTION 'Task evidence unavailable' USING ERRCODE='42501'; END IF;
    admin := bloom_web.has_family_admin_access(family,auth.uid());
    SELECT r.* INTO task FROM bloom_web.records r WHERE r.household_id=family AND r.id=p_record AND r.kind='task' AND NOT r.deleted;
    IF NOT FOUND OR (task.private_for IS NOT NULL AND task.private_for<>auth.uid() AND NOT admin) THEN
        RAISE EXCEPTION 'Task evidence unavailable' USING ERRCODE='42501'; END IF;
    SELECT e.* INTO proof FROM bloom_web.task_evidence e WHERE e.household_id=family AND e.id=p_id;
    IF p_action='upload' THEN
        IF (task.private_for IS NOT NULL AND task.private_for<>auth.uid()) OR task.value->>'evidence' NOT IN ('photo','video','gps')
            OR task.value->>'evidence' IS NULL OR NOT bloom_web.valid_evidence_occurrence(task,p_occurrence) THEN
            RAISE EXCEPTION 'Choose a valid task occurrence requiring evidence' USING ERRCODE='42501'; END IF;
        IF proof.id IS NOT NULL AND (proof.task<>p_record OR proof.occurrence<>p_occurrence OR proof.submitted_by<>auth.uid()) THEN
            RAISE EXCEPTION 'Task evidence unavailable' USING ERRCODE='42501'; END IF;
        IF proof.id IS NULL AND (SELECT count(*) FROM bloom_web.task_evidence e WHERE e.household_id=family
            AND e.task=p_record AND e.occurrence=p_occurrence AND e.submitted_by=auth.uid()) >= 4 THEN
            RAISE EXCEPTION 'Evidence limit reached for this task occurrence' USING ERRCODE='22023'; END IF;
    ELSIF proof.id IS NULL OR proof.task<>p_record OR (proof.submitted_by<>auth.uid() AND NOT admin) THEN
        RAISE EXCEPTION 'Task evidence unavailable' USING ERRCODE='42501';
    END IF;
    RETURN jsonb_build_object('family',family,'user',auth.uid(),
        'folderId',(SELECT folder_id FROM bloom_web.family_drive WHERE household_id=family),
        'managed',EXISTS(SELECT 1 FROM bloom_web.family_drive WHERE household_id=family AND credential IS NOT NULL),
        'canConnect',false,'requirement',task.value->>'evidence','gps',coalesce(task.value->>'evidenceGps'='true',false),
        'existing',CASE WHEN proof.id IS NULL THEN NULL ELSE bloom_web.evidence_metadata(proof) END,
        'driveId',CASE WHEN p_action='preview' THEN proof.drive_id ELSE NULL END,
        'driveRoot',CASE WHEN p_action='preview' THEN proof.drive_root ELSE NULL END);
END;
$$;

CREATE FUNCTION public.bloom_task_evidence(p_record text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid; admin boolean; task bloom_web.records;
BEGIN
    SELECT m.household_id INTO family FROM bloom_web.members m JOIN auth.users u ON u.id=m.user_id WHERE m.user_id=auth.uid()
        AND u.email_confirmed_at IS NOT NULL AND coalesce(u.banned_until,'-infinity'::timestamptz)<=now();
    IF NOT FOUND THEN RAISE EXCEPTION 'Task evidence unavailable' USING ERRCODE='42501'; END IF;
    admin := bloom_web.has_family_admin_access(family,auth.uid());
    SELECT r.* INTO task FROM bloom_web.records r WHERE r.household_id=family AND r.id=p_record AND r.kind='task' AND NOT r.deleted;
    IF NOT FOUND OR (task.private_for IS NOT NULL AND task.private_for<>auth.uid() AND NOT admin) THEN
        RAISE EXCEPTION 'Task evidence unavailable' USING ERRCODE='42501'; END IF;
    RETURN (SELECT coalesce(jsonb_agg(bloom_web.evidence_metadata(e) ORDER BY e.received_at DESC),'[]'::jsonb)
        FROM bloom_web.task_evidence e WHERE e.household_id=family AND e.task=p_record AND (admin OR e.submitted_by=auth.uid()));
END;
$$;

-- The service-only save runs after a verified Drive upload (or a GPS-only capture) and rechecks authorization.
CREATE FUNCTION public.bloom_evidence_save(p_family uuid,p_user uuid,p_record text,p_id uuid,p_occurrence text,
    p_captured_at timestamptz,p_latitude numeric,p_longitude numeric,p_accuracy numeric,p_media_type text,p_size integer,
    p_drive_root text,p_drive_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE task bloom_web.records; proof bloom_web.task_evidence; policy text;
BEGIN
    PERFORM 1 FROM bloom_web.households WHERE id=p_family FOR UPDATE;
    IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM bloom_web.members m JOIN auth.users u ON u.id=m.user_id WHERE m.household_id=p_family AND m.user_id=p_user
        AND u.email_confirmed_at IS NOT NULL AND coalesce(u.banned_until,'-infinity'::timestamptz)<=now()) THEN
        RAISE EXCEPTION 'Task evidence unavailable' USING ERRCODE='42501'; END IF;
    SELECT r.* INTO task FROM bloom_web.records r WHERE r.household_id=p_family AND r.id=p_record AND r.kind='task' AND NOT r.deleted;
    IF NOT FOUND OR (task.private_for IS NOT NULL AND task.private_for<>p_user) OR NOT bloom_web.valid_evidence_occurrence(task,p_occurrence) THEN
        RAISE EXCEPTION 'Task evidence unavailable' USING ERRCODE='42501'; END IF;
    SELECT e.* INTO proof FROM bloom_web.task_evidence e WHERE e.household_id=p_family AND e.id=p_id;
    IF FOUND THEN
        IF proof.task<>p_record OR proof.occurrence<>p_occurrence OR proof.submitted_by<>p_user THEN
            RAISE EXCEPTION 'Task evidence unavailable' USING ERRCODE='42501'; END IF;
        RETURN bloom_web.evidence_metadata(proof);
    END IF;
    policy := task.value->>'evidence';
    IF p_id IS NULL OR policy IS NULL OR policy NOT IN ('photo','video','gps') OR p_captured_at IS NULL
        OR p_captured_at < timestamptz '2000-01-01' OR p_captured_at > statement_timestamp()+interval '5 minutes'
        OR (p_latitude IS NULL OR p_longitude IS NULL OR p_accuracy IS NULL) AND (policy='gps' OR task.value->>'evidenceGps'='true'
            OR p_latitude IS NOT NULL OR p_longitude IS NOT NULL OR p_accuracy IS NOT NULL)
        OR (policy='gps' AND (p_media_type IS NOT NULL OR p_size IS DISTINCT FROM 0 OR p_drive_root IS NOT NULL OR p_drive_id IS NOT NULL))
        OR (policy='photo' AND (p_media_type IS NULL OR p_media_type NOT IN ('image/jpeg','image/png','image/webp','image/heic','image/heif') OR p_size IS NULL OR p_size NOT BETWEEN 1 AND 5000000))
        OR (policy='video' AND (p_media_type IS NULL OR p_media_type NOT IN ('video/mp4','video/webm','video/quicktime') OR p_size IS NULL OR p_size NOT BETWEEN 1 AND 12000000))
        OR (policy<>'gps' AND (p_drive_root IS NULL OR p_drive_id IS NULL OR p_drive_id !~ '^[A-Za-z0-9_-]{8,150}$'
            OR NOT EXISTS(SELECT 1 FROM bloom_web.family_drive WHERE household_id=p_family AND folder_id=p_drive_root AND credential IS NOT NULL))) THEN
        RAISE EXCEPTION 'Invalid task evidence' USING ERRCODE='22023'; END IF;
    IF (SELECT count(*) FROM bloom_web.task_evidence e WHERE e.household_id=p_family AND e.task=p_record
        AND e.occurrence=p_occurrence AND e.submitted_by=p_user) >= 4 THEN
        RAISE EXCEPTION 'Evidence limit reached for this task occurrence' USING ERRCODE='22023'; END IF;
    INSERT INTO bloom_web.task_evidence(household_id,id,task,occurrence,submitted_by,captured_at,latitude,longitude,accuracy,media_type,size_bytes,drive_root,drive_id)
    VALUES(p_family,p_id,p_record,p_occurrence,p_user,p_captured_at,p_latitude,p_longitude,p_accuracy,p_media_type,p_size,p_drive_root,p_drive_id)
    RETURNING * INTO proof;
    RETURN bloom_web.evidence_metadata(proof);
END;
$$;

-- Keep the field allowlists in the latest sync implementation and validate the policy via a record trigger.
DO $$
DECLARE fn text := pg_get_functiondef('bloom_web.sync_planner(bigint,jsonb,boolean,boolean)'::regprocedure);
    old_item text := '''times'',''slotInterval'',''slotUntil'',''leadMinutes''] <> ''{}''::jsonb)';
    old_completion text := '''completedAt'',''slot''] <> ''{}''::jsonb';
BEGIN
    IF position(old_item IN fn)=0 OR position(old_completion IN fn)=0 THEN RAISE EXCEPTION 'Evidence sync patch no longer matches'; END IF;
    fn := replace(fn,old_item,'''times'',''slotInterval'',''slotUntil'',''leadMinutes'',''evidence'',''evidenceGps''] <> ''{}''::jsonb)');
    fn := replace(fn,old_completion,'''completedAt'',''slot'',''proofId''] <> ''{}''::jsonb');
    EXECUTE fn;
END;
$$;

CREATE FUNCTION bloom_web.check_task_evidence()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE task bloom_web.records; proof bloom_web.task_evidence; policy text;
BEGIN
    IF NEW.deleted THEN RETURN NEW; END IF;
    IF NEW.kind IN ('task','reminder') AND NEW.value ?| ARRAY['evidence','evidenceGps'] THEN
        IF NEW.kind<>'task' OR NEW.value->>'evidence' IS NULL OR NEW.value->>'evidence' NOT IN ('photo','video','gps')
            OR (NEW.value ? 'evidenceGps' AND jsonb_typeof(NEW.value->'evidenceGps') IS DISTINCT FROM 'boolean') THEN
            RAISE EXCEPTION 'Choose valid task evidence requirements' USING ERRCODE='22023'; END IF;
    END IF;
    IF NEW.kind<>'completion' THEN RETURN NEW; END IF;
    IF NEW.value ? 'proofId' AND (NEW.value->'done' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(NEW.value->'proofId') IS DISTINCT FROM 'string'
        OR NOT bloom_web.valid_money_id(NEW.value->>'proofId')) THEN
        RAISE EXCEPTION 'Invalid task evidence reference' USING ERRCODE='22023'; END IF;
    IF NEW.value->'done' IS DISTINCT FROM 'true'::jsonb THEN RETURN NEW; END IF;
    SELECT * INTO task FROM bloom_web.records r WHERE r.household_id=NEW.household_id AND r.id=NEW.value->>'item' AND r.kind='task' AND NOT r.deleted;
    IF NOT FOUND THEN
        IF NEW.value ? 'proofId' THEN RAISE EXCEPTION 'Evidence belongs to tasks' USING ERRCODE='22023'; END IF;
        RETURN NEW;
    END IF;
    policy := task.value->>'evidence';
    IF policy IS NULL AND NOT NEW.value ? 'proofId' THEN RETURN NEW; END IF;
    IF NOT NEW.value ? 'proofId' THEN
        -- Historical completions remain valid when evidence is enabled later.
        IF TG_OP='UPDATE' AND OLD.value->'done'='true'::jsonb AND NOT OLD.value ? 'proofId' THEN RETURN NEW; END IF;
        RAISE EXCEPTION 'Submit the required task evidence first' USING ERRCODE='22023';
    END IF;
    SELECT * INTO proof FROM bloom_web.task_evidence e WHERE e.household_id=NEW.household_id AND e.id=(NEW.value->>'proofId')::uuid
        AND e.task=task.id AND e.occurrence=NEW.id AND (e.submitted_by=auth.uid() OR bloom_web.has_family_admin_access(NEW.household_id,auth.uid()));
    IF NOT FOUND OR NOT bloom_web.valid_evidence_occurrence(task,NEW.id) OR (policy='gps' AND proof.latitude IS NULL) OR (policy='photo' AND coalesce(proof.media_type,'') NOT LIKE 'image/%')
        OR (policy='video' AND coalesce(proof.media_type,'') NOT LIKE 'video/%') OR (task.value->>'evidenceGps'='true' AND proof.latitude IS NULL) THEN
        RAISE EXCEPTION 'Submit the required task evidence first' USING ERRCODE='22023'; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER bloom_check_task_evidence BEFORE INSERT OR UPDATE ON bloom_web.records
FOR EACH ROW WHEN (NEW.kind IN ('task','reminder','completion')) EXECUTE FUNCTION bloom_web.check_task_evidence();

REVOKE EXECUTE ON FUNCTION bloom_web.evidence_metadata(bloom_web.task_evidence),bloom_web.valid_evidence_occurrence(bloom_web.records,text),bloom_web.check_task_evidence()
    FROM PUBLIC,anon,authenticated;
REVOKE EXECUTE ON FUNCTION public.bloom_evidence_request(text,uuid,text,text),public.bloom_task_evidence(text),
    public.bloom_evidence_save(uuid,uuid,text,uuid,text,timestamptz,numeric,numeric,numeric,text,integer,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_evidence_request(text,uuid,text,text),public.bloom_task_evidence(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_evidence_save(uuid,uuid,text,uuid,text,timestamptz,numeric,numeric,numeric,text,integer,text,text) TO service_role;
