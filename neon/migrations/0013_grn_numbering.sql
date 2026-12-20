-- =============================================================================
-- 0013 — GRN document numbering
-- =============================================================================
-- The Supabase schema numbers goods-received notes with a sequence default
-- (`generate_grn_number()`, migration 0017) rather than `max(number)+1`. That
-- matters: two concurrent receipts must never derive the same document number.
--
-- The Neon equivalent keeps the exact format `GRN-YYYYMMDD-NNNNN` so a document
-- number printed before the migration still sorts alongside new ones.
-- =============================================================================

begin;

create sequence if not exists business.grn_number_seq;

create or replace function business.next_grn_number()
returns text
language sql
volatile
as $$
  select 'GRN-' || to_char(now(), 'YYYYMMDD') || '-' ||
         lpad(nextval('business.grn_number_seq')::text, 5, '0')
$$;

comment on function business.next_grn_number() is
  'Generates a unique GRN document number (GRN-YYYYMMDD-NNNNN) from a sequence.';

-- A GRN number must be unique; the index is created here as well so an existing
-- database that predates 0013 is repaired by re-running the file.
create unique index if not exists grns_number_unique on business.grns (grn_number);

commit;
