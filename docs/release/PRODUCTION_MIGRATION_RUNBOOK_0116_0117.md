# Production migration runbook — 0116 + 0117 (owner-approved execution only)

**Status: NOT EXECUTED.** Nothing in this document has been run against the
official project. It exists so the approved execution is a checklist, not an
improvisation.

| Item | Value |
|---|---|
| Official project | `Maharani-mart` — ref `fhrmsrumsraprvutrpeo` |
| Legacy project | `gbxhmffsbsfhdrfuwurx` — **never** target this |
| Repository | `mahakali108/Maharani-mart` |
| Migrations in scope | `0116_app_distribution.sql`, `0117_super_admin_system_usage.sql`, `0118_single_seller_enforcement.sql`, `0119_revised_document_versions.sql` |

---

## 1. Why production is failing today (verified root cause)

The production error on **Wholesale Pricing Control** was:

```
Could not find the table 'public.wholesale_pricing_rules' in the schema cache
```

**Root cause: production is still at the `0103` baseline.** `0104`–`0109` were
never applied (recorded in `docs/repair/MIGRATION_0109_DEPENDENCY_REPORT.md`,
which lists `0104`–`0109` as `ABSENT` in the remote ledger). The table is created
by `0109_phase3_business_control.sql`, so it does not exist — it is not empty,
missing a grant, or hidden by RLS. PostgREST is reporting the truth.

Consequences still live in production:

| Missing migration | What is absent |
|---|---|
| `0104` | managed site content (`site_pages`) |
| `0106` | Super Admin bootstrap allowlist |
| `0107` | cost-price lockdown (authenticated can still read `products.cost_price`) |
| `0109` | **`wholesale_pricing_rules`**, `product_wholesale_limits`, `seller_pricing_permissions`, moderation/history tables, membership + ad settings |
| `0082` | `product_tier_prices` (Category tiers page) |

Reloading the PostgREST schema cache will **not** fix this. There is no table to
discover. Do not ask for a cache reload; apply the migrations below.

`price_lists` and `schemes` come from `0001_init.sql` and are applied; the
Price lists and Trade schemes pages are therefore not affected by this fault.

---

## 2. What must happen first (blocking)

`0109` has a hard preflight that refuses to run unless `0001`–`0108` are present.
So the full chain `0104 → 0109` must be applied in order, then `0116`, `0117`.
This is a **large** change (site content, compliance gates, cost-price lockdown,
inventory/checkout RPCs), not a one-table fix.

Before any of it:

1. **Verified restorable backup** of the official project, and confirmation it
   can be restored. Migration `0083` updates membership plan rows and `0086`
   defaults categories to unapproved — both are data-affecting.
2. **Isolated staging project** where the whole chain is rehearsed end to end,
   including a checkout and a product publication.
3. **Owner + security sign-off**, and CA review for the tax-facing items.
4. Freeze window: no order intake during the apply.

Do not run `supabase db push` against production ad-hoc, and do not use
`migration repair` to skip a file. The scripts are forward-only and several
contain preflights that will abort on drift — that is intended.

---

## 3. Approved execution sequence

Rehearsed on staging first, then repeated here during the approved window.

```bash
# 0. Prove which project you are pointing at. Must print fhrmsrumsraprvutrpeo.
supabase projects list
supabase link --project-ref fhrmsrumsraprvutrpeo

# 1. Take the recorded history BEFORE changing anything (expect 0001-0102 + 0103).
supabase migration list --linked > docs/release/ledger-before.txt

# 2. Confirm the exact files that will run, in order.
ls supabase/migrations | sort | sed -n '/0104/,$p'

# 3. Apply ONE FILE AT A TIME and verify after each. Stop on any error.
#    Never batch this; a failure in the middle must be attributable.
for f in 0104_site_content_management \
         0105_seed_site_content \
         0106_first_super_admin_bootstrap \
         0107_restore_cost_price_column_lockdown \
         0108_publishing_integrity \
         0109_phase3_business_control \
         0110_retire_seller_supplier_marketplace \
         0111_storefront_branding \
         0112_maha_bazar_storefront_experience \
         0114_banner_studio_brand_showcase \
         0115_banner_surface_targeting \
         0116_app_distribution \
         0117_super_admin_system_usage \
         0118_single_seller_enforcement \
         0119_revised_document_versions ; do
  echo "=== applying $f ==="
  psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f "supabase/migrations/$f.sql" || break
  psql "$SUPABASE_DB_URL" -c "select version, name from supabase_migrations.schema_migrations order by version desc limit 1"
done

# 4. Record the history AFTER.
supabase migration list --linked > docs/release/ledger-after.txt
```

> These filenames are copied from `supabase/migrations/` as of this commit and
> are validated by `tests/migration-catalog-invariants.test.ts`. If a later commit
> renames one, use the directory listing — never invent a filename.

**Post-apply verification (must all pass):**

```sql
-- The table the production error named.
select to_regclass('public.wholesale_pricing_rules');          -- not null
select count(*) from public.wholesale_pricing_rules;            -- 1 (seeded singleton)
select to_regclass('public.product_tier_prices');               -- not null
select to_regclass('public.system_usage_snapshots');            -- not null
select to_regclass('public.app_releases');                      -- not null
-- Single-seller business model (0118/0119).
select public.single_seller_status();                           -- as a Super Admin
select count(*) from public.sellers where status = 'active';     -- 0 or 1, never 2
select document_key, document_version
  from public.legal_document_current_versions
 where document_key in ('marketplace-disclaimer','seller-agreement'); -- both 1.1
-- Grants must be authenticated-only, never anon.
select grantee, privilege_type from information_schema.role_table_grants
 where table_name = 'wholesale_pricing_rules';
```

Then reload PostgREST's cache through the Supabase dashboard (**Settings → API →
Reload schema cache**) or `notify pgrst, 'reload schema';` — *after* the tables
exist, never instead of creating them.

---

## 3a. Rehearsal evidence (what has actually been proven)

The full chain has been rehearsed on a disposable PostgreSQL instance, one file
at a time in ledger order, by
`tests/migration-rehearsal-0103-to-0117-db.test.ts`:

| Proven | Detail |
|---|---|
| The fault is reproduced first | On the `0103` baseline `to_regclass('public.wholesale_pricing_rules')` is **NULL** — exactly the production error |
| The chain fixes it | After `0104 → 0117`, every object the failing pages and both PRs need exists |
| Seeded row present | `wholesale_pricing_rules` has its singleton row (`id = 1`) |
| Re-runnable | A second pass of `0116` + `0117` does not duplicate the singleton or corrupt state |
| Chain completeness | The test fails if any migration above `0103` is missing from the rehearsed list, so a future file cannot be silently skipped |
| `0117` least privilege | `super_admin_database_usage` is granted to `service_role` only — not `anon`, not `authenticated` |

**Rollback coverage is now complete for the chain.** `0114` shipped without a
down script — the only gap — and
`supabase/rollbacks/0114_banner_studio_brand_showcase.down.sql` closes it, with
`tests/rollback-0114-db.test.ts` proving it drops exactly what 0114 added, keeps
the base tables, and refuses to discard real banner history without an explicit
`maharani.allow_data_loss = 'true'` opt-in. `0107` intentionally has no rollback
(a pure column-privilege lockdown; restoring cost-price exposure would be the
unsafe direction).

**Backup restoration has NOT been rehearsed.** It cannot be: the connected
Supabase account cannot reach `fhrmsrumsraprvutrpeo` (HTTP 403), so no backup
exists that this environment could restore. That step must be performed by the
owner against the official project, and it is the first blocking item in §2.

## 4. Rollback

Each migration has a paired script in `supabase/rollbacks/`. They undo schema and
grants. They do **not** restore data deleted or changed by a migration, and they
must never be used casually:

- `0083` changes membership plan rows — rolling back does not restore prior values.
- `0086` defaults existing categories to unapproved — rolling back reopens sales.

Prefer a reviewed forward corrective migration over a blind down-script. Restore
the verified backup if a data change must be undone.

---

## 5. What this runbook does NOT claim

- It does not claim production is ready. It is not.
- It does not claim the migrations are safe to run without staging rehearsal.
- It does not claim legal or tax clearance.
- It has not been executed. No production state was read or written while
  producing it: the connected Supabase account cannot access
  `fhrmsrumsraprvutrpeo` (HTTP 403), so every statement above is derived from the
  repository's migration sources and the previously recorded read-only audit,
  not from a fresh live inspection.
