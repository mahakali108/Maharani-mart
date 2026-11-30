# Migration review — 0114 and 0115

Two migrations are attached to PR #145. **Neither has been applied to any
Supabase project.** This document is the review the owner asked for, and the
approval request that has to be answered before anything runs anywhere.

| | 0114 | 0115 |
|---|---|---|
| File | `supabase/migrations/0114_banner_studio_brand_showcase.sql` | `supabase/migrations/0115_banner_surface_targeting.sql` |
| Rollback | not authored | `supabase/rollbacks/0115_banner_surface_targeting.down.sql` |
| Applied to production | **no** | **no** |
| Applied in tests | yes — PGlite, full chain 0001→0114 | yes — PGlite, full chain 0001→0115 |
| Size | ~500 lines, 7 sections | ~150 lines, 3 sections |

Official project: **`fhrmsrumsraprvutrpeo`**. The legacy project is not in scope
and nothing here has been pointed at it.

---

## 0114 — banner studio, brand showcase, quantity labels

### Why it exists

The banner admin had a form, but the storefront could not be operated from it:
there was no lifecycle (`draft`/`scheduled`/`published`/`archived`), no per-slot
placement, no device or audience targeting, nowhere to keep an internal note that
a retailer could not read, and no record of whether a banner was ever shown. The
brand pages had a name and a logo and nothing else. Quantity offers had pricing
tiers but no merchandising copy.

### Exactly what it changes

**Columns on `public.banners`** — all with defaults, all `add column if not
exists`:

- presentation: `description`, `badge_text`, `campaign_name`, `alt_text`
- lifecycle: `status_before_archive` only. `status` itself is **not** added by
  this migration — it arrived in `0074_banner_lifecycle_and_variants.sql` as
  `text not null default 'published'`. 0114 touches it solely to drop and re-add
  the `banners_status_check` constraint with the four-value set
  `draft|scheduled|published|archived`. There is no `paused` value in either
  migration or anywhere in the schema.
- placement: `placement` (CHECK over the 10 slot keys), `secondary_position`
- targeting: `target_audience` (`all|guest|retailer`), `target_devices`,
  `target_category_ids`, `target_brand_ids`, `target_product_ids`
- schedule: `timezone`, `recurring`
- design: `layout` (jsonb), `bg_color`, `text_color`, `gradient_from`,
  `gradient_to`, `overlay_opacity`, `show_countdown`, `variants_enabled`

**Columns on `public.brands`** — `description`, `cover_image_url`,
`is_featured`, `display_order`, `promo_*`.

**Four new tables** — `banner_events` (impression/click, unique per
banner+type+day+session), `banner_admin_notes` (admin-only), `brand_covers`
registration, `quantity_offer_labels` (a label for an existing tier, never a
price).

**One bucket** — `brand-covers`, public read, 4 MB, png/jpeg/webp (no SVG).

**Two RLS changes, both narrowing** — brand INSERT/UPDATE move from
`is_staff_or_above()` to `is_admin_or_above()`.

**One function** — `is_super_admin()`, SECURITY INVOKER + STABLE.

### Is it required for the five pending capabilities?

| capability | needs 0114? |
|---|---|
| per-surface artwork | no — `image_url` and `image_url_mobile` predate it |
| per-retailer targeting | no — 0115 adds its own column |
| byte-level upload progress | no — no schema involved |
| 120-checklist leftovers | no — they were code defects |
| test-coverage gaps | no |

So 0114 is **not** a dependency of the work in this PR. It is a dependency of the
*live* studio: without it, a banner has no `placement`, so every row is a hero and
five of the ten slots have nothing to render. That is why the storefront code
tolerates its absence — `placement` is read through a default and every new column
is optional — but the feature is only switched on once 0114 is in.

### Compatibility with the current production schema

- Every `alter table` is `add column if not exists`, so a re-run is a no-op.
- The `status` CHECK is re-created inside a `do $$` block that drops the old
  constraint first. This is the one statement in 0114 that is not purely
  additive: a row holding a status outside `draft|scheduled|published|archived`
  would make the new constraint fail to validate. The preflight is expected to
  catch that, and 0074 already pinned the column to `published` by default, so
  the risk is a hand-edited row rather than an ordinary one.
- `is_admin_or_above()` and `current_user_role()` are required by the preflight and
  are asserted to exist before anything changes.
- The preflight also refuses to run if `products`, `product_packs`,
  `product_pricing_tiers` or `audit_logs` are missing — i.e. it fails loudly on a
  database that is older than 0112 rather than half-applying.
- No column is dropped, no row is rewritten, no data is moved.

### Effect on existing banner and brand rows

Every added column is nullable or has a default, so an existing row reads as:

- `placement = 'homepage_hero'` → still the home hero, as it was
- `target_audience = 'all'`, `target_devices` empty → still shown to everyone
- `status` is unchanged by 0114 (it exists since 0074). The migration does not
  invent a status; the storefront treats an unreadable status as `published`, so
  a row cannot vanish because of the migration
- brands: `is_featured = false`, `display_order = 0` → the brand directory order
  is unchanged

### Risks

1. **`brands` write lockdown.** Any staff workflow that edited a brand through a
   raw client stops working. The admin UI already required `master_data.manage`
   (admin+), so no screen loses a button — but this is a real behaviour change and
   the reason it is called out separately.
2. **`banner_events` growth.** One row per banner per day per session hash.
   Indexed on `(banner_id, occurred_on desc)` and `(occurred_on desc)`; retention
   is a policy question, not a schema one.
3. **`quantity_offer_labels` trigger.** It refuses a label attached to another
   pack's tier. That is the point, but a bulk import that inserts labels before
   tiers would fail.

### Rollback for 0114

None is authored, and it should not be a `drop column` script: the columns hold
operator input. If 0114 has to be undone, the supported path is to leave the
columns in place (they cost nothing when unused) and revert the *code*, or to
restore from the pre-migration backup. Authoring a destructive down-migration
would be a worse artefact than an honest "restore the backup".

---

## 0115 — surface artwork, per-retailer scope, write boundary

### Why it exists

Three gaps were found by auditing 0114 against the running storefront:

1. **No Android artwork.** Two clients with different safe areas shared one file.
   A `3:1` hero that works on a laptop is not what a phone should draw.
2. **No per-retailer targeting.** A local offer for one shop could only be
   broadcast to every shop.
3. **`banners_write` policy shape.** `0001` created it as `is_staff_or_above()`,
   which let any staff member publish a storefront-wide banner with a raw
   client. **`0074` already replaced it with `is_admin_or_above()`**, so on any
   database at 0074 or later the narrowing described here has effectively
   happened. `0115` re-asserts the same rule under a new name
   (`banners_admin_write`) and drops the old one. Its net security effect on a
   current database is **nil**; it is a rename, not a new restriction, and the
   claim that 0115 itself narrows access should not be repeated.

### Exactly what it changes

- `banners.image_url_android text` — nullable reference
- `banners.image_url_pwa text` — nullable reference
- `banners.target_retailer_ids uuid[] not null default '{}'`
- `banners_target_retailer_ids_idx` — GIN on the scope
- two CHECK constraints (`banners_android_artwork_check`,
  `banners_pwa_artwork_check`) requiring `/…` or `http(s)://`, which is what
  stops `javascript:` or `data:` being stored as artwork
- `drop policy "banners_write"` → `create policy "banners_admin_write"`
  (`is_admin_or_above()`, `for all`, both `using` and `with check`). Both run in
  one transaction, so there is no window in which writes are unguarded. Because
  `0074` already set `banners_write` to `is_admin_or_above()`, this changes the
  policy's *name*, not its membership. `banners_read` is untouched.

**No new bucket and no second copy of any image**: the rendition columns hold a
*reference* to an object already in the `banners` bucket, chosen with the same
media picker. Storage cost is zero unless the operator uploads a genuinely
different crop.

### Safe rollout order

1. Apply 0115.
2. Deploy the code in this PR (its SQL tolerates the columns being absent, so the
   order is not strictly required — but the reverse order means the picker offers
   a field the database would reject).

### Measured behaviour (PGlite, chain 0001→0115, 13 assertions)

`tests/banner-surface-targeting-db.test.ts` proves against real PostgreSQL:

- a pre-0115 insert reads back `NULL` artwork and `'{}'` scope
- a rooted path and an `https://` reference are stored
- `javascript:`, `data:` and a bare relative path are **refused** by the CHECK
- the GIN index exists
- an unscoped banner is readable by every retailer
- the containment predicate `= '{}' or @> ARRAY[me]` returns the shop's banner and
  the everyone-banner, and not the other shop's
- **super_admin and admin can insert a banner; staff cannot; a retailer cannot;
  anon cannot** — and an active banner is still *readable* by a retailer, with a
  draft still hidden

### Rollback

`supabase/rollbacks/0115_banner_surface_targeting.down.sql` restores the 0001
policy and drops the columns, but refuses to drop data unless the operator sets
`maharani.allow_data_loss = 'true'`. It prints the export query to run first.

### Approval request

> Please confirm **one** of:
>
> **(a)** Apply 0114 then 0115 to `fhrmsrumsraprvutrpeo` during a maintenance
> window, with a backup taken first. After 0114 the studio's ten slots go live;
> after 0115 staff lose raw-client banner writes and per-shop targeting and
> surface artwork become available.
>
> **(b)** Apply 0114 only. Banner studio and brand showcase go live; per-retailer
> targeting and Android/PWA artwork stay dormant (their code paths are no-ops
> while the columns are absent), and staff keep the 0001 write policy.
>
> **(c)** Apply neither for now. The storefront keeps rendering today's banners
> unchanged; every new code path in this PR degrades to the pre-0115 behaviour,
> which is covered by tests.

Nothing in this PR has run against production, and no SQL has been executed
there.
