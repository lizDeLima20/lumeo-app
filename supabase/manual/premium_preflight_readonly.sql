-- Read-only check before installing the Premium backend (paste in the SQL Editor). One SELECT:
-- system catalog only, plus the version/name rows of the migration history if it exists. No user
-- table is read, no personal data, nothing is created or changed. One JSON answer.
select jsonb_pretty(jsonb_build_object(
  'postgres', current_setting('server_version'),
  'premium_schema_exists', to_regnamespace('premium') is not null,
  'migration_history', case when to_regclass('supabase_migrations.schema_migrations') is null then null
    else query_to_xml('select version, name from supabase_migrations.schema_migrations order by version', false, false, '')::text end,
  'schemas', (select jsonb_agg(nspname order by nspname) from pg_namespace where nspname !~ '^pg_' and nspname <> 'information_schema'),
  'api_exposed_schemas', (select jsonb_agg(setting) from pg_roles, unnest(rolconfig) as setting where rolname = 'authenticator' and setting like 'pgrst.db_schemas=%'),
  'extensions_installed', (select jsonb_agg(extname order by extname) from pg_extension),
  'pg_cron_pg_net', (select jsonb_agg(jsonb_build_object('name', name, 'available', default_version, 'installed', installed_version)) from pg_available_extensions where name in ('pg_cron', 'pg_net')),
  'public_tables_rls', (select jsonb_object_agg(tablename, rowsecurity) from pg_tables where schemaname = 'public'),
  'public_policies', (select jsonb_agg(tablename || ': ' || policyname order by tablename, policyname) from pg_policies where schemaname = 'public'),
  'default_privileges', (select jsonb_agg(jsonb_build_object('role', defaclrole::regrole::text, 'schema', case when defaclnamespace = 0 then 'ALL' else defaclnamespace::regnamespace::text end, 'type', defaclobjtype, 'acl', defaclacl::text)) from pg_default_acl),
  'event_triggers', (select jsonb_agg(evtname || ' (' || evtevent || ')' order by evtname) from pg_event_trigger)
)) as preflight;
