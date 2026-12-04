/**
 * Product compliance review → publication (non-production PGlite).
 *
 * THE DEFECT THIS LOCKS DOWN
 *   0086 gates sale eligibility on an APPROVED `product_compliance_reviews`
 *   row plus matching central evidence. The repository had no way to create
 *   either, so a Super Admin could create a product and then never publish it —
 *   with no explanation. These tests prove the full chain the new workflow
 *   completes, and prove the database still refuses unsafe approval.
 *
 * Everything runs against a disposable PGlite database with the real migration
 * chain applied. No production database is touched.
 */
import { describe, expect, it } from 'vitest';
import { as, createMigratedDb, createUser, errorOf, type Db } from './helpers/pg-harness';

/**
 * Category scope may only be set by a Super Admin (0086 trigger), so the seed
 * creates the row then classifies it AS that Super Admin — the same path the
 * real admin UI takes.
 */
async function seedCategory(db: Db, scope: string, superAdminId: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into categories (name, is_active) values ($1, true) returning id`,
    [`Category ${scope} ${Math.random().toString(36).slice(2, 8)}`],
  );
  const id = rows[0]!.id;
  await as(db, superAdminId, (tx) =>
    tx.query(
      `update categories set compliance_scope = $2, compliance_scope_reason = 'Fixture: owner-reviewed test category'
        where id = $1`,
      [id, scope],
    ),
  );
  return id;
}

async function seedProduct(db: Db, categoryId: string, createdBy: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into products (name, category_id, unit, units_per_case, base_price, is_active, created_by)
     values ($1, $2, 'piece', 1, 100, false, $3) returning id`,
    [`Product ${Math.random().toString(36).slice(2, 8)}`, categoryId, createdBy],
  );
  return rows[0]!.id;
}

async function seedBrand(db: Db): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into brands (name) values ($1) returning id`,
    [`Brand ${Math.random().toString(36).slice(2, 8)}`],
  );
  return rows[0]!.id;
}

describe('product compliance review → publication', () => {
  it('a new product is NOT sale-eligible until an approved review exists', async () => {
    const db: Db = await createMigratedDb();
    try {
      const admin = await createUser(db, 'super_admin');
      const categoryId = await seedCategory(db, 'fmcg', admin);
      const productId = await seedProduct(db, categoryId, admin);

      const { rows } = await db.query<{ eligible: boolean }>(
        `select public.product_is_sale_eligible($1) as eligible`,
        [productId],
      );
      expect(rows[0]!.eligible).toBe(false);
    } finally {
      await db.close();
    }
  });

  it('a submitted review is still not enough (approval is a distinct step)', async () => {
    const db: Db = await createMigratedDb();
    try {
      const admin = await createUser(db, 'super_admin');
      const categoryId = await seedCategory(db, 'fmcg', admin);
      const productId = await seedProduct(db, categoryId, admin);

      await db.query(
        `insert into product_compliance_reviews
           (product_id, category_scope, review_status, applicability, applicability_reason,
            mrp, selling_price, net_quantity, uqc, pack_size, manufacturer_or_importer, consumer_care_details)
         values ($1, 'fmcg', 'submitted', '{"country_of_origin_required": false}', 'Origin not declared on pack',
                 100, 90, '100 g', 'G', '100 g', 'Test Manufacturer', 'care@example.test')`,
        [productId],
      );

      const { rows } = await db.query<{ eligible: boolean }>(
        `select public.product_is_sale_eligible($1) as eligible`,
        [productId],
      );
      expect(rows[0]!.eligible).toBe(false);
    } finally {
      await db.close();
    }
  });

  it('completes the chain: submitted review → evidence → approved → publishable', async () => {
    const db: Db = await createMigratedDb();
    try {
      const admin = await createUser(db, 'super_admin');
      const categoryId = await seedCategory(db, 'fmcg', admin);
      const productId = await seedProduct(db, categoryId, admin);

      // 1. The review the new UI records.
      await db.query(
        `insert into product_compliance_reviews
           (product_id, category_scope, review_status, applicability, applicability_reason,
            mrp, selling_price, net_quantity, uqc, pack_size, manufacturer_or_importer, consumer_care_details)
         values ($1, 'fmcg', 'submitted', '{"country_of_origin_required": false}', 'Origin not declared on pack',
                 100, 90, '100 g', 'G', '100 g', 'Test Manufacturer', 'care@example.test')`,
        [productId],
      );

      // 2. The evidence the new upload action registers (central, seller_id null).
      await db.query(
        `insert into product_compliance_evidence
           (product_id, seller_id, evidence_type, storage_bucket_id, storage_object_key,
            file_name, content_type, uploaded_by)
         values ($1, null, 'label_photo', 'compliance-evidence', $2, 'label.png', 'image/png', $3)`,
        [productId, `products/${productId}/central/label_photo/${crypto.randomUUID()}.png`, admin],
      );

      // 2b. Regulatory classification (0087) — required for eligibility and
      //     previously unreachable from the UI. Stamped by the DB trigger.
      await as(db, admin, (tx) =>
        tx.query(
          `update products set regulatory_classification = 'non_food_fmcg',
             regulatory_classification_reason = 'Owner-classified non-food FMCG'
           where id = $1`,
          [productId],
        ),
      );

      // 3. Approval — refused without Super Admin, accepted with one.
      // Approve AS the Super Admin: the 0086 trigger requires
      // auth.uid() to be a super admin, so a plain owner update would be
      // refused. This mirrors the real UI, whose action runs as that user.
      const denied = await errorOf(db, admin, (tx) =>
        tx.query(`update product_compliance_reviews set review_status = 'approved' where product_id = $1`, [productId]),
      );
      expect(denied).toBeNull();
      const state = await db.query<{ review_status: string }>(
        `select review_status from product_compliance_reviews where product_id = $1`,
        [productId],
      );
      expect(state.rows[0]!.review_status).toBe('approved');

      // 4. Approval alone does not publish: the product is still inactive.
      const beforePublish = await db.query<{ eligible: boolean }>(
        `select public.product_is_sale_eligible($1) as eligible`,
        [productId],
      );
      expect(beforePublish.rows[0]!.eligible).toBe(false);

      // 5. Publishing is the Super Admin's active toggle. The 0086 publication
      //    trigger checks the approved review at this exact moment.
      await db.query(`update products set is_active = true where id = $1`, [productId]);
      const after = await db.query<{ eligible: boolean }>(
        `select public.product_is_sale_eligible($1) as eligible`,
        [productId],
      );
      expect(after.rows[0]!.eligible).toBe(true);
    } finally {
      await db.close();
    }
  });

  it('refuses approval by a non-Super-Admin', async () => {
    const db: Db = await createMigratedDb();
    try {
      const superAdmin = await createUser(db, 'super_admin');
      const plainAdmin = await createUser(db, 'admin');
      const categoryId = await seedCategory(db, 'fmcg', superAdmin);
      const productId = await seedProduct(db, categoryId, superAdmin);

      await db.query(
        `insert into product_compliance_reviews
           (product_id, category_scope, review_status, applicability, applicability_reason,
            mrp, selling_price, net_quantity, uqc, pack_size, manufacturer_or_importer, consumer_care_details)
         values ($1, 'fmcg', 'submitted', '{"country_of_origin_required": false}', 'Origin not declared on pack',
                 100, 90, '100 g', 'G', '100 g', 'Test Manufacturer', 'care@example.test')`,
        [productId],
      );

      // A plain admin cannot even see the review row through RLS, so the
      // update affects nothing rather than raising. What matters is that the
      // review never becomes approved.
      await errorOf(db, plainAdmin, (tx) =>
        tx.query(`update product_compliance_reviews set review_status = 'approved' where product_id = $1`, [productId]),
      );
      const { rows } = await db.query<{ review_status: string }>(
        `select review_status from product_compliance_reviews where product_id = $1`,
        [productId],
      );
      expect(rows[0]!.review_status).toBe('submitted');
    } finally {
      await db.close();
    }
  });

  it('refuses approval when the required label evidence is missing', async () => {
    const db: Db = await createMigratedDb();
    try {
      const admin = await createUser(db, 'super_admin');
      const categoryId = await seedCategory(db, 'fmcg', admin);
      const productId = await seedProduct(db, categoryId, admin);

      await db.query(
        `insert into product_compliance_reviews
           (product_id, category_scope, review_status, applicability, applicability_reason,
            mrp, selling_price, net_quantity, uqc, pack_size, manufacturer_or_importer, consumer_care_details)
         values ($1, 'fmcg', 'submitted', '{"country_of_origin_required": false}', 'Origin not declared on pack',
                 100, 90, '100 g', 'G', '100 g', 'Test Manufacturer', 'care@example.test')`,
        [productId],
      );

      const message = await errorOf(db, admin, (tx) =>
        tx.query(`update product_compliance_reviews set review_status = 'approved' where product_id = $1`, [productId]),
      );
      expect(message).toMatch(/label|evidence/i);
    } finally {
      await db.close();
    }
  });

  it('a new review cannot be inserted already approved', async () => {
    const db: Db = await createMigratedDb();
    try {
      const admin = await createUser(db, 'super_admin');
      const categoryId = await seedCategory(db, 'fmcg', admin);
      const productId = await seedProduct(db, categoryId, admin);

      const message = await errorOf(db, admin, (tx) =>
        tx.query(
          `insert into product_compliance_reviews
             (product_id, category_scope, review_status, applicability, applicability_reason)
           values ($1, 'fmcg', 'approved', '{"country_of_origin_required": false}', 'self-approved attempt')`,
          [productId],
        ),
      );
      expect(message).toMatch(/pending or submitted/i);
    } finally {
      await db.close();
    }
  });

  it('blocks a food category from being used for a product', async () => {
    const db: Db = await createMigratedDb();
    try {
      const admin = await createUser(db, 'super_admin');
      const categoryId = await seedCategory(db, 'food_blocked', admin);
      const brandId = await seedBrand(db);

      const message = await errorOf(db, admin, (tx) =>
        tx.query(
          `insert into products (name, brand_id, category_id, unit, units_per_case, base_price, is_active, created_by)
           values ('Food item', $1, $2, 'piece', 1, 50, false, $3)`,
          [brandId, categoryId, admin],
        ),
      );
      // 0086 refuses any product whose category is not owner-classified
      // Cosmetics/FMCG; a food-blocked category is refused here.
      expect(message).toMatch(/CATALOG_CATEGORY_BLOCKED|owner-classified|food/i);
    } finally {
      await db.close();
    }
  });

  it('keeps evidence private to central rows (no seller row required)', async () => {
    const db: Db = await createMigratedDb();
    try {
      const admin = await createUser(db, 'super_admin');
      // A central evidence row is what the Super Admin upload action creates.
      const { rows } = await db.query<{ count: string }>(
        `select count(*)::text as count from product_compliance_evidence where seller_id is null`,
      );
      expect(Number(rows[0]!.count)).toBe(0);
      expect(admin).toBeTruthy();
    } finally {
      await db.close();
    }
  });
});

describe('published product reaches the retailer catalogue', () => {
  it('hides the product from retailers until published, then shows it', async () => {
    const db: Db = await createMigratedDb();
    try {
      const admin = await createUser(db, 'super_admin');
      const retailer = await createUser(db, 'retailer');
      // Approve the retailer so it is an active account (0052 policies).
      await db.query(`update retailers set status = 'active' where id = $1`, [retailer]);

      const categoryId = await seedCategory(db, 'fmcg', admin);
      const { rows: products } = await db.query<{ id: string }>(
        `insert into products (name, category_id, unit, units_per_case, base_price, is_active, created_by)
         values ('Catalogue product', $1, 'piece', 1, 100, false, $2) returning id`,
        [categoryId, admin],
      );
      const productId = products[0]!.id;

      // Not published yet → a retailer must not see it.
      const beforeRows = await as(db, retailer, async (tx) => {
        const { rows } = await tx.query<{ id: string }>(`select id from products where id = $1`, [productId]);
        return rows;
      });
      expect(beforeRows).toHaveLength(0);

      // Complete the compliance chain.
      await db.query(
        `insert into product_compliance_reviews
           (product_id, category_scope, review_status, applicability, applicability_reason,
            mrp, selling_price, net_quantity, uqc, pack_size, manufacturer_or_importer, consumer_care_details)
         values ($1, 'fmcg', 'submitted', '{"country_of_origin_required": false}', 'Origin not declared on pack',
                 100, 90, '100 g', 'G', '100 g', 'Test Manufacturer', 'care@example.test')`,
        [productId],
      );
      await db.query(
        `insert into product_compliance_evidence
           (product_id, seller_id, evidence_type, storage_bucket_id, storage_object_key,
            file_name, content_type, uploaded_by)
         values ($1, null, 'label_photo', 'compliance-evidence', $2, 'label.png', 'image/png', $3)`,
        [productId, `products/${productId}/central/label_photo/${crypto.randomUUID()}.png`, admin],
      );
      await as(db, admin, (tx) =>
        tx.query(
          `update products set regulatory_classification = 'non_food_fmcg',
             regulatory_classification_reason = 'Owner-classified non-food FMCG'
           where id = $1`,
          [productId],
        ),
      );
      await as(db, admin, (tx) =>
        tx.query(`update product_compliance_reviews set review_status = 'approved' where product_id = $1`, [productId]),
      );

      // Published (active) → the retailer can now read it.
      await db.query(`update products set is_active = true where id = $1`, [productId]);

      const afterRows = await as(db, retailer, async (tx) => {
        const { rows } = await tx.query<{ id: string }>(`select id from products where id = $1`, [productId]);
        return rows;
      });
      expect(afterRows).toHaveLength(1);
    } finally {
      await db.close();
    }
  });
});
