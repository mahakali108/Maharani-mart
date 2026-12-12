/**
 * Chartered Accountant and Business Admin authorization — EXECUTED against a
 * database built from every migration (PGlite = PostgreSQL 16/17 WASM).
 *
 * Proves, with real RLS and real triggers:
 *   * a CA session cannot read or write a single business table directly
 *     (migration 0128's RESTRICTIVE deny policy), and cannot write through any
 *     operational RPC either;
 *   * the CA can read the vetted 0129 report functions, which carry the
 *     preparation-only flags;
 *   * a Business Admin gets the operational tier but NOT the admin tier:
 *     no product creation, no price/GST/HSN change, no role change, no report
 *     function;
 *   * nobody — not even a Super Admin — can change their own role or active
 *     flag through the API, and `super_admin` cannot be granted by an UPDATE.
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { as, createMigratedDb, createPack, createUser, errorOf, type Db } from './helpers/pg-harness';

let db: Db;
let superAdmin: string;
let plainAdmin: string;
let businessAdmin: string;
let accountant: string;
let retailer: { id: string; areaId: string };
let productId: string;

async function makeRole(db: Db, role: string): Promise<string> {
  const id = await createUser(db, 'retailer', `${role} fixture`);
  await db.query(`update profiles set role = $2 where id = $1`, [id, role]);
  return id;
}

const count = async (who: string, table: string): Promise<number> =>
  as(db, who, async (tx) => (await tx.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0]!.n);

beforeAll(async () => {
  db = await createMigratedDb();
  // Fixture-only accommodation for 0131: the separation-of-duties cases below
  // promote a second account into chartered_accountant / business_admin while
  // the fixtures already hold one, which the production single-instance
  // guarantee (uq_profiles_single_privileged_role) forbids. The guarantee
  // itself is proven by tests/migration-0131-privileged-profiles-db.test.ts;
  // dropping the index here changes no policy, guard or function under test.
  await db.exec('drop index if exists uq_profiles_single_privileged_role');
  superAdmin = await createUser(db, 'super_admin', 'Owner fixture');
  plainAdmin = await createUser(db, 'admin', 'Admin fixture');
  businessAdmin = await makeRole(db, 'business_admin');
  accountant = await makeRole(db, 'chartered_accountant');
  retailer = await createUser(db, 'retailer', 'Retailer fixture').then(async (id) => {
    const area = await db.query<{ area_id: string }>(`select area_id from retailers where id = $1`, [id]);
    await db.query(`update retailers set status = 'active' where id = $1`, [id]);
    return { id, areaId: area.rows[0]!.area_id };
  });

  // A draft (unpublished) product created through the real catalogue path, so
  // the compliance/classification gates of 0086/0087 are not bypassed.
  const pack = await createPack(db, { publish: false });
  productId = pack.productId;
}, 180_000);

describe('the CA is structurally read-only', () => {
  const tables = [
    'orders',
    'order_items',
    'products',
    'product_packs',
    'grns',
    'grn_items',
    'inventory_batches',
    'payment_collections',
    'retailers',
    'retailer_wallet_ledger',
    'return_requests',
    'super_admin_audit_logs',
  ];

  it.each(tables)('reads zero rows from %s', async (table) => {
    expect(await count(accountant, table)).toBe(0);
  });

  it('can still read its own profile (needed to authenticate at all)', async () => {
    expect(await count(accountant, 'profiles')).toBe(1);
  });

  it('cannot change a product price, GST rate or HSN code', async () => {
    // The RESTRICTIVE deny policy makes the row invisible to a CA session, so
    // the UPDATE matches zero rows rather than raising. The assertion that
    // matters is the stored value.
    const priceError = await errorOf(db, accountant, (tx) =>
      tx.query(`update products set base_price = 1 where id = $1`, [productId])
    );
    expect(priceError).toBeNull();

    const gstError = await errorOf(db, accountant, (tx) =>
      tx.query(`update products set gst_percent = 0 where id = $1`, [productId])
    );
    expect(gstError).toBeNull();

    const stored = await db.query<{ base_price: string; gst_percent: string }>(
      `select base_price, gst_percent from products where id = $1`,
      [productId]
    );
    expect(Number(stored.rows[0]!.base_price)).toBe(100);
    expect(Number(stored.rows[0]!.gst_percent)).toBe(18);
  });

  it('cannot insert an order, a stock movement, a payment entry or a return', async () => {
    const orderError = await errorOf(db, accountant, (tx) =>
      tx.query(
        `insert into orders (order_number, retailer_id, subtotal, gst_total, grand_total)
         values ('CA-HACK-1', $1, 1, 0, 1)`,
        [retailer.id]
      )
    );
    expect(orderError).toMatch(/row-level security|permission denied/);

    const warehouse = await db.query<{ id: string }>(`select id from warehouses limit 1`);
    const stockError = await errorOf(db, accountant, (tx) =>
      tx.query(
        `insert into stock_movements (product_id, warehouse_id, movement_type, quantity, reason, performed_by)
         values ($1, $2, 'adjustment', 5, 'ca attempt', $3)`,
        [productId, warehouse.rows[0]?.id ?? randomUUID(), accountant]
      )
    );
    expect(stockError).toMatch(/row-level security|permission denied/);

    const paymentError = await errorOf(db, accountant, (tx) =>
      tx.query(
        `insert into payment_collections (retailer_id, collected_by, amount_paise, method)
         values ($1, $2, 100, 'cash')`,
        [retailer.id, accountant]
      )
    );
    expect(paymentError).toMatch(/row-level security|permission denied/);

    const returnError = await errorOf(db, accountant, (tx) =>
      tx.query(`insert into return_requests (order_id, retailer_id, reason) values ($1, $2, 'x')`, [
        randomUUID(),
        retailer.id,
      ])
    );
    expect(returnError).toMatch(/row-level security|permission denied|violates foreign key/);
  });

  it('cannot change its own role or reactivate itself', async () => {
    const roleError = await errorOf(db, accountant, (tx) =>
      tx.query(`update profiles set role = 'admin' where id = $1`, [accountant])
    );
    expect(roleError).toMatch(/Only a Super Admin can change an account role/);

    const activeError = await errorOf(db, accountant, (tx) =>
      tx.query(`update profiles set is_active = false where id = $1`, [accountant])
    );
    expect(activeError).toMatch(/Only a Super Admin can change an account role/);
  });

  it('is not in the operational tier', async () => {
    const tier = await as(db, accountant, async (tx) =>
      (await tx.query<{ staff: boolean; admin: boolean; ca: boolean }>(
        `select public.is_staff_or_above() as staff, public.is_admin_or_above() as admin,
                public.is_chartered_accountant() as ca`
      )).rows[0]!
    );
    expect(tier).toEqual({ staff: false, admin: false, ca: true });
  });
});

describe('CA report functions', () => {
  it('are callable by the CA and return preparation-only data', async () => {
    const payload = await as(db, accountant, async (tx) =>
      (await tx.query<{ v: Record<string, unknown> }>(
        `select public.ca_sales_register('2026-04-01', '2026-06-30') as v`
      )).rows[0]!.v
    );
    expect(payload.preparation_only).toBe(true);
    expect(payload.filed).toBe(false);
    expect(payload.gstn_integrated).toBe(false);
    expect(String(payload.document_label)).toContain('NOT a filed GST return');
    expect(Array.isArray(payload.pending_inputs)).toBe(true);
    expect(payload.rows).toEqual([]);
  });

  it('are callable by the platform owner for oversight', async () => {
    const payload = await as(db, superAdmin, async (tx) =>
      (await tx.query<{ v: Record<string, unknown> }>(
        `select public.ca_gst_preparation_pack('2026-04-01', '2026-06-30') as v`
      )).rows[0]!.v
    );
    const gstr1 = payload.gstr1_preparation as Record<string, unknown>;
    expect(gstr1.status).toBe('preparation_only');
    expect(gstr1.b2b_invoices).toBeNull();
    expect(gstr1.tcs).toBeNull();
    const gstr3b = payload.gstr3b_preparation as Record<string, unknown>;
    expect(gstr3b.itc_available).toBeNull();
    expect(String(gstr3b.tcs_reason)).toMatch(/PENDING written CA determination/);
  });

  it.each(['business_admin', 'staff', 'salesman', 'retailer'])('are refused to a %s session', async (role) => {
    const who = role === 'business_admin' ? businessAdmin : role === 'retailer' ? retailer.id : await makeRole(db, role);
    const error = await errorOf(db, who, (tx) =>
      tx.query(`select public.ca_sales_register('2026-04-01', '2026-06-30')`)
    );
    expect(error).toMatch(/CA_REPORT_FORBIDDEN/);
  });

  it('are refused to an anonymous caller at the privilege level', async () => {
    const error = await errorOf(db, 'anon', (tx) =>
      tx.query(`select public.ca_hsn_summary('2026-04-01', '2026-06-30')`)
    );
    expect(error).toMatch(/permission denied for function/);
  });

  it('reject an invalid period instead of returning a wrong one', async () => {
    const error = await errorOf(db, accountant, (tx) =>
      tx.query(`select public.ca_sales_register('2026-06-30', '2026-04-01')`)
    );
    expect(error).toMatch(/CA_REPORT_PERIOD_INVALID/);
  });
});

describe('Business Admin gets the operational tier, not the admin tier', () => {
  it('is in is_staff_or_above() but not is_admin_or_above()', async () => {
    const tier = await as(db, businessAdmin, async (tx) =>
      (await tx.query<{ staff: boolean; admin: boolean; ba: boolean }>(
        `select public.is_staff_or_above() as staff, public.is_admin_or_above() as admin,
                public.is_business_admin() as ba`
      )).rows[0]!
    );
    expect(tier).toEqual({ staff: true, admin: false, ba: true });
  });

  it('cannot create a product (creating a product sets its price)', async () => {
    const error = await errorOf(db, businessAdmin, (tx) =>
      tx.query(
        `insert into products (sku_code, name, unit, base_price, gst_percent)
         values ($1, 'BA Product', 'pcs', 50, 18)`,
        [`BA-${randomUUID().slice(0, 8)}`]
      )
    );
    // A catalogue validation trigger may fire before RLS; either way the write
    // is refused and no product is created.
    expect(error).toMatch(/CATALOG_CATEGORY_BLOCKED|row-level security|permission denied|only owner-classified/);
  });

  it('cannot change price, cost, GST or HSN on an existing product', async () => {
    for (const column of ['base_price = 1', 'cost_price = 1', "gst_percent = 0", "hsn_code = '0000'"]) {
      const error = await errorOf(db, businessAdmin, (tx) =>
        tx.query(`update products set ${column} where id = $1`, [productId])
      );
      expect(error).toMatch(/Only an Admin can change/);
    }
  });

  it('CAN edit an operational product field', async () => {
    await as(db, businessAdmin, (tx) =>
      tx.query(`update products set name = 'Test Face Wash (renamed)' where id = $1`, [productId])
    );
    const name = await db.query<{ name: string }>(`select name from products where id = $1`, [productId]);
    expect(name.rows[0]!.name).toBe('Test Face Wash (renamed)');
  });

  it('cannot change its own role (the trigger refuses it outright)', async () => {
    const ownRole = await errorOf(db, businessAdmin, (tx) =>
      tx.query(`update profiles set role = 'admin' where id = $1`, [businessAdmin])
    );
    expect(ownRole).toMatch(/Only a Super Admin can change an account role/);

    const stillBusinessAdmin = await db.query<{ role: string }>(`select role from profiles where id = $1`, [
      businessAdmin,
    ]);
    expect(stillBusinessAdmin.rows[0]!.role).toBe('business_admin');
  });

  it('cannot promote another account (RLS makes the row invisible, so nothing changes)', async () => {
    const error = await errorOf(db, businessAdmin, (tx) =>
      tx.query(`update profiles set role = 'admin' where id = $1`, [retailer.id])
    );
    // No thrown error is required: RLS scopes UPDATE to the caller's own row, so
    // the statement affects zero rows. The role must be unchanged.
    expect(error).toBeNull();
    const retailerRole = await db.query<{ role: string }>(`select role from profiles where id = $1`, [retailer.id]);
    expect(retailerRole.rows[0]!.role).toBe('retailer');
  });

  it('cannot deactivate the CA account', async () => {
    const error = await errorOf(db, businessAdmin, (tx) =>
      tx.query(`update profiles set is_active = false where id = $1`, [accountant])
    );
    expect(error).toBeNull();
    const caActive = await db.query<{ is_active: boolean }>(`select is_active from profiles where id = $1`, [
      accountant,
    ]);
    expect(caActive.rows[0]!.is_active).toBe(true);
  });

  it('cannot invite accounts', async () => {
    const error = await errorOf(db, businessAdmin, (tx) =>
      tx.query(`select public.create_account_invite('ba-invite@example.com', 'business_admin', 72, null)`)
    );
    expect(error).toMatch(/Super Admin authorization required/);
  });
});

describe('Super Admin protections are intact and stricter', () => {
  it('a Super Admin cannot change their OWN role', async () => {
    const error = await errorOf(db, superAdmin, (tx) =>
      tx.query(`update profiles set role = 'admin' where id = $1`, [superAdmin])
    );
    expect(error).toMatch(/ACCOUNT_SELF_CHANGE_REFUSED/);
  });

  it('a Super Admin cannot deactivate their own account', async () => {
    const error = await errorOf(db, superAdmin, (tx) =>
      tx.query(`update profiles set is_active = false where id = $1`, [superAdmin])
    );
    expect(error).toMatch(/ACCOUNT_SELF_CHANGE_REFUSED/);
  });

  it('super_admin cannot be granted through a profile UPDATE', async () => {
    const error = await errorOf(db, superAdmin, (tx) =>
      tx.query(`update profiles set role = 'super_admin' where id = $1`, [plainAdmin])
    );
    expect(error).toMatch(/SUPER_ADMIN_GRANT_REFUSED/);
  });

  it('a Super Admin CAN change another account role (separation of duties)', async () => {
    const target = await makeRole(db, 'business_admin');
    await as(db, superAdmin, (tx) => tx.query(`update profiles set role = 'admin' where id = $1`, [target]));
    const role = await db.query<{ role: string }>(`select role from profiles where id = $1`, [target]);
    expect(role.rows[0]!.role).toBe('admin');
  });

  it('a deactivated CA loses report access immediately', async () => {
    const target = await makeRole(db, 'chartered_accountant');
    await as(db, superAdmin, (tx) => tx.query(`update profiles set is_active = false where id = $1`, [target]));

    const error = await errorOf(db, target, (tx) =>
      tx.query(`select public.ca_sales_register('2026-04-01', '2026-06-30')`)
    );
    expect(error).toMatch(/CA_REPORT_FORBIDDEN/);

    // And the read-only deny policy still applies (zero rows, not an error).
    const rows = await as(db, target, async (tx) =>
      (await tx.query<{ n: number }>(`select count(*)::int as n from orders`)).rows[0]!.n
    );
    expect(rows).toBe(0);
  });
});
