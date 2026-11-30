-- Lumeo Web: the old site's paid licenses keep their rights on the unified (Firebase) account.
-- NOT APPLIED. Run only with explicit authorization, after 202611020001_premium_backend.sql.
--
-- The old site sold access through licenses (public.licenses, one per Supabase Auth user). The
-- Premium service already gives Premium to Hotmart buyers by the hash of their verified e-mail
-- (premium.hotmart_buyers, premiumService.hotmart()). This copies every ACTIVE old license there,
-- under its own purchase key, so the same person signing in with Firebase (same verified e-mail)
-- has Premium - with no change to the Premium code, the Android app or its purchase rules.
--
-- Read-only on public.licenses and auth.users; writes only premium.hotmart_buyers. Safe to run
-- again (one key per license; an existing Hotmart record keeps its purchases). Accounts whose
-- deletion was requested (premium.deletion_email_guards) are skipped by premiumService itself.
-- Undo: supabase/manual/legacy_web_licenses_rollback.sql.
begin;

insert into premium.hotmart_buyers (email_hash, purchases, updated_at)
select
  -- The same hash as hashEmail() in supabase/functions/_shared/entitlement.ts: sha256 of the trimmed, lower-case e-mail.
  encode(sha256(convert_to(lower(btrim(u.email::text)), 'UTF8')), 'hex') as email_hash,
  jsonb_object_agg('legacy-web-license:' || l.id::text, jsonb_build_object(
    'productId', 'legacy-web-license', 'status', 'approved', 'event', 'LEGACY_WEB_LICENSE',
    'at', (extract(epoch from coalesce(l.purchased_at, l.created_at)) * 1000)::bigint)) as purchases,
  now()
from public.licenses l
join auth.users u on u.id = l.user_id
-- Only confirmed e-mails: the Firebase side also requires a verified e-mail (premiumService.hotmart()).
where l.status = 'active' and u.email is not null and u.email_confirmed_at is not null
group by 1
on conflict (email_hash) do update
  set purchases = premium.hotmart_buyers.purchases || excluded.purchases, updated_at = now();

commit;
