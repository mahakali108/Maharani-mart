import { describe, expect, it } from 'vitest';
import {
  TABLE_REGISTRY,
  canPermanentlyDelete,
  checksum,
  csvCell,
  getTableDefinition,
  redactRow,
  rowsToCsv,
} from '@/lib/database-management/registry';

describe('database management registry', () => {
  it('protects financial, legal, security and compliance records from permanent deletion', () => {
    const protectedTables = [
      'orders',
      'order_items',
      'payment_collections',
      'retailer_wallet_ledger',
      'retailer_credit_accounts',
      'stock_movements',
      'inventory_stock',
      'grns',
      'return_requests',
      'audit_logs',
      'super_admin_audit_logs',
      'profiles',
      'retailers',
      'retailer_documents',
      'platform_settings',
    ];
    for (const table of protectedTables) {
      const def = getTableDefinition(table);
      expect(def, table).toBeTruthy();
      expect(def!.protection, table).toBe('protected');
      expect(canPermanentlyDelete(def!), table).toBe(false);
      expect(def!.protectionReason, table).toBeTruthy();
    }
  });

  it('allows permanent deletion only for explicitly deletable tables', () => {
    for (const def of TABLE_REGISTRY) {
      expect(canPermanentlyDelete(def), def.table).toBe(def.protection === 'deletable');
    }
    expect(getTableDefinition('support_tickets')?.protection).toBe('archive_only');
    expect(canPermanentlyDelete(getTableDefinition('support_tickets')!)).toBe(false);
  });

  it('rejects unknown tables (no free-form table access)', () => {
    expect(getTableDefinition('orders; DROP TABLE orders; --')).toBeNull();
    expect(getTableDefinition('auth.users')).toBeNull();
    expect(getTableDefinition('')).toBeNull();
  });

  it('every table has a category, description and sensitive-column list', () => {
    expect(TABLE_REGISTRY.length).toBeGreaterThanOrEqual(20);
    for (const def of TABLE_REGISTRY) {
      expect(def.category, def.table).toBeTruthy();
      expect(def.description, def.table).toBeTruthy();
      expect(Array.isArray(def.sensitiveColumns), def.table).toBe(true);
    }
  });
});

describe('redaction and export helpers', () => {
  it('redacts sensitive columns and secret-like fields', () => {
    const def = getTableDefinition('profiles')!;
    const row = redactRow(def, {
      id: '1',
      full_name: 'Test',
      phone: '9999999999',
      password_hash: 'hash',
      api_token: 'tok',
      role: 'retailer',
    });
    expect(row.phone).toBe('[REDACTED]');
    expect(row.password_hash).toBe('[REDACTED]');
    expect(row.api_token).toBe('[REDACTED]');
    expect(row.full_name).toBe('Test');
    expect(row.role).toBe('retailer');
  });

  it('escapes CSV cells and builds RFC-4180 output', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell(null)).toBe('');
    expect(csvCell(42)).toBe('42');
    const csv = rowsToCsv([
      { id: '1', name: 'A, B' },
      { id: '2', name: 'C' },
    ]);
    expect(csv).toBe('id,name\n1,"A, B"\n2,C');
  });

  it('produces stable checksums for backup verification', () => {
    expect(checksum('abc')).toBe(checksum('abc'));
    expect(checksum('abc')).not.toBe(checksum('abd'));
    expect(checksum('')).toMatch(/^[0-9a-f]{16}$/);
  });
});
