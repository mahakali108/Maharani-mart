# PR #155 — Chartered Accountant Report Completeness & Customer Privacy

Scope: the five CA report RPCs and the CA surface added by migration `0129`, the
`/ca/reports` page and `app/api/ca/reports/[report]`. This document states what each report
answers, what it deliberately **cannot** answer, and which decisions belong to the CA (they are not
taken here).

Status label on every payload: **Preparation data only — not filed returns.**
Every report returns `preparation_only: true`, `filed: false`, `gstn_integrated: false`.

> **Not applied to production.** `0129` is not in the production ledger; the production enum does not
> contain `chartered_accountant`; `assert_ca_report_access()` and all five report functions are absent
> there today (verified read-only on the host database). This document describes the code on this
> branch, not a live capability.

---

## 1. The five reports

| RPC | Question it answers | Grain | Period filter |
| --- | --- | --- | --- |
| `ca_report_meta(from, to)` | What reports exist, for which period, with which caveats | one row per report | `from`/`to` |
| `ca_sales_register(from, to)` | What did we sell, at what taxable value and tax, by invoice | invoice line | inclusive dates |
| `ca_hsn_summary(from, to)` | Taxable value and GST grouped by HSN | HSN | inclusive dates |
| `ca_purchase_register(from, to)` | What did we buy, from whom, at what tax | purchase / GRN line | inclusive dates |
| `ca_credit_debit_notes(from, to)` | Which credit/debit notes were issued and why | note | inclusive dates |
| `ca_gst_preparation_pack(from, to)` | All of the above in one payload for a filing period | bundle | inclusive dates |

## 2. Column-level completeness

| Field a GST return needs | Present in the report payload | Note |
| --- | --- | --- |
| Invoice number | yes | from `orders.order_number` |
| Invoice date | yes | `placed_at` |
| Taxable value | yes | GST-exclusive line value |
| GST amount | yes | line tax |
| GST rate per line | yes | `gst_percent` on the line |
| HSN | yes, where the product carries one | HSN is empty on the catalogue today (0 products) |
| Buyer GSTIN | **no** | deliberately excluded — see §3 |
| Buyer state / place of supply | **no** | address state does not exist on the schema; blocked by D-04 |
| CGST / SGST / IGST split | **no** | checkout stores a single `gst_percent`; blocked by D-04 |
| Invoice series prefix | **no** | not configured anywhere; blocked by D-01 |
| E-invoice IRN / signed QR | **no** | not integrated by design (`gstn_integrated: false`) |
| TCS (s.52) | **no** | blocked by D-03 |
| Cost price / margin | **no** | outside the CA's read surface by design |
| Customer name / phone / address | **no** | deliberately excluded — see §3 |
| Supplier bank details | **no** | outside scope |
| Refund / credit-note linkage to the original invoice | partial | note → order reference, not to an invoice series |

**Reading:** the reports are a *preparation* aid, not a filing artifact. They give the CA the numbers;
they do not give a return-ready document. The gaps above are owner/CA decisions (D-01, D-02, D-03,
D-04), not implementation bugs — inventing a GSTIN, series or rate would be worse than the gap.

## 3. Customer privacy — what the CA cannot see, and why

The CA holds exactly two permissions (`finance.reports.view`, `finance.reports.export`) and is refused
by:

1. **the application** — no other permission exists, so every Server Action and page guard refuses it;
2. **RLS** — 0128 adds a RESTRICTIVE `ca_readonly_deny` policy: even if a `select` were issued directly,
   the CA session reads nothing from business tables;
3. **the RPCs** — `assert_ca_report_access()` runs inside every report function and raises for any
   caller that is not a `chartered_accountant`.

The report payloads contain **no** customer name, phone, email, address, wallet balance, loyalty data
or cost price. The CA can answer "how much GST is due on this HSN for this period", not "who bought
it". Making the CA able to identify a buyer requires an explicit owner decision (D-06) because it is a
privacy decision, not a reporting one.

## 4. Read-only guarantees

* No report function writes anything. They are `security definer`, `stable`-in-effect, and contain no
  `insert`/`update`/`delete`.
* The CA's page has no mutating control; export is generated from the same payload.
* `anon` EXECUTE is revoked on every CA function, so an unauthenticated caller cannot reach them even
  with the anon key.

## 5. Limitations stated plainly

* **No live data**: production has 0 orders, 0 invoices and 0 products, so no report has ever run
  against real transactions. Tests run against PGlite fixtures.
* **Excel/CSV export path**: exercised in tests for shape and role, not against a 10 000-row period.
* **Filing accuracy** is a CA judgement. Nothing in this repository asserts that the numbers would pass
  a GSTR-1/3B validation.
* The CA surface has never been exercised by a real CA account, because no CA account exists (D-10).

## 6. Sign-off checklist for the CA

- [ ] Confirm HSN ↔ GST-rate mapping (D-02)
- [ ] Confirm invoice series and numbering start (D-01)
- [ ] Confirm place-of-supply handling and whether CGST/SGST/IGST splitting is required (D-04)
- [ ] Confirm s.52 TCS applicability (D-03)
- [ ] Confirm whether buyer identity is needed on the sales register (D-06)
- [ ] Review one full preparation pack for a real month before the first filing
