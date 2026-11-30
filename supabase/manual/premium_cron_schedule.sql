-- Schedules the Premium daily job: every day at 06:17 UTC (03:17 in Brasilia), POST /premium/cron with the
-- secret read from the Vault at call time (docs/PREMIUM_BACKEND.md). Idempotent: an existing job with the
-- same name is replaced, nothing else is touched. Refuses to run without pg_cron, pg_net and the secret.
-- Run supabase/manual/premium_cron_run_once.sql first and check it answered 200 with failed = 0.
-- Undo: select cron.unschedule('lumeo-premium-daily');
do $$ begin
  if to_regnamespace('cron') is null then raise exception 'pg_cron is not installed: nothing was scheduled'; end if;
  if to_regnamespace('net') is null then raise exception 'pg_net is not installed: nothing was scheduled'; end if;
  if not exists (select 1 from vault.secrets where name = 'premium_cron_secret') then raise exception 'Vault secret premium_cron_secret is missing: nothing was scheduled'; end if;
end $$;
select cron.unschedule(jobid) from cron.job where jobname = 'lumeo-premium-daily';
select cron.schedule('lumeo-premium-daily', '17 6 * * *', $job$
  select net.http_post(
    url := 'https://rasonfawfsvyfhjkinbp.supabase.co/functions/v1/premium/cron',
    headers := jsonb_build_object('content-type', 'application/json',
      'x-lumeo-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'premium_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 120000);
$job$) as jobid;
select jobname, schedule, active from cron.job where jobname = 'lumeo-premium-daily';
