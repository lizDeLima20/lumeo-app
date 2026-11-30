-- Read-only check of the rewarded videos' database state (paste in the SQL Editor). One SELECT: system
-- catalog only - which reward tables, columns, constraints and protections exist, and which Premium
-- tables the account deletion needs. No row of any table is read, no personal data, nothing is created
-- or changed. One JSON answer. Expected before publishing "rewards": premium_schema true; after both
-- migrations, the 7 reward tables with rls true, audio in the kind check and audio_credits present.
select jsonb_pretty(jsonb_build_object(
  'premium_schema', to_regnamespace('premium') is not null,
  'migration_history', case when to_regclass('supabase_migrations.schema_migrations') is null then null
    else query_to_xml('select version, name from supabase_migrations.schema_migrations order by version', false, false, '')::text end,
  'reward_tables', (select jsonb_object_agg(c.relname, jsonb_build_object('rls', c.relrowsecurity,
      'policies', (select count(*) from pg_policies p where p.schemaname = 'premium' and p.tablename = c.relname),
      'anon_or_authenticated_grants', (select count(*) from information_schema.role_table_grants g where g.table_schema = 'premium' and g.table_name = c.relname and g.grantee in ('anon', 'authenticated', 'public'))))
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'premium' and c.relkind = 'r' and c.relname like 'reward\_%'),
  '202611210001_applied', to_regclass('premium.reward_tickets') is not null,
  '202611230001_applied', to_regclass('premium.reward_audio_chapters') is not null and to_regclass('premium.reward_local_grants') is not null,
  'ticket_kinds_check', (select pg_get_constraintdef(oid) from pg_constraint where conname = 'reward_tickets_kind_check'),
  'audio_credits_column', exists (select 1 from information_schema.columns where table_schema = 'premium' and table_name = 'reward_credits' and column_name = 'audio_credits'),
  'premium_tables', (select jsonb_agg(tablename order by tablename) from pg_tables where schemaname = 'premium' and tablename not like 'reward\_%')
)) as rewards_preflight;
