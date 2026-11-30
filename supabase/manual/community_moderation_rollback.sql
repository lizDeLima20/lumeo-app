-- Undo of 202612020001_community_moderation.sql. Run only with explicit authorization.
begin;
drop table if exists community.moderation_results;
drop table if exists community.moderation_jobs;
update community.works set status = 'pending' where status = 'unavailable';
alter table community.works drop constraint works_status_check;
alter table community.works add constraint works_status_check check (status in ('draft', 'pending', 'published', 'rejected', 'removed'));
alter table community.works drop column if exists approved_md5, drop column if exists approved_version, drop column if exists approved_size,
  drop column if exists checked_at, drop column if exists auto_verdict, drop column if exists auto_risk;
commit;
