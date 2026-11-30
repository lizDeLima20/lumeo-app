-- Adds to 202611210001_ad_rewards.sql (the free plan's rewarded videos), in the private schema
-- "premium": not exposed by the Data API, RLS on with no policies, no access for anon/authenticated.
-- Only the Edge Function "rewards", connected as the database owner, reads or writes it.
--
--  - Audiobook chapters from the person's own Drive folders: the first 3 distinct chapters are free,
--    then one video (Google's signed SSV) releases 3 more; the balance is the account's, so it carries
--    on from one folder to the next. One row per chapter and account, for good: going back or hearing
--    it again, on any device, never charges again. Only a hash of the chapter's Drive file is kept.
--  - Offline grants for device imports: while online, a phone whose next import is the free one may
--    take that turn for itself (single use, 3 days to use, 14 more to report back). While a grant is
--    out, an import on another device needs a video, so the alternation holds across devices.
--
-- Touches nothing but these: a new kind 'audio' for tickets, audio_credits in reward_credits, and two
-- new tables. Undo: supabase/manual/reward_audio_offline_rollback.sql.

do $$ begin
  if to_regclass('premium.reward_tickets') is null then raise exception 'premium.reward_tickets is missing: apply 202611210001_ad_rewards first'; end if;
  if to_regclass('premium.reward_audio_chapters') is not null then raise exception 'premium.reward_audio_chapters already exists: nothing was applied'; end if;
end $$;

alter table premium.reward_tickets drop constraint reward_tickets_kind_check;
alter table premium.reward_tickets add constraint reward_tickets_kind_check check (kind in ('download', 'link', 'local', 'audio'));

-- Releases from videos for audiobook chapters not used yet (each video gives 3).
alter table premium.reward_credits add column audio_credits integer not null default 0 check (audio_credits >= 0);

-- Every audiobook chapter an account released (or is releasing). `paid` when it took a video's release (given
-- back if it fails); a held one not confirmed within 2 hours is removed.
create table premium.reward_audio_chapters (
  uid text not null check (length(uid) between 1 and 128),
  chapter_key text not null check (chapter_key ~ '^[a-f0-9]{64}$'),
  state text not null check (state in ('held', 'committed')),
  paid boolean not null,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (uid, chapter_key)
);

-- A free device import a phone may make offline. The grant id is a random secret only that phone and
-- this table know; it is redeemed once, by the same account.
create table premium.reward_local_grants (
  grant_id text primary key check (grant_id ~ '^[a-f0-9]{64}$'),
  uid text not null check (length(uid) between 1 and 128),
  state text not null check (state in ('issued', 'redeemed')),
  issued_at timestamptz not null,
  use_by timestamptz not null,
  redeem_by timestamptz not null,
  redeemed_at timestamptz,
  hold_id text check (hold_id is null or hold_id ~ '^local:[A-Za-z0-9-]{8,64}$')
);
create index reward_local_grants_uid on premium.reward_local_grants (uid, state);

alter table premium.reward_audio_chapters enable row level security;
alter table premium.reward_local_grants enable row level security;
revoke all on premium.reward_audio_chapters, premium.reward_local_grants from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on premium.reward_audio_chapters, premium.reward_local_grants from anon, authenticated, service_role';
  end if;
end $$;
