BEGIN;
INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
 ('82100000-0000-4000-8000-000000000001','finance-owner@example.test',now()),
 ('82100000-0000-4000-8000-000000000002','finance-member@example.test',now());
INSERT INTO bloom_web.households(id,name,people) VALUES
 ('82100000-0000-4000-8000-000000000003','Synthetic Finance','[{"id":"alex","name":"Alex"}]');
INSERT INTO bloom_web.members(user_id,household_id) VALUES
 ('82100000-0000-4000-8000-000000000001','82100000-0000-4000-8000-000000000003'),
 ('82100000-0000-4000-8000-000000000002','82100000-0000-4000-8000-000000000003');
INSERT INTO bloom_web.family_owners (household_id,owner_id)
VALUES('82100000-0000-4000-8000-000000000003','82100000-0000-4000-8000-000000000001');
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims"='{"sub":"82100000-0000-4000-8000-000000000001","role":"authenticated"}';
DO $$
DECLARE
    position constant uuid := '82100000-0000-4000-8000-000000000004';
    entry constant text := '82100000-0000-4000-8000-000000000005';
    bank constant text := '82100000-0000-4000-8000-000000000007';
    reserve constant uuid := '82100000-0000-4000-8000-000000000008';
    purchase constant jsonb := '{"title":"Synthetic purchase","note":"","date":"2026-11-21","amountPaise":1500,
        "tags":[],"paymentMethod":null,"subscription":null,"period":null,"mode":"upi","payer":"alex",
        "credit":true,"due":"2026-11-28","shoppingSource":"local-grocery"}';
    accepted jsonb;
    balance constant jsonb := '{"openingPaise":100000,"closingPaise":121000,"otherInPaise":0,"otherOutPaise":0,"note":"Statement"}';
BEGIN
    SELECT public.bloom_web_sync(0,jsonb_build_array(jsonb_build_object('id',entry,'kind','spend','value',purchase,
        'base',0,'mutation',gen_random_uuid(),'deleted',false)))->'results'->0 INTO accepted;
    IF accepted->>'status' <> 'accepted' OR accepted->'row'->'value' <> purchase THEN
        RAISE EXCEPTION 'Credit purchase fields did not sync';
    END IF;
    BEGIN
        PERFORM public.bloom_web_sync(0,jsonb_build_array(jsonb_build_object(
            'id','82100000-0000-4000-8000-000000000006','kind','spend','value',purchase || '{"payer":"outsider"}',
            'base',0,'mutation',gen_random_uuid(),'deleted',false)));
        RAISE EXCEPTION 'Invalid household profile was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    PERFORM public.bloom_money_save_position(position,'debt',
        '{"title":"HDFC *2345","type":"emi","date":"2026-11-22","balancePaise":150000,"installmentPaise":50000,"archived":false}',0);
    PERFORM public.bloom_money_pay_debt(position,1,50000,'2026-11-23','2026-12-23');
    IF NOT (public.bloom_money_positions() @> '[{"value":{"balancePaise":100000,"due":"2026-12-23"},
        "payments":[{"amountPaise":50000,"date":"2026-11-23"}]}]') THEN
        RAISE EXCEPTION 'Debt balance or recorded payment is incorrect';
    END IF;
    BEGIN
        PERFORM public.bloom_money_pay_debt(position,1,50000,'2026-11-23','2026-12-23');
        RAISE EXCEPTION 'A stale payment reduced debt twice';
    EXCEPTION WHEN serialization_failure THEN NULL;
    END;
    accepted := public.bloom_web_sync(0,jsonb_build_array(jsonb_build_object('id',bank,'kind','payment_method',
        'value','{"title":"Synthetic bank","mode":"bank_transfer","accountType":"current","archived":false}'::jsonb,
        'base',0,'mutation',gen_random_uuid(),'deleted',false)))->'results'->0;
    IF accepted->>'status' IS DISTINCT FROM 'accepted' OR accepted#>>'{row,value,accountType}' IS DISTINCT FROM 'current' THEN
        RAISE EXCEPTION 'Bank account type was not retained';
    END IF;
    DECLARE
        repayment_id constant text := '82100000-0000-4000-8000-000000000011';
        repayment_purchase constant jsonb := '{"title":"Repayment test","note":"","date":"2026-11-21","amountPaise":1500,"tags":[],
            "paymentMethod":null,"subscription":null,"period":null,"payback":{"name":"Synthetic","amountPaise":1500,
            "payments":[{"id":"82100000-0000-4000-8000-000000000012","date":"2026-11-23","amountPaise":750,"mode":"upi","paymentMethod":"82100000-0000-4000-8000-000000000007"}]}}';
    BEGIN
        accepted := public.bloom_web_sync(0,jsonb_build_array(jsonb_build_object('id',repayment_id,'kind','spend',
            'value',repayment_purchase,'base',0,'mutation',gen_random_uuid(),'deleted',false)))->'results'->0;
        IF accepted->>'status' IS DISTINCT FROM 'accepted' OR accepted#>>'{row,value,payback,payments,0,paymentMethod}' IS DISTINCT FROM bank THEN
            RAISE EXCEPTION 'Receiving account was not retained';
        END IF;
        BEGIN
            PERFORM public.bloom_web_sync(0,jsonb_build_array(jsonb_build_object('id',repayment_id,'kind','spend',
                'value',jsonb_set(repayment_purchase,'{payback,payments,0,paymentMethod}',to_jsonb(entry)),
                'base',accepted->'row'->'rev','mutation',gen_random_uuid(),'deleted',false)));
            RAISE EXCEPTION 'Non-account repayment destination was accepted';
        EXCEPTION WHEN invalid_parameter_value THEN NULL;
        END;
    END;
    PERFORM public.bloom_money_add_transfer('82100000-0000-4000-8000-000000000009',bank,'cash','2026-11-23',7500,'Withdrawal');
    PERFORM public.bloom_money_add_transfer('82100000-0000-4000-8000-000000000009',bank,'cash','2026-11-23',7500,'Withdrawal');
    IF jsonb_array_length(public.bloom_money_transfers('2026-11-01')) <> 1 OR NOT (
        public.bloom_money_transfers('2026-11-01') @> '[{"destination":"cash","amountPaise":7500}]') THEN
        RAISE EXCEPTION 'Transfer did not survive idempotent retry';
    END IF;
    BEGIN
        PERFORM public.bloom_money_add_transfer('82100000-0000-4000-8000-000000000010',bank,bank,'2026-11-23',7500,'Same account');
        RAISE EXCEPTION 'A transfer to the same account was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    PERFORM public.bloom_money_remove_transfer('82100000-0000-4000-8000-000000000009');
    IF public.bloom_money_transfers('2026-11-01') <> '[]'::jsonb THEN RAISE EXCEPTION 'Transfer removal failed'; END IF;
    PERFORM public.bloom_money_save_position(reserve,'reserve',
        '{"title":"Synthetic deposit","type":"deposit","institution":"Bank","note":"Renewal",
          "date":"2026-11-22","balancePaise":1250000000,"archived":false}',0);
    IF NOT (public.bloom_money_positions() @> '[{"value":{"type":"deposit","balancePaise":1250000000,"institution":"Bank"}}]') THEN
        RAISE EXCEPTION 'Asset details or larger balances were not saved';
    END IF;
    PERFORM public.bloom_money_save_month_balance(bank,'2026-11-01',balance,0);
    PERFORM public.bloom_money_save_month_balance('cash','2026-11-01',balance || '{"openingPaise":null}',0);
    IF NOT (public.bloom_money_month_balances('2026-12-01') @>
        jsonb_build_array(jsonb_build_object('source',bank,'month','2026-11-01','value',balance,'revision',1))) THEN
        RAISE EXCEPTION 'The preceding month balance did not survive';
    END IF;
    BEGIN
        PERFORM public.bloom_money_save_month_balance(bank,'2026-11-01',balance,0);
        RAISE EXCEPTION 'A stale balance write succeeded';
    EXCEPTION WHEN serialization_failure THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_money_save_month_balance('cash','2026-12-01',balance || '{"openingPaise":-1}',0);
        RAISE EXCEPTION 'A negative cash balance was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_money_save_month_balance(entry,'2026-11-01',balance,0);
        RAISE EXCEPTION 'A non-account source was accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
END;
$$;
SET LOCAL "request.jwt.claims"='{"sub":"82100000-0000-4000-8000-000000000002","role":"authenticated"}';
DO $$
BEGIN
    BEGIN
        PERFORM public.bloom_money_positions();
        RAISE EXCEPTION 'A household member could read private balances';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_money_month_balances('2026-11-01');
        RAISE EXCEPTION 'A regular household member could read monthly balances';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_money_save_month_balance('cash','2026-11-01','{}',0);
        RAISE EXCEPTION 'A regular household member could modify balances';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_money_transfers('2026-11-01');
        RAISE EXCEPTION 'A regular household member could read transfers';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
        PERFORM public.bloom_money_add_transfer('82100000-0000-4000-8000-000000000009','cash',
            '82100000-0000-4000-8000-000000000007','2026-11-23',7500,'Withdrawal');
        RAISE EXCEPTION 'A regular household member could create transfers';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    IF public.bloom_web_sync(0,'[]')->'changes' @> '[{"value":{"title":"HDFC *2345"}}]' THEN
        RAISE EXCEPTION 'Private balances leaked into regular planner sync';
    END IF;
END;
$$;
ROLLBACK;
SELECT 'Payer, credit purchases, debt payment retries and admin isolation passed' AS result;
