/**
 * The authorization source of truth: `identity.accounts`.
 *
 * RULE: a role is READ FROM THIS TABLE, keyed by the Supabase Auth UUID that the
 * server verified. It is never read from a request body, a cookie, a query
 * parameter, or the JWT's `user_metadata` (which a user can influence at signup).
 *
 * PRIVILEGE CHANGES RE-CHECK THE ACTOR IN SQL
 * -------------------------------------------
 * `setAccountRole` / `setAccountStatus` do not accept an "actorRole" argument —
 * they look the actor up themselves and refuse unless the actor is an ACTIVE
 * Super Admin. That means even a future route that forgets a permission guard
 * still cannot let a Business Admin or a CA change a role: the check is in the
 * data path, not only in the caller.
 *
 * NOBODY CAN ESCALATE THROUGH THIS MODULE:
 *   * `seller` (retired) may not be assigned;
 *   * an actor may not change their own role or deactivate themselves;
 *   * a second ACTIVE Super Admin is refused by a unique index as well as here;
 *   * deactivating the last Super Admin is refused explicitly.
 */
import { BusinessRuleError, isUniqueViolation } from '@/lib/db/errors';
import { clampLimit, decodeCursor, encodeCursor } from '@/lib/db/pagination';
import { pgArrayLiteral } from '@/lib/db/sql';
import type { Queryable } from '@/lib/db/types';
import type { UserRole } from '@/lib/auth/roles';

export const ACCOUNT_STATUSES = ['pending', 'active', 'suspended', 'deactivated'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

/** Roles that may be ASSIGNED. `seller` is retained in the enum but never granted. */
export const ASSIGNABLE_ROLES: readonly UserRole[] = [
  'super_admin',
  'admin',
  'staff',
  'salesman',
  'business_admin',
  'chartered_accountant',
  'retailer',
];

export interface NeonAccount {
  userId: string;
  email: string | null;
  phone: string | null;
  fullName: string;
  role: UserRole;
  status: AccountStatus;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

interface AccountRow {
  user_id: string;
  email: string | null;
  phone: string | null;
  full_name: string;
  role: UserRole;
  status: AccountStatus;
  is_active: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

function mapAccount(row: AccountRow): NeonAccount {
  return {
    userId: row.user_id,
    email: row.email,
    phone: row.phone,
    fullName: row.full_name,
    role: row.role,
    status: row.status,
    isActive: row.is_active,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

const ACCOUNT_COLUMNS = `user_id, email, phone, full_name, role, status, is_active, created_at, updated_at`;

export async function getAccount(db: Queryable, userId: string): Promise<NeonAccount | null> {
  const [row] = await db.query<AccountRow>(
    `select ${ACCOUNT_COLUMNS} from identity.accounts where user_id = $1::uuid`,
    [userId]
  );
  return row ? mapAccount(row) : null;
}

/**
 * Reads the actor and requires an ACTIVE account whose role is in `allowed`.
 * Throws 403 (never 500) so a route can answer honestly without leaking whether
 * the account exists.
 */
export async function requireActor(
  db: Queryable,
  actorId: string,
  allowed: readonly UserRole[],
  operation: string
): Promise<NeonAccount> {
  const actor = await getAccount(db, actorId);
  // One code for "not you": the caller learns nothing about whether the account
  // exists, only that the operation was refused.
  if (!actor || !actor.isActive || actor.status !== 'active' || !allowed.includes(actor.role)) {
    throw new BusinessRuleError('actor_not_authorized', `You are not authorized to ${operation}.`, 403);
  }
  return actor;
}

/**
 * Keeps the identity projection in step with Supabase Auth WITHOUT ever changing
 * a role or a status.
 *
 * Intended caller: a server-side sync job or the first successful sign-in, after
 * `supabase.auth.getUser()` has proved the identity. It creates a `pending`
 * account (least privilege: a new user is not active until the business approves
 * them) and refreshes the descriptive fields of an existing one.
 */
export async function upsertAccountProfile(
  db: Queryable,
  input: {
    userId: string;
    email?: string | null;
    phone?: string | null;
    fullName?: string | null;
    emailVerifiedAt?: Date | null;
  }
): Promise<NeonAccount> {
  const [row] = await db.query<AccountRow>(
    `insert into identity.accounts (user_id, email, phone, full_name, status, email_verified_at, last_verified_at)
     values ($1::uuid, $2, $3, coalesce($4, ''), 'pending', $5, now())
     on conflict (user_id) do update
       set email = coalesce(excluded.email, identity.accounts.email),
           phone = coalesce(excluded.phone, identity.accounts.phone),
           full_name = case
             when excluded.full_name = '' then identity.accounts.full_name
             else excluded.full_name
           end,
           email_verified_at = coalesce(excluded.email_verified_at, identity.accounts.email_verified_at),
           last_verified_at = now()
     returning ${ACCOUNT_COLUMNS}`,
    [
      input.userId,
      input.email ?? null,
      input.phone ?? null,
      input.fullName ?? null,
      input.emailVerifiedAt ?? null,
    ]
  );
  return mapAccount(row!);
}

/**
 * Changes an account's status. Super Admin only, enforced by reading the actor's
 * row in the same call.
 */
export async function setAccountStatus(
  db: Queryable,
  input: { actorId: string; userId: string; status: AccountStatus }
): Promise<NeonAccount> {
  await requireActor(db, input.actorId, ['super_admin'], 'change account status');
  if (!ACCOUNT_STATUSES.includes(input.status)) {
    throw new BusinessRuleError('invalid_account_status', 'That account status is not recognised.');
  }
  if (input.actorId === input.userId && input.status !== 'active') {
    throw new BusinessRuleError(
      'cannot_lock_out_self',
      'A Super Admin cannot deactivate their own account; ask a second owner-approved recovery step.',
      409
    );
  }

  const [row] = await db.query<AccountRow>(
    `update identity.accounts
        set status = $2::business.account_status,
            is_active = ($2::business.account_status = 'active')
      where user_id = $1::uuid
      returning ${ACCOUNT_COLUMNS}`,
    [input.userId, input.status]
  );
  if (!row) throw new BusinessRuleError('account_not_found', 'That account does not exist.', 404);

  await db.query(
    `insert into business.audit_logs (table_name, record_id, action, changed_by, new_data)
     values ('identity.accounts', $1::uuid, 'update', $2::uuid, $3::jsonb)`,
    [input.userId, input.actorId, JSON.stringify({ status: input.status })]
  );

  return mapAccount(row);
}

/**
 * Changes an account's role. Super Admin only.
 *
 * This is the ONLY function that may assign a privileged role, and it is
 * intentionally not wired to any UI in this change set: the owner's instruction
 * is that live account roles must not be changed automatically.
 */
export async function setAccountRole(
  db: Queryable,
  input: { actorId: string; userId: string; role: UserRole }
): Promise<NeonAccount> {
  await requireActor(db, input.actorId, ['super_admin'], 'change account roles');
  if (!ASSIGNABLE_ROLES.includes(input.role)) {
    throw new BusinessRuleError('role_not_assignable', 'That role cannot be assigned.', 409);
  }
  if (input.actorId === input.userId) {
    throw new BusinessRuleError(
      'cannot_change_own_role',
      'A Super Admin cannot change their own role; use the owner-approved recovery procedure.',
      409
    );
  }

  const [previous] = await db.query<{ role: UserRole }>(
    `select role from identity.accounts where user_id = $1::uuid`,
    [input.userId]
  );
  if (!previous) throw new BusinessRuleError('account_not_found', 'That account does not exist.', 404);

  try {
    const [row] = await db.query<AccountRow>(
      `update identity.accounts set role = $2::business.user_role
        where user_id = $1::uuid
        returning ${ACCOUNT_COLUMNS}`,
      [input.userId, input.role]
    );

    await db.query(
      `insert into business.audit_logs (table_name, record_id, action, changed_by, old_data, new_data)
       values ('identity.accounts', $1::uuid, 'role_change', $2::uuid, $3::jsonb, $4::jsonb)`,
      [
        input.userId,
        input.actorId,
        JSON.stringify({ role: previous.role }),
        JSON.stringify({ role: input.role }),
      ]
    );

    return mapAccount(row!);
  } catch (error) {
    // The single-Super-Admin unique index is the last line of defence.
    if (isUniqueViolation(error)) {
      throw new BusinessRuleError(
        'second_super_admin_refused',
        'Maha Bazar has exactly one Super Admin; a second active one cannot be created.',
        409
      );
    }
    throw error;
  }
}

export interface AccountListResult {
  rows: NeonAccount[];
  nextCursor: string | null;
}

/** Bounded account list for the Super Admin console (never for other roles). */
export async function listAccounts(
  db: Queryable,
  options: {
    actorId: string;
    role?: UserRole | null;
    status?: AccountStatus | null;
    limit?: number;
    cursor?: string | null;
  }
): Promise<AccountListResult> {
  await requireActor(db, options.actorId, ['super_admin'], 'list accounts');
  const limit = clampLimit(options.limit);
  const cursor = decodeCursor(options.cursor);
  const rows = await db.query<AccountRow>(
    `select ${ACCOUNT_COLUMNS}
       from identity.accounts
      where ($1::business.user_role is null or role = $1::business.user_role)
        and ($2::business.account_status is null or status = $2::business.account_status)
        and ($3::timestamptz is null or (created_at, user_id) < ($3::timestamptz, $4::uuid))
      order by created_at desc, user_id desc
      limit $5`,
    [options.role ?? null, options.status ?? null, cursor?.at ?? null, cursor?.id ?? null, limit]
  );
  const last = rows[rows.length - 1];
  return {
    rows: rows.map(mapAccount),
    // The cursor key is the account's `user_id`, not an `id` column: identity
    // accounts are keyed by the Supabase Auth UUID.
    nextCursor: last
      ? encodeCursor({ at: new Date(last.created_at).toISOString(), id: last.user_id })
      : null,
  };
}

/**
 * Active account ids for a set of roles.
 *
 * Used by alerting (low-stock notices go to `super_admin`/`admin`) and any server
 * job that must enumerate recipients. It is intentionally narrow:
 *
 *   - ACTIVE accounts only, matching `is_active` in the source `profiles` read;
 *   - roles are bound as an enum array, never concatenated into SQL;
 *   - no email, phone or name is returned, so a caller cannot build a contact list
 *     from it by accident.
 *
 * The caller still needs authorization of its own: this is a data accessor, not a
 * permission check.
 */
export async function listActiveAccountIdsByRole(
  db: Queryable,
  roles: readonly UserRole[]
): Promise<string[]> {
  if (roles.length === 0) return [];
  const rows = await db.query<{ userId: string }>(
    `select user_id as "userId"
       from identity.accounts
      where status = 'active'
        and role = any ($1::text[]::business.user_role[])
      order by created_at`,
    [pgArrayLiteral(roles)]
  );
  return rows.map((row) => row.userId);
}
