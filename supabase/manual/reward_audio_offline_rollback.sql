-- Undoes 202611230001_reward_audio_offline.sql only: audiobook chapter releases and offline grants are lost
-- (run it only before the rule is enabled in a build, or knowingly). 202611210001 stays as it was.
begin;
drop table if exists premium.reward_local_grants;
drop table if exists premium.reward_audio_chapters;
alter table premium.reward_credits drop column if exists audio_credits;
delete from premium.reward_tickets where kind = 'audio';
alter table premium.reward_tickets drop constraint if exists reward_tickets_kind_check;
alter table premium.reward_tickets add constraint reward_tickets_kind_check check (kind in ('download', 'link', 'local'));
commit;
