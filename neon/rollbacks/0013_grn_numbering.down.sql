-- Rollback for 0013. Removes the number generator only; existing GRN rows and
-- their document numbers are left exactly as they are.
begin;
drop function if exists business.next_grn_number();
drop sequence if exists business.grn_number_seq;
commit;
