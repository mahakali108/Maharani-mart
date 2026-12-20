-- Rollback for 0005. DESTROYS order and payment history — branch/snapshot first.
begin;
drop table if exists business.payment_collections;
drop table if exists business.order_stock_allocations;
drop table if exists business.order_status_history;
drop table if exists business.order_items;
drop table if exists business.orders;
drop table if exists business.retailer_credit_accounts;
drop table if exists business.retailer_addresses;
drop table if exists business.retailers;
commit;
