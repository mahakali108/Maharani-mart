/**
 * Product-draft error messages (0130, D-07).
 *
 * Deliberately NOT in draft-actions.ts: a `'use server'` module may only export
 * async functions, so a synchronous helper there fails the production build
 * ("Server Actions must be async functions"). This module has no directive and
 * is safe to import from both the actions and the tests.
 */

const DRAFT_ERRORS: { code: string; message: string }[] = [
  {
    code: 'DRAFT_FORBIDDEN',
    message:
      'That decision belongs to the Super Admin. A Business Admin can write and submit a draft, but only the owner approves and publishes.',
  },
  {
    code: 'DRAFT_WORKFLOW_RPC_ONLY',
    message: 'A draft cannot approve or publish itself — that is the Super Admin’s call.',
  },
  {
    code: 'DRAFT_LOCKED',
    message: 'This draft has already been submitted, so it is read-only. Ask the owner to review or reject it.',
  },
  {
    code: 'DRAFT_STATE',
    message: 'That action does not apply to the draft in its current state. Refresh and try again.',
  },
  {
    code: 'DRAFT_AUTHOR_MISMATCH',
    message: 'A draft must stay with the account that created it.',
  },
  {
    code: 'DRAFT_AUTHOR_IMMUTABLE',
    message: 'A draft cannot be handed to another account.',
  },
  {
    code: 'CATALOG_CATEGORY_BLOCKED',
    message: 'Only Cosmetics and non-food FMCG categories can hold products on this platform.',
  },
  {
    code: 'PRODUCT_COMPLIANCE_REQUIRED',
    message:
      'This product still needs an approved compliance review before it can go live. Approving the draft added it to the catalogue as inactive.',
  },
  {
    code: 'DRAFT_PACKS_REQUIRED',
    message: 'Every pack needs a name, SKU, units per case, base price and case price.',
  },
];

/** Turn a Postgres/PostgREST message into something a shopkeeper can act on. */
export function humaniseDraftError(message: string | undefined): string {
  if (!message) return 'Something went wrong. Please try again.';
  const known = DRAFT_ERRORS.find((entry) => message.includes(entry.code));
  if (known) return known.message;
  if (message.includes('duplicate key') && message.includes('sku')) {
    return 'That SKU code already exists. Pick a different one.';
  }
  return message;
}
