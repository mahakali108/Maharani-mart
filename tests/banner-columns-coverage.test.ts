import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { BANNER_COLUMNS } from '@/lib/retailer/placement-banners';

/**
 * The select list is a type-free channel, and it has silently lost columns twice.
 *
 * `placement-banners.ts` avoids `select('*')` on purpose, so every field the
 * mapper touches has to be named in `BANNER_COLUMNS`. When one is missing,
 * Supabase returns no error — the property is just `undefined`, and the guard
 * that reads it is skipped. That is how a banner scoped to one shop reached
 * every shop, and how device targeting quietly turned itself off.
 *
 * This test parses the module's own source, collects every `row.<column>` read,
 * and asserts each one is in the select string. It therefore fails on the next
 * omission too, without anyone having to remember.
 */

const SOURCE = readFileSync('lib/retailer/placement-banners.ts', 'utf8');
const SELECTED = new Set(BANNER_COLUMNS.split(',').map((column) => column.trim()));

/** Every `row.some_column` the mapper reads. */
const READ_COLUMNS = [
  ...new Set(
    [...SOURCE.matchAll(/\brow\.([a-z][a-z0-9_]*)\b/g)]
      .map((match) => match[1])
      .filter((column): column is string => typeof column === 'string')
  ),
];

describe('BANNER_COLUMNS covers every column the mapper reads', () => {
  it('finds reads to check (the parser itself is not silently empty)', () => {
    expect(READ_COLUMNS.length).toBeGreaterThan(20);
    expect(READ_COLUMNS).toContain('title');
  });

  it('selects every column read by the mapper', () => {
    const missing = READ_COLUMNS.filter((column) => !SELECTED.has(column));
    expect(missing).toEqual([]);
  });

  it('selects the per-retailer scope added by 0115', () => {
    // The specific regression: an unscoped read turns a targeted banner public.
    expect(SELECTED.has('target_retailer_ids')).toBe(true);
  });

  it('selects the PWA rendition reference added by 0115', () => {
    expect(SELECTED.has('image_url_pwa')).toBe(true);
  });

  it('selects the device and audience columns the filters depend on', () => {
    expect(SELECTED.has('target_devices')).toBe(true);
    expect(SELECTED.has('target_audience')).toBe(true);
  });

  it('does not hide a missing column behind select(*)', () => {
    expect(SOURCE).not.toMatch(/\.select\(\s*['"]\*['"]\s*\)/);
  });
});
