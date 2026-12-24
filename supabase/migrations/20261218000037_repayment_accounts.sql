CREATE OR REPLACE FUNCTION bloom_web.valid_payback(p_payback jsonb, p_expense_amount integer, p_expense_date text)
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
            OR payment - ARRAY['id','date','amountPaise','mode','paymentMethod'] <> '{}'::jsonb
            OR jsonb_typeof(payment->'id') IS DISTINCT FROM 'string'
            OR NOT bloom_web.valid_money_id(payment->>'id')
            OR payment->>'id' = ANY(payment_ids)
            OR NOT bloom_web.valid_money_date(payment->'date')
            OR payment->>'date' < p_expense_date
            OR jsonb_typeof(payment->'amountPaise') IS DISTINCT FROM 'number'
            OR payment->>'amountPaise' !~ '^[1-9][0-9]{0,8}$' THEN
            RETURN false;
        END IF;
        -- Legacy repayments had neither a receiving mode nor account.
        IF payment ? 'mode' THEN
            IF jsonb_typeof(payment->'mode') IS DISTINCT FROM 'string'
                OR payment->>'mode' NOT IN ('cash','upi','bank_transfer','other') THEN
                RETURN false;
            END IF;
            IF payment->>'mode' IN ('upi','bank_transfer') THEN
                IF jsonb_typeof(payment->'paymentMethod') IS DISTINCT FROM 'string'
                    OR NOT bloom_web.valid_money_id(payment->>'paymentMethod') THEN
                    RETURN false;
                END IF;
            ELSIF payment ? 'paymentMethod' THEN RETURN false;
            END IF;
        ELSIF payment ? 'paymentMethod' THEN RETURN false;
        END IF;
        payment_ids := array_append(payment_ids, payment->>'id');
        received := received + (payment->>'amountPaise')::integer;
    END LOOP;
    RETURN received <= (p_payback->>'amountPaise')::integer;
END;
$$;

CREATE FUNCTION bloom_web.check_repayment_account()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
    IF NOT NEW.deleted AND NEW.kind = 'spend' AND NEW.value ? 'payback' THEN
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.value->'payback'->'payments') AS p(payment)
            WHERE p.payment ? 'paymentMethod' AND NOT EXISTS (
                SELECT 1 FROM bloom_web.records r WHERE r.household_id=NEW.household_id
                    AND r.id=p.payment->>'paymentMethod' AND r.kind='payment_method'
                    AND NOT r.deleted AND r.value->>'mode' IN ('upi','bank_transfer')
            )) THEN RAISE EXCEPTION 'Choose a receiving bank account in this household' USING ERRCODE = '22023';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION bloom_web.check_repayment_account() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER bloom_check_repayment_account BEFORE INSERT OR UPDATE ON bloom_web.records
FOR EACH ROW WHEN (NEW.kind = 'spend') EXECUTE FUNCTION bloom_web.check_repayment_account();

-- Account transfers are admin ledger movements, separate from household spending and income.
CREATE TABLE bloom_web.money_transfers (
    household_id uuid NOT NULL REFERENCES bloom_web.households(id) ON DELETE CASCADE,
    id uuid NOT NULL,
    source text NOT NULL,
    destination text NOT NULL,
    transferred_on date NOT NULL,
    amount_paise bigint NOT NULL CHECK (amount_paise BETWEEN 1 AND 999999999999),
    note text NOT NULL,
    deleted boolean NOT NULL DEFAULT false,
    PRIMARY KEY (household_id,id),
    CHECK (source <> destination)
);
CREATE INDEX bloom_money_transfers_month ON bloom_web.money_transfers(household_id,transferred_on) WHERE NOT deleted;
ALTER TABLE bloom_web.money_transfers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bloom_web.money_transfers FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.bloom_money_transfers(p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    IF p_month IS NULL OR p_month NOT BETWEEN DATE '2000-01-01' AND DATE '9999-12-01' OR extract(day FROM p_month) <> 1 THEN
        RAISE EXCEPTION 'Choose a valid month' USING ERRCODE = '22023';
    END IF;
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'source', t.source,
        'destination', t.destination, 'date', t.transferred_on, 'amountPaise', t.amount_paise, 'note', t.note)
        ORDER BY t.transferred_on DESC, t.id), '[]'::jsonb) FROM bloom_web.money_transfers t
        WHERE t.household_id=family AND NOT t.deleted AND t.transferred_on >= p_month
        AND t.transferred_on < p_month + interval '1 month');
END;
$$;

CREATE FUNCTION public.bloom_money_add_transfer(p_id uuid, p_source text, p_destination text, p_date date, p_amount bigint, p_note text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    IF p_id IS NULL OR p_source IS NULL OR p_destination IS NULL OR p_source=p_destination
        OR p_date IS NULL OR p_date < DATE '2000-01-01'
        OR p_date > (SELECT (statement_timestamp() AT TIME ZONE h.zone)::date FROM bloom_web.households h WHERE h.id=family)
        OR p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 999999999999
        OR p_note IS NULL OR NOT bloom_web.valid_money_text(to_jsonb(p_note),160,false)
        OR EXISTS (SELECT 1 FROM unnest(ARRAY[p_source,p_destination]) AS a(source) WHERE a.source <> 'cash'
            AND NOT EXISTS (SELECT 1 FROM bloom_web.records r WHERE r.household_id=family AND r.id=a.source
                AND r.kind='payment_method' AND NOT r.deleted AND r.value->>'mode' IN ('bank_transfer','upi')
                AND NOT r.value @> '{"archived":true}')) THEN
        RAISE EXCEPTION 'Choose two different active accounts and a valid transfer' USING ERRCODE = '22023';
    END IF;
    INSERT INTO bloom_web.money_transfers(household_id,id,source,destination,transferred_on,amount_paise,note)
    VALUES(family,p_id,p_source,p_destination,p_date,p_amount,p_note) ON CONFLICT DO NOTHING;
    IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM bloom_web.money_transfers t WHERE t.household_id=family AND t.id=p_id
        AND NOT t.deleted AND t.source=p_source AND t.destination=p_destination AND t.transferred_on=p_date
        AND t.amount_paise=p_amount AND t.note=p_note) THEN
        RAISE EXCEPTION 'This transfer already changed. Reopen before saving.' USING ERRCODE = '40001';
    END IF;
    RETURN true;
END;
$$;

CREATE FUNCTION public.bloom_money_remove_transfer(p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    UPDATE bloom_web.money_transfers SET deleted=true WHERE household_id=family AND id=p_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Transfer unavailable' USING ERRCODE = '22023'; END IF;
    RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.bloom_money_transfers(date), public.bloom_money_add_transfer(uuid,text,text,date,bigint,text),
    public.bloom_money_remove_transfer(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_money_transfers(date), public.bloom_money_add_transfer(uuid,text,text,date,bigint,text),
    public.bloom_money_remove_transfer(uuid) TO authenticated;
