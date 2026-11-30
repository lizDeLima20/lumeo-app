-- Comunidade Lumeo: automatic moderation (docs/COMMUNITY_MODERATION.md). NOT APPLIED: needs explicit
-- authorization; after 202611290001_community.sql.
--
-- Phase 1: the automation NEVER publishes. It checks each submitted work's file (type, size, archive
-- and PDF/EPUB safety, text signals), records a classification with reasons, rejects only what is
-- technically certain (malicious or invalid file, wrong link) and ranks the human review queue. A work
-- is public only after a moderator approves it; a file changed after approval takes it off again.
--
-- Nothing of the works is stored: only Drive's fingerprint (md5, version, size), reason codes,
-- scores and where (page, entry). Undo: supabase/manual/community_moderation_rollback.sql.

do $$ begin
  if to_regnamespace('community') is null then raise exception 'schema community is missing: apply 202611290001 first'; end if;
  if to_regclass('community.moderation_jobs') is not null then raise exception 'community.moderation_jobs already exists: nothing was applied'; end if;
end $$;

-- 'unavailable': a published work whose Drive file can no longer be read; hidden until it can.
alter table community.works drop constraint works_status_check;
alter table community.works add constraint works_status_check check (status in ('draft', 'pending', 'published', 'rejected', 'removed', 'unavailable'));
-- What the file was when a moderator approved it (Drive metadata, read by the server, never by the app).
alter table community.works
  add column approved_md5 text check (approved_md5 is null or approved_md5 ~ '^[a-f0-9]{32}$'),
  add column approved_version text check (approved_version is null or approved_version ~ '^[0-9]{1,20}$'),
  add column approved_size bigint check (approved_size is null or approved_size >= 0),
  add column checked_at timestamptz,
  -- The automation's verdict for the review queue ('approved' here means "nothing found", never published by itself).
  add column auto_verdict text check (auto_verdict is null or auto_verdict in ('approved', 'pending', 'rejected')),
  add column auto_risk integer check (auto_risk is null or auto_risk between 0 and 100);

-- One job per check: a submission ('submit') or a periodic re-check of a published work ('recheck').
create table community.moderation_jobs (
  id bigint generated always as identity primary key,
  work_id uuid not null references community.works(id) on delete cascade,
  kind text not null check (kind in ('submit', 'recheck')),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  attempts integer not null default 0,
  not_before timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index moderation_jobs_open on community.moderation_jobs (work_id, kind) where status in ('queued', 'running');
create index moderation_jobs_next on community.moderation_jobs (not_before, id) where status = 'queued';

-- What the automation concluded, with its reasons (codes and places, never the content).
create table community.moderation_results (
  id bigint generated always as identity primary key,
  work_id uuid not null references community.works(id) on delete cascade,
  verdict text not null check (verdict in ('approved', 'pending', 'rejected')),
  risk integer not null check (risk between 0 and 100),
  reasons jsonb not null default '[]'::jsonb,
  fingerprint jsonb,
  rules_version text not null,
  created_at timestamptz not null default now()
);
create index moderation_results_work on community.moderation_results (work_id, created_at desc);

do $$
declare item record;
begin
  for item in select tablename from pg_tables where schemaname = 'community' and tablename in ('moderation_jobs', 'moderation_results') loop
    execute format('alter table community.%I enable row level security', item.tablename);
    execute format('revoke all on table community.%I from public', item.tablename);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema community from anon, authenticated, service_role';
    execute 'revoke all on all sequences in schema community from anon, authenticated, service_role';
  end if;
end $$;
