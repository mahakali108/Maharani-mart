import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMigratedDb, type Db } from './helpers/pg-harness';

describe('0124 tax policy draft correction', () => {
  let db: Db;
  beforeAll(async () => { db = await createMigratedDb(); }, 180_000);
  afterAll(async () => { await db.close(); });

  it('corrects only the draft tax policy and never publishes it', async () => {
    const { rows } = await db.query<{
      status: string;
      headings: string[];
      body: string[];
      owner_decisions: string[];
      published_snapshot: unknown;
    }>(
      `select p.status, p.published_snapshot,
              array_agg(s.heading order by s.sort_order) as headings,
              array_agg(array_to_string(s.body, ' ') order by s.sort_order) as body,
              n.owner_decisions
         from public.site_pages p
         join public.site_page_sections s on s.page_id = p.id
         join public.site_page_admin_notes n on n.page_id = p.id
        where p.slug = 'gst-pricing-invoice'
        group by p.id, n.owner_decisions`
    );
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.status).toBe('draft');
    expect(row.published_snapshot).toBeNull();
    expect(row.headings).toContain('Tax treatment is pending confirmation');
    expect(row.headings).toContain('Order records and tax invoices are different documents');
    expect(row.body.join(' ')).toContain('does not assert a GST registration status');
    expect(row.body.join(' ')).toContain('does not generate an IRN');
    expect(row.owner_decisions.join(' ')).toContain('Direct customer payment to AJAY GENERAL does not by itself establish');
    expect(row.owner_decisions.join(' ')).not.toContain('so neither should apply');
  });
});
