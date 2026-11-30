-- Undoes 202611210001_ad_rewards.sql: the rewarded videos' tables only. Premium, purchases and
-- account deletion are untouched. Credits, tickets and link records are lost (run it only before
-- the rule is enabled in a build, or knowingly).
begin;
drop table if exists premium.reward_local_holds;
drop table if exists premium.reward_download_holds;
drop table if exists premium.reward_links;
drop table if exists premium.reward_credits;
drop table if exists premium.reward_tickets;
commit;
