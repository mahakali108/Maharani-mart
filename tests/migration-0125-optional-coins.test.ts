import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { createMigratedDb } from './helpers/pg-harness';

describe('0125 optional Coins redemption migration and rollback', () => {
  const databasePromise = createMigratedDb();
  afterAll(async () => (await databasePromise).close());

  it('installs durable Coins snapshots and reverses only its own schema/function changes', async () => {
    const db = await databasePromise;
    const before = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'orders' and column_name = 'coins_used_paise'`
    );
    expect(before.rows).toHaveLength(1);

    await db.exec(readFileSync('supabase/rollbacks/0125_optional_coins_redemption.down.sql', 'utf8'));

    const after = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'orders' and column_name = 'coins_used_paise'`
    );
    expect(after.rows).toHaveLength(0);
    const definition = await db.query<{ definition: string }>(
      `select pg_get_functiondef('public.create_order_atomic(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'::regprocedure) as definition`
    );
    expect(definition.rows[0]!.definition).toContain('v_coins_used_paise := least(v_available_coins_paise, v_order_total_paise)');
    expect(definition.rows[0]!.definition).not.toContain('v_existing.coins_used_paise');
  });
});
