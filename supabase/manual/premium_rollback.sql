-- Undoes supabase/migrations/202611020001_premium_backend.sql: removes the daily job (if it was
-- scheduled) and the whole "premium" schema. Nothing of the Lumeo web is touched.
--
-- ATTENTION: it erases EVERY Premium record (purchases linked to accounts, deletion requests and
-- their guards). Before real purchases exist that is harmless: Google Play keeps the purchases and
-- the app sends them again. Afterwards, export the schema first (Supabase's free plan keeps no
-- backups) and prefer the switches: purchases_enabled = false and the base plan deactivated in
-- Play Console. Run it in the SQL Editor only with the person responsible's authorization.

begin;

do $$ begin
  if to_regnamespace('cron') is not null and exists (select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname = 'cron' and c.relname = 'job') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'lumeo-premium-daily';
  end if;
end $$;

drop schema if exists premium cascade;

commit;
