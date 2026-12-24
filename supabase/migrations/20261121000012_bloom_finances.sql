CREATE OR REPLACE FUNCTION bloom_web.valid_money_record(p_id text, p_kind text, p_value jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
    common_keys constant text[] := ARRAY['title','note','date','amountPaise','tags','paymentMethod'];
    allowed_keys text[];
BEGIN
    IF NOT bloom_web.valid_money_text(p_value->'title', 100) THEN RETURN false; END IF;
    IF p_value ? 'mode' AND (jsonb_typeof(p_value->'mode') IS DISTINCT FROM 'string'
        OR p_value->>'mode' NOT IN ('cash','debit_card','credit_card','upi','bank_transfer','other')) THEN
        RETURN false;
    END IF;
    IF p_kind IN ('money_tag', 'payment_method', 'money_category') THEN
        RETURN bloom_web.valid_money_id(p_id)
            AND p_value - (ARRAY['title','archived'] || CASE WHEN p_kind = 'payment_method' THEN ARRAY['mode'] ELSE ARRAY[]::text[] END) = '{}'::jsonb
            AND jsonb_typeof(p_value->'archived') IS NOT DISTINCT FROM 'boolean';
    END IF;

    IF NOT bloom_web.valid_money_text(p_value->'note', 240, false)
        OR NOT bloom_web.valid_money_date(p_value->'date')
        OR jsonb_typeof(p_value->'amountPaise') IS DISTINCT FROM 'number'
        OR (p_value->>'amountPaise') !~ '^[0-9]{1,9}$'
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
            AND coalesce(p_value->>'repeat' IN ('weekly','monthly','quarterly','yearly'), false)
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
        AND bloom_web.valid_money_date(p_value->'period')
        AND p_id = 'payment-' || (p_value->>'subscription') || '-' || (p_value->>'period');
END;
$$;

CREATE FUNCTION bloom_web.check_money_payer()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF NOT NEW.deleted AND NEW.kind IN ('spend', 'subscription') AND NEW.value ? 'payer'
        AND NOT EXISTS (
            SELECT 1 FROM bloom_web.households h WHERE h.id = NEW.household_id
                AND EXISTS (SELECT 1 FROM jsonb_array_elements(h.people) person
                    WHERE person->>'id' = NEW.value->>'payer')
        ) THEN
        RAISE EXCEPTION 'Choose a payer from this household' USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION bloom_web.check_money_payer() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER bloom_check_money_payer BEFORE INSERT OR UPDATE ON bloom_web.records
FOR EACH ROW WHEN (NEW.kind IN ('spend', 'subscription')) EXECUTE FUNCTION bloom_web.check_money_payer();

CREATE TABLE bloom_web.money_positions (
    household_id uuid NOT NULL REFERENCES bloom_web.households(id) ON DELETE CASCADE,
    id uuid NOT NULL,
    kind text NOT NULL CHECK(kind IN ('reserve', 'debt')),
    value jsonb NOT NULL,
    revision bigint NOT NULL DEFAULT 1 CHECK(revision > 0),
    PRIMARY KEY (household_id, id)
);
CREATE TABLE bloom_web.money_debt_payments (
    household_id uuid NOT NULL,
    position_id uuid NOT NULL,
    version bigint NOT NULL,
    amount integer NOT NULL CHECK(amount > 0),
    paid_on date NOT NULL,
    PRIMARY KEY (household_id, position_id, version),
    FOREIGN KEY (household_id,position_id) REFERENCES bloom_web.money_positions(household_id,id) ON DELETE CASCADE
);
ALTER TABLE bloom_web.money_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE bloom_web.money_debt_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bloom_web.money_positions, bloom_web.money_debt_payments FROM PUBLIC, anon, authenticated;

CREATE FUNCTION bloom_web.valid_position_amount(p_value jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
    SELECT coalesce(jsonb_typeof(p_value) = 'number' AND p_value::text ~ '^[0-9]{1,9}$', false)
$$;
REVOKE EXECUTE ON FUNCTION bloom_web.valid_position_amount(jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.bloom_money_positions()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'value', p.value,
        'revision', p.revision, 'payments', (
            SELECT coalesce(jsonb_agg(jsonb_build_object('amountPaise', payment.amount, 'date', payment.paid_on)
                ORDER BY payment.paid_on DESC, payment.version DESC), '[]'::jsonb)
            FROM (SELECT amount, paid_on, version FROM bloom_web.money_debt_payments
                WHERE household_id = family AND position_id = p.id ORDER BY paid_on DESC, version DESC LIMIT 12) payment
        )) ORDER BY p.value->>'title', p.id), '[]'::jsonb)
    FROM bloom_web.money_positions p WHERE p.household_id = family);
END;
$$;

CREATE FUNCTION public.bloom_money_save_position(p_id uuid, p_kind text, p_value jsonb, p_revision bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    IF p_id IS NULL OR p_kind IS NULL OR p_kind NOT IN ('reserve','debt') OR p_revision IS NULL OR p_revision < 0
        OR jsonb_typeof(p_value) IS DISTINCT FROM 'object' OR pg_column_size(p_value) > 1024
        OR NOT bloom_web.valid_money_text(p_value->'title', 100)
        OR NOT bloom_web.valid_position_amount(p_value->'balancePaise')
        OR jsonb_typeof(p_value->'archived') IS DISTINCT FROM 'boolean'
        OR NOT bloom_web.valid_money_date(p_value->'date')
        OR p_value - (ARRAY['title','balancePaise','date','archived'] || CASE WHEN p_kind = 'debt'
            THEN ARRAY['type','due','installmentPaise'] ELSE ARRAY[]::text[] END) <> '{}'::jsonb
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

CREATE FUNCTION public.bloom_money_pay_debt(p_id uuid, p_revision bigint, p_amount integer, p_date date, p_next_due date)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    family uuid := bloom_web.require_family_owner();
    old_balance integer;
BEGIN
    IF p_amount IS NULL OR p_amount <= 0 OR p_date IS NULL OR p_date NOT BETWEEN DATE '2000-01-01' AND DATE '9999-12-31'
        OR (p_next_due IS NOT NULL AND (p_next_due < p_date OR p_next_due > DATE '9999-12-31'))
    THEN RAISE EXCEPTION 'Enter an amount and a valid payment date' USING ERRCODE = '22023'; END IF;
    SELECT (value->>'balancePaise')::integer INTO old_balance FROM bloom_web.money_positions
        WHERE household_id=family AND id=p_id AND kind='debt' AND revision=p_revision AND NOT (value @> '{"archived":true}')
        FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'The balance changed. Reopen the dashboard before paying.' USING ERRCODE = '40001'; END IF;
    IF p_amount > old_balance THEN RAISE EXCEPTION 'Payment exceeds the outstanding balance' USING ERRCODE = '22023'; END IF;
    UPDATE bloom_web.money_positions SET revision=revision+1,
        value=(value - 'due') || jsonb_build_object('balancePaise',old_balance-p_amount,'date',p_date)
            || CASE WHEN p_next_due IS NOT NULL AND p_amount < old_balance
                THEN jsonb_build_object('due',p_next_due) ELSE '{}'::jsonb END
        WHERE household_id=family AND id=p_id AND revision=p_revision;
    INSERT INTO bloom_web.money_debt_payments(household_id,position_id,version,amount,paid_on)
        VALUES(family,p_id,p_revision+1,p_amount,p_date);
    RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.bloom_money_positions(), public.bloom_money_save_position(uuid,text,jsonb,bigint),
    public.bloom_money_pay_debt(uuid,bigint,integer,date,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_money_positions(), public.bloom_money_save_position(uuid,text,jsonb,bigint),
    public.bloom_money_pay_debt(uuid,bigint,integer,date,date) TO authenticated;
