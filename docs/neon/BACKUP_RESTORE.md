# Backup and restore — status: NOT EVIDENCED

No backup configuration was inspected or changed by this branch: that requires the
owner's Neon console access, which this workspace does not have. Nothing below has
been executed.

## Required owner actions (in the Neon console)

1. **Enable point-in-time restore / backups** for the project; record the retention
   window here when known: `________`.
2. **Create a branch before every schema migration** (`Branches → New branch`).
   Copy-on-write is instant and is the fastest rollback.
3. **Store an off-site dump** on a schedule:
   ```bash
   pg_dump "$DATABASE_URL_UNPOOLED" --schema=business --schema=identity -Fc -f maha_bazar-$(date +%F).dump
   ```
4. **Run a restore drill** into a throwaway branch:
   ```bash
   createdb restore_drill
   pg_restore --no-owner --dbname=restore_drill maha_bazar-YYYY-MM-DD.dump
   DATABASE_URL='postgres://…restore_drill…' node scripts/neon/verify.mjs --record
   ```
   Confirm `verify.mjs` exits 0, then discard the drill database.

## Rules

* Never restore over the production branch to "test" a backup.
* A restore is only proven when `scripts/neon/verify.mjs` passes on the restored
  copy: row counts, totals, ownership and ledger balances.
* Keep the Supabase business tables intact and read-only for one full rollback
  window after cutover; Supabase **Auth** is never migrated or deleted.
