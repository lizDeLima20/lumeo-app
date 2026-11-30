-- Comunidade Lumeo: perfis de autores, obras (metadados e links), curtidas, comentários e respostas,
-- seguidores, bloqueios, denúncias e moderação. NOT APPLIED: needs explicit authorization before it
-- runs on the production project (docs/COMMUNITY.md).
--
-- What is NOT here, on purpose: the works themselves, covers or photos. Files stay in the author's
-- own Google Drive; this schema keeps only their links. Nothing is stored in Supabase Storage.
--
-- Private schema "community": not exposed by the Data API, RLS on with no policies, no access for
-- anon/authenticated/service_role. Only the Edge Function "community" (connected as the database
-- owner, like "premium" and "rewards") reads or writes it; it checks the Firebase sign-in itself.
--
-- A work is never public by itself: draft -> pending (the author asks) -> published (a moderator
-- approves) or rejected. Editing a published work's file or text sends it back to review.
--
-- Touches nothing outside "community". Undo: supabase/manual/community_rollback.sql.

do $$ begin
  if to_regnamespace('community') is not null then raise exception 'schema community already exists: nothing was applied'; end if;
end $$;

create schema community;
revoke all on schema community from public;

-- One row per author who created a profile (uid = Firebase uid). The photo is a link: the Google
-- profile photo, or an image in the author's own Drive.
create table community.authors (
  uid text primary key check (length(uid) between 1 and 128),
  pen_name text not null check (length(btrim(pen_name)) between 2 and 60),
  bio text not null default '' check (length(bio) <= 600),
  photo_url text check (photo_url is null or (length(photo_url) <= 500 and photo_url ~ '^https://')),
  photo_source text not null default 'none' check (photo_source in ('none', 'google', 'drive')),
  status text not null default 'active' check (status in ('active', 'suspended')),
  suspended_reason text check (suspended_reason is null or length(suspended_reason) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index authors_pen_name on community.authors (lower(btrim(pen_name)));

-- A work's card and links. ai_usage: how the work was created ("none", "assisted": the author used
-- AI tools for parts, "generated": mostly made by AI), shown to readers as declared by the author.
create table community.works (
  id uuid primary key default gen_random_uuid(),
  author_uid text not null references community.authors(uid) on delete cascade,
  kind text not null check (kind in ('book', 'comic')),
  title text not null check (length(btrim(title)) between 1 and 120),
  synopsis text not null default '' check (length(synopsis) <= 2000),
  genre text not null default '' check (length(genre) <= 40),
  language text not null default 'pt-BR' check (language in ('pt-BR', 'pt-PT', 'en-US', 'es')),
  cover_url text check (cover_url is null or (length(cover_url) <= 500 and cover_url ~ '^https://')),
  drive_url text check (drive_url is null or (length(drive_url) <= 500 and drive_url ~ '^https://(drive|docs)\.google\.com/')),
  drive_file_id text check (drive_file_id is null or drive_file_id ~ '^[A-Za-z0-9_-]{10,200}$'),
  format text check (format is null or format in ('pdf', 'epub', 'cbz', 'folder')),
  ai_usage text not null default 'none' check (ai_usage in ('none', 'assisted', 'generated')),
  ai_notes text not null default '' check (length(ai_notes) <= 500),
  -- What the file was when it was approved (Drive's version/checksum), to notice a later change.
  approved_fingerprint text check (approved_fingerprint is null or length(approved_fingerprint) <= 200),
  status text not null default 'draft' check (status in ('draft', 'pending', 'published', 'rejected', 'removed')),
  review_note text check (review_note is null or length(review_note) <= 1000),
  likes_count integer not null default 0 check (likes_count >= 0),
  comments_count integer not null default 0 check (comments_count >= 0),
  submitted_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- The feed pages by (published_at, id): a keyset cursor that stays fast with millions of works.
create index works_feed on community.works (published_at desc, id desc) where status = 'published';
create index works_feed_kind on community.works (kind, published_at desc, id desc) where status = 'published';
create index works_author on community.works (author_uid, updated_at desc);
create index works_pending on community.works (submitted_at) where status = 'pending';

create table community.likes (
  work_id uuid not null references community.works(id) on delete cascade,
  uid text not null check (length(uid) between 1 and 128),
  created_at timestamptz not null default now(),
  primary key (work_id, uid)
);

-- Comments, replies (parent_id) and suggestions of improvement (kind = 'suggestion').
create table community.comments (
  id uuid primary key default gen_random_uuid(),
  work_id uuid not null references community.works(id) on delete cascade,
  author_uid text not null check (length(author_uid) between 1 and 128),
  parent_id uuid references community.comments(id) on delete cascade,
  kind text not null default 'comment' check (kind in ('comment', 'suggestion')),
  body text not null check (length(btrim(body)) between 1 and 1000),
  status text not null default 'visible' check (status in ('visible', 'removed')),
  created_at timestamptz not null default now()
);
create index comments_work on community.comments (work_id, created_at);
create index comments_author_recent on community.comments (author_uid, created_at desc);

create table community.follows (
  follower_uid text not null check (length(follower_uid) between 1 and 128),
  author_uid text not null references community.authors(uid) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_uid, author_uid),
  check (follower_uid <> author_uid)
);

-- "Bloquear": the blocker stops seeing the blocked person's works and comments, and the blocked
-- person can no longer comment on the blocker's works.
create table community.blocks (
  blocker_uid text not null check (length(blocker_uid) between 1 and 128),
  blocked_uid text not null check (length(blocked_uid) between 1 and 128),
  created_at timestamptz not null default now(),
  primary key (blocker_uid, blocked_uid),
  check (blocker_uid <> blocked_uid)
);

create table community.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_uid text not null check (length(reporter_uid) between 1 and 128),
  target_type text not null check (target_type in ('work', 'comment', 'author')),
  target_id text not null check (length(target_id) between 1 and 128),
  reason text not null check (reason in ('spam', 'offensive', 'sexual', 'violence', 'copyright', 'minors', 'other')),
  details text not null default '' check (length(details) <= 1000),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  resolved_by text,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (reporter_uid, target_type, target_id)
);
create index reports_open on community.reports (created_at) where status = 'open';

-- Moderators are added by hand (SQL), never by the app.
create table community.moderators (
  uid text primary key check (length(uid) between 1 and 128),
  added_at timestamptz not null default now()
);

-- Every moderation decision, for accountability.
create table community.moderation_log (
  id bigint generated always as identity primary key,
  moderator_uid text not null,
  action text not null check (action in ('approve', 'reject', 'remove_work', 'remove_comment', 'suspend', 'unsuspend', 'dismiss_report', 'resolve_report')),
  target_type text not null check (target_type in ('work', 'comment', 'author', 'report')),
  target_id text not null,
  note text check (note is null or length(note) <= 1000),
  created_at timestamptz not null default now()
);

do $$
declare item record;
begin
  for item in select tablename from pg_tables where schemaname = 'community' loop
    execute format('alter table community.%I enable row level security', item.tablename);
    execute format('revoke all on table community.%I from public', item.tablename);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema community from anon, authenticated, service_role';
    execute 'revoke all on all tables in schema community from anon, authenticated, service_role';
    execute 'revoke all on all sequences in schema community from anon, authenticated, service_role';
    execute 'alter default privileges in schema community revoke all on tables from anon, authenticated, service_role';
    execute 'alter default privileges in schema community revoke all on sequences from anon, authenticated, service_role';
  end if;
end $$;
