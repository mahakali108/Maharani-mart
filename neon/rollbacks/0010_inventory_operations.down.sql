-- Rollback for 0010. Drops the inventory operations tables and the two reporting
-- views. `inventory_stock`, `inventory_batches` and `stock_movements` are left
-- untouched because they belong to earlier migrations and may hold ledger history.
begin;
drop view if exists business.inventory_expiry_report;
drop view if exists business.inventory_product_totals;
drop table if exists business.stock_transfer_items;
drop table if exists business.stock_transfers;
drop table if exists business.inventory_settings;
drop function if exists business.next_transfer_number();
drop sequence if exists business.stock_transfer_number_seq;
commit;
