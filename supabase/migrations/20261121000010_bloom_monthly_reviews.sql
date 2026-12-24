-- Reports and read receipts are deliberately outside the shared planner stream.
CREATE TABLE bloom_web.monthly_reviews (
    household_id uuid NOT NULL REFERENCES bloom_web.households (id) ON DELETE CASCADE,
    month date NOT NULL CHECK (extract(day FROM month) = 1),
    generated_at timestamptz NOT NULL DEFAULT now(),
    summary jsonb NOT NULL,
    PRIMARY KEY (household_id, month)
);

CREATE TABLE bloom_web.monthly_review_reads (
    household_id uuid NOT NULL,
    month date NOT NULL,
    owner_id uuid NOT NULL REFERENCES bloom_web.members (user_id) ON DELETE CASCADE,
    seen_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (household_id, month, owner_id),
    FOREIGN KEY (household_id, month)
        REFERENCES bloom_web.monthly_reviews (household_id, month) ON DELETE CASCADE
);

ALTER TABLE bloom_web.monthly_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE bloom_web.monthly_review_reads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bloom_web.monthly_reviews, bloom_web.monthly_review_reads FROM PUBLIC, anon, authenticated;

CREATE FUNCTION bloom_web.monthly_totals(p_household uuid, p_zone text, p_start date, p_end date)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
    WITH money AS (
        SELECT value->>'direction' = 'income' AS is_income,
            value->>'subscription' IS NOT NULL AS is_subscription,
            (value->>'amountPaise')::bigint AS amount
        FROM bloom_web.records
        WHERE household_id = p_household AND kind = 'spend' AND NOT deleted
            AND value->>'date' >= to_char(p_start, 'YYYY-MM-DD')
            AND value->>'date' < to_char(p_end, 'YYYY-MM-DD')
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
        'transactionCount', count(*),
        'tasksCompleted', (SELECT tasks FROM activity),
        'remindersCompleted', (SELECT reminders FROM activity),
        'mealsPrepared', (SELECT meals FROM prep)
    )
    FROM money;
$$;

CREATE FUNCTION bloom_web.generate_monthly_reviews(p_as_of timestamptz DEFAULT statement_timestamp(),
    p_only_household uuid DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE generated integer;
BEGIN
    WITH households AS (
        SELECT h.id, coalesce(tz.name, 'UTC') AS zone,
            date_trunc('month', p_as_of AT TIME ZONE coalesce(tz.name, 'UTC'))::date AS current_month
        FROM bloom_web.households h
        LEFT JOIN pg_catalog.pg_timezone_names tz ON tz.name = h.zone
        WHERE (p_only_household IS NULL OR h.id = p_only_household)
            AND EXISTS (SELECT 1 FROM bloom_web.members m
            WHERE m.household_id = h.id AND
                EXISTS (SELECT 1 FROM bloom_web.family_owners o WHERE o.household_id = h.id AND o.owner_id = m.user_id))
    ), due AS (
        SELECT id, zone, current_month, (current_month - interval '1 month')::date AS month,
            (current_month - interval '2 months')::date AS prior_month
        FROM households
    )
    INSERT INTO bloom_web.monthly_reviews (household_id, month, summary)
    SELECT id, due.month, bloom_web.monthly_totals(id, zone, due.month, current_month)
        || jsonb_build_object('previous', bloom_web.monthly_totals(id, zone, prior_month, due.month))
    FROM due
    WHERE NOT EXISTS (
        SELECT 1 FROM bloom_web.monthly_reviews r WHERE r.household_id = due.id AND r.month = due.month
    )
    ON CONFLICT (household_id, month) DO NOTHING;
    GET DIAGNOSTICS generated = ROW_COUNT;
    RETURN generated;
END;
$$;

REVOKE EXECUTE ON FUNCTION bloom_web.monthly_totals(uuid, text, date, date),
    bloom_web.generate_monthly_reviews(timestamptz, uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.bloom_monthly_reviews()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid;
BEGIN
    BEGIN
        family := bloom_web.require_family_owner();
    EXCEPTION WHEN insufficient_privilege THEN
        RETURN jsonb_build_object('owner', false, 'reviews', '[]'::jsonb);
    END;
    RETURN jsonb_build_object('owner', true, 'reviews', (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
            'month', to_char(review.month, 'YYYY-MM'),
            'generatedAt', review.generated_at,
            'seenAt', receipt.seen_at,
            'summary', review.summary
        ) ORDER BY review.month DESC), '[]'::jsonb)
        FROM (
            SELECT r.month, r.generated_at, r.summary
            FROM bloom_web.monthly_reviews r WHERE r.household_id = family
            ORDER BY r.month DESC LIMIT 12
        ) review
        LEFT JOIN bloom_web.monthly_review_reads receipt ON receipt.household_id = family
            AND receipt.month = review.month AND receipt.owner_id = auth.uid()
    ));
END;
$$;

CREATE FUNCTION public.bloom_monthly_review_seen(p_month text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    family uuid := bloom_web.require_family_owner();
    review_month date;
BEGIN
    IF p_month IS NULL OR p_month !~ '^[2-9][0-9]{3}-(0[1-9]|1[0-2])$' THEN
        RAISE EXCEPTION 'Invalid report month' USING ERRCODE = '22023';
    END IF;
    review_month := (p_month || '-01')::date;
    INSERT INTO bloom_web.monthly_review_reads (household_id, month, owner_id)
    SELECT r.household_id, r.month, auth.uid()
    FROM bloom_web.monthly_reviews r WHERE r.household_id = family AND r.month = review_month
    ON CONFLICT DO NOTHING;
    RETURN EXISTS (SELECT 1 FROM bloom_web.monthly_review_reads r
        WHERE r.household_id = family AND r.month = review_month AND r.owner_id = auth.uid());
END;
$$;

REVOKE EXECUTE ON FUNCTION public.bloom_monthly_reviews(),
    public.bloom_monthly_review_seen(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_monthly_reviews(),
    public.bloom_monthly_review_seen(text) TO authenticated;
