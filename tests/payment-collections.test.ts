/**
 * Payment collections — role matrix, plus proof that the money-collection
 * channels are CLOSED.
 *
 * This file used to assert the opposite: that a salesman could record a
 * collection and that an admin verification wrote a PAYMENT_CREDIT into the coin
 * ledger. That chain is precisely what the single-seller model forbids (the
 * customer pays Ajay General directly; Maha Bazar collects nothing), so the
 * assertions are inverted rather than deleted — the absence is the requirement
 * now, and a regression has to fail loudly.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { can } from '@/lib/permissions/permissions';

const ROOT = join(__dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const salesmanActions = read('lib/salesman/collection-actions.ts');
const adminActions = read('lib/admin/collections-actions.ts');
const permissionsSrc = read('lib/permissions/permissions.ts');
const deliveryActions = read('lib/delivery/delivery-actions.ts');
const channelMigration = read('supabase/migrations/0120_wallet_payment_channels.sql');

/**
 * Source with comments stripped. The modules below EXPLAIN in prose what they no
 * longer do ("no longer writes to retailer_wallet_ledger"), so a bare substring
 * assertion would either fail on honest documentation or force us to delete the
 * explanation. Asserts run against code.
 */
const codeOnly = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const ROLES = ['super_admin', 'admin', 'staff', 'salesman', 'retailer'] as const;

// ---------------------------------------------------------------------------
// Role matrix for the Phase 4 permissions (gates 2–5)
// ---------------------------------------------------------------------------

describe('Phase 4 permission matrix', () => {
  describe('collections.record', () => {
    it('sales executives and the back office may record collections', () => {
      expect(can('salesman', 'collections.record')).toBe(true);
      expect(can('staff', 'collections.record')).toBe(true);
      expect(can('admin', 'collections.record')).toBe(true);
      expect(can('super_admin', 'collections.record')).toBe(true);
    });

    it('retailers may never record collections', () => {
      expect(can('retailer', 'collections.record')).toBe(false);
    });
  });

  describe('collections.verify (finance control)', () => {
    it('is admin/super_admin ONLY', () => {
      expect(can('admin', 'collections.verify')).toBe(true);
      expect(can('super_admin', 'collections.verify')).toBe(true);
      expect(can('staff', 'collections.verify')).toBe(false);
      expect(can('salesman', 'collections.verify')).toBe(false);
      expect(can('retailer', 'collections.verify')).toBe(false);
    });
  });

  describe('deliveries.execute', () => {
    it('is held by staff, salesmen and admin+', () => {
      expect(can('staff', 'deliveries.execute')).toBe(true);
      expect(can('salesman', 'deliveries.execute')).toBe(true);
      expect(can('admin', 'deliveries.execute')).toBe(true);
      expect(can('super_admin', 'deliveries.execute')).toBe(true);
    });

    it('retailers may never execute deliveries', () => {
      expect(can('retailer', 'deliveries.execute')).toBe(false);
    });
  });

  describe('deliveries.assign', () => {
    it('is held by staff (dispatch desk) and admin+', () => {
      expect(can('staff', 'deliveries.assign')).toBe(true);
      expect(can('admin', 'deliveries.assign')).toBe(true);
      expect(can('super_admin', 'deliveries.assign')).toBe(true);
    });

    it('salesmen and retailers may never assign deliveries', () => {
      expect(can('salesman', 'deliveries.assign')).toBe(false);
      expect(can('retailer', 'deliveries.assign')).toBe(false);
    });
  });

  describe('deliveries.view.assigned', () => {
    it('staff, salesmen and admin+ see assigned deliveries', () => {
      for (const role of ['staff', 'salesman', 'admin', 'super_admin'] as const) {
        expect(can(role, 'deliveries.view.assigned')).toBe(true);
      }
    });

    it('retailers do NOT hold it (they see their own via order visibility)', () => {
      expect(can('retailer', 'deliveries.view.assigned')).toBe(false);
    });
  });

  describe('retailers cannot mutate order/payment/delivery state (gate 4)', () => {
    it('retailer holds none of the mutation permissions', () => {
      const forbidden = [
        'orders.approve',
        'orders.assign',
        'orders.dispatch',
        'orders.deliver',
        'orders.return.manage',
        'retailers.manage_wallet',
        'deliveries.execute',
        'deliveries.assign',
        'collections.record',
        'collections.verify',
      ] as const;
      for (const permission of forbidden) {
        expect(can('retailer', permission)).toBe(false);
      }
    });

    it('the retailer role list in the source contains none of them', () => {
      const retailerBlock = permissionsSrc.match(/retailer: \[([\s\S]*?)\],/)?.[1] ?? '';
      expect(retailerBlock).not.toContain('deliveries.');
      expect(retailerBlock).not.toContain('collections.');
      expect(retailerBlock).not.toContain('orders.dispatch');
      expect(retailerBlock).not.toContain('retailers.manage_wallet');
    });
  });

  describe('admin and super_admin retain full access (gate 5)', () => {
    it('admin covers every Phase 4 permission', () => {
      for (const permission of [
        'deliveries.view.all',
        'deliveries.view.assigned',
        'deliveries.execute',
        'deliveries.assign',
        'collections.record',
        'collections.verify',
      ] as const) {
        expect(can('admin', permission)).toBe(true);
        expect(can('super_admin', permission)).toBe(true);
      }
    });

    it('super_admin keeps team.manage on top of admin (unchanged)', () => {
      expect(can('super_admin', 'team.manage')).toBe(true);
      expect(can('admin', 'team.manage')).toBe(false);
    });
  });

  it('every role has a permission list (no undefined lookups)', () => {
    for (const role of ROLES) {
      expect(can(role, 'products.view')).toBeDefined();
    }
  });
});

// ---------------------------------------------------------------------------
// Salesman collection recording — DISABLED
// ---------------------------------------------------------------------------

describe('recordCollectionAction is disabled', () => {
  it('refuses every call and says why', () => {
    expect(salesmanActions).toMatch(/Maha Bazar does not collect customer payments/);
    // The refusal must be unconditional: no permission check, no scope check,
    // no insert. A path that can still succeed for SOME role is not disabled.
    const fn = salesmanActions.match(/export async function recordCollectionAction[\s\S]*?\n\}/)?.[0] ?? '';
    expect(fn).not.toContain('createClient');
    expect(fn).not.toContain('from(');
    expect(fn).not.toContain('insert');
    expect(fn).not.toContain('can(');
  });

  it('no longer writes to payment_collections or the wallet ledger', () => {
    // The whole file is a stub now; the write machinery is gone, not bypassed.
    expect(codeOnly(salesmanActions)).not.toContain('payment_collections');
    expect(codeOnly(salesmanActions)).not.toContain('retailer_wallet_ledger');
  });

  it('is reachable from no UI', () => {
    // The collection-entry form must not exist: an unrendered form file is a
    // capability waiting to be re-imported.
    expect(existsSync(join(ROOT, 'components/salesman/record-collection-form.tsx'))).toBe(false);
    const page = read('app/salesman/collections/page.tsx');
    expect(page).not.toContain('RecordCollectionForm');
    expect(page).toMatch(/Read-only/);
  });
});

// ---------------------------------------------------------------------------
// Admin verification — CLOSED; rejection survives
// ---------------------------------------------------------------------------

describe('verifyCollectionAction is closed', () => {
  it('requires no permission because it can never do anything', () => {
    const fn = adminActions.match(/export async function verifyCollectionAction[\s\S]*?\n\}/)?.[0] ?? '';
    expect(fn).toMatch(/no longer possible/);
    expect(fn).not.toContain('PAYMENT_CREDIT');
    expect(fn).not.toContain('retailer_wallet_ledger');
    expect(fn).not.toContain('.update(');
  });

  it('the coin-ledger write is gone from the file entirely', () => {
    // Not just from the verify function: no path in this module may credit the
    // ledger, which is what made cash received into a future discount.
    const code = codeOnly(adminActions);
    expect(code).not.toContain("'PAYMENT_CREDIT'");
    expect(code).not.toContain('retailer_wallet_ledger');
    // The row type and the SELECT may still name the (historical) column; what
    // must not exist is a WRITE of it. Only the reject path updates at all, and
    // it must not touch the ledger link.
    const updatePayloads = [...code.matchAll(/\.update\(\{[\s\S]*?\}/g)].map((m) => m[0]);
    expect(updatePayloads.length).toBeGreaterThan(0); // rejection still updates
    for (const payload of updatePayloads) {
      expect(payload).not.toContain('ledger_entry_id');
      expect(payload).not.toContain("status: 'verified'");
    }
  });

  it('the admin queue offers no verify control', () => {
    expect(existsSync(join(ROOT, 'components/admin/collection-review.tsx'))).toBe(true);
    const review = codeOnly(read('components/admin/collection-review.tsx'));
    expect(review).not.toContain('verifyCollectionAction');
    // Case-sensitive: the only remaining mention is the sentence explaining
    // that verifying is no longer possible.
    expect(review).not.toContain('>Verify');
    expect(review).not.toContain('Verify &');
    const page = read('app/admin/collections/page.tsx');
    expect(page).toMatch(/customers pay\s+Ajay General directly/i);
  });

  it('rejection still works and still credits nothing', () => {
    const rejectFn = adminActions.match(/export async function rejectCollectionAction[\s\S]*?\n\}/)?.[0] ?? '';
    expect(rejectFn).toContain("can(user.role, 'collections.verify')");
    expect(rejectFn).not.toContain('retailer_wallet_ledger');
    expect(rejectFn).toContain('REJECTED: ');
    expect(rejectFn).toContain("status: 'rejected'");
  });
});

// ---------------------------------------------------------------------------
// Migration 0120 — the database closes the channels, not just the app
// ---------------------------------------------------------------------------

describe('migration 0120 closes the money->Coins channels', () => {
  it('forbids every insert into payment_collections, descriptively', () => {
    expect(channelMigration).toContain('payment_collections_no_insert');
    expect(channelMigration).toMatch(/as restrictive for insert[\s\S]{0,80}with check \(false\)/);
  });

  it('removes the salesman insert policy rather than leaving it dead', () => {
    expect(channelMigration).toContain('drop policy if exists "payment_collections_salesman_insert"');
    expect(channelMigration).not.toMatch(/create policy "payment_collections_salesman_insert"/);
  });

  it('restricts collection updates to a rejection', () => {
    expect(channelMigration).toContain('payment_collections_reject_only_update');
    expect(channelMigration).toMatch(/status = 'rejected'/);
    // And a trigger refuses a verified status even if a policy were re-added.
    expect(channelMigration).toContain('forbid_collection_verification');
    expect(channelMigration).toMatch(/COLLECTIONS_CLOSED/);
  });

  it('refuses PAYMENT_CREDIT writes for every role, service_role included by intent', () => {
    expect(channelMigration).toContain('wallet_ledger_no_payment_credit_insert');
    expect(channelMigration).toMatch(/transaction_type <> 'PAYMENT_CREDIT'/);
    // RLS is not enough on its own: a SECURITY DEFINER RPC bypasses it, so the
    // invariant is also a trigger.
    expect(channelMigration).toContain('forbid_payment_credit_entries');
    expect(channelMigration).toMatch(/COINS_ARE_PROMOTIONAL/);
  });

  it('keeps every historical row — closures are not deletions', () => {
    const dataStatements = channelMigration
      .replace(/--[^\n]*/g, '')
      .split(';')
      .map((stmt) => stmt.trim())
      .filter(Boolean);
    for (const stmt of dataStatements) {
      expect(stmt).not.toMatch(/^delete from/i);
      expect(stmt).not.toMatch(/^update public\.(payment_collections|retailer_wallet_ledger)/i);
      expect(stmt).not.toMatch(/^truncate/i);
      expect(stmt).not.toMatch(/^drop table/i);
    }
  });

  it('ships a guarded rollback that names what it re-opens', () => {
    const down = read('supabase/rollbacks/0120_wallet_payment_channels.down.sql');
    expect(down).toContain('maharani.allow_model_change');
    expect(down).toMatch(/re-opens platform cash collection/i);
    expect(down).toContain('payment_collections_salesman_insert');
  });
});

describe('collection + shortfall audit trail (gate 12)', () => {
  it('payment_collections rows are audited by the DB trigger (0044)', () => {
    const sql44 = read('supabase/migrations/0044_payment_collections.sql');
    expect(sql44).toContain('trg_audit_payment_collections');
  });

  it('delivery + item changes are audited by the DB trigger (0043)', () => {
    const sql43 = read('supabase/migrations/0043_deliveries_module.sql');
    expect(sql43).toContain('trg_audit_order_deliveries');
    expect(sql43).toContain('trg_audit_order_delivery_items');
  });

  it('the shortfall refund is a first-class ledger entry, reversible on RTO', () => {
    // PR #126: the ledger entry is written by order_shortfall_coins (0094),
    // called inside the atomic completion (0099) — not inserted by the app.
    const sql94 = read('supabase/migrations/0094_delivery_trust_and_loyalty_integrity.sql');
    const sql99 = read('supabase/migrations/0099_atomic_delivery_completion.sql');
    expect(sql94).toContain("'REFUND_CREDIT'");
    expect(sql94).toContain("'delivery-shortfall:' || p_delivery_id::text");
    expect(sql99).toContain('public.order_shortfall_coins(');
    // PR #126 (0100): return-to-warehouse is one transaction and makes no
    // separate reversal call. order_shortfall_coins keeps its reversal branch
    // (0094), but refund_order_coins (0088) refuses an order that carries a
    // delivery shortfall credit, so the old sequence could never finish: it
    // marked the order returned and THEN failed the refund. The atomic function
    // now refuses such a return before any write (DELIVERY_RETURN:RECONCILE)
    // and leaves it to an Admin. Behaviour: tests/fulfilment-atomic-actions-db
    // and tests/pr126-fulfilment-and-locks.pg.mjs.
    const sql100 = read('supabase/migrations/0100_atomic_dispatch_failure_and_return.sql');
    expect(sql94).toContain('if p_reverse then');
    expect(sql94).toContain('set is_reversed = true, reversed_at = now(), reversed_by = v_actor');
    expect(sql100).toContain('DELIVERY_RETURN:RECONCILE');
    expect(deliveryActions).toContain("rpc('return_delivery_to_warehouse_atomic'");
    expect(deliveryActions).not.toContain("from('retailer_wallet_ledger')");
  });
});
