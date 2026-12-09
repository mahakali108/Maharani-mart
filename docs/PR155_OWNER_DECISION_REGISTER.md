# PR #155 — Owner Decision Register

Every item below blocks *something*, needs a human who is authorised to decide, and has **not** been
decided, approved or invented by this PR. The agent's recommendation is given so the owner can say
"yes" rather than design from scratch. Nothing here was applied, published, configured or sent.

Columns are fixed for this register: **Decision · Recommended default · Current restriction · Required
approver**.

| ID | Decision | Recommended default | Current restriction | Required approver |
| --- | --- | --- | --- | --- |
| **D-01** | **Legal seller identity on invoices/GST**: legal name, GSTIN, registered address, state code, invoice series prefix and numbering start for **AJAY GENERAL** (proprietor Ajay Kumar). | Freeze whatever the CA confirms; do **not** invent a GSTIN or series. Keep invoice numbering generation server-side and gapless. | No GSTIN, address, state code or invoice series is configured anywhere in this repo. Invoice generation is not enabled; nothing prints a GSTIN. | Ajay Kumar (owner) **and** the Chartered Accountant (tax correctness) |
| **D-02** | **HSN codes and GST rates per product category** (cosmetics, non-food FMCG). | CA-supplied mapping table, one rate per HSN, effective-dated; no rate changes made in code until supplied. | `products.gst_rate` / HSN fields exist but are empty on every row (0 products). 0124 keeps the tax-policy correction as a **draft**. | Chartered Accountant, then owner to apply |
| **D-03** | **s.52 TCS on e-commerce supplies** — whether it applies to a single-seller own-inventory store that is *not* a marketplace operator. | Treat as **not applicable** while the store sells only its own inventory; revisit if third-party sellers return. Document the reasoning in the tax file. | No TCS logic exists in code; no TCS line on any report. | Chartered Accountant |
| **D-04** | **Place of supply rules and inter-state vs intra-state tax split** for Bihar (Gaya/Patna) deliveries. | Intra-state (CGST+SGST) by default for Bihar; IGST only when the shipping state differs, driven by the retailer's address state. | Checkout computes a single `gst_percent` per line and `gst_total`; it does not split CGST/SGST/IGST, and no state code exists on addresses. | Chartered Accountant |
| **D-05** | **Business Admin authority over retail price / MRP / PTR / wholesale / case price.** | Keep **refused** (current behaviour): pricing stays an owner/admin function. The proprietor edits operational fields only. | `business_admin` has no `pricing.manage`; migration 0052's column guard raises on those columns. | Owner |
| **D-06** | **CA report customer fields** — may the CA see customer name/phone/GSTIN on the sales register? | Keep **refused** (current behaviour): no customer identity in any CA report; invoice number, date, taxable value, tax only. If the CA requires identity for a filing, add it behind an explicit, logged, per-report decision. | 0129's five report functions return no customer name, phone, address, wallet or cost price. | Owner **and** CA (privacy trade-off) |
| **D-07** | **Business Admin product draft/approval workflow** — there is none today. Approve the model: BA submits a draft (name, category, brand, HSN, MRP, pack sizes, images) → Super Admin reviews → Super Admin sets price/GST and publishes. | Build it as a separate migration (a `product_drafts` table + submit/approve RPCs + a review queue), **not** by widening `products.create`. Until then BA remains unable to create products, which is safe. | BA cannot create a product at all; no draft table, no submission RPC, no approval queue exists. | Owner |
| **D-08** | **Recovery point before the migration window** — which mechanism (Supabase daily backup on Free plan vs a manual `pg_dump`) and where it is stored, verified by an actual test restore. | Manual `pg_dump` **plus** a restore into a scratch database, verified row counts, before 0123→0129 is applied. Do not rely on Free-plan backups alone. | No verified recovery point exists. Free-plan retention is not observable from this environment (see `docs/PR155_SUPER_ADMIN_RECOVERY.md`). | Owner |
| **D-09** | **Authorisation to apply 0123→0129 to production** (the window in `docs/PR155_MIGRATION_RECONCILIATION.md` §6). | Approve only after D-08 is verified and the branch is merged; run 0123→0129 in one session with writes quiesced. | Production ledger stops at 0122; 0128/0129 absent; 0127 half-applied. Nothing may be applied by the agent. | Owner |
| **D-10** | **Real, verified email addresses for the first accounts** (Super Admin Ayush Kumar, Business Admin Ajay Kumar, CA). | The owner supplies addresses from a domain he controls; invitations go out through Supabase Auth invite, never through a public sign-up. | `auth.users` has **0 rows**; no invitation was sent; no address was invented. | Owner |
| **D-11** | **Super Admin bootstrap / account recovery path.** | Continue using the documented database-owner bootstrap (`0106`) for the first Super Admin; require a second Super Admin before production use so lock-out has a social recovery path. | Bootstrap allowlist is empty; no second Super Admin exists; `super_admin` cannot be granted by UPDATE (0128). | Owner |
| **D-12** | **PWA vs native Android as the delivery channel.** | Ship the **PWA** (manifest + service worker are in place and tested). Treat `android/` as historical; do not spend CI minutes on it. | Android CI auto-triggers are disabled; the Kotlin tree is not built, signed or released by any pipeline. | Owner |

---

## Decisions deliberately **not** taken by this PR

* No GST rate, HSN, invoice series, place-of-supply or TCS value was chosen.
* No legal policy text was published or edited.
* No account, invitation or Super Admin was created.
* No migration was applied; no ledger row was written; no production object was changed.
* No pricing authority was granted or removed.
* No payment gateway was integrated or invented.

## How to record a decision

Add one line to this table with the decision, the approver, the date and the resulting commit/PR (or the
`docs/` file it changed). A decision that is not written here does not exist as far as the codebase is
concerned.
