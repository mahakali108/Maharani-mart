/**
 * The server-side boundary for GOODS RECEIPTS on Neon.
 *
 * Same shape as `inventory-operations.ts`, and for the same reason: the SQL lives
 * in `lib/db/repositories/grns.ts`, while authorization, the rate limit and the
 * transaction boundary live here — so there is exactly one place to read when
 * asking "who may receive stock, and how often".
 *
 *   authorize (`inventory.write` from the Neon role projection)
 *   → rate limit (database-atomic, consumed outside the transaction)
 *   → one transaction (header + lines, or batches + balances + ledger)
 *
 * The rate limit is deliberately per ACTOR, not per IP: a shared depot terminal
 * must not be throttled because one person is careless, and a stolen session must
 * not be able to receive stock in a loop.
 */
import type { Queryable } from '@/lib/db/types';

import { authorizeBusinessAction } from '@/lib/auth/business-access';
import {
  cancelGrn,
  confirmGrn,
  createGrn,
  type CreateGrnInput,
  type GrnConfirmation,
  type GrnLineInput,
} from '@/lib/db/repositories/grns';
import { enforceRateLimit } from '@/lib/db/repositories/rate-limit';

import { BusinessAuthorizationError } from './inventory-operations';

/** Drafts a single user may create per hour. */
export const GRN_CREATE_LIMIT = 60;
/** Confirmations per hour; a busy depot confirms less often than it drafts. */
export const GRN_CONFIRM_LIMIT = 120;
const WINDOW_SECONDS = 60 * 60;

export interface GrnActor {
  userId: string | null | undefined;
  role: string | null | undefined;
  status: string | null | undefined;
  isActive?: boolean | null;
}

function assertCanWriteInventory(actor: GrnActor): void {
  const decision = authorizeBusinessAction(actor, 'inventory.write');
  if (!decision.allowed) throw new BusinessAuthorizationError(decision.reason);
}

export async function createGrnForActor(deps: {
  db: Queryable;
  transaction: <T>(fn: (tx: Queryable) => Promise<T>) => Promise<T>;
  actor: GrnActor;
  warehouseId: string;
  supplierReference?: string | null;
  invoiceReference?: string | null;
  notes?: string | null;
  lines: readonly GrnLineInput[];
}): Promise<{ id: string; grnNumber: string }> {
  assertCanWriteInventory(deps.actor);
  await enforceRateLimit(deps.db, {
    scope: 'inventory.grn.create',
    subject: deps.actor.userId ?? 'anonymous',
    limit: GRN_CREATE_LIMIT,
    windowSeconds: WINDOW_SECONDS,
  });

  const input: CreateGrnInput = {
    warehouseId: deps.warehouseId,
    supplierReference: deps.supplierReference ?? null,
    invoiceReference: deps.invoiceReference ?? null,
    notes: deps.notes ?? null,
    createdBy: deps.actor.userId ?? null,
    lines: deps.lines,
  };
  // Header and lines in ONE transaction: a GRN with a header and no lines would
  // be an unfixable draft, and the source's two-statement insert could leave one.
  return deps.transaction((tx) => createGrn(tx, input));
}

export async function confirmGrnForActor(deps: {
  db: Queryable;
  transaction: <T>(fn: (tx: Queryable) => Promise<T>) => Promise<T>;
  actor: GrnActor;
  grnId: string;
}): Promise<GrnConfirmation> {
  assertCanWriteInventory(deps.actor);
  await enforceRateLimit(deps.db, {
    scope: 'inventory.grn.confirm',
    subject: deps.actor.userId ?? 'anonymous',
    limit: GRN_CONFIRM_LIMIT,
    windowSeconds: WINDOW_SECONDS,
  });

  return deps.transaction((tx) =>
    confirmGrn(tx, { grnId: deps.grnId, confirmedBy: deps.actor.userId ?? null })
  );
}

export async function cancelGrnForActor(deps: {
  db: Queryable;
  actor: GrnActor;
  grnId: string;
  reason?: string | null;
}): Promise<boolean> {
  assertCanWriteInventory(deps.actor);
  return cancelGrn(deps.db, {
    grnId: deps.grnId,
    cancelledBy: deps.actor.userId ?? null,
    reason: deps.reason ?? null,
  });
}
