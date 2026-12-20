-- Rollback for 0004. DESTROYS the stock ledger — branch/snapshot first.
begin;
drop table if exists business.stock_movements;
drop function if exists business.reject_ledger_mutation();
drop table if exists business.inventory_stock;
drop table if exists business.grn_items;
drop table if exists business.inventory_batches;
drop table if exists business.grns;
drop table if exists business.suppliers;
commit;
