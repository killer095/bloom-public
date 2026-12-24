-- Optional. Enable pg_cron and pg_net and configure the push function and Vault first.
SELECT cron.schedule('bloom-browser-push-v1','* * * * *',
    'SELECT bloom_web.request_push_tick()');
SELECT cron.schedule('bloom-browser-push-cleanup-v1','17 3 * * *', $cleanup$
    WITH old_deliveries AS (DELETE FROM bloom_web.push_deliveries WHERE day < current_date - 2)
    DELETE FROM cron.job_run_details
    WHERE coalesce(end_time,start_time) < now() - interval '7 days'
      AND jobid IN (SELECT jobid FROM cron.job
          WHERE jobname IN ('bloom-browser-push-v1','bloom-browser-push-cleanup-v1'));
$cleanup$);
