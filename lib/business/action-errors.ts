/**
 * Turns an internal error into a sentence a shopkeeper may read.
 *
 * THE RULE
 *   A Server Action returns `{ error }` to the browser, so whatever is put there
 *   is public. This function therefore maps known error classes to their
 *   deliberately written `publicMessage`/fixed text and collapses everything else
 *   to one generic sentence. It never returns a driver message, a SQLSTATE, a
 *   table name, a constraint name or a stack.
 *
 *   The operator still needs the real cause, so `log: true` (default) writes the
 *   redacted kind/code to the server log only.
 */
import type { BusinessAccessError } from '@/lib/auth/business-identity';
import { BusinessRuleError, DatabaseError } from '@/lib/db/errors';

import { BusinessAuthorizationError } from './inventory-operations';

const GENERIC = 'Something went wrong. Please try again, and tell the owner if it keeps happening.';

export function publicActionMessage(
  error: unknown,
  options: { context?: string; log?: boolean } = {}
): string {
  const shouldLog = options.log !== false;

  if (error instanceof BusinessRuleError) {
    if (shouldLog) console.warn(`[business] ${options.context ?? 'action'} refused: ${error.code}`);
    return error.publicMessage;
  }
  if (error instanceof BusinessAuthorizationError) {
    if (shouldLog) console.warn(`[business] ${options.context ?? 'action'} forbidden: ${error.reason}`);
    return 'You are not authorized to perform this action.';
  }
  if (error instanceof DatabaseError) {
    if (shouldLog) console.error(`[business] ${options.context ?? 'action'} database error: ${error.kind}`);
    return error.publicMessage;
  }
  // BusinessAccessError is declared in a `server-only` module, so it is matched by
  // shape rather than by import: `publicMessage` + `status` is that contract.
  const shaped = error as Partial<Pick<BusinessAccessError, 'publicMessage' | 'status' | 'reason'>>;
  if (shaped && typeof shaped.publicMessage === 'string' && typeof shaped.status === 'number') {
    if (shouldLog) console.warn(`[business] ${options.context ?? 'action'} rejected: ${shaped.reason ?? 'unknown'}`);
    return shaped.publicMessage;
  }

  if (shouldLog) console.error(`[business] ${options.context ?? 'action'} failed: unexpected error`);
  return GENERIC;
}
