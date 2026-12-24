-- Run after migration 20261125000030. All fixture changes roll back.
BEGIN;
INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
    ('00000000-0000-4000-8000-000000001001', 'month-owner@example.test', now()),
    ('00000000-0000-4000-8000-000000001002', 'month-member@example.test', now()),
    ('00000000-0000-4000-8000-000000001003', 'month-other@example.test', now());
INSERT INTO bloom_web.households (id, name, zone) VALUES
    ('00000000-0000-4000-8000-000000001010', 'Review Family One', 'Asia/Kolkata'),
    ('00000000-0000-4000-8000-000000001011', 'Review Family Two', 'UTC');
INSERT INTO bloom_web.members VALUES
    ('00000000-0000-4000-8000-000000001001', '00000000-0000-4000-8000-000000001010'),
    ('00000000-0000-4000-8000-000000001002', '00000000-0000-4000-8000-000000001010'),
    ('00000000-0000-4000-8000-000000001003', '00000000-0000-4000-8000-000000001011');
INSERT INTO bloom_web.family_owners VALUES
    ('00000000-0000-4000-8000-000000001010', '00000000-0000-4000-8000-000000001001'),
    ('00000000-0000-4000-8000-000000001011', '00000000-0000-4000-8000-000000001003');

INSERT INTO bloom_web.records (household_id, id, kind, value, deleted, rev, mutation)
SELECT '00000000-0000-4000-8000-000000001010', id, kind, value, deleted, rev, gen_random_uuid()
FROM (VALUES
    ('march-general', 'spend', '{"date":"2026-03-12","amountPaise":500,"title":"Fixture private vendor"}'::jsonb, false, 1),
    ('march-linked', 'spend', '{"date":"2026-03-14","amountPaise":300,"subscription":"sub"}', false, 2),
    ('march-income', 'spend', '{"date":"2026-03-31","direction":"income","amountPaise":1200}', false, 3),
    ('february-general', 'spend', '{"date":"2026-02-28","amountPaise":90,"payback":{"name":"Fixture private payer",
        "amountPaise":50,"payments":[{"id":"00000000-0000-4000-8000-000000001020","date":"2026-03-03","amountPaise":50}]}}', false, 4),
    ('april-general', 'spend', '{"date":"2026-04-01","amountPaise":999}', false, 5),
    ('deleted-spend', 'spend', '{}', true, 6),
    ('fixture-task', 'task', '{"title":"Fixture private task"}', false, 7),
    ('fixture-reminder', 'reminder', '{"title":"Fixture private reminder"}', false, 8),
    ('required-march', 'completion', '{"item":"fixture-reminder","person":"alex","done":true,"date":"2026-03-03"}', false, 9),
    ('required-only-april', 'completion', '{"item":"fixture-reminder","person":"sam","done":true,"date":"2026-03-04","completedAt":"2026-03-31T20:00:00.000Z"}', false, 10),
    ('task-march-undated', 'completion', '{"item":"fixture-task","done":true,"date":null,"completedAt":"2026-02-28T23:00:00.000Z"}', false, 11),
    ('task-february-legacy', 'completion', '{"item":"fixture-task","done":true,"date":"2026-02-27"}', false, 12),
    ('task-unknown-legacy', 'completion', '{"item":"fixture-task","done":true,"date":null}', false, 13),
    ('task-undone', 'completion', '{"item":"fixture-task","done":false,"date":"2026-03-01"}', false, 14),
    ('prep-done', 'meal_log', '{"prep":"done","date":"2026-02-28","prepAt":"2026-02-28T23:00:00.000Z","note":"Fixture private prep"}', false, 15),
    ('prep-skipped', 'meal_log', '{"prep":"skipped","date":"2026-03-29","prepAt":"2026-03-29T14:00:00.000Z"}', false, 16),
    ('prep-april', 'meal_log', '{"prep":"done","date":"2026-03-31","prepAt":"2026-03-31T20:00:00.000Z"}', false, 17)
) AS fixture(id, kind, value, deleted, rev);

DO $$
DECLARE fixture constant uuid := '00000000-0000-4000-8000-000000001010';
BEGIN
    IF bloom_web.generate_monthly_reviews('2026-03-31T20:00:00Z', fixture) <> 1 THEN
        RAISE EXCEPTION 'Monthly generation did not follow the household date';
    END IF;
    IF bloom_web.generate_monthly_reviews('2026-04-01T12:15:00Z', fixture) <> 0 THEN
        RAISE EXCEPTION 'A monthly generation retry created a second report';
    END IF;
    IF has_function_privilege('authenticated', 'bloom_web.generate_monthly_reviews(timestamptz,uuid)', 'EXECUTE')
        OR has_function_privilege('anon', 'public.bloom_monthly_reviews()', 'EXECUTE')
        OR has_table_privilege('authenticated', 'bloom_web.monthly_reviews', 'SELECT') THEN
        RAISE EXCEPTION 'Monthly scheduler or private table is exposed';
    END IF;
    IF to_regclass('cron.job') IS NOT NULL AND 'pg_cron' = ANY (regexp_split_to_array(
        current_setting('shared_preload_libraries'), '\s*,\s*')) THEN
        IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'bloom-monthly-reviews-v1'
            AND schedule = '15 12 1-3 * *' AND command = 'SELECT bloom_web.generate_monthly_reviews();' AND active) THEN
            RAISE EXCEPTION 'The automatic Bloom report job was not scheduled';
        END IF;
    END IF;
END;
$$;

SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000001001","role":"authenticated"}';
DO $$
DECLARE
    result jsonb := public.bloom_monthly_reviews();
    review jsonb := result->'reviews'->0;
    expected jsonb := '{"incomePaise":1200,"expensePaise":800,"subscriptionPaise":300,"paybacksReceivedPaise":50,"transactionCount":3,
        "tasksCompleted":1,"remindersCompleted":1,"mealsPrepared":1,
        "previous":{"incomePaise":0,"expensePaise":90,"subscriptionPaise":0,"paybacksReceivedPaise":0,"transactionCount":1,
        "tasksCompleted":1,"remindersCompleted":0,"mealsPrepared":0}}';
BEGIN
    IF (result->>'owner')::boolean IS DISTINCT FROM true OR jsonb_array_length(result->'reviews') <> 1
        OR review->>'month' IS DISTINCT FROM '2026-03'
        OR review->'summary' IS DISTINCT FROM expected OR review->>'seenAt' IS NOT NULL THEN
        RAISE EXCEPTION 'Monthly aggregation, notification privacy, or initial receipt failed: %', review;
    END IF;
    IF public.bloom_monthly_review_seen('2026-02') IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'A nonexistent report allowed a read receipt';
    END IF;
    IF public.bloom_monthly_review_seen('2026-03') IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'The owner could not record a read receipt';
    END IF;
    IF public.bloom_monthly_review_seen('2026-03') IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'The owner could not retry a read receipt';
    END IF;
    IF (public.bloom_monthly_reviews()->'reviews'->0->>'seenAt') IS NULL THEN
        RAISE EXCEPTION 'Monthly read receipt was not scoped or retry-safe';
    END IF;
END;
$$;

SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000001002","role":"authenticated"}';
DO $$
BEGIN
    IF public.bloom_monthly_reviews() IS DISTINCT FROM '{"owner":false,"reviews":[]}'::jsonb THEN
        RAISE EXCEPTION 'A household member received an owner-only report';
    END IF;
    BEGIN
        PERFORM public.bloom_monthly_review_seen('2026-03');
        RAISE EXCEPTION 'A household member could mark an owner report read';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
END;
$$;

SET LOCAL "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000001003","role":"authenticated"}';
DO $$
BEGIN
    IF public.bloom_monthly_reviews() IS DISTINCT FROM '{"owner":true,"reviews":[]}'::jsonb
        OR public.bloom_monthly_review_seen('2026-03') IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'A second household owner could access the fixture report';
    END IF;
END;
$$;

ROLLBACK;
SELECT 'Automatic monthly reviews, owner receipts, and household isolation passed' AS result;
