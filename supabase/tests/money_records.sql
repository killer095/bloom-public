-- Run against Bloom Dev. The fixture is isolated and rolled back.
BEGIN;
INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
    ('00000000-0000-4000-8000-000000000401', 'fixture-money@example.test', now()),
    ('00000000-0000-4000-8000-000000000402', 'fixture-other@example.test', now()),
    ('00000000-0000-4000-8000-000000000403', 'fixture-blocked@example.test', now());
INSERT INTO bloom_web.households (id, name) VALUES
    ('00000000-0000-4000-8000-000000000405', 'Fixture Money'),
    ('00000000-0000-4000-8000-000000000406', 'Fixture Other');
INSERT INTO bloom_web.members VALUES
    ('00000000-0000-4000-8000-000000000401', '00000000-0000-4000-8000-000000000405'),
    ('00000000-0000-4000-8000-000000000402', '00000000-0000-4000-8000-000000000406');
INSERT INTO bloom_web.calendars (owner_id, household_id, name, person, token_hash)
VALUES ('00000000-0000-4000-8000-000000000401', '00000000-0000-4000-8000-000000000405',
    'Fixture reminders', 'everyone', sha256(convert_to(repeat('a', 64), 'UTF8')));
UPDATE bloom_web.households SET people = '[{"id":"alex","name":"Alex"},{"id":"sam","name":"Sam"},{"id":"chris","name":"Chris"}]'
WHERE id = '00000000-0000-4000-8000-000000000405';
INSERT INTO bloom_web.calendars (owner_id, household_id, name, person, token_hash) VALUES
    ('00000000-0000-4000-8000-000000000401', '00000000-0000-4000-8000-000000000405',
      'Fixture Alex', 'alex', sha256(convert_to(repeat('b', 64), 'UTF8'))),
    ('00000000-0000-4000-8000-000000000401', '00000000-0000-4000-8000-000000000405',
      'Fixture Sam', 'sam', sha256(convert_to(repeat('c', 64), 'UTF8')));

DO $validation$
DECLARE tag text := '00000000-0000-4000-8000-000000000408';
        subscription text := '00000000-0000-4000-8000-000000000409';
        purchase text := '00000000-0000-4000-8000-000000000410';
        base jsonb := '{"title":"Usage bill","note":"","tags":[],"paymentMethod":null}';
        payment jsonb := base || jsonb_build_object('date','2028-02-29','amountPaise',1500,'subscription',subscription,'period',null);
BEGIN
    IF NOT bloom_web.valid_money_record(tag,'money_tag','{"title":"Studio","archived":false}') OR
       NOT bloom_web.valid_money_record(tag,'money_tag','{"title":"Studio","archived":false,"tagType":"Project"}') OR
       bloom_web.valid_money_record(tag,'money_tag','{"title":"Studio","archived":false,"tagType":"Project\nName"}') OR
       bloom_web.valid_money_record(tag,'payment_method','{"title":"Studio","archived":false,"tagType":"Project"}') THEN
        RAISE EXCEPTION 'Structured and legacy tag validation failed';
    END IF;
    IF NOT bloom_web.valid_money_record(subscription,'subscription',
            base || '{"repeat":"as_needed","date":null,"amountPaise":null,"type":"Utilities","archived":false}')
        OR NOT bloom_web.valid_money_record(purchase,'spend',payment)
        OR bloom_web.valid_money_record('payment-' || subscription || '-2028-02-29','spend',payment) THEN
        RAISE EXCEPTION 'Pay-as-you-go validation failed';
    END IF;
END $validation$;

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000401","role":"authenticated"}';
DO $$
DECLARE
    method constant text := '00000000-0000-4000-8000-000000000407';
    tag constant text := '00000000-0000-4000-8000-000000000408';
    subscription constant text := '00000000-0000-4000-8000-000000000409';
    purchase constant text := '00000000-0000-4000-8000-000000000410';
    invalid_id constant text := '00000000-0000-4000-8000-000000000411';
    linked constant text := 'payment-' || subscription || '-2028-02-29';
    grocery constant jsonb := '{"title":"Rice","note":"","date":null,"time":null,"person":"everyone","repeat":"once","checked":true,"offline":false,"costPaise":500}';
    reminder constant jsonb := '{"title":"Fixture reminder","note":"","date":"2020-01-01","time":"09:00","person":"everyone","repeat":"daily","checked":false,"offline":true}';
    money constant jsonb := jsonb_build_object('title','Family plan','note','','date','2028-02-29',
        'amountPaise',999999999,'tags',jsonb_build_array(tag),'paymentMethod',method);
    manual constant jsonb := money || '{"subscription":null,"period":null}';
    recurring constant jsonb := money || '{"repeat":"quarterly","type":"Utilities","archived":false}';
    paid constant jsonb := money || jsonb_build_object('subscription',subscription,'period','2028-02-29');
    ops jsonb;
    sync_result jsonb;
    invalid record;
BEGIN
    SELECT jsonb_agg(jsonb_build_object('kind', p.kind, 'id', p.id, 'value', p.value,
        'deleted', false, 'mutation', gen_random_uuid(), 'base', 0))
    INTO ops FROM (VALUES
        ('payment_method',method,'{"title":"Card ending in 1234","archived":false}'::jsonb),
        ('money_tag',tag,'{"title":"Groceries","archived":false}'::jsonb),
        ('subscription',subscription,recurring),
        ('spend',purchase,manual),
        ('spend',linked,paid),
        ('grocery','fixture-grocery',grocery || jsonb_build_object('tags',jsonb_build_array(tag),'paymentMethod',method)),
        ('grocery','fixture-existing-grocery',grocery),
        ('reminder','fixture-reminder',reminder)
    ) AS p(kind,id,value);

    sync_result := public.bloom_web_sync(0, ops);
    IF (sync_result->>'cursor')::int <> 8 OR jsonb_array_length(sync_result->'changes') <> 8
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(sync_result->'results') r
            WHERE r->>'status' <> 'accepted' OR r->>'warning' IS NOT NULL) THEN
        RAISE EXCEPTION 'Valid Money, optional grocery fields, or an existing reminder could not sync';
    END IF;
    sync_result := public.bloom_web_sync(8, ops);
    IF (sync_result->>'cursor')::int <> 8 OR jsonb_array_length(sync_result->'changes') <> 0 THEN
        RAISE EXCEPTION 'Money retry advanced the revision';
    END IF;

    FOR invalid IN SELECT * FROM (VALUES
        ('payment_method',invalid_id,'{"title":"Card 0000.0000-0000 0000","archived":false}'::jsonb),
        ('money_tag',invalid_id,'{"title":" ","archived":false}'::jsonb),
        ('subscription',invalid_id,recurring || '{"type":"000000000000"}'),
        ('subscription',invalid_id,recurring || '{"repeat":"daily"}'),
        ('spend',invalid_id,manual || '{"note":"0000.0000.0000"}'),
        ('spend',invalid_id,manual || '{"amountPaise":1000000000}'),
        ('spend',invalid_id,manual || '{"amountPaise":12.5}'),
        ('spend',invalid_id,manual || '{"amountPaise":"125"}'),
        ('spend',invalid_id,manual || '{"tags":["AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA"]}'),
        ('spend',invalid_id,manual || '{"tags":[null]}'),
        ('spend',invalid_id,manual || jsonb_build_object('tags',jsonb_build_array(tag,tag))),
        ('spend',invalid_id,manual || jsonb_build_object('tags',to_jsonb(array_fill(tag,ARRAY[9])))),
        ('spend',invalid_id,manual || '{"date":"2027-02-29"}'),
        ('spend',invalid_id,manual || '{"offline":true}'),
        ('spend',invalid_id,manual - 'period'),
        ('spend',invalid_id,manual || '{"period":"2028-02-29"}'),
        ('spend',linked || '-wrong',paid),
        ('spend',invalid_id,manual || '{"category":"broken"}'),
        ('spend',invalid_id,manual || '{"direction":"transfer"}'),
        ('spend','payment-' || subscription || '-2028-03-01',paid || '{"direction":"income","period":"2028-03-01"}'),
        ('grocery','fixture-invalid-grocery',grocery || '{"paymentMethod":"invalid"}'),
        ('grocery','fixture-invalid-grocery',grocery - 'costPaise' || '{"checked":false,"templateItems":[{"title":"Milk"}],"tags":[]}')
    ) AS p(kind,id,value) LOOP
        BEGIN
            PERFORM public.bloom_web_sync(8,jsonb_build_array(jsonb_build_object('id',invalid.id,
                'kind',invalid.kind,'value',invalid.value,'deleted',false,'mutation',gen_random_uuid(),'base',0)));
            RAISE EXCEPTION 'An invalid % form was accepted in the Money fixture', invalid.kind;
        EXCEPTION WHEN invalid_parameter_value THEN NULL;
        END;
    END LOOP;
END;
$$;

DO $$
DECLARE
    today text := (now() AT TIME ZONE 'Asia/Kolkata')::date::text;
    category constant text := '00000000-0000-4000-8000-000000000420';
    results jsonb;
BEGIN
    SELECT public.bloom_web_sync(0, jsonb_agg(jsonb_build_object('kind', p.kind, 'id', p.id,
        'value', p.value, 'deleted', false, 'mutation', gen_random_uuid(), 'base', 0)))->'results'
    INTO results FROM (VALUES
        ('money_category',category,'{"title":"Salary","archived":false}'::jsonb),
        ('spend','00000000-0000-4000-8000-000000000421',jsonb_build_object('title','Fixture income','note','',
            'date',today,'amountPaise',15000,'tags','[]'::jsonb,'paymentMethod',null,'subscription',null,'period',null,
            'direction','income','category',category)),
        ('reminder','fixture-optional',jsonb_build_object('title','Optional','note','','date',today,
            'person','anyone','repeat','once','time','23:00','checked',false,'offline',false)),
        ('completion','done:fixture-reminder:' || today || ':alex',
            jsonb_build_object('item','fixture-reminder','person','alex','date',today,'done',true))
    ) AS p(kind,id,value);
    IF jsonb_array_length(results) <> 4 OR EXISTS (SELECT 1 FROM jsonb_array_elements(results) result
        WHERE result->>'status' <> 'accepted') THEN
        RAISE EXCEPTION 'Income, category, or reminder assignment did not sync';
    END IF;
END;
$$;

SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000402","role":"authenticated"}';
DO $$
BEGIN
    IF (public.bloom_web_sync(0, '[]')->'changes') IS DISTINCT FROM '[]'::jsonb THEN
        RAISE EXCEPTION 'Another household received Money records';
    END IF;
END;
$$;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000403","role":"authenticated"}';
DO $$
BEGIN
    BEGIN
        PERFORM public.bloom_web_sync(0, '[]');
        RAISE EXCEPTION 'A non-member could call sync';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END;
$$;

SET LOCAL ROLE anon;
SET LOCAL "request.jwt.claims" = '{"role":"anon"}';
DO $$
DECLARE snapshot jsonb := public.bloom_web_calendar_snapshot(repeat('a', 64));
BEGIN
    IF jsonb_array_length(snapshot) IS DISTINCT FROM 7 OR EXISTS (
        SELECT 1 FROM jsonb_array_elements(snapshot) entry WHERE entry->>0 <> 'fixture-reminder'
    ) THEN
        RAISE EXCEPTION 'The calendar contained non-reminder records or omitted the opted-in reminder';
    END IF;
    IF jsonb_array_length(public.bloom_web_calendar_snapshot(repeat('b', 64))) IS DISTINCT FROM 6
       OR jsonb_array_length(public.bloom_web_calendar_snapshot(repeat('c', 64))) IS DISTINCT FROM 7 THEN
        RAISE EXCEPTION 'One profile acknowledgement changed another profile calendar';
    END IF;
END;
$$;

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000401","role":"authenticated"}';
DO $$
DECLARE
    today text := (now() AT TIME ZONE 'Asia/Kolkata')::date::text;
    linked_id uuid;
BEGIN
    linked_id := public.bloom_web_create_device_calendar('Fixture phone', ARRAY['alex','sam'], repeat('d', 64));
    IF NOT (public.bloom_web_calendars() @> jsonb_build_array(jsonb_build_object('id', linked_id, 'profiles', ARRAY['alex','sam']))) THEN
        RAISE EXCEPTION 'Calendar did not retain selected profiles';
    END IF;
    BEGIN
        PERFORM public.bloom_web_create_device_calendar('Unknown', ARRAY['alex','unknown'], repeat('e', 64));
        RAISE EXCEPTION 'Unknown profiles were accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    PERFORM public.bloom_web_sync(0, jsonb_build_array(jsonb_build_object('kind','completion',
        'id','done:fixture-reminder:' || today || ':sam',
        'value',jsonb_build_object('item','fixture-reminder','person','sam','date',today,'done',true),
        'deleted',false,'mutation',gen_random_uuid(),'base',0)));
END;
$$;
SET LOCAL ROLE anon;
SET LOCAL "request.jwt.claims" = '{"role":"anon"}';
DO $$
BEGIN
    IF jsonb_array_length(public.bloom_web_calendar_snapshot(repeat('d', 64))) IS DISTINCT FROM 6
        OR jsonb_array_length(public.bloom_web_calendar_snapshot(repeat('a', 64))) IS DISTINCT FROM 7 THEN
        RAISE EXCEPTION 'A combined device feed should hide one occurrence for its completed profiles and keep other household feeds intact';
    END IF;
END;
$$;

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000401","role":"authenticated"}';
DO $repayment$
DECLARE
    expense_id text := '00000000-0000-4000-8000-000000000440';
    expense jsonb := '{"title":"Bought for Meera","note":"","date":"2028-01-31","amountPaise":10000,"tags":[],
        "paymentMethod":null,"subscription":null,"period":null,
        "payback":{"name":"Meera","amountPaise":7500,"due":"2028-02-14","payments":[
            {"id":"00000000-0000-4000-8000-000000000441","date":"2028-02-03","amountPaise":2550}]}}';
    operation jsonb := jsonb_build_object('id', expense_id, 'kind', 'spend', 'value', expense,
        'deleted', false, 'mutation', gen_random_uuid(), 'base', 0);
    response jsonb;
BEGIN
    response := public.bloom_web_sync_scoped(0, jsonb_build_array(operation), null);
    IF response->'results'->0->>'status' IS DISTINCT FROM 'accepted'
        OR response->'results'->0->'row'->'value' IS DISTINCT FROM expense THEN
        RAISE EXCEPTION 'Payback data did not survive shared sync';
    END IF;
    BEGIN
        PERFORM public.bloom_web_sync_scoped(0, jsonb_build_array(operation || jsonb_build_object(
            'mutation', gen_random_uuid(), 'base', response->'results'->0->'row'->'rev',
            'value', jsonb_set(expense, '{payback,payments,0,amountPaise}', '7501'))), null);
        RAISE EXCEPTION 'Accepted a repayment larger than the amount owed';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
END;
$repayment$;
RESET ROLE;
DO $review$
DECLARE totals jsonb;
BEGIN
    totals := bloom_web.monthly_totals('00000000-0000-4000-8000-000000000405', 'Asia/Kolkata', '2028-02-01', '2028-03-01');
    IF totals->'paybacksReceivedPaise' IS DISTINCT FROM '2550'::jsonb THEN
        RAISE EXCEPTION 'February totals omitted the repayment for a January expense';
    END IF;
END;
$review$;

ROLLBACK;
SELECT 'Money records, grocery references, revision retries, household isolation, and reminder-only calendar passed' AS result;
