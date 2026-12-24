CREATE FUNCTION bloom_web.valid_payback(p_payback jsonb, p_expense_amount integer, p_expense_date text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
    payment jsonb;
    payment_ids text[] := '{}';
    received bigint := 0;
BEGIN
    IF jsonb_typeof(p_payback) IS DISTINCT FROM 'object'
        OR NOT p_payback ?& ARRAY['name','amountPaise','payments']
        OR p_payback - ARRAY['name','amountPaise','payments','due'] <> '{}'::jsonb
        OR NOT bloom_web.valid_money_text(p_payback->'name', 80)
        OR jsonb_typeof(p_payback->'amountPaise') IS DISTINCT FROM 'number'
        OR p_payback->>'amountPaise' !~ '^[1-9][0-9]{0,8}$'
        OR jsonb_typeof(p_payback->'payments') IS DISTINCT FROM 'array'
        OR (p_payback ? 'due' AND (NOT bloom_web.valid_money_date(p_payback->'due')
            OR p_payback->>'due' < p_expense_date)) THEN
        RETURN false;
    END IF;
    IF (p_payback->>'amountPaise')::integer > p_expense_amount
        OR jsonb_array_length(p_payback->'payments') > 20 THEN
        RETURN false;
    END IF;
    FOR payment IN SELECT value FROM jsonb_array_elements(p_payback->'payments') LOOP
        IF jsonb_typeof(payment) IS DISTINCT FROM 'object'
            OR NOT payment ?& ARRAY['id','date','amountPaise']
            OR payment - ARRAY['id','date','amountPaise'] <> '{}'::jsonb
            OR jsonb_typeof(payment->'id') IS DISTINCT FROM 'string'
            OR NOT bloom_web.valid_money_id(payment->>'id')
            OR payment->>'id' = ANY(payment_ids)
            OR NOT bloom_web.valid_money_date(payment->'date')
            OR payment->>'date' < p_expense_date
            OR jsonb_typeof(payment->'amountPaise') IS DISTINCT FROM 'number'
            OR payment->>'amountPaise' !~ '^[1-9][0-9]{0,8}$' THEN
            RETURN false;
        END IF;
        payment_ids := array_append(payment_ids, payment->>'id');
        received := received + (payment->>'amountPaise')::integer;
    END LOOP;
    RETURN received <= (p_payback->>'amountPaise')::integer;
END;
$$;

REVOKE EXECUTE ON FUNCTION bloom_web.valid_payback(jsonb, integer, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION bloom_web.valid_money_record(p_id text, p_kind text, p_value jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
    common_keys constant text[] := ARRAY['title','note','date','amountPaise','tags','paymentMethod'];
    allowed_keys text[];
    usage_based constant boolean := p_kind = 'subscription' AND coalesce(p_value->>'repeat' = 'as_needed',false);
BEGIN
    IF NOT bloom_web.valid_money_text(p_value->'title', 100) THEN RETURN false; END IF;
    IF p_value ? 'mode' AND (jsonb_typeof(p_value->'mode') IS DISTINCT FROM 'string'
        OR p_value->>'mode' NOT IN ('cash','debit_card','credit_card','upi','bank_transfer','other')) THEN
        RETURN false;
    END IF;
    IF p_kind = 'money_tag' THEN
        RETURN bloom_web.valid_money_id(p_id)
            AND p_value - ARRAY['title','archived','tagType'] = '{}'::jsonb
            AND jsonb_typeof(p_value->'archived') IS NOT DISTINCT FROM 'boolean'
            AND (NOT p_value ? 'tagType' OR (
                bloom_web.valid_money_text(p_value->'tagType', 40)
                AND p_value->>'tagType' !~ '[[:cntrl:]]'));
    END IF;
    IF p_kind IN ('payment_method', 'money_category') THEN
        RETURN bloom_web.valid_money_id(p_id)
            AND p_value - (ARRAY['title','archived'] || CASE WHEN p_kind = 'payment_method' THEN ARRAY['mode'] ELSE ARRAY[]::text[] END) = '{}'::jsonb
            AND jsonb_typeof(p_value->'archived') IS NOT DISTINCT FROM 'boolean';
    END IF;

    IF NOT bloom_web.valid_money_text(p_value->'note', 240, false)
        OR (CASE WHEN usage_based THEN p_value->'date' IS DISTINCT FROM 'null'::jsonb
            ELSE NOT bloom_web.valid_money_date(p_value->'date') END)
        OR (NOT (usage_based AND p_value->'amountPaise' IS NOT DISTINCT FROM 'null'::jsonb)
            AND (jsonb_typeof(p_value->'amountPaise') IS DISTINCT FROM 'number'
                 OR (p_value->>'amountPaise') !~ '^[0-9]{1,9}$'))
        OR NOT bloom_web.valid_money_references(p_value) THEN
        RETURN false;
    END IF;

    IF p_value ? 'category' AND (jsonb_typeof(p_value->'category') IS DISTINCT FROM 'string'
        OR NOT bloom_web.valid_money_id(p_value->>'category')) THEN
        RETURN false;
    END IF;

    IF p_value ? 'payer' AND (jsonb_typeof(p_value->'payer') IS DISTINCT FROM 'string'
        OR p_value->>'payer' !~ '^[a-zA-Z0-9-]{1,44}$') THEN
        RETURN false;
    END IF;
    IF p_kind = 'subscription' THEN
        allowed_keys := common_keys || ARRAY['type','repeat','archived'];
        RETURN bloom_web.valid_money_id(p_id)
            AND p_value ?& allowed_keys AND p_value - (allowed_keys || ARRAY['category','payer','mode']) = '{}'::jsonb
            AND bloom_web.valid_money_text(p_value->'type', 40)
            AND coalesce(p_value->>'repeat' IN ('weekly','monthly','quarterly','yearly','as_needed'), false)
            AND jsonb_typeof(p_value->'archived') IS NOT DISTINCT FROM 'boolean';
    END IF;

    allowed_keys := common_keys || ARRAY['subscription','period'];
    IF p_kind <> 'spend' OR NOT p_value ?& allowed_keys OR p_value - (allowed_keys || ARRAY['category','direction','payer','mode','credit','due','paidOn','shoppingSource','payback']) <> '{}'::jsonb
        OR (p_value ? 'direction' AND p_value->'direction' NOT IN ('"income"'::jsonb, '"expense"'::jsonb)) THEN
        RETURN false;
    END IF;
    IF p_value ? 'payback' AND (p_value->'subscription' IS DISTINCT FROM 'null'::jsonb
        OR p_value->>'direction' = 'income'
        OR NOT bloom_web.valid_payback(p_value->'payback', (p_value->>'amountPaise')::integer, p_value->>'date')) THEN
        RETURN false;
    END IF;
    IF p_value ? 'credit' THEN
        IF p_value->'credit' IS DISTINCT FROM 'true'::jsonb OR p_value->>'direction' = 'income'
            OR p_value->'subscription' IS DISTINCT FROM 'null'::jsonb
            OR (p_value ? 'due' AND (NOT bloom_web.valid_money_date(p_value->'due') OR p_value->>'due' < p_value->>'date'))
            OR (p_value ? 'paidOn' AND (NOT bloom_web.valid_money_date(p_value->'paidOn') OR p_value->>'paidOn' < p_value->>'date'))
        THEN RETURN false; END IF;
    ELSIF p_value ?| ARRAY['due','paidOn'] THEN RETURN false;
    END IF;
    IF p_value ? 'shoppingSource' AND (p_value->>'direction' = 'income'
        OR p_value->'subscription' IS DISTINCT FROM 'null'::jsonb
        OR jsonb_typeof(p_value->'shoppingSource') IS DISTINCT FROM 'string'
        OR p_value->>'shoppingSource' !~ '^[a-zA-Z0-9-]{1,150}$') THEN RETURN false;
    END IF;
    IF p_value->'subscription' = 'null'::jsonb AND p_value->'period' = 'null'::jsonb THEN
        RETURN bloom_web.valid_money_id(p_id);
    END IF;
    RETURN p_value->'direction' IS DISTINCT FROM '"income"'::jsonb
        AND jsonb_typeof(p_value->'subscription') = 'string'
        AND bloom_web.valid_money_id(p_value->>'subscription')
        AND (CASE WHEN p_value->'period' = 'null'::jsonb THEN bloom_web.valid_money_id(p_id)
             ELSE bloom_web.valid_money_date(p_value->'period')
               AND p_id = 'payment-' || (p_value->>'subscription') || '-' || (p_value->>'period') END);
END;
$$;

CREATE OR REPLACE FUNCTION bloom_web.monthly_totals(p_household uuid, p_zone text, p_start date, p_end date)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
    WITH money AS (
        SELECT value->>'direction' = 'income' AS is_income,
            value->>'subscription' IS NOT NULL AS is_subscription,
            (value->>'amountPaise')::bigint AS amount
        FROM bloom_web.records
        WHERE household_id = p_household AND kind = 'spend' AND NOT deleted
            AND value->>'date' >= to_char(p_start, 'YYYY-MM-DD')
            AND value->>'date' < to_char(p_end, 'YYYY-MM-DD')
    ), paybacks AS (
        SELECT coalesce(sum((payment->>'amountPaise')::bigint), 0) AS received
        FROM bloom_web.records
        CROSS JOIN LATERAL jsonb_array_elements(value->'payback'->'payments') AS entry(payment)
        WHERE household_id = p_household AND kind = 'spend' AND NOT deleted AND value ? 'payback'
            AND value->>'date' < to_char(p_end, 'YYYY-MM-DD')
            AND payment->>'date' >= to_char(p_start, 'YYYY-MM-DD')
            AND payment->>'date' < to_char(p_end, 'YYYY-MM-DD')
    ), completions AS (
        SELECT parent.kind,
            coalesce(((done.value->>'completedAt')::timestamptz AT TIME ZONE p_zone)::date,
                (done.value->>'date')::date) AS completed_on
        FROM bloom_web.records done
        JOIN bloom_web.records parent ON parent.household_id = done.household_id AND parent.id = done.value->>'item'
        WHERE done.household_id = p_household AND done.kind = 'completion' AND NOT done.deleted
            AND done.value @> '{"done":true}'
            AND parent.kind IN ('task', 'reminder') AND NOT parent.deleted
    ), activity AS (
        SELECT count(*) FILTER (WHERE kind = 'task') AS tasks,
            count(*) FILTER (WHERE kind = 'reminder') AS reminders
        FROM completions WHERE completed_on >= p_start AND completed_on < p_end
    ), prep AS (
        SELECT count(*) AS meals
        FROM bloom_web.records
        WHERE household_id = p_household AND kind = 'meal_log' AND NOT deleted AND value->>'prep' = 'done'
            AND ((value->>'prepAt')::timestamptz AT TIME ZONE p_zone)::date >= p_start
            AND ((value->>'prepAt')::timestamptz AT TIME ZONE p_zone)::date < p_end
    )
    SELECT jsonb_build_object(
        'incomePaise', coalesce(sum(amount) FILTER (WHERE is_income), 0),
        'expensePaise', coalesce(sum(amount) FILTER (WHERE is_income IS NOT TRUE), 0),
        'subscriptionPaise', coalesce(sum(amount) FILTER (WHERE is_subscription AND is_income IS NOT TRUE), 0),
        'paybacksReceivedPaise', (SELECT received FROM paybacks),
        'transactionCount', count(*),
        'tasksCompleted', (SELECT tasks FROM activity),
        'remindersCompleted', (SELECT reminders FROM activity),
        'mealsPrepared', (SELECT meals FROM prep)
    )
    FROM money;
$$;
