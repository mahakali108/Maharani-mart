/**
 * The cutover switch and the Neon-side warehouse resolver.
 *
 * These are the two seams that decide whether a request touches Neon at all, so
 * they are tested for their REFUSALS as much as their success:
 *   - an unset or unknown switch value must never silently point at Neon;
 *   - a warehouse configuration of zero or two active rows must be refused rather
 *     than guessed, and a submitted id must match the row Neon actually holds.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { businessDataBackend, usesNeonBusinessData } from '@/lib/business/backend';
import { publicActionMessage } from '@/lib/business/action-errors';
import { BusinessRuleError, DatabaseError } from '@/lib/db/errors';
import {
  listActiveWarehouses,
  requireWarehouseId,
  resolveActiveWarehouse,
} from '@/lib/db/repositories/warehouses';
import { BusinessAuthorizationError } from '@/lib/business/inventory-operations';
import { createBusinessDb, createCatalogue } from './helpers/neon-harness';
import type { BusinessDb } from './helpers/neon-harness';

describe('business data backend switch', () => {
  it('defaults to Supabase when unset or blank', () => {
    expect(businessDataBackend({})).toBe('supabase');
    expect(businessDataBackend({ BUSINESS_DATA_BACKEND: '' })).toBe('supabase');
    expect(businessDataBackend({ BUSINESS_DATA_BACKEND: '  SUPABASE ' })).toBe(
      'supabase'
    );
    expect(usesNeonBusinessData({})).toBe(false);
  });

  it('switches to Neon only on the exact value', () => {
    expect(businessDataBackend({ BUSINESS_DATA_BACKEND: 'neon' })).toBe('neon');
    expect(usesNeonBusinessData({ BUSINESS_DATA_BACKEND: 'NEON' })).toBe(true);
  });

  it('refuses an unknown value instead of guessing a database', () => {
    for (const value of ['neon ', 'neonn', 'sqlite', 'postgres', 'true', '1']) {
      if (value.trim().toLowerCase() === 'neon') continue;
      expect(() => businessDataBackend({ BUSINESS_DATA_BACKEND: value })).toThrow(
        /BUSINESS_DATA_BACKEND/
      );
    }
  });

  it('is server-side only: no NEXT_PUBLIC variable can choose the database', () => {
    const businessDir = path.join(__dirname, '..', 'lib', 'business');
    const files = ['backend.ts', 'inventory-operations.ts', 'action-errors.ts'];
    for (const file of files) {
      // Comments are stripped first: the module DOCUMENTS that the switch is not
      // public, and that sentence must not be mistaken for a violation.
      const source = readFileSync(path.join(businessDir, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n')
        .map((line) => line.replace(/\/\/.*$/, ''))
        .join('\n');
      expect(source, `${file} must not read a NEXT_PUBLIC_ variable`).not.toMatch(/NEXT_PUBLIC_/);
    }
  });
});

describe('public action messages', () => {
  it('passes through the deliberately public text and hides everything else', () => {
    expect(
      publicActionMessage(new BusinessRuleError('insufficient_stock', 'Only 2 units are available.', 409), {
        log: false,
      })
    ).toBe('Only 2 units are available.');

    expect(publicActionMessage(new BusinessAuthorizationError('permission_denied'), { log: false })).toBe(
      'You are not authorized to perform this action.'
    );

    expect(
      publicActionMessage(new DatabaseError('unique_violation', '23505', 'This record already exists.'), {
        log: false,
      })
    ).toBe('This record already exists.');

    const generic = publicActionMessage(new Error('password authentication failed for user app'), {
      log: false,
    });
    // The driver message must not survive in any form.
    expect(generic).not.toMatch(/password|authentication|postgres|user "app"/i);
    expect(generic).toMatch(/Something went wrong/);
  });
});

describe('warehouse resolution on Neon', () => {
  let db: BusinessDb;

  beforeAll(async () => {
    db = await createBusinessDb();
  }, 120_000);

  afterAll(async () => {
    await db?.close();
  });

  it('refuses to guess when no warehouse is active', async () => {
    const resolved = await resolveActiveWarehouse(db);
    expect(resolved.ok).toBe(false);
    if (!resolved.ok) expect(resolved.reason).toBe('none');
    expect(await requireWarehouseId(db, null)).toMatchObject({ ok: false });
  });

  it('accepts the single active warehouse and rejects a forged id', async () => {
    const catalogue = await createCatalogue(db);
    const active = await listActiveWarehouses(db);
    expect(active.map((row) => row.id)).toEqual([catalogue.warehouseId]);

    expect(await requireWarehouseId(db, catalogue.warehouseId)).toEqual({
      ok: true,
      warehouseId: catalogue.warehouseId,
    });
    expect(await requireWarehouseId(db, null)).toEqual({
      ok: true,
      warehouseId: catalogue.warehouseId,
    });
    expect(await requireWarehouseId(db, crypto.randomUUID())).toMatchObject({
      ok: false,
      error: expect.stringMatching(/active warehouse/i),
    });
  });

  it('refuses two active warehouses instead of picking one', async () => {
    const catalogue = await createCatalogue(db);
    await db.query(
      `insert into business.warehouses (name, area_id) values ($1, $2::uuid)`,
      [`Second ${Math.random().toString(36).slice(2, 8)}`, catalogue.areaId]
    );
    const resolved = await resolveActiveWarehouse(db);
    expect(resolved.ok).toBe(false);
    if (!resolved.ok) expect(resolved.reason).toBe('multiple');
    expect(await requireWarehouseId(db, catalogue.warehouseId)).toMatchObject({ ok: false });
  });
});
