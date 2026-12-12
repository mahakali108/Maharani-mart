# MIGRATION DEPENDENCY GRAPH

**Target project:** `maharanimaa` — ref `gbxhmffsbsfhdrfuwurx` (PG 17, ap-south-1)
**Scope:** which migrations produce which object, what the live project actually has, and which edges make 0126 / 0127 / 0130 impossible as written.

---

## 1. Object-level graph (only the nodes that matter for this repair)

```
0001 profiles, areas, user_role enum
  │
  ├── 0002 handle_new_user() .................... the signup trigger (rewritten many times)
  ├── 0004 product_packs ....................... needs pack_sku_code, base_price (NOT NULL)
  ├── 0017 inventory_batches, grns
  ├── 0020 super_admin_audit_logs .............. actor_id → profiles(id)   [FK: write AFTER the profile]
  ├── 0022 product_packs.case_price ............ NOT NULL after backfill
  ├── 0052 current_user_role(), staff_account_invites (PK email, no id column)
  ├── 0056/0065 create_order_atomic ─┐
  │                                  ├── 0063 seller_offers, offer_price_floors
  │                                  └── 0064 sub_orders, order seller columns
  ├── 0062 sellers, seller_members
  │     └── 0063 seller_offers ◄────── 0110 raises SELLER_OFFERS_RETIRED on a seller line
  │
  ├── 0072 is_active_seller_member(uuid) ........ ─┐
  │                                                 │  0126 DEPENDS on this
  ├── 0086 categories.compliance_scope ............ │  ─┐
  │     ├─ enforce_category_compliance_scope        │   │  0130 DEPENDS on this
  │     ├─ product_compliance_reviews / evidence    │   │
  │     └─ trg_compliance_seller_offer              │   │
  │                                                 │   │
  ├── 0087 seller activation/review guards ◄────────┘   │
  │                                                     │
  ├── 0106 super_admin_bootstrap_allowlist + bootstrap_super_admin()  (the ONLY way to mint an owner)
  ├── 0110 retire marketplace → create_order_atomic raises SELLER_OFFERS_RETIRED
  ├── 0118 uq_sellers_single_active ............. single-seller cardinality (THE posture)
  ├── 0126 restore multi-seller ................. REQUIRES 0072 (+ seller_account_invites, which it creates)
  │     └── handle_new_user(): nonce-bound seller signup branch
  │
  ├── 0127 single-seller own inventory .......... REQUIRES 0126 ; pattern-matches 0110's body with position()
  │     └── handle_new_user(): retailer-only; deletes from staff_account_invites; reads seller_account_invites
  │
  ├── 0128 business_admin / chartered_accountant roles
  ├── 0129 account_invites + create_account_invite / revoke_account_invite
  │     └── handle_new_user(): proof = email_confirmed_at OR invited_at   ◄── DOES NOT HOLD (see §3)
  │
  ├── 0130 product_drafts ....................... REQUIRES 0086
  ├── 0131 uq_profiles_single_privileged_role
  │
  ├── 0132 reconcile live single-seller state ... REQUIRES 0129 objects only
  └── 0133 invite nonce proof ................... REQUIRES 0132 (removes the seller-invites read first)
```

---

## 2. Repository chain vs the LIVE project

The live database does **not** equal `0001 … 0131`. It is a shorter, partly out-of-band lineage.

| Object | Repository says | Live says | Consequence |
| --- | --- | --- | --- |
| `is_active_seller_member` | created by 0072 | **absent** | 0126 cannot run → 0127 cannot run |
| `seller_account_invites` | created by 0126 | **absent** | `handle_new_user()` raises 42501 on every signup |
| `categories.compliance_scope` | created by 0086 | **absent** | 0130 cannot run |
| `trg_compliance_seller_offer` | created by 0086 | **absent** | offers are not compliance-gated live |
| `uq_sellers_single_active` | created by 0118 | **present** | posture already correct |
| `create_order_atomic` | 0110 body + 0127 marker/guard | **24 659 bytes, no seller reference at all**, lines read as `(pack_id, quantity)` | 0127's `position()` installer cannot match → 0127 stops |
| `create_order_atomic_v2` EXECUTE | superseded by 0126/0127 | **`PUBLIC`/`anon`/`authenticated`** | the split multi-seller writer is reachable from the API |
| `handle_new_user()` | 0129 (retailer-only + invitations) | multi-seller branch reading the missing table | every signup fails |
| `account_invites` / invite RPCs | created by 0129 | **present** | invitations can be *recorded* but not *consumed* |
| `profiles` roles | 0128 labels | **present** | direct creation is viable once the trigger is fixed |

`supabase_migrations.schema_migrations` is **not present** on this project, so "applied" has to be established from the catalogue, never from a ledger. The absence of that table is not evidence that a migration was skipped.

---

## 3. The `invited_at` edge is a false assumption, not a missing dependency

0129's `handle_new_user()` treats `new.invited_at is not null` as proof that the Auth server created the row on purpose. The Auth server (`internal/api/mail.go`) sets `invited_at` in an `UpdateOnly(...)` **after** `signupNewUser()` — i.e. after the `AFTER INSERT` trigger has already run. The trigger therefore never sees it.

This is not a scheduling detail that a retry fixes: the value is NULL on **every** invitation insert, so the branch fails deterministically. 0132 §2 keeps the column as an *additional* accepted proof (for replays and direct creation) and 0133 replaces it with a nonce hash.

---

## 4. Ordering constraints that must not be broken

| Constraint | Why | Enforced by |
| --- | --- | --- |
| 0132 must run **after** 0129 | it consumes `account_invites` and rewrites 0129's trigger body | 0132 §1 preflight |
| 0133 must run **after** 0132 | it builds on 0132's retailer-only body and asserts the seller-invites read is gone | 0133 §0 preflight |
| 0132/0133 must run **before** the checkout grant is widened | the application calls `create_order_atomic`; granting EXECUTE before the guard is installed would expose an unguarded writer for the duration of the window | checklist step 5 |
| `create_order_atomic` EXECUTE must be granted **with** the application deploy | widening it early leaves no working writer; widening it late leaves checkout down | `SAFE_PRODUCTION_SQL_REPAIR.md` §6 |
| 0131 before any direct account creation | `uq_profiles_single_privileged_role` is the duplicate-role backstop | 0131 index presence check |

---

## 5. Node table for the three refused migrations

| Migration | Node it needs | Present live? | Verdict |
| --- | --- | --- | --- |
| 0126 | `public.is_active_seller_member(uuid)` (0072) | **No** | **SKIP permanently** — applying it re-opens the marketplace the owner closed. Never restore multi-seller behaviour. |
| 0126 | `public.seller_account_invites` (its own output) | **No** (0 rows would exist anyway) | nothing to migrate |
| 0127 | a body containing `seller_offer_id is not null` **or** `SELLER_OFFERS_RETIRED` | **No** | **REPLACED by 0132 §4** — the live body is already pack-only; 0132 installs an independent key-level guard instead of guessing at text |
| 0130 | `categories.compliance_scope` (0086) | **No** | **DEFER** — 0132 §7 carries the reversible prerequisite-only addendum, commented out; ordinary ordering is never gated on compliance |

---

## 6. Verification queries (read-only)

```sql
-- 1. posture: exactly one active seller at most, and the index that guarantees it
select count(*) filter (where status = 'active') as active_sellers from public.sellers;      -- expect 0 or 1
select 1 from pg_indexes where schemaname='public' and indexname='uq_sellers_single_active'; -- expect 1 row

-- 2. the seller table the live trigger must never read again
select count(*) from pg_proc where proname='handle_new_user'
   and position('seller_account_invites' in prosrc) > 0;                                    -- expect 0 after 0132

-- 3. the split writer must not be reachable
select has_function_privilege('anon',
  'public.create_order_atomic_v2(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)',
  'execute');                                                                                -- expect false after 0132

-- 4. the guard is installed and the body is still pack-only
select position('SINGLE-SELLER PACK-ONLY GUARD (0132)' in prosrc) as guard_installed,
       position('as r(pack_id uuid, quantity integer)' in prosrc)  as pack_only
  from pg_proc where proname='create_order_atomic';                                          -- expect >0 and >0

-- 5. invitations are nonce-bound
select position('account_invite_nonce_hash' in prosrc) > 0 as nonce_bound
  from pg_proc where proname='handle_new_user';                                              -- expect true
```
