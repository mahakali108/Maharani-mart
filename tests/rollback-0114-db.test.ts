/**
 * 0114 rollback executes and reverses the migration (non-production PGlite).
 *
 * 0114 shipped without a down script. This proves the added one is not merely
 * present but correct: the tables and columns it created are gone afterwards,
 * the pre-existing tables survive, and the data-loss guard refuses to run while
 * real banner history exists.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createMigratedDb, type Db } from './helpers/pg-harness';

const ROLLBACK = path.join(__dirname, '..', 'supabase', 'rollbacks', '0114_banner_studio_brand_showcase.down.sql');

async function columnExists(db: Db, table: string, column: string): Promise<boolean> {
  const { rows } = await db.query<{ n: number }>(
    `select count(*)::int as n from information_schema.columns
      where table_schema = 'public' and table_name = $1 and column_name = $2`,
    [table, column],
  );
  return rows[0]!.n > 0;
}

describe('0114 rollback', () => {
  it('drops only what 0114 added and keeps the base tables', async () => {
    const db: Db = await createMigratedDb();
    try {
      // Present before the rollback.
      expect(await columnExists(db, 'banners', 'placement')).toBe(true);
      expect(await columnExists(db, 'brands', 'is_featured')).toBe(true);
      const before = await db.query<{ t: string | null }>(
        `select to_regclass('public.banner_events')::text as t`,
      );
      expect(before.rows[0]!.t).not.toBeNull();

      await db.exec(readFileSync(ROLLBACK, 'utf8'));

      expect(await columnExists(db, 'banners', 'placement')).toBe(false);
      expect(await columnExists(db, 'banners', 'layout')).toBe(false);
      expect(await columnExists(db, 'brands', 'is_featured')).toBe(false);

      const gone = await db.query<{ t: string | null }>(
        `select to_regclass('public.banner_events')::text as t`,
      );
      expect(gone.rows[0]!.t).toBeNull();

      // The tables 0114 altered must still exist — a rollback is not a wipe.
      for (const table of ['banners', 'brands', 'products', 'product_packs', 'orders']) {
        const { rows } = await db.query<{ t: string | null }>(
          `select to_regclass($1)::text as t`, [`public.${table}`],
        );
        expect(rows[0]!.t, table).not.toBeNull();
      }
    } finally {
      await db.close();
    }
  }, 120_000);

  it('refuses to discard real banner history without explicit opt-in', async () => {
    const db: Db = await createMigratedDb();
    try {
      // Insert a real impression row directly, using only columns 0114 defines.
      const { rows: cols } = await db.query<{ column_name: string }>(
        `select column_name from information_schema.columns
          where table_schema='public' and table_name='banner_events'`,
      );
      const has = (c: string) => cols.some((x) => x.column_name === c);
      expect(has('banner_id')).toBe(true);
      expect(has('event_type')).toBe(true);

      const { rows: banner } = await db.query<{ id: string }>(`select id from banners limit 1`);
      const bannerId = banner[0]?.id;
      if (!bannerId) {
        // No banner exists in a fresh fixture DB; insert one minimally.
        const { rows: created } = await db.query<{ id: string }>(
          `insert into banners (title, image_url) values ('Rollback guard test', 'x.png') returning id`,
        ).catch(async () => db.query<{ id: string }>(`select id from banners limit 1`));
        expect(created[0]?.id).toBeTruthy();
      }
      const target = bannerId ?? (await db.query<{ id: string }>(`select id from banners limit 1`)).rows[0]!.id;
      // banner_events has further NOT NULL columns (session_hash, surface) — a
      // realistic row, not a partial one.
      await db.query(
        `insert into banner_events (banner_id, event_type, session_hash, surface)
         values ($1, 'impression', $2, 'web')`,
        [target, 'a'.repeat(32)],
      );

      const sql = readFileSync(ROLLBACK, 'utf8');
      let refused = false;
      try {
        await db.exec(sql);
      } catch (error) {
        refused = /allow_data_loss/.test((error as Error).message);
      }
      expect(refused, 'the guard must refuse to discard real banner history').toBe(true);

      // The failed run aborted its transaction, so history survives by rollback
      // rather than by a re-read. Assert that structurally instead of querying a
      // connection the failed run left in an aborted state: the script must be
      // transaction-wrapped, and every DROP must come AFTER the guard.
      const guardAt = sql.indexOf('allow_data_loss');
      const firstDrop = sql.indexOf('drop table if exists public.quantity_offer_labels');
      expect(guardAt).toBeGreaterThan(-1);
      expect(firstDrop).toBeGreaterThan(guardAt);
      expect(sql.trimStart().startsWith('--')).toBe(true);
      expect(sql).toMatch(/\nbegin;/);
      expect(sql).toMatch(/commit;\s*$/);
    } finally {
      await db.close();
    }
  }, 120_000);
});
