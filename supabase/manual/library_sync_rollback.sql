-- Undo of 202612010001_library_sync.sql: erases every synced library (metadata only; books stay on
-- the devices and in the authors' Drives). Run only with explicit authorization.
begin;
drop schema if exists library cascade;
commit;
