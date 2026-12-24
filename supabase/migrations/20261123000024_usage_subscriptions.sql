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
    IF p_kind <> 'spend' OR NOT p_value ?& allowed_keys OR p_value - (allowed_keys || ARRAY['category','direction','payer','mode','credit','due','paidOn','shoppingSource']) <> '{}'::jsonb
        OR (p_value ? 'direction' AND p_value->'direction' NOT IN ('"income"'::jsonb, '"expense"'::jsonb)) THEN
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
