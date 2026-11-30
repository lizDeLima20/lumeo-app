-- Undo of legacy_web_licenses_to_premium.sql: removes only the purchase keys it added
-- ('legacy-web-license:*'); real Hotmart purchases are untouched. Rows left with no purchase go.
-- Run only with explicit authorization.
begin;
update premium.hotmart_buyers
  set purchases = (select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from jsonb_each(purchases) where key not like 'legacy-web-license:%'),
      updated_at = now()
  where exists (select 1 from jsonb_object_keys(purchases) as key where key like 'legacy-web-license:%');
delete from premium.hotmart_buyers where purchases = '{}'::jsonb;
commit;
