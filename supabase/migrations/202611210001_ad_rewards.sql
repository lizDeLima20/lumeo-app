-- The free plan's rewarded videos on Supabase (replaces functions/src/monetization.ts on Firebase,
-- which was never deployed). In the private schema "premium" created by 202611020001: not exposed by
-- the Data API, RLS on with no policies, no access for anon/authenticated. Only the Edge Function
-- "rewards", connected as the database owner, reads or writes it.
--
-- The rules (supabase/functions/_shared/rewardsService.ts): one video watched to the end, confirmed
-- by Google's signed server-side verification (SSV), gives 2 downloads (books, comics, manga) from
-- the person's own Drive folders, or one Google Drive link (at most 10 links per 30 days per account, one quota for every
-- format; a link is charged once per account, on any device), or one file imported from the
-- device (no limit: the 1st, 3rd, 5th... import needs a video, the ones between are free; only the
-- file's import is counted, never the file itself, which never leaves the phone). Nothing here is
-- enforced in the app until a build is made with rewards=true.
--
-- Touches nothing outside these five tables. Undo: supabase/manual/ad_rewards_rollback.sql.

do $$ begin
  if to_regnamespace('premium') is null then raise exception 'schema premium is missing: apply 202611020001 first'; end if;
  if to_regclass('premium.reward_tickets') is not null then raise exception 'premium.reward_tickets already exists: nothing was applied'; end if;
end $$;

-- One video the person chose to watch, for one purpose. Credited once, by Google's callback.
create table premium.reward_tickets (
  ticket text primary key check (ticket ~ '^[a-f0-9]{64}$'),
  uid text not null check (length(uid) between 1 and 128),
  kind text not null check (kind in ('download', 'link', 'local')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  credited_at timestamptz,
  -- AdMob's transaction id: a callback repeated by Google never credits twice.
  transaction_id text unique check (transaction_id is null or length(transaction_id) between 1 and 200)
);
create index reward_tickets_uid on premium.reward_tickets (uid, created_at);

-- Credits earned and not yet spent.
create table premium.reward_credits (
  uid text primary key check (length(uid) between 1 and 128),
  download_credits integer not null default 0 check (download_credits >= 0),
  link_credits integer not null default 0 check (link_credits >= 0),
  -- Device imports: a video's release not used yet, and how many imports finished (their parity
  -- says whether the next one is free).
  local_credits integer not null default 0 check (local_credits >= 0),
  local_done integer not null default 0 check (local_done >= 0),
  updated_at timestamptz not null default now()
);

-- Every Google Drive link an account imported (or is importing): one row per link, for good, so
-- the same link is never charged twice, here or on another device. `charged_at` is when it was
-- charged: the quota counts the links charged in the last 30 days (a rolling window). A held link
-- that fails or is abandoned is removed and its credit comes back.
create table premium.reward_links (
  uid text not null check (length(uid) between 1 and 128),
  link_key text not null check (link_key ~ '^[a-f0-9]{64}$'),
  charged_at timestamptz not null default now(),
  state text not null check (state in ('held', 'committed')),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (uid, link_key)
);
create index reward_links_charged on premium.reward_links (uid, charged_at);

-- A download under way: its credit is spent when the book is on the device, back if it fails.
create table premium.reward_download_holds (
  hold_id text primary key check (hold_id ~ '^[A-Za-z0-9-]{8,64}$'),
  uid text not null check (length(uid) between 1 and 128),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index reward_download_holds_uid on premium.reward_download_holds (uid);

-- A device import under way: `paid` when it took a video's release (given back if it fails).
create table premium.reward_local_holds (
  hold_id text primary key check (hold_id ~ '^local:[A-Za-z0-9-]{8,64}$'),
  uid text not null check (length(uid) between 1 and 128),
  paid boolean not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index reward_local_holds_uid on premium.reward_local_holds (uid);

alter table premium.reward_tickets enable row level security;
alter table premium.reward_credits enable row level security;
alter table premium.reward_links enable row level security;
alter table premium.reward_download_holds enable row level security;
alter table premium.reward_local_holds enable row level security;
revoke all on premium.reward_tickets, premium.reward_credits, premium.reward_links, premium.reward_download_holds, premium.reward_local_holds from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on premium.reward_tickets, premium.reward_credits, premium.reward_links, premium.reward_download_holds, premium.reward_local_holds from anon, authenticated, service_role';
  end if;
end $$;
