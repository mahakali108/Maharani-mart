/**
 * The server-side boundary for INVENTORY WRITES on Neon.
 *
 * WHY A SERVICE IN FRONT OF THE REPOSITORY
 * ----------------------------------------
 * `lib/db/repositories/inventory.ts` deliberately contains no authorization: it
 * is SQL, and SQL should be callable by a migration script or a test. The rules
 * live here, in one place, in this order:
 *
 *   1. AUTHORIZE from the verified identity (role read from Neon, never from a
 *      request body) — a Chartered Accountant, staff member or retailer is
 *      refused before any stock is read;
 *   2. RATE LIMIT the actor (30 adjustments per hour, database-atomic) so a
 *      looping client or a stolen session cannot rewrite the ledger endlessly.
 *      The slot is consumed OUTSIDE the stock transaction on purpose: a rolled
 *      back adjustment must still count as an attempt;
 *   3. TRANSACT the balance change + ledger row + audit row together, so there is
 *      no state in which stock moved but nothing recorded it — or vice versa.
 *
 * This module takes `db` and `transaction` as parameters instead of importing
 * `lib/db/client.ts`. That keeps it testable against real PostgreSQL (PGlite)
 * without a network, and keeps the server-only driver out of the test import
 * graph. Production callers pass `db` / `withTransaction` from the client module.
 */
import {
  authorizeBusinessAction,
  type BusinessPermission,
  type AuthorizationReason,
  type AuthorizableIdentity,
} from '@/lib/auth/business-access';
import type { Queryable } from '@/lib/db/types';

import { appendAuditLog } from '@/lib/db/repositories/audit';
import { adjustStock, type StockChange, type StockMovementType } from '@/lib/db/repositories/inventory';
import { enforceRateLimit } from '@/lib/db/repositories/rate-limit';

/**
 * Refusal raised when the role matrix says no.
 *
 * Separate from `BusinessAccessError` (which lives in a `server-only` module and
 * therefore cannot be imported by a test) so the same 403 semantics are testable.
 * Callers map `reason` to the same public message the API already uses.
 */
export class BusinessAuthorizationError extends Error {
  readonly status = 403;
  readonly reason: AuthorizationReason;

  constructor(reason: AuthorizationReason) {
    super(`business action refused: ${reason}`);
    this.name = 'BusinessAuthorizationError';
    this.reason = reason;
  }
}

/** Adjustments allowed per actor per hour. Chosen for admin UI use, not bulk. */
export const STOCK_ADJUSTMENT_LIMIT = 30;
export const STOCK_ADJUSTMENT_WINDOW_SECONDS = 60 * 60;

export type StockActor = AuthorizableIdentity;

export interface AdjustStockRequest {
  productId: string;
  warehouseId: string;
  /** Non-zero whole number; positive = stock in. */
  delta: number;
  movementType: StockMovementType;
  reason?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  batchId?: string | null;
}

export interface AdjustStockResult extends StockChange {
  auditLogId: string;
}

function assertPermission(actor: StockActor, permission: BusinessPermission): void {
  const decision = authorizeBusinessAction(actor, permission);
  if (!decision.allowed) throw new BusinessAuthorizationError(decision.reason);
}

/**
 * Applies one audited stock adjustment for a verified actor.
 *
 * Throws:
 *   - `BusinessAuthorizationError` (403) when the role may not write inventory;
 *   - `BusinessRuleError('rate_limited')` (429) when the actor is over the limit;
 *   - `BusinessRuleError('insufficient_stock')` (409) when stock would go negative;
 *   - `DatabaseError` for a constraint violation (e.g. unknown product).
 * In every failure case the transaction rolls back: no balance, ledger or audit
 * row survives.
 */
export async function adjustStockForActor(deps: {
  db: Queryable;
  transaction: <T>(fn: (tx: Queryable) => Promise<T>) => Promise<T>;
  actor: StockActor;
  request: AdjustStockRequest;
}): Promise<AdjustStockResult> {
  const { actor, request } = deps;
  assertPermission(actor, 'inventory.write');

  // Outside the transaction: a failed adjustment still consumes its slot.
  await enforceRateLimit(deps.db, {
    scope: 'inventory.adjust',
    subject: actor.userId ?? 'anonymous',
    limit: STOCK_ADJUSTMENT_LIMIT,
    windowSeconds: STOCK_ADJUSTMENT_WINDOW_SECONDS,
  });

  return deps.transaction(async (tx) => {
    const change = await adjustStock(tx, {
      productId: request.productId,
      warehouseId: request.warehouseId,
      delta: request.delta,
      movementType: request.movementType,
      performedBy: actor.userId ?? null,
      reason: request.reason ?? null,
      referenceType: request.referenceType ?? null,
      referenceId: request.referenceId ?? null,
      batchId: request.batchId ?? null,
    });

    const audit = await appendAuditLog(tx, {
      tableName: 'inventory_stock',
      recordId: request.warehouseId,
      action: 'update',
      changedBy: actor.userId ?? null,
      newData: {
        productId: request.productId,
        warehouseId: request.warehouseId,
        delta: request.delta,
        movementType: request.movementType,
        previousQuantity: change.previousQuantity,
        newQuantity: change.newQuantity,
        reason: request.reason ?? null,
      },
    });

    return { ...change, auditLogId: audit.id };
  });
}
