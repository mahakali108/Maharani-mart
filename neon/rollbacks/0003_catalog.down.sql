-- Rollback for 0003. DESTROYS catalogue data — branch/snapshot first.
begin;
drop table if exists business.product_pricing_tiers;
drop table if exists business.product_pack_images;
drop table if exists business.product_images;
drop table if exists business.product_packs;
drop table if exists business.products;
drop table if exists business.categories;
drop table if exists business.brands;
drop table if exists business.warehouses;
drop table if exists business.areas;
commit;
