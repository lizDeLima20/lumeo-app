-- Read-only health check of the Premium daily job (pg_cron + pg_net + Vault -> POST /premium/cron).
-- One SELECT: catalog, the job's own run log and premium.cron_runs. Never reads a secret's value,
-- never writes. Works before pg_cron/pg_net exist (their parts come back null). "alerts" is empty
-- when everything is fine; any entry there needs attention.
with
  ext as (
    select coalesce((select installed_version from pg_available_extensions where name = 'pg_cron'), 'not installed') as pg_cron,
           coalesce((select installed_version from pg_available_extensions where name = 'pg_net'), 'not installed') as pg_net,
           coalesce((select installed_version from pg_available_extensions where name = 'supabase_vault'), 'not installed') as vault),
  secret as (select exists (select 1 from vault.secrets where name = 'premium_cron_secret') as present),
  job as (
    select case when to_regclass('cron.job') is null then null
      else (xpath('/row/j/text()', query_to_xml($q$select coalesce((select jsonb_build_object('schedule', schedule, 'active', active, 'jobid', jobid)::text
        from cron.job where jobname = 'lumeo-premium-daily'), 'null') as j$q$, false, true, '')))[1]::text::jsonb end as value),
  job_runs as (
    select case when to_regclass('cron.job_run_details') is null then null
      else (xpath('/row/j/text()', query_to_xml($q$select coalesce((select jsonb_agg(r order by r->>'start_time' desc)::text from (
        select jsonb_build_object('status', d.status, 'start_time', d.start_time, 'message', left(d.return_message, 200)) as r
        from cron.job_run_details d join cron.job j on j.jobid = d.jobid where j.jobname = 'lumeo-premium-daily' order by d.start_time desc limit 5) x), '[]') as j$q$, false, true, '')))[1]::text::jsonb end as value),
  http as (
    select case when to_regclass('net._http_response') is null then null
      else (xpath('/row/j/text()', query_to_xml($q$select coalesce((select jsonb_agg(r order by r->>'created' desc)::text from (
        select jsonb_build_object('status_code', status_code, 'timed_out', timed_out, 'error', left(error_msg, 200), 'created', created, 'body', left(content, 200)) as r
        from net._http_response where content like '%"rechecked"%' or status_code <> 200 or timed_out or error_msg is not null order by created desc limit 5) x), '[]') as j$q$, false, true, '')))[1]::text::jsonb end as value),
  runs as (
    select (select jsonb_agg(jsonb_build_object('started_at', started_at, 'finished_at', finished_at, 'voided', voided, 'rechecked', rechecked, 'failed', failed) order by started_at desc)
            from (select * from premium.cron_runs order by started_at desc limit 7) r) as last7,
           (select max(finished_at) from premium.cron_runs) as last_finished,
           (select failed from premium.cron_runs order by started_at desc limit 1) as last_failed),
  due as (
    select count(*) filter (where active and not acknowledged) as unacknowledged,
           count(*) filter (where active and expires_at < now()) as active_past_expiry
    from premium.play_purchases)
select jsonb_pretty(jsonb_build_object(
  'extensions', (select to_jsonb(ext) from ext),
  'vault_secret_present', (select present from secret),
  'job', (select value from job),
  'job_runs', (select value from job_runs),
  'http_responses', (select value from http),
  'cron_runs', (select last7 from runs),
  'purchases_needing_attention', (select to_jsonb(due) from due),
  'alerts', (select coalesce(jsonb_agg(a), '[]'::jsonb) from (
      select 'pg_cron not installed' as a from ext where pg_cron = 'not installed'
      union all select 'pg_net not installed' from ext where pg_net = 'not installed'
      union all select 'Vault secret premium_cron_secret missing' from secret where not present
      union all select 'daily job not scheduled' from job where value is null or value = 'null'::jsonb
      union all select 'daily job inactive' from job where value ->> 'active' = 'false'
      union all select 'no finished run in the last 26 hours' from runs where last_finished is null or last_finished < now() - interval '26 hours'
      union all select 'last run had failures: ' || last_failed from runs where coalesce(last_failed, 0) > 0
      union all select 'last job run failed' from job_runs where value -> 0 ->> 'status' = 'failed'
      union all select 'last HTTP call not 200' from http where (value -> 0 ->> 'status_code') is distinct from '200' and jsonb_array_length(coalesce(value, '[]')) > 0
      union all select 'unacknowledged active purchases: ' || unacknowledged from due where unacknowledged > 0
      union all select 'active purchases past expiry: ' || active_past_expiry from due where active_past_expiry > 0) alerts)
)) as premium_cron_health;
