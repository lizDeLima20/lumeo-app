-- Lumeo Premium (Google Play) and account deletion for the Android app, on Supabase's free plan.
-- Everything lives in the private schema "premium": it is not exposed by the Data API, RLS is on
-- with no policies, and the anon/authenticated roles have no access. Only the Edge Functions,
-- connected as the database owner through SUPABASE_DB_URL, read or write it.
--
-- It touches nothing outside "premium": no table, row, policy, function, grant or extension of the
-- Lumeo web (tests/PremiumBackendMigration.test.ts compares the whole database before and after).
-- Apply it alone, in one transaction (docs/PREMIUM_BACKEND.md); undo: supabase/manual/premium_rollback.sql.

do $$ begin
  if to_regnamespace('premium') is not null then raise exception 'schema premium already exists: nothing was applied'; end if;
end $$;

create schema premium;
revoke all on schema premium from public;

-- One Google Play purchase (its token) and what Play said about it the last time it was read.
-- A token belongs to the first Lumeo account Play confirmed as its buyer, never to two.
create table premium.play_purchases (
  token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
  uid text not null check (length(uid) between 1 and 128),
  kind text not null check (kind in ('subscription', 'lifetime')),
  product_id text not null check (length(product_id) between 1 and 200),
  purchase_token text not null check (length(purchase_token) between 10 and 4096),
  state text not null default 'UNKNOWN',
  active boolean not null default false,
  expires_at timestamptz,
  acknowledged boolean not null default false,
  linked_token_hash text,
  voided_at timestamptz,
  voided_reason integer,
  checked_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index play_purchases_uid on premium.play_purchases (uid);
create index play_purchases_due on premium.play_purchases (expires_at) where active;

-- When Play was last asked about this account's purchases (asked again daily, see shouldRecheckPlay).
create table premium.accounts (
  uid text primary key check (length(uid) between 1 and 128),
  play_checked_at timestamptz,
  updated_at timestamptz not null default now()
);

-- Hotmart buyers by e-mail hash, read as functions/src/index.ts read hotmartBuyers. Nothing writes
-- here yet: no webhook and no import (a separate decision); existing buyers keep what they have.
create table premium.hotmart_buyers (
  email_hash text primary key check (email_hash ~ '^[a-f0-9]{64}$'),
  purchases jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Switches an operator can change without a deploy. purchases_enabled = false stops new purchases
-- in the app; nobody loses Premium over it. It starts off: until the real tests pass, only the
-- Firebase accounts listed in purchase_testers (license testers) may buy.
create table premium.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
insert into premium.settings (key, value) values ('purchases_enabled', 'false'::jsonb), ('purchase_testers', '[]'::jsonb);

-- Requests per account and action in the last hour, to protect the Google Play API quota.
-- Pruned daily; erased with the account.
create table premium.request_log (
  id bigint generated always as identity primary key,
  uid text not null,
  action text not null,
  at timestamptz not null default now()
);
create index request_log_recent on premium.request_log (uid, action, at);

create table premium.cron_runs (
  id bigint generated always as identity primary key,
  started_at timestamptz not null,
  finished_at timestamptz,
  voided integer not null default 0,
  rechecked integer not null default 0,
  failed integer not null default 0
);

-- Account deletion (same design as functions/src/accountDeletion.ts): a request per account,
-- reviewed and approved by an operator, executed by account-admin. The row stays keyed by the
-- account's opaque tag; uid and e-mail hash are erased when it completes.
create table premium.account_deletions (
  account_tag text primary key check (account_tag ~ '^[a-f0-9]{64}$'),
  request_id uuid not null unique,
  uid text,
  email_hash text,
  source text not null check (source in ('app', 'verified-support')),
  status text not null check (status in ('requested', 'approved', 'processing', 'needs_review', 'completed')),
  stage text not null default 'pending' check (stage in ('pending', 'data_deleted')),
  approval jsonb,
  inventory_digest text,
  reason text,
  basis text,
  review_condition text,
  requested_at timestamptz not null default now(),
  approved_at timestamptz,
  completed_at timestamptz
);
-- Stops Hotmart access from coming back to an e-mail whose account is being or was deleted.
create table premium.deletion_email_guards (
  email_hash text primary key check (email_hash ~ '^[a-f0-9]{64}$'),
  request_id uuid not null,
  status text not null,
  basis text,
  review_condition text,
  created_at timestamptz not null default now()
);
-- A deleted account's Play purchase is never linked automatically to another account.
create table premium.deletion_purchase_guards (
  token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
  request_id uuid not null,
  basis text not null,
  review_condition text not null,
  created_at timestamptz not null default now()
);
-- One-time confirmation for a deletion asked by e-mail (sent by the operator to the account's address).
create table premium.deletion_challenges (
  account_tag text primary key check (account_tag ~ '^[a-f0-9]{64}$'),
  uid text not null,
  email_hash text not null,
  digest text not null,
  expires_at timestamptz not null
);
-- Only the fields an approval explicitly retained, with their basis and review condition.
create table premium.privacy_retained_records (
  id text primary key,
  request_id uuid not null,
  family text not null,
  fields jsonb not null,
  basis text not null,
  review_condition text not null,
  created_at timestamptz not null default now()
);

do $$
declare item record;
begin
  for item in select tablename from pg_tables where schemaname = 'premium' loop
    -- Not forced: the owner (the functions' connection) is the only one meant to get through.
    execute format('alter table premium.%I enable row level security', item.tablename);
    execute format('revoke all on table premium.%I from public', item.tablename);
  end loop;
  -- Supabase's API roles, the service key's included: no access at all, whatever default grants
  -- the project has (only the functions' owner connection reads this schema).
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema premium from anon, authenticated, service_role';
    execute 'revoke all on all tables in schema premium from anon, authenticated, service_role';
    execute 'revoke all on all sequences in schema premium from anon, authenticated, service_role';
    execute 'alter default privileges in schema premium revoke all on tables from anon, authenticated, service_role';
    execute 'alter default privileges in schema premium revoke all on sequences from anon, authenticated, service_role';
  end if;
end $$;
