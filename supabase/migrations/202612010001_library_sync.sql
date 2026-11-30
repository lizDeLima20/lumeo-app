-- Lumeo: the account's library in sync across the Android app and the Lumeo Web. NOT APPLIED:
-- needs explicit authorization before it runs on the production project (docs/LUMEO_WEB.md).
--
-- What is kept: METADATA only - books' cards (title, author, shelf, source ids), shelves, reading
-- progress, bookmarks, highlights, notes, reviews, Google Drive source links and reader
-- preferences. Never a book's file, a cover image, a token or anything of another account.
-- Keyed by the Firebase uid (the same on every platform since the unified sign-in).
--
-- Private schema "library": not exposed by the Data API, RLS on with no policies, no access for
-- anon/authenticated/service_role. Only the Edge Function "library" (database owner) uses it.
-- Undo: supabase/manual/library_sync_rollback.sql.

do $$ begin
  if to_regnamespace('library') is not null then raise exception 'schema library already exists: nothing was applied'; end if;
end $$;

create schema library;
revoke all on schema library from public;

-- Every change gets the next number: a device asks "everything after n" (no clock trusted for that).
create sequence library.change_seq;

create table library.items (
  uid text not null check (length(uid) between 1 and 128),
  kind text not null check (kind in ('book', 'shelf', 'progress', 'bookmark', 'highlight', 'annotation', 'review', 'driveSource', 'preference')),
  item_id text not null check (length(item_id) between 1 and 200),
  -- The item as the app stores it, without device-only fields. Null for a deletion (tombstone).
  payload jsonb check (payload is null or pg_column_size(payload) <= 32768),
  deleted boolean not null default false,
  -- When the device changed it (ms since 1970): the latest change wins.
  updated_at bigint not null check (updated_at > 0),
  seq bigint not null default nextval('library.change_seq'),
  primary key (uid, kind, item_id),
  check (deleted or payload is not null)
);
create index items_changes on library.items (uid, seq);

-- The old site's library (public.user_library_books, by Supabase Auth user) copied once to the
-- unified account with the same verified e-mail. One claim per old user, never two.
create table library.legacy_claims (
  supabase_user_id uuid primary key,
  uid text not null,
  items integer not null default 0,
  claimed_at timestamptz not null default now()
);

-- Requests per account and minute, to keep one device from flooding the database.
create table library.request_log (
  uid text not null,
  minute bigint not null,
  count integer not null default 0,
  primary key (uid, minute)
);

do $$
declare item record;
begin
  for item in select tablename from pg_tables where schemaname = 'library' loop
    execute format('alter table library.%I enable row level security', item.tablename);
    execute format('revoke all on table library.%I from public', item.tablename);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema library from anon, authenticated, service_role';
    execute 'revoke all on all tables in schema library from anon, authenticated, service_role';
    execute 'revoke all on all sequences in schema library from anon, authenticated, service_role';
    execute 'alter default privileges in schema library revoke all on tables from anon, authenticated, service_role';
    execute 'alter default privileges in schema library revoke all on sequences from anon, authenticated, service_role';
  end if;
end $$;
