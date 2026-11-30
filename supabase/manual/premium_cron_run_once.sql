-- Runs the Premium daily job ONCE, now, before it is scheduled (and whenever a manual run is wanted).
-- Needs pg_net and the Vault secret premium_cron_secret (the same value as the Edge Function secret
-- PREMIUM_CRON_SECRET). The secret is read from the Vault inside the call: it is never in this text,
-- in cron.job or in any log written by this script.
-- After it, wait ~1 minute and run supabase/manual/premium_cron_monitor_readonly.sql:
-- http_responses must show 200 with {"voided":..,"rechecked":..,"failed":0} and cron_runs a new row.
do $$ begin
  if to_regnamespace('net') is null then raise exception 'pg_net is not installed: nothing was sent'; end if;
  if not exists (select 1 from vault.secrets where name = 'premium_cron_secret') then raise exception 'Vault secret premium_cron_secret is missing: nothing was sent'; end if;
end $$;
select net.http_post(
  url := 'https://rasonfawfsvyfhjkinbp.supabase.co/functions/v1/premium/cron',
  headers := jsonb_build_object('content-type', 'application/json',
    'x-lumeo-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'premium_cron_secret')),
  body := '{}'::jsonb, timeout_milliseconds := 120000) as request_id;
