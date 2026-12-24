CREATE TABLE bloom_web.weekly_reviews (
    household_id uuid NOT NULL REFERENCES bloom_web.households(id) ON DELETE CASCADE,
    week date NOT NULL CHECK (extract(isodow FROM week) = 1),
    generated_at timestamptz NOT NULL DEFAULT now(),
    summary jsonb NOT NULL,
    PRIMARY KEY (household_id, week)
);
ALTER TABLE bloom_web.weekly_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON bloom_web.weekly_reviews FROM PUBLIC, anon, authenticated;

CREATE FUNCTION bloom_web.generate_weekly_reviews(p_as_of timestamptz DEFAULT statement_timestamp(),
    p_only_household uuid DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE generated integer;
BEGIN
    WITH due AS (
        SELECT h.id, coalesce(tz.name,'UTC') AS zone,
            date_trunc('week', p_as_of AT TIME ZONE coalesce(tz.name,'UTC'))::date AS current_week
        FROM bloom_web.households h LEFT JOIN pg_catalog.pg_timezone_names tz ON tz.name=h.zone
        WHERE (p_only_household IS NULL OR h.id=p_only_household)
          AND EXISTS (SELECT 1 FROM bloom_web.members m JOIN auth.users u ON u.id=m.user_id
            WHERE m.household_id=h.id AND bloom_web.is_family_admin(h.id,m.user_id)
            AND coalesce(u.banned_until, '-infinity'::timestamptz) <= now())
    )
    INSERT INTO bloom_web.weekly_reviews(household_id,week,summary)
    SELECT id,current_week-7,bloom_web.monthly_totals(id,zone,current_week-7,current_week)
        || jsonb_build_object('previous',bloom_web.monthly_totals(id,zone,current_week-14,current_week-7))
    FROM due WHERE NOT EXISTS (SELECT 1 FROM bloom_web.weekly_reviews r WHERE r.household_id=due.id AND r.week=due.current_week-7)
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS generated = ROW_COUNT;
    RETURN generated;
END;
$$;

CREATE FUNCTION public.bloom_weekly_reviews()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE family uuid := bloom_web.require_family_owner();
BEGIN
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
         'week', to_char(r.week,'YYYY-MM-DD'), 'generatedAt', r.generated_at, 'summary', r.summary
      ) ORDER BY r.week DESC), '[]')
      FROM (SELECT * FROM bloom_web.weekly_reviews WHERE household_id=family ORDER BY week DESC LIMIT 12) r);
END;
$$;

REVOKE EXECUTE ON FUNCTION bloom_web.generate_weekly_reviews(timestamptz,uuid),
    public.bloom_weekly_reviews() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bloom_weekly_reviews() TO authenticated;
