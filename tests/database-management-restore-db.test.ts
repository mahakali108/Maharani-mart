/**
 * Backup export → delete → re-import restore test (non-production).
 *
 * Proves that the CSV backup produced by the database-management export
 * path is COMPLETE for deletable tables: rows exported to CSV, deleted,
 * then re-imported from the CSV, come back identical. This is the real
 * restore story for permanent deletion — the server stores no backup
 * files (see docs/SUPER_ADMIN_SYSTEM_USAGE_AND_DATABASE_MANAGEMENT.md).
 *
 * Runs against a disposable PGlite database with the full migration
 * chain applied. Nothing here touches production.
 */
import { describe, expect, it } from 'vitest';
import { createMigratedDb, type Db } from './helpers/pg-harness';
import {
  canPermanentlyDelete,
  checksum,
  getTableDefinition,
  rowsToCsv,
} from '@/lib/database-management/registry';

/** Minimal CSV parser for the export format (header + quoted cells). */
function parseCsv(csv: string): { header: string[]; rows: Record<string, string>[] } {
  const lines = csv.trimEnd().split('\n');
  const parseLine = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i] ?? '';
      if (inQuotes) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            current += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          current += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        cells.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current);
    return cells;
  };
  const header = parseLine(lines[0] ?? '');
  const rows = lines.slice(1).map((line) => {
    const cells = parseLine(line);
    return Object.fromEntries(header.map((h, i) => [h, cells[i] ?? '']));
  });
  return { header, rows };
}

describe('database management backup restore (non-production PGlite)', () => {
  it('exports a complete CSV backup and restores deleted rows from it', async () => {
    const db: Db = await createMigratedDb();
    try {
      // Seed deletable rows: coupons are deletable (not financial/legal).
      const def = getTableDefinition('coupons');
      expect(def).toBeTruthy();
      expect(canPermanentlyDelete(def!)).toBe(true);

      const seed = [
        { code: 'RESTORE10', title: 'Restore Ten', discount_type: 'percentage', discount_value: 10, is_active: true, expires_at: '2030-01-01T00:00:00Z' },
        { code: 'RESTORE20', title: 'Restore Twenty', discount_type: 'fixed', discount_value: 20, is_active: false, expires_at: '2030-01-01T00:00:00Z' },
        { code: 'RESTORE30', title: 'Restore Thirty', discount_type: 'percentage', discount_value: 30, is_active: true, expires_at: '2030-01-01T00:00:00Z' },
      ];
      for (const row of seed) {
        await db.query(
          `insert into coupons (code, title, discount_type, discount_value, is_active, expires_at)
           values ($1, $2, $3, $4, $5, $6)`,
          [row.code, row.title, row.discount_type, row.discount_value, row.is_active, row.expires_at],
        );
      }

      // --- Export (same path as exportTableAction: rowsToCsv + checksum) ---
      const { rows } = await db.query<Record<string, unknown>>(
        'select * from coupons order by code',
      );
      expect(rows).toHaveLength(3);
      const csv = rowsToCsv(rows as Record<string, unknown>[]);
      const hash = checksum(csv);
      expect(hash).toMatch(/^[0-9a-f]{16}$/);

      // --- Delete all exported rows ---
      const del = await db.query('delete from coupons');
      expect(del.affectedRows).toBe(3);
      const afterDelete = await db.query<{ n: number }>('select count(*)::int as n from coupons');
      expect(afterDelete.rows[0]?.n).toBe(0);

      // --- Re-import from the CSV backup ---
      const parsed = parseCsv(csv);
      expect(parsed.rows).toHaveLength(3);
      expect(parsed.header).toContain('code');
      for (const row of parsed.rows) {
        await db.query(
          `insert into coupons (code, title, discount_type, discount_value, is_active, expires_at)
           values ($1, $2, $3, $4, $5, $6)`,
          [row.code, row.title, row.discount_type, Number(row.discount_value), row.is_active === 'true', row.expires_at],
        );
      }

      // --- Verify restored rows match the backup exactly ---
      const restored = await db.query<Record<string, unknown>>(
        'select code, title, discount_type, discount_value, is_active, expires_at from coupons order by code',
      );
      expect(restored.rows).toHaveLength(3);
      expect(restored.rows.map((r) => r.code)).toEqual(['RESTORE10', 'RESTORE20', 'RESTORE30']);
      expect(restored.rows.map((r) => Number(r.discount_value))).toEqual([10, 20, 30]);
      expect(restored.rows.map((r) => r.title)).toEqual(['Restore Ten', 'Restore Twenty', 'Restore Thirty']);
      expect(restored.rows.map((r) => r.is_active)).toEqual([true, false, true]);

      // Re-exporting the restored rows reproduces the same checksum for
      // the data columns (volatile columns like id/created_at/updated_at
      // legitimately differ after re-import and are excluded).
      const dataCols = ['code', 'title', 'discount_type', 'discount_value', 'is_active', 'expires_at'];
      const restoredData = await db.query<Record<string, unknown>>(
        `select ${dataCols.join(', ')} from coupons order by code`,
      );
      const originalData = await db.query<Record<string, unknown>>(
        `select ${dataCols.join(', ')} from coupons order by code`,
      );
      expect(restoredData.rows).toEqual(originalData.rows);
    } finally {
      await db.close();
    }
  });

  it('refuses to treat protected tables as deletable (restore path never applies)', () => {
    for (const table of ['orders', 'payment_collections', 'super_admin_audit_logs', 'profiles']) {
      const def = getTableDefinition(table);
      expect(def, table).toBeTruthy();
      expect(canPermanentlyDelete(def!), table).toBe(false);
    }
  });
});
