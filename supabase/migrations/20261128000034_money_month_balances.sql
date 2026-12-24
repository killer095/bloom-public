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
            AND p_value - (ARRAY['title','archived'] || CASE WHEN p_kind = 'payment_method' THEN ARRAY['mode','accountType','bankAccount'] ELSE ARRAY[]::text[] END) = '{}'::jsonb
            AND jsonb_typeof(p_value->'archived') IS NOT DISTINCT FROM 'boolean'
            AND (NOT p_value ? 'accountType' OR coalesce(
                p_value->>'mode' IN ('bank_transfer','upi')
                AND p_value->>'accountType' IN ('savings','current','salary','overdraft','other'), false))
            AND (NOT p_value ? 'bankAccount' OR coalesce(
                p_value->>'mode' = 'debit_card' AND p_value->>'bankAccount' <> p_id
                AND bloom_web.valid_money_id(p_value->>'bankAccount'), false));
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

CREATE OR REPLACE FUNCTION public.bloom_money_save_position(p_id uuid, p_kind text, p_value jsonb, p_revision bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    IF p_id IS NULL OR p_kind IS NULL OR p_kind NOT IN ('reserve','debt') OR p_revision IS NULL OR p_revision < 0
        OR jsonb_typeof(p_value) IS DISTINCT FROM 'object' OR pg_column_size(p_value) > 1024
        OR NOT bloom_web.valid_money_text(p_value->'title', 100)
        OR (CASE WHEN p_kind = 'reserve' THEN NOT coalesce(jsonb_typeof(p_value->'balancePaise') = 'number'
            AND p_value->>'balancePaise' ~ '^[0-9]{1,12}$', false)
            ELSE NOT bloom_web.valid_position_amount(p_value->'balancePaise') END)
        OR jsonb_typeof(p_value->'archived') IS DISTINCT FROM 'boolean'
        OR NOT bloom_web.valid_money_date(p_value->'date')
        OR p_value - (ARRAY['title','balancePaise','date','archived'] || CASE WHEN p_kind = 'debt'
            THEN ARRAY['type','due','installmentPaise'] ELSE ARRAY['type','institution','note'] END) <> '{}'::jsonb
        OR (p_kind = 'reserve' AND (
            (p_value ? 'type' AND NOT coalesce(p_value->>'type' IN ('cash','bank','deposit','investment','gold','property','other'),false))
            OR (p_value ? 'institution' AND NOT bloom_web.valid_money_text(p_value->'institution', 80))
            OR (p_value ? 'note' AND NOT bloom_web.valid_money_text(p_value->'note', 160, false))))
        OR (p_kind = 'debt' AND (NOT coalesce(p_value->>'type' IN ('loan','emi','card','supplier','other'), false)
            OR (p_value ? 'due' AND NOT bloom_web.valid_money_date(p_value->'due'))
            OR (p_value ? 'installmentPaise' AND NOT bloom_web.valid_position_amount(p_value->'installmentPaise'))))
    THEN RAISE EXCEPTION 'Invalid balance or obligation' USING ERRCODE = '22023'; END IF;
    IF p_revision = 0 THEN
        INSERT INTO bloom_web.money_positions(household_id,id,kind,value) VALUES(family,p_id,p_kind,p_value)
        ON CONFLICT DO NOTHING;
    ELSE
        UPDATE bloom_web.money_positions SET value=p_value, revision=revision+1
        WHERE household_id=family AND id=p_id AND kind=p_kind AND revision=p_revision;
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'The balance changed. Reopen the dashboard before editing.' USING ERRCODE = '40001'; END IF;
    RETURN true;
END;
$$;

-- Balances stay out of the shared planner stream and are visible only to family admins.
CREATE TABLE bloom_web.money_month_balances (
    household_id uuid NOT NULL REFERENCES bloom_web.households(id) ON DELETE CASCADE,
    source text NOT NULL,
    month date NOT NULL CHECK (extract(day FROM month) = 1),
    value jsonb NOT NULL,
    revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
    PRIMARY KEY (household_id, month, source)
);
ALTER TABLE bloom_web.money_month_balances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bloom_web.money_month_balances FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.bloom_money_month_balances(p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    IF p_month IS NULL OR p_month NOT BETWEEN DATE '2000-01-01' AND DATE '9999-12-01'
        OR extract(day FROM p_month) <> 1 THEN
        RAISE EXCEPTION 'Choose a valid month' USING ERRCODE = '22023';
    END IF;
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('source', b.source, 'month', b.month,
        'value', b.value, 'revision', b.revision) ORDER BY b.month DESC,b.source), '[]'::jsonb)
        FROM bloom_web.money_month_balances b WHERE b.household_id=family
        AND b.month IN (p_month, (p_month - interval '1 month')::date));
END;
$$;

CREATE FUNCTION public.bloom_money_save_month_balance(p_source text, p_month date, p_value jsonb, p_revision bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    IF p_source IS NULL OR (p_source <> 'cash' AND NOT EXISTS (
        SELECT 1 FROM bloom_web.records r WHERE r.household_id=family AND r.id=p_source
            AND r.kind='payment_method' AND NOT r.deleted AND r.value->>'mode' IN ('bank_transfer','upi')
    )) OR p_month IS NULL OR p_month NOT BETWEEN DATE '2000-01-01' AND DATE '9999-12-01'
        OR extract(day FROM p_month) <> 1 OR p_revision IS NULL OR p_revision < 0
        OR jsonb_typeof(p_value) IS DISTINCT FROM 'object' OR pg_column_size(p_value) > 1024
        OR NOT p_value ?& ARRAY['openingPaise','closingPaise','otherInPaise','otherOutPaise','note']
        OR p_value - ARRAY['openingPaise','closingPaise','otherInPaise','otherOutPaise','note'] <> '{}'::jsonb
        OR NOT bloom_web.valid_money_text(p_value->'note',160,false)
    THEN RAISE EXCEPTION 'Invalid monthly balance or account' USING ERRCODE = '22023'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(p_value) AS field(key, amount) WHERE field.key <> 'note' AND NOT (
        field.amount = 'null'::jsonb AND field.key IN ('openingPaise','closingPaise')
        OR jsonb_typeof(field.amount) = 'number' AND (
            field.amount::text ~ '^[0-9]{1,12}$'
            OR p_source <> 'cash' AND field.key IN ('openingPaise','closingPaise') AND field.amount::text ~ '^-[0-9]{1,12}$'
        )
    )) THEN RAISE EXCEPTION 'Invalid balance amount' USING ERRCODE = '22023'; END IF;
    IF p_revision = 0 THEN
        INSERT INTO bloom_web.money_month_balances(household_id,source,month,value)
        VALUES(family,p_source,p_month,p_value) ON CONFLICT DO NOTHING;
    ELSE
        UPDATE bloom_web.money_month_balances SET value=p_value, revision=revision+1
        WHERE household_id=family AND source=p_source AND month=p_month AND revision=p_revision;
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'The balance changed. Reopen the month before saving.' USING ERRCODE = '40001'; END IF;
    RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.bloom_money_month_balances(date),
    public.bloom_money_save_month_balance(text,date,jsonb,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_money_month_balances(date),
    public.bloom_money_save_month_balance(text,date,jsonb,bigint) TO authenticated;
