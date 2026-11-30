-- Undo of 202611290001_community.sql. Erases every community profile, work link, like, comment,
-- follow, block, report and moderation record. The works themselves are in the authors' Drives and
-- are not touched. Run only with explicit authorization.
begin;
drop schema if exists community cascade;
commit;
