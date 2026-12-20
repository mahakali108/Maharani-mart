-- Rollback for 0006. Refuses implicitly if anything outside this schema
-- (there is nothing) references the register; invoice lines go with invoices.
begin;
drop table if exists business.invoice_lines;
drop table if exists business.invoices;
commit;
