-- Rollback for 0009. Drops pricing configuration tables and the two enums they
-- introduced. No identity, order, payment or invoice row is touched.
-- Take a Neon branch/snapshot first — see docs/neon/MIGRATION_GUIDE.md.
begin;
drop table if exists business.product_tier_prices;
drop table if exists business.price_lists;
drop table if exists business.schemes;
drop type if exists business.price_scope;
drop type if exists business.transfer_status;
commit;
