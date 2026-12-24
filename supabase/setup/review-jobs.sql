-- Optional. Run after enabling pg_cron in the Supabase Database Extensions page.
SELECT cron.schedule('bloom-monthly-reviews-v1','15 12 1-3 * *',
    'SELECT bloom_web.generate_monthly_reviews()');
SELECT cron.schedule('bloom-weekly-reviews-v1','15 12 * * 1,2',
    'SELECT bloom_web.generate_weekly_reviews()');
