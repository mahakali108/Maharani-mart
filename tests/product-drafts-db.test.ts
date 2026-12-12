/**
 * Business Admin product drafts (migration 0130, owner decision D-07) — real DDL
 * executed on a disposable PGlite database with the full migration chain.
 *
 * THE GAP THIS CLOSES
 *   D-07 says Ajay (business_admin) may create and edit product drafts but must
 *   not publish, and must not set GST, HSN, tax rates, purchase cost, retail
 *   prices or protected SKU fields; the Super Admin reviews and approves.
 *   Before 0130 there was no draft object at all, so the only options were
 *   "Ajay cannot propose anything" or "give him products.create" (which would
 *   have handed him the protected fields). Both are wrong.
 *
 * WHAT IS PROVEN HERE (positive AND negative)
 *   * RLS: the author and the Super Admin only; anon, staff, salesman, retailer
 *     and the CA see and write nothing.
 *   * The write guard: a draft cannot be born approved, cannot change hands, and
 *     cannot have status / reviewer / publication forged by an UPDATE.
 *   * The RPCs: submit is Business-Admin work, approve and reject are Super-Admin
 *     work, and every wrong caller is refused by the function itself.
 *   * Approval is the only publish path, it writes the owner's price/GST/HSN/
 *     cost, it creates the product INACTIVE, and 0086 still refuses to activate
 *     it without a compliance review.
 *   * The author's HSN/MRP proposals are never copied onto the product.
 *   * The rollback removes 0130 and leaves products/product_packs intact.
 *
 * No production database is touched.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { as, createMigratedDb, createUser, type Db } from './helpers/pg-harness';

// Every test here builds a real database from the migration chain; the default
// 5s budget is a PGlite startup, not a test.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 180_000 });

const ROLLBACK = readFileSync(
  path.join(__dirname, '..', 'supabase', 'rollbacks', '0130_product_drafts.down.sql'),
  'utf8'
);

interface Actors {
  db: Db;
  superAdmin: string;
  admin: string;
  businessAdmin: string;
  otherBusinessAdmin: string;
  staff: string;
  salesman: string;
  retailer: string;
  chartered_accountant: string;
  cosmeticsCategory: string;
  fmcgCategory: string;
  foodCategory: string;
  brand: string;
}

async function makeRole(db: Db, role: string, name = `${role} fixture`): Promise<string> {
  const id = await createUser(db, 'retailer', name);
  await db.query(`update profiles set role = $2 where id = $1`, [id, role]);
  return id;
}

async function seedCategory(db: Db, scope: string, superAdminId: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into categories (name, is_active) values ($1, true) returning id`,
    [`Draft ${scope} ${Math.random().toString(36).slice(2, 8)}`]
  );
  const id = rows[0]!.id;
  await as(db, superAdminId, (tx) =>
    tx.query(
      `update categories set compliance_scope = $2, compliance_scope_reason = 'Fixture: owner-reviewed test category'
        where id = $1`,
      [id, scope]
    )
  );
  return id;
}

let actors: Actors;

beforeAll(async () => {
  const db = await createMigratedDb();
  // Fixture-only accommodation for 0131: this suite needs TWO Business Admin
  // profiles to prove draft authorship isolation between BAs, which the
  // production single-instance guarantee (uq_profiles_single_privileged_role)
  // deliberately forbids. The guarantee itself is proven by
  // tests/migration-0131-privileged-profiles-db.test.ts; dropping the index
  // here changes no RLS policy, trigger or function under test.
  await db.exec('drop index if exists uq_profiles_single_privileged_role');
  const superAdmin = await createUser(db, 'super_admin', 'Ayush (owner) fixture');
  const admin = await createUser(db, 'admin', 'Admin fixture');
  const businessAdmin = await makeRole(db, 'business_admin', 'Ajay (BA) fixture');
  const otherBusinessAdmin = await makeRole(db, 'business_admin', 'Second BA fixture');
  const staff = await createUser(db, 'staff', 'Staff fixture');
  const salesman = await createUser(db, 'salesman', 'Salesman fixture');
  const retailer = await createUser(db, 'retailer', 'Retailer fixture');
  const chartered_accountant = await makeRole(db, 'chartered_accountant', 'CA fixture');
  const cosmeticsCategory = await seedCategory(db, 'cosmetics', superAdmin);
  const fmcgCategory = await seedCategory(db, 'fmcg', superAdmin);
  const foodCategory = await seedCategory(db, 'food_blocked', superAdmin);
  const { rows: brandRows } = await db.query<{ id: string }>(
    `insert into brands (name) values ($1) returning id`,
    [`Draft brand ${Math.random().toString(36).slice(2, 8)}`]
  );
  actors = {
    db,
    superAdmin,
    admin,
    businessAdmin,
    otherBusinessAdmin,
    staff,
    salesman,
    retailer,
    chartered_accountant,
    cosmeticsCategory,
    fmcgCategory,
    foodCategory,
    brand: brandRows[0]!.id,
  };
});

/**
 * `errorOf` from the harness returns `error.message`, but a PGlite error that
 * surfaced through a rolled-back transaction can carry a non-string message.
 * This keeps the assertion on the *text* either way, so a real Postgres error is
 * never silently treated as "no error".
 */
async function errText(db: Db, who: string, fn: (tx: Parameters<Parameters<typeof as>[2]>[0]) => Promise<unknown>): Promise<string | null> {
  try {
    await as(db, who, fn);
    return null;
  } catch (error) {
    const message = (error as { message?: unknown }).message;
    return typeof message === 'string' ? message : String(message ?? error);
  }
}

const ROLE_FIELDS = [
  'admin',
  'business_admin',
  'staff',
  'salesman',
  'retailer',
  'chartered_accountant',
] as const;

/** Explicit lookup: never derive an actor from a cast key, because a typo or a
 * renamed field would silently become `undefined` and the "refused" assertion
 * would then be testing nobody. */
function actorId(role: (typeof ROLE_FIELDS)[number]): string {
  const map: Record<(typeof ROLE_FIELDS)[number], string> = {
    admin: actors.admin,
    business_admin: actors.businessAdmin,
    staff: actors.staff,
    salesman: actors.salesman,
    retailer: actors.retailer,
    chartered_accountant: actors.chartered_accountant,
  };
  const id = map[role];
  if (!id) throw new Error(`Test setup: no actor for role ${role}`);
  return id;
}

async function createDraftAs(
  db: Db,
  author: string,
  { categoryId, name = 'Glow Up Face Wash 100ml' }: { categoryId?: string; name?: string } = {}
): Promise<string> {
  const { rows } = await as(db, author, (tx) =>
    tx.query<{ id: string }>(
      `insert into product_drafts (name, category_id, brand_id, unit, description, pack_notes, proposed_hsn_code, proposed_mrp, created_by)
       values ($1, $2, $3, 'pcs', 'Brightening daily face wash', '100ml tube, 24 per case', '340130', 199, $4)
       returning id`,
      [name, categoryId ?? null, null, author]
    )
  );
  return rows[0]!.id;
}

async function submitAs(db: Db, author: string, draftId: string): Promise<void> {
  await as(db, author, (tx) => tx.query(`select public.submit_product_draft($1)`, [draftId]));
}

const PACKS = [
  {
    pack_name: '100ml',
    pack_sku_code: 'MK-DRAFT-100',
    units_per_case: 24,
    base_price: 149,
    case_price: 3576,
    mrp: 199,
    cost_price: 90,
  },
];

/** product_packs.pack_sku_code and products.sku_code are unique, and these
 * tests share one database, so every approval gets its own codes. */
function freshSkus(): { product: string; pack: string } {
  const suffix = Math.random().toString(36).slice(2, 9).toUpperCase();
  return { product: `MK-PD-${suffix}`, pack: `MK-PD-${suffix}-P1` };
}

function approveQuery(
  tx: Parameters<Parameters<typeof as>[2]>[0],
  draftId: string,
  overrides: Record<string, unknown> = {}
): Promise<{ rows: { approve_product_draft: Record<string, unknown> }[] }> {
  const skus = freshSkus();
  const payload = {
    p_sku_code: skus.product,
    p_base_price: 149,
    p_gst_percent: 18,
    p_hsn_code: '340130',
    p_cost_price: 90,
    p_packs: [{ ...PACKS[0]!, pack_sku_code: skus.pack }],
    ...overrides,
  };
  return tx.query<{ approve_product_draft: Record<string, unknown> }>(
    `select public.approve_product_draft($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      draftId,
      payload.p_sku_code,
      payload.p_base_price,
      payload.p_gst_percent,
      payload.p_hsn_code,
      payload.p_cost_price,
      JSON.stringify(payload.p_packs),
    ]
  );
}

function approveAs(
  db: Db,
  reviewer: string,
  draftId: string,
  overrides: Record<string, unknown> = {}
): Promise<{ rows: { approve_product_draft: Record<string, unknown> }[] }> {
  return as(db, reviewer, (tx) => approveQuery(tx, draftId, overrides));
}

describe('0130 schema and grants', () => {
  it('creates the draft table with RLS and exactly four policies', async () => {
    const { db } = actors;
    const { rows } = await db.query<{ rls: boolean; policies: number }>(
      `select c.relrowsecurity as rls,
              (select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'product_drafts') as policies
         from pg_class c where c.oid = 'public.product_drafts'::regclass`
    );
    expect(rows[0]).toEqual({ rls: true, policies: 4 });
  });

  it('closes the table and the approval RPC to anon', async () => {
    const { db } = actors;
    const { rows } = await db.query<{ table_priv: boolean; exec_priv: boolean }>(
      `select has_table_privilege('anon', 'public.product_drafts', 'select') as table_priv,
              has_function_privilege('anon', 'public.approve_product_draft(uuid,text,numeric,numeric,text,numeric,jsonb)', 'execute') as exec_priv`
    );
    expect(rows[0]).toEqual({ table_priv: false, exec_priv: false });
    expect(
      await errText(db, 'anon', (tx) => tx.query(`select * from product_drafts`))
    ).toMatch(/permission denied/i);
  });
});

describe('a Business Admin writes drafts and nothing more', () => {
  it('creates a draft, and the server forces status = draft', async () => {
    const { db, businessAdmin, cosmeticsCategory } = actors;
    const { rows } = await as(db, businessAdmin, (tx) =>
      tx.query<{ id: string; status: string; created_by: string; submitted_at: string | null }>(
        `insert into product_drafts (name, category_id, created_by, status, submitted_at, published_product_id)
         values ('Sneaky self-approved', $1, $2, 'approved', now(), gen_random_uuid())
         returning id, status, created_by, submitted_at, published_product_id`,
        [cosmeticsCategory, businessAdmin]
      )
    );
    expect(rows[0]!.status).toBe('draft');
    expect(rows[0]!.created_by).toBe(businessAdmin);
    expect(rows[0]!.submitted_at).toBeNull();
  });

  it('cannot author a draft in someone else’s name', async () => {
    const { db, businessAdmin, superAdmin } = actors;
    const error = await errText(db, businessAdmin, (tx) =>
      tx.query(`insert into product_drafts (name, created_by) values ('Not mine', $1)`, [superAdmin])
    );
    // RLS refuses it before the trigger even runs; both messages are a refusal,
    // and neither may be a silent success.
    expect(error).toMatch(/DRAFT_AUTHOR_MISMATCH|row-level security/);
  });

  it.each(['staff', 'salesman', 'retailer', 'chartered_accountant', 'anon'] as const)(
    'cannot create a draft as %s',
    async (who) => {
      const { db, cosmeticsCategory } = actors;
      const actor = who === 'anon' ? 'anon' : (actors[who as 'staff'] as string);
      const error = await errText(db, actor, (tx) =>
        tx.query(`insert into product_drafts (name, category_id) values ('Blocked', $1)`, [cosmeticsCategory])
      );
      expect(error).not.toBeNull();
    }
  );

  it('can edit content, but cannot forge status, reviewer or publication', async () => {
    const { db, businessAdmin, cosmeticsCategory, brand } = actors;
    const id = await createDraftAs(db, businessAdmin, { categoryId: cosmeticsCategory });

    const { rows } = await as(db, businessAdmin, (tx) =>
      tx.query<{ name: string; brand_id: string }>(
        `update product_drafts set name = 'Glow Up Face Wash 150ml', brand_id = $2 where id = $1 returning name, brand_id`,
        [id, brand]
      )
    );
    expect(rows[0]).toEqual({ name: 'Glow Up Face Wash 150ml', brand_id: brand });

    const selfSubmit = await errText(db, businessAdmin, (tx) =>
      tx.query(`update product_drafts set status = 'submitted' where id = $1`, [id])
    );
    expect(selfSubmit).toMatch(/DRAFT_WORKFLOW_RPC_ONLY/);

    const selfApprove = await errText(db, businessAdmin, (tx) =>
      tx.query(`update product_drafts set status = 'approved', reviewed_by = $2 where id = $1`, [
        id,
        businessAdmin,
      ])
    );
    expect(selfApprove).toMatch(/DRAFT_WORKFLOW_RPC_ONLY/);

    const claimPublished = await errText(db, businessAdmin, (tx) =>
      tx.query(`update product_drafts set published_product_id = gen_random_uuid() where id = $1`, [id])
    );
    expect(claimPublished).toMatch(/DRAFT_WORKFLOW_RPC_ONLY/);

    const handOver = await errText(db, businessAdmin, (tx) =>
      tx.query(`update product_drafts set created_by = $2 where id = $1`, [id, actors.otherBusinessAdmin])
    );
    expect(handOver).toMatch(/DRAFT_AUTHOR_IMMUTABLE/);
  });

  it('cannot touch another Business Admin’s draft', async () => {
    const { db, businessAdmin, otherBusinessAdmin } = actors;
    const id = await createDraftAs(db, businessAdmin);
    const { rows } = await as(db, otherBusinessAdmin, (tx) =>
      tx.query<{ count: number }>(`select count(*)::int as count from product_drafts where id = $1`, [id])
    );
    expect(rows[0]!.count).toBe(0);
    const { rows: updated } = await as(db, otherBusinessAdmin, (tx) =>
      tx.query(`update product_drafts set name = 'Hijacked' where id = $1 returning id`, [id])
    );
    expect(updated).toHaveLength(0);
  });
});

describe('submit_product_draft', () => {
  it('moves a complete draft to submitted and stamps the time', async () => {
    const { db, businessAdmin, cosmeticsCategory } = actors;
    const id = await createDraftAs(db, businessAdmin, { categoryId: cosmeticsCategory });
    await submitAs(db, businessAdmin, id);
    const { rows } = await db.query<{ status: string; submitted_at: string | null }>(
      `select status, submitted_at from product_drafts where id = $1`,
      [id]
    );
    expect(rows[0]!.status).toBe('submitted');
    expect(rows[0]!.submitted_at).not.toBeNull();
  });

  it('refuses a draft with no category, and refuses a food-blocked category', async () => {
    const { db, businessAdmin, foodCategory } = actors;
    const noCategory = await createDraftAs(db, businessAdmin);
    expect(await errText(db, businessAdmin, (tx) => tx.query(`select public.submit_product_draft($1)`, [noCategory]))).toMatch(
      /DRAFT_INCOMPLETE/
    );

    const food = await createDraftAs(db, businessAdmin, { categoryId: foodCategory });
    expect(await errText(db, businessAdmin, (tx) => tx.query(`select public.submit_product_draft($1)`, [food]))).toMatch(
      /CATALOG_CATEGORY_BLOCKED/
    );
  });

  it.each(ROLE_FIELDS.filter((role) => role !== 'business_admin'))(
    'refuses a %s caller',
    async (role) => {
      const { db, businessAdmin, cosmeticsCategory } = actors;
      const id = await createDraftAs(db, businessAdmin, { categoryId: cosmeticsCategory });
      const who = actorId(role);
      expect(await errText(db, who, (tx) => tx.query(`select public.submit_product_draft($1)`, [id]))).toMatch(
        /DRAFT_FORBIDDEN/
      );
    }
  );

  it('refuses to re-submit an approved draft and locks editing once submitted', async () => {
    const { db, superAdmin, businessAdmin, cosmeticsCategory } = actors;
    const id = await createDraftAs(db, businessAdmin, { categoryId: cosmeticsCategory });
    await submitAs(db, businessAdmin, id);
    await approveAs(db, superAdmin, id);

    expect(await errText(db, businessAdmin, (tx) => tx.query(`select public.submit_product_draft($1)`, [id]))).toMatch(
      /DRAFT_STATE/
    );
    // Once approved the row leaves the author's update policy, so his edit is a
    // 0-row update rather than an exception — the name must not change.
    const { rows: late } = await as(db, businessAdmin, (tx) =>
      tx.query(`update product_drafts set name = 'Late edit' where id = $1 returning id`, [id])
    );
    expect(late).toHaveLength(0);
    const { rows: unchanged } = await db.query<{ name: string }>(`select name from product_drafts where id = $1`, [id]);
    expect(unchanged[0]!.name).toBe('Glow Up Face Wash 100ml');
  });
});

describe('approve_product_draft is the only publish path', () => {
  it.each(ROLE_FIELDS)(
    'refuses a %s approver',
    async (role) => {
      const { db, businessAdmin, cosmeticsCategory } = actors;
      const id = await createDraftAs(db, businessAdmin, { categoryId: cosmeticsCategory });
      await submitAs(db, businessAdmin, id);
      const who =
        role === 'business_admin'
          ? businessAdmin
          : role === 'admin'
            ? actors.admin
            : (actors[role as 'staff'] as string);
      expect(await errText(db, who, (tx) => approveQuery(tx, id))).toMatch(/DRAFT_FORBIDDEN/);
    }
  );

  it('refuses a draft that was never submitted', async () => {
    const { db, superAdmin, businessAdmin, cosmeticsCategory } = actors;
    const id = await createDraftAs(db, businessAdmin, { categoryId: cosmeticsCategory });
    expect(await errText(db, superAdmin, (tx) => approveQuery(tx, id))).toMatch(/DRAFT_STATE/);
  });

  it('requires the owner-supplied price, SKU and at least one pack', async () => {
    const { db, superAdmin, businessAdmin, cosmeticsCategory } = actors;
    const id = await createDraftAs(db, businessAdmin, { categoryId: cosmeticsCategory });
    await submitAs(db, businessAdmin, id);

    expect(await errText(db, superAdmin, (tx) => approveQuery(tx, id, { p_packs: [] }))).toMatch(
      /DRAFT_PACKS_REQUIRED/
    );
    expect(await errText(db, superAdmin, (tx) => approveQuery(tx, id, { p_sku_code: '  ' }))).toMatch(
      /DRAFT_PRICE_REQUIRED/
    );
    const incompletePack = [{ pack_name: '100ml', pack_sku_code: 'MK-X', units_per_case: 24, base_price: 149 }];
    expect(
      await errText(db, superAdmin, (tx) => approveQuery(tx, id, { p_packs: incompletePack }))
    ).toMatch(/DRAFT_PACKS_REQUIRED/);
  });

  it('publishes with the owner’s price/GST/HSN/cost, INACTIVE, and one pack per proposal', async () => {
    const { db, superAdmin, businessAdmin, cosmeticsCategory } = actors;
    const id = await createDraftAs(db, businessAdmin, { categoryId: cosmeticsCategory });
    await submitAs(db, businessAdmin, id);

    const skus = freshSkus();
    const { rows } = await approveAs(db, superAdmin, id, {
      p_sku_code: skus.product,
      p_packs: [{ ...PACKS[0]!, pack_sku_code: skus.pack }],
    });
    const result = rows[0]!.approve_product_draft as { productId: string; packs: number; active: boolean };
    expect(result.active).toBe(false);
    expect(result.packs).toBe(1);

    const { rows: productRows } = await db.query<{
      sku_code: string;
      base_price: string;
      gst_percent: string;
      hsn_code: string;
      cost_price: string;
      is_active: boolean;
      name: string;
    }>(`select sku_code, base_price, gst_percent, hsn_code, cost_price, is_active, name from products where id = $1`, [
      result.productId,
    ]);
    expect(productRows[0]).toEqual({
      sku_code: skus.product,
      base_price: '149.00',
      gst_percent: '18.00',
      hsn_code: '340130',
      cost_price: '90.00',
      is_active: false,
      name: 'Glow Up Face Wash 100ml',
    });

    const { rows: packRows } = await db.query<{ pack_name: string; pack_sku_code: string; mrp: string; case_price: string }>(
      `select pack_name, pack_sku_code, mrp, case_price from product_packs where product_id = $1`,
      [result.productId]
    );
    expect(packRows).toEqual([
      { pack_name: '100ml', pack_sku_code: skus.pack, mrp: '199.00', case_price: '3576.00' },
    ]);

    const { rows: draftRows } = await db.query<{ status: string; published_product_id: string; reviewed_by: string }>(
      `select status, published_product_id, reviewed_by from product_drafts where id = $1`,
      [id]
    );
    expect(draftRows[0]).toEqual({ status: 'approved', published_product_id: result.productId, reviewed_by: superAdmin });
  });

  it('never copies the author’s HSN/MRP proposal onto the product', async () => {
    const { db, superAdmin, businessAdmin, cosmeticsCategory } = actors;
    const { rows: draft } = await as(db, businessAdmin, (tx) =>
      tx.query<{ id: string }>(
        `insert into product_drafts (name, category_id, unit, proposed_hsn_code, proposed_mrp, created_by)
         values ('Proposal test', $1, 'pcs', '999999', 999, $2) returning id`,
        [cosmeticsCategory, businessAdmin]
      )
    );
    const id = draft[0]!.id;
    await submitAs(db, businessAdmin, id);

    // The owner explicitly supplies a different HSN and no HSN at all on the pack.
    const skus = freshSkus();
    const { rows } = await approveAs(db, superAdmin, id, {
      p_hsn_code: null,
      p_sku_code: skus.product,
      p_packs: [{ ...PACKS[0]!, pack_sku_code: skus.pack, mrp: 249 }],
    });
    const productId = (rows[0]!.approve_product_draft as { productId: string }).productId;

    const { rows: check } = await db.query<{ hsn_code: string | null; mrp: string }>(
      `select p.hsn_code, (select mrp from product_packs where product_id = p.id limit 1) as mrp
         from products p where p.id = $1`,
      [productId]
    );
    expect(check[0]!.hsn_code).toBeNull();
    expect(check[0]!.mrp).toBe('249.00');
  });

  it('still cannot activate the product without the 0086 compliance review', async () => {
    const { db, superAdmin, businessAdmin, cosmeticsCategory } = actors;
    const id = await createDraftAs(db, businessAdmin, { categoryId: cosmeticsCategory });
    await submitAs(db, businessAdmin, id);
    const { rows } = await approveAs(db, superAdmin, id);
    const productId = (rows[0]!.approve_product_draft as { productId: string }).productId;

    const error = await errText(db, superAdmin, (tx) =>
      tx.query(`update products set is_active = true where id = $1`, [productId])
    );
    expect(error).toMatch(/PRODUCT_COMPLIANCE_REQUIRED/);
  });

  it('refuses a duplicate SKU rather than silently reusing an existing product', async () => {
    const { db, superAdmin, businessAdmin, cosmeticsCategory } = actors;
    const first = await createDraftAs(db, businessAdmin, { categoryId: cosmeticsCategory, name: 'First' });
    await submitAs(db, businessAdmin, first);
    await approveAs(db, superAdmin, first, {
      p_sku_code: 'MK-DUP-1',
      p_packs: [{ ...PACKS[0]!, pack_sku_code: 'MK-DUP-1-P1' }],
    });

    const second = await createDraftAs(db, businessAdmin, { categoryId: cosmeticsCategory, name: 'Second' });
    await submitAs(db, businessAdmin, second);
    expect(
      await errText(db, superAdmin, (tx) =>
        approveQuery(tx, second, {
          p_sku_code: 'MK-DUP-1',
          p_packs: [{ ...PACKS[0]!, pack_sku_code: 'MK-DUP-1-P2' }],
        })
      )
    ).toMatch(/duplicate key/i);
  });
});

describe('reject_product_draft', () => {
  it('is Super-Admin-only and returns the draft so the author can edit again', async () => {
    const { db, superAdmin, businessAdmin, cosmeticsCategory } = actors;
    const id = await createDraftAs(db, businessAdmin, { categoryId: cosmeticsCategory });
    await submitAs(db, businessAdmin, id);

    expect(
      await errText(db, businessAdmin, (tx) => tx.query(`select public.reject_product_draft($1, 'no')`, [id]))
    ).toMatch(/DRAFT_FORBIDDEN/);

    await as(db, superAdmin, (tx) =>
      tx.query(`select public.reject_product_draft($1, 'Please confirm the pack size with the supplier.')`, [id])
    );
    const { rows } = await db.query<{ status: string; review_note: string }>(
      `select status, review_note from product_drafts where id = $1`,
      [id]
    );
    expect(rows[0]!.status).toBe('rejected');
    expect(rows[0]!.review_note).toMatch(/pack size/);

    // The author may fix it and send it back.
    const { rows: edited } = await as(db, businessAdmin, (tx) =>
      tx.query(`update product_drafts set pack_notes = '200ml pump, 12 per case' where id = $1 returning id`, [id])
    );
    expect(edited).toHaveLength(1);
    await submitAs(db, businessAdmin, id);
    const { rows: after } = await db.query<{ status: string }>(`select status from product_drafts where id = $1`, [id]);
    expect(after[0]!.status).toBe('submitted');
  });

  it('refuses a draft that is not submitted', async () => {
    const { db, superAdmin, businessAdmin } = actors;
    const id = await createDraftAs(db, businessAdmin);
    expect(
      await errText(db, superAdmin, (tx) => tx.query(`select public.reject_product_draft($1, 'x')`, [id]))
    ).toMatch(/DRAFT_STATE/);
  });
});

describe('visibility', () => {
  it('shows a submitted draft to the owner and to nobody else', async () => {
    const { db, superAdmin, businessAdmin, cosmeticsCategory, staff, retailer, chartered_accountant } = actors;
    const id = await createDraftAs(db, businessAdmin, { categoryId: cosmeticsCategory });
    await submitAs(db, businessAdmin, id);

    const count = async (who: string) => {
      const { rows } = await as(db, who, (tx) =>
        tx.query<{ count: number }>(`select count(*)::int as count from product_drafts where id = $1`, [id])
      );
      return rows[0]!.count;
    };

    expect(await count(superAdmin)).toBe(1);
    expect(await count(businessAdmin)).toBe(1);
    expect(await count(staff)).toBe(0);
    expect(await count(retailer)).toBe(0);
    expect(await count(chartered_accountant)).toBe(0);
  });
});

describe('rollback', () => {
  // Its own database: this test drops the table, and a shared one would make
  // every later assertion in the file meaningless.
  let rollbackDb: Db;
  let rollbackSuperAdmin: string;
  let rollbackBusinessAdmin: string;
  let rollbackCategory: string;

  beforeAll(async () => {
    rollbackDb = await createMigratedDb();
    rollbackSuperAdmin = await createUser(rollbackDb, 'super_admin', 'Owner (rollback fixture)');
    rollbackBusinessAdmin = await makeRole(rollbackDb, 'business_admin', 'BA (rollback fixture)');
    rollbackCategory = await seedCategory(rollbackDb, 'cosmetics', rollbackSuperAdmin);
  }, 180_000);

  it('removes 0130 and leaves products, packs and the rest of the chain intact', async () => {
    const db = rollbackDb;
    const superAdmin = rollbackSuperAdmin;
    const businessAdmin = rollbackBusinessAdmin;
    const id = await createDraftAs(db, businessAdmin, { categoryId: rollbackCategory });
    await submitAs(db, businessAdmin, id);
    const { rows } = await approveAs(db, superAdmin, id);
    const productId = (rows[0]!.approve_product_draft as { productId: string }).productId;

    await db.exec(ROLLBACK);

    const { rows: gone } = await db.query<{ table: string | null; fn: string | null }>(
      `select to_regclass('public.product_drafts')::text as table,
              to_regprocedure('public.approve_product_draft(uuid,text,numeric,numeric,text,numeric,jsonb)')::text as fn`
    );
    expect(gone[0]).toEqual({ table: null, fn: null });

    const { rows: kept } = await db.query<{ products: number; packs: number }>(
      `select (select count(*)::int from products where id = $1) as products,
              (select count(*)::int from product_packs where product_id = $1) as packs`,
      [productId]
    );
    expect(kept[0]).toEqual({ products: 1, packs: 1 });

    // The 0123–0129 helpers the rest of the chain depends on are untouched.
    const { rows: helpers } = await db.query<{ ba: string }>(
      `select to_regprocedure('public.is_business_admin()')::text as ba`
    );
    expect(helpers[0]!.ba).toContain('is_business_admin');
  });
});
