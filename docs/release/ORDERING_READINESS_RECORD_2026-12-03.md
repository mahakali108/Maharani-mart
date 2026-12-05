# Ordering readiness record — production activation audit

**Status: NOT ACTIVATED. The ordering gate is closed, and this document does not
open it.**

- Branch: `arena/c496ab3f-maharani-mart`
- PR: #148
- Prepared: 2026-12-03
- Recorded by: *nobody yet* — this file is the prepared **structure**, not a
  recorded approval. Only the Super Admin writer
  (`updateOrderingLaunchReadinessAction` → `record_ordering_launch_readiness`)
  can write one, and it has not been run.

---

## 1. Why this file exists

The launch gate (`lib/compliance/ordering-readiness.ts` → `isOrderingReady()`)
consults seven readiness areas before any order is created. It used to know two
states: `approved` and `pending`. That was not enough to run a launch, because
"pending" conflated four different situations that require four different people:

| Situation | Who acts | Old state | New state |
|---|---|---|---|
| The owner has not sent the document yet | Owner | `pending` | `owner_action_required` |
| A chartered accountant must review it | CA | `pending` | `ca_review_required` |
| A lawyer must review it | Advocate | `pending` | `legal_review_required` |
| It genuinely does not apply, for a stated reason | Owner (asserts) | `pending` | `not_applicable` |
| It was approved and has since lapsed | Owner (renews) | `approved` | `expired` |
| Done, with evidence inside its validity window | — | `approved` | `approved` |

All six are now implemented in `lib/admin/business-settings/types.ts` and rendered
on the Super Admin compliance dashboard (`app/admin/compliance/page.tsx`), which
computes its verdict with the **same function** the checkout writer uses so the
screen cannot contradict the gate.

Only `approved` (with its own future `validUntil`) and `not_applicable` (with a
written reason of at least 10 characters) allow ordering. One blocking area keeps
the gate shut.

---

## 2. The seven areas, classified honestly

Each classification below is what the evidence in hand actually supports. Where a
professional review is required, this document says so rather than marking it done.

### 2.1 `businessIdentity` — **owner_action_required**

**What exists.** The owner supplied, and this repository records, the GST identity
of the seller:

| Field | Value | Source |
|---|---|---|
| GSTIN | `10EGBPK4328A1Z8` | Owner-supplied GST portal screenshot, **transcribed by the owner** |
| Legal name | AJAY KUMAR | same |
| Trade name | AJAY GENERAL | same |
| Constitution | Proprietorship | same |
| Status | Active | same |
| Registration type | Regular | same |
| Date of registration | 06/03/2025 | same |
| Address | Plot No. 231, Ander Bazar, Belaganj, Gaya, Bihar – 804403 | same |
| Nature of business | Wholesale and retail | same |

**What is missing, and why this is not `approved`.**

1. **The screenshots are not in the workspace.** Two independent searches
   (filename scan across the repo excluding icon/android asset directories, and a
   `git ls-files` scan for `gst|screenshot|portal|certificate`) found no GST portal
   image or PDF. Every fact above therefore rests on the owner's transcription,
   not on an artefact this repository can point to. It must be recorded as
   `evidenceSource: "owner-supplied GST portal screenshot (text transcribed by
   owner)"` and **`api_verified: false`**.
2. **The platform operator is not documented.** The proposed operator is Shivani
   Kumari (see §3). Publishing an operator without a signed appointment and
   consent would put an unverified person's name in front of customers.

**Consequence.** `verificationStatus` stays `pending_verification` in
`supabase/publication/publish_business_identity_owner_confirmed.sql`, which is the
honest status: a GSTIN was supplied by the owner, not independently verified
against the portal by this system.

---

### 2.2 `publicContacts` — **owner_action_required**

The contact and grievance block exists (`officialPhone`, `supportEmail`,
`grievanceOfficerName`, `grievanceEmail`, `grievancePhone`, `grievanceAddress`),
and `isConfigured` is derived from real fields rather than asserted.

**What is missing.** Nothing confirms these mailboxes and numbers are monitored, or
that the grievance officer named has accepted the role in writing. Publishing a
grievance officer who has not consented is a legal exposure, not a configuration
detail — the same objection that applies to the operator in §3.

---

### 2.3 `legalPolicies` — **legal_review_required**

The customer-facing policy set has been corrected in this branch: Coins are
described as promotional, the platform is stated not to collect payments, and
payments are stated to go directly to Ajay General
(`lib/legal/content.ts`, regenerated into `content/site-pages.seed.json` and
`supabase/migrations/0105_seed_site_content.sql`).

**What is missing.** The operator's legal description. The policies currently
describe the *seller* and say the operator is not yet named. Once an operator is
appointed, every page that discusses who runs the platform must be re-read by a
lawyer against that appointment. This system cannot perform that review and does
not pretend to.

---

### 2.4 `gstInvoice` — **ca_review_required**

The seller's GST registration is regular and active, so tax invoices are required
for every supply. The invoice surface exists.

**What is missing.** HSN classification and the correct GST rate per product
category (cosmetics and non-food FMCG span 5%–28% plus cess in some cases) must be
confirmed by a CA against the current rate schedule. An incorrect HSN or rate on a
tax invoice is a compliance defect that no amount of application testing can
reveal.

**Note on scope.** The catalogue is restricted to cosmetics and non-food FMCG;
food remains disabled. That restriction is enforced in the catalogue rules and does
not depend on this review.

---

### 2.5 `marketplaceTaxTcsSettlement` — **ca_review_required**

**Why this is probably not applicable.** In this business model Maha Bazar:

- collects no payment from any customer (enforced: migration 0120; the
  delivery-completion RPC takes no amount parameter);
- holds no customer funds and has no settlement liability;
- charges no commission, listing fee or selling fee;
- never becomes the owner of any stock.

Section 52 TCS and section 194-O TDS both attach to a platform that *collects* or
*pays out* consideration. On the face of it, neither applies here.

**Why it is still `ca_review_required` and not `not_applicable`.** That conclusion
is a tax opinion, not an engineering fact. Marking it `not_applicable` on my own
authority would be exactly the "wave a requirement away" move the state's
10-character reason rule exists to prevent. A CA must confirm it in writing, and
the confirmation then becomes an `approved` entry with a reference.

**What the platform does guarantee.** It cannot collect: `payment_collections`
refuses every insert, `PAYMENT_CREDIT` is refused for every role including
`service_role`, and the delivery RPC has no amount parameter. If the CA confirms
non-applicability, the conclusion is stable because the code cannot drift into
collecting.

---

### 2.6 `deliveryCodCancellationsRefunds` — **owner_action_required**

Cash on delivery is collected by **Ajay General directly**. The platform records
only that the seller confirmed receipt
(`order_payment_confirmations`, migration 0121) — an attestation that holds no
balance and grants no credit.

**What is missing.** The owner must decide and publish: the COD areas served, who
bears the cost of a return, and the refund timeline the seller will actually meet.
Those are commercial promises only the seller can make; the software must not
invent them.

**What is technically verified.** Order status and payment status are separate by
construction: nothing in the order lifecycle asserts money changed hands, and a
delivered order with no confirmation row renders as "not confirmed by the seller".

---

### 2.7 `privacyReadiness` — **legal_review_required**

A privacy notice exists, and the data the platform holds is bounded.

**What is missing.** The notice must be reviewed once an operator is appointed, and
must state the actual retention periods and the actual grievance route with a named,
consenting officer. Both depend on §2.2 and §3.

---

## 3. Operator decision — Shivani Kumari

| Question | Answer |
|---|---|
| Is she reflected in the plan? | **Yes, as a proposed operator only.** |
| Is her role recorded in the application? | **No.** Nothing in the code or settings names her. |
| On what condition may it be recorded? | Explicit written consent **and** a legally valid appointment document. |
| What she must not be called | A director. A registered proprietor. The owner of Ajay General. |

**Identity separation, which the schema and copy must preserve:**

- **Ayush Kumar** — founder and creator of Maha Bazar. Unchanged.
- **Shivani Kumari** — proposed legal operator of the platform entity. Not the
  seller, not a director, not a shareholder of Ajay General.
- **Ajay General (Ajay Kumar, proprietor)** — an independent seller. Owns the
  stock, issues the invoices, receives the payments.

**Documents still required before her role can be recorded:**

1. Written consent to act, signed and dated by her.
2. A legally valid appointment instrument (board resolution or partnership deed, as
   the entity constitution requires) naming the role precisely.
3. Proof of age/identity, since she is 18 and capacity matters for the instrument.
4. Confirmation of which legal entity she operates — this must be decided before
   any document is drafted, because the "platform entity" has not yet been
   constituted on paper in this repository.
5. A lawyer's confirmation that the instrument is valid for that entity type.

**This repository contains none of these documents, and no signature, appointment
reference, registration number or approval has been invented.**

Separate question, also unanswered and also not mine to answer: whether **Maha
Bazar itself** has any GST registration or obligation, independent of Ajay
General's. On the current model the platform makes no supply of goods, which
suggests no registration is required, but that is a CA question and is folded into
§2.5.

---

## 4. Record structure

Whatever is eventually written must have this shape — the structure below is what
the schema accepts, and it is what the dashboard renders.

```jsonc
{
  "schemaVersion": 1,
  "recordedAt": "<UTC timestamp, server-stamped>",
  "recordedBy": "<super-admin uuid, server-stamped>",

  "approvalValidityPolicy": {
    "status": "configured",
    "validUntil": "<future UTC timestamp>",
    "approvalReference": "<owner-recorded reference>"
  },

  "businessIdentity": {
    "status": "approved",
    "approvalReference": "<owner reference>",
    "validUntil": "<future UTC timestamp, ≤ the policy's>",
    "evidenceSource": "owner-supplied GST portal screenshot (text transcribed by owner)"
  },

  // a blocking state names what is outstanding and who acts
  "gstInvoice": {
    "status": "ca_review_required",
    "detail": "HSN classification and GST rate per category awaiting CA sign-off"
  },

  // a not-applicable state must justify itself
  "marketplaceTaxTcsSettlement": {
    "status": "not_applicable",
    "reason": "<≥10 characters, and must be a real reason, not 'n/a'>"
  }
}
```

**Invariants the writer enforces** (`updateOrderingLaunchReadinessAction`):

- every approval needs its **own** `validUntil` in the future;
- no area may outlive the validity policy that governs it;
- a placeholder reference (`TBD`, `n/a`, …) is refused;
- `not_applicable` needs a reason of at least 10 characters;
- every blocking state needs a `detail` of at least 5 characters;
- the record is written through a database RPC that stamps actor and time and
  writes its audit event **in the same transaction**, so an audit failure cannot
  leave a readiness change committed.

---

## 5. Can ordering be safely activated?

**No.** Six of the seven areas are blocked, and the seventh
(`marketplaceTaxTcsSettlement`) is a CA question rather than an engineering one.

To open the gate, in order:

1. Owner uploads the GST portal screenshots; `businessIdentity` becomes
   `approved` with `evidenceSource` naming them and `api_verified: false`.
2. Owner signs the operator appointment and Shivani Kumari's consent; the legal
   description of the platform is then published and reviewed.
3. A CA signs off HSN/rate classification and the TCS / 194-O position.
4. A lawyer reviews the operator structure and the policy set against it.
5. The owner publishes the COD/return/refund commercial terms they will honour.
6. Only then does the Super Admin write a record in which every applicable area is
   `approved` inside its window, and the dashboard turns green.

Until step 6, `isOrderingReady()` returns `false` and no order can be created. That
is the intended state, and nothing in this branch weakens it.
