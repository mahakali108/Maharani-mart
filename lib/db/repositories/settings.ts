/**
 * Business settings (Neon `business.platform_settings`).
 *
 * A setting is a NAMED CONFIGURATION VALUE with an audit trail. It is not a
 * secret store: API keys, the Supabase service-role key and the database URL
 * stay in Vercel environment variables. The `SECRET_KEY_PATTERN` guard refuses a
 * key that looks like a credential so this table cannot slowly become one.
 *
 * Every write is paired with an `audit_logs` row in the SAME transaction, which
 * is why `setSetting` requires a transactional `Queryable`.
 */
import { BusinessRuleError } from '@/lib/db/errors';
import type { Queryable } from '@/lib/db/types';

/** Keys that would imply a credential stored in the database. Refused. */
const SECRET_KEY_PATTERN = /(secret|password|passwd|token|api_?key|service_role|private_key|connection_string)/i;
const KEY_FORMAT = /^[a-z0-9_.-]{1,120}$/;

export interface SettingRow {
  key: string;
  value: unknown;
  description: string | null;
  updatedAt: string | null;
}

interface RawSettingRow {
  key: string;
  value: unknown;
  description: string | null;
  updated_at: Date | string | null;
}

function mapSetting(row: RawSettingRow): SettingRow {
  return {
    key: row.key,
    value: row.value,
    description: row.description,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

/** Reads one setting, or null when it was never configured. */
export async function getSetting(db: Queryable, key: string): Promise<SettingRow | null> {
  const [row] = await db.query<RawSettingRow>(
    `select key, value, description, updated_at
       from business.platform_settings where key = $1`,
    [key]
  );
  return row ? mapSetting(row) : null;
}

/**
 * Reads a setting as a STRING.
 *
 * The existing application stores some values as a bare JSON string
 * (`"AJAY GENERAL"`) and others as an object (`{"value": "..."}`). Both shapes
 * are accepted so a migrated row is not silently read as "unset"; anything else
 * is treated as unset, which makes callers fail closed.
 */
export async function getSettingText(db: Queryable, key: string): Promise<string | null> {
  const setting = await getSetting(db, key);
  if (!setting) return null;
  const value = setting.value;
  if (typeof value === 'string') return value.trim() || null;
  if (value && typeof value === 'object' && 'value' in (value as Record<string, unknown>)) {
    const inner = (value as Record<string, unknown>).value;
    if (typeof inner === 'string') return inner.trim() || null;
    if (typeof inner === 'number' || typeof inner === 'boolean') return String(inner);
  }
  return null;
}

/** Reads a setting as a boolean; anything unparseable is `null` (not `false`). */
export async function getSettingBoolean(db: Queryable, key: string): Promise<boolean | null> {
  const text = await getSettingText(db, key);
  if (text === null) return null;
  if (/^(true|1|yes|on)$/i.test(text)) return true;
  if (/^(false|0|no|off)$/i.test(text)) return false;
  return null;
}

/** Settings sharing a key prefix, bounded and alphabetically ordered. */
export async function listSettings(
  db: Queryable,
  options: { prefix?: string; limit?: number } = {}
): Promise<SettingRow[]> {
  const limit = Math.max(1, Math.min(Math.floor(options.limit ?? 100), 500));
  const prefix = options.prefix?.trim() || null;
  const rows = await db.query<RawSettingRow>(
    `select key, value, description, updated_at
       from business.platform_settings
      where ($1::text is null or key like $1 || '%')
      order by key
      limit $2`,
    [prefix, limit]
  );
  return rows.map(mapSetting);
}

/**
 * Creates or replaces a setting and appends an audit row.
 *
 * MUST run inside a transaction. `actorId` must be the VERIFIED identity of the
 * caller; the authorization decision (which roles may write settings) is made by
 * `lib/auth/business-access.ts` before this is called, and again by the route's
 * guard — this function does not accept a role claim.
 */
export async function setSetting(
  db: Queryable,
  input: { key: string; value: unknown; description?: string | null; actorId: string }
): Promise<SettingRow> {
  const key = input.key.trim();
  if (!KEY_FORMAT.test(key)) {
    throw new BusinessRuleError(
      'invalid_setting_key',
      'A setting key may contain only lowercase letters, digits, dot, dash and underscore.'
    );
  }
  if (SECRET_KEY_PATTERN.test(key)) {
    throw new BusinessRuleError(
      'secret_in_settings',
      'Credentials must stay in environment variables; this key looks like a secret.'
    );
  }

  const [previous] = await db.query<{ value: unknown }>(
    `select value from business.platform_settings where key = $1`,
    [key]
  );

  const [row] = await db.query<RawSettingRow>(
    `insert into business.platform_settings (key, value, description, updated_by)
     values ($1, $2::jsonb, $3, $4::uuid)
     on conflict (key) do update
       set value = excluded.value,
           description = coalesce(excluded.description, business.platform_settings.description),
           updated_by = excluded.updated_by
     returning key, value, description, updated_at`,
    [key, JSON.stringify(input.value ?? null), input.description ?? null, input.actorId]
  );

  await db.query(
    `insert into business.audit_logs (table_name, record_id, action, changed_by, old_data, new_data)
     values ('platform_settings', null, 'update', $1::uuid, $2::jsonb, $3::jsonb)`,
    [
      input.actorId,
      previous ? JSON.stringify({ key, value: previous.value }) : null,
      JSON.stringify({ key, value: input.value ?? null }),
    ]
  );

  return mapSetting(row!);
}

/**
 * A documented, whitelisted read of the invoice-related configuration used by
 * the readiness gate. Kept explicit (rather than a generic prefix scan) so the
 * set of settings an invoice depends on is reviewable.
 */
export async function invoiceConfiguration(db: Queryable): Promise<{
  sellerLegalName: string | null;
  sellerGstin: string | null;
  placeOfSupply: string | null;
  pricingBasis: string | null;
  invoicePrefix: string | null;
}> {
  const [sellerLegalName, sellerGstin, placeOfSupply, pricingBasis, invoicePrefix] = await Promise.all([
    getSettingText(db, 'invoice.seller_legal_name'),
    getSettingText(db, 'invoice.seller_gstin'),
    getSettingText(db, 'invoice.place_of_supply'),
    getSettingText(db, 'tax.pricing_basis'),
    getSettingText(db, 'invoice.number_prefix'),
  ]);
  return { sellerLegalName, sellerGstin, placeOfSupply, pricingBasis, invoicePrefix };
}

/** Exposed for the SQL-safety test: settings keys are never interpolated. */
export const SETTING_KEY_FORMAT = KEY_FORMAT;
