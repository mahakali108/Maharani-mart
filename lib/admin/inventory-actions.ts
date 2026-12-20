'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { requirePermission } from '@/lib/admin/guard';
import { requireBusinessIdentity } from '@/lib/auth/business-identity';
import { publicActionMessage } from '@/lib/business/action-errors';
import { usesNeonBusinessData } from '@/lib/business/backend';
import { adjustStockForActor } from '@/lib/business/inventory-operations';
import { db, withTransaction } from '@/lib/db/client';
import { requireWarehouseId as requireNeonWarehouseId } from '@/lib/db/repositories/warehouses';
import { notifyLowStockIfNeeded } from '@/lib/inventory/alerts';
import { requireWarehouseId } from '@/lib/warehouse/resolver';

export type StockAdjustmentFormState = { error?: string } | null;

const adjustmentSchema = z.object({
  productId: z.string().uuid('Select a product.'),
  quantity: z.coerce
    .number()
    .int('Enter a whole number.')
    .refine((v) => v !== 0, 'Quantity cannot be zero.'),
  reason: z.string().min(3, 'Enter a reason for this adjustment.'),
});

function rpcErrorMessage(error: { message?: string } | null): string {
  const raw = error?.message ?? 'The operation failed.';
  // Surface the human-readable part of Postgres RAISE messages.
  const match = raw.match(/INSUFFICIENT_STOCK:\s*(.+)$/);
  if (match?.[1]) return match[1].trim();
  return raw;
}

/**
 * The Neon implementation of the same adjustment.
 *
 * `requireBusinessIdentity()` re-verifies the Supabase session and then reads the
 * role/status from `identity.accounts`; `adjustStockForActor()` authorizes
 * `inventory.write`, applies the hourly limiter and writes the balance, ledger and
 * audit rows together. Nothing from the form is trusted beyond the parsed values.
 */
async function adjustStockThroughNeon(input: {
  productId: string;
  quantity: number;
  reason: string;
  submittedWarehouseId: FormDataEntryValue | null;
}): Promise<StockAdjustmentFormState> {
  try {
    const identity = await requireBusinessIdentity();
    const warehouse = await requireNeonWarehouseId(
      db,
      typeof input.submittedWarehouseId === 'string' ? input.submittedWarehouseId : null
    );
    if (!warehouse.ok) return { error: warehouse.error };

    await adjustStockForActor({
      db,
      transaction: withTransaction,
      actor: identity,
      request: {
        productId: input.productId,
        warehouseId: warehouse.warehouseId,
        delta: input.quantity,
        // Mirrors adjust_product_stock(), which records 'manual_correction'.
        movementType: 'manual_correction',
        referenceType: 'manual',
        reason: input.reason.trim(),
      },
    });

    await notifyLowStockIfNeeded([input.productId]);
    revalidatePath('/admin/inventory');
    return null;
  } catch (error) {
    return { error: publicActionMessage(error, { context: 'inventory.adjust' }) };
  }
}

/**
 * Records a stock adjustment through the adjust_product_stock RPC —
 * inventory is NEVER edited directly; every change flows through the
 * stock_movements ledger (apply_stock_movement trigger). Positive
 * quantity increases stock, negative decreases it. The RPC enforces
 * server-side that stock can never go negative.
 */
export async function createStockAdjustmentAction(
  _prevState: StockAdjustmentFormState,
  formData: FormData
): Promise<StockAdjustmentFormState> {
  const user = await requirePermission('inventory.adjust');
  void user;

  const parsed = adjustmentSchema.safeParse({
    productId: formData.get('productId'),
    quantity: formData.get('quantity'),
    reason: formData.get('reason'),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }
  const d = parsed.data;

  // CUTOVER POINT (docs/neon/FINAL_REPORT.md § Ported paths). While
  // BUSINESS_DATA_BACKEND is unset or 'supabase', the behaviour below is exactly
  // what it was. Setting it to 'neon' routes this one write through Neon:
  // identity + role are read from Neon (keyed by the verified Supabase user),
  // the warehouse is resolved from Neon, the rate limit is applied and the
  // balance/ledger/audit rows are written in one transaction.
  if (usesNeonBusinessData()) {
    return adjustStockThroughNeon({
      productId: d.productId,
      quantity: d.quantity,
      reason: d.reason,
      submittedWarehouseId: formData.get('warehouseId'),
    });
  }

  const supabase = (await createClient());
  // ONE active warehouse: the server resolves it. A stale/forged id posted by a
  // form is validated against the resolved warehouse and never trusted.
  const warehouse = await requireWarehouseId(supabase, String(formData.get('warehouseId') ?? ''));
  if (!warehouse.ok) return { error: warehouse.error };

  const { error } = await supabase.rpc('adjust_product_stock' as never, {
    p_product_id: d.productId,
    p_warehouse_id: warehouse.warehouseId,
    p_quantity: d.quantity,
    p_reason: d.reason,
  } as never);

  if (error) return { error: rpcErrorMessage(error) };

  await notifyLowStockIfNeeded([d.productId]);
  revalidatePath('/admin/inventory');
  return null;
}

const thresholdsSchema = z.object({
  minStock: z.coerce.number().int().min(0).max(1_000_000),
  reorderLevel: z.coerce.number().int().min(0).max(1_000_000),
  maxStock: z.coerce.number().int().min(0).max(1_000_000),
});

/** Per-product stock thresholds driving LOW STOCK / OUT OF STOCK status. */
export async function updateProductThresholdsAction(
  productId: string,
  _prevState: StockAdjustmentFormState,
  formData: FormData
): Promise<StockAdjustmentFormState> {
  await requirePermission('inventory.manage');

  const parsed = thresholdsSchema.safeParse({
    minStock: formData.get('minStock') ?? 0,
    reorderLevel: formData.get('reorderLevel') ?? 0,
    maxStock: formData.get('maxStock') ?? 0,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }
  if (!z.string().uuid().safeParse(productId).success) {
    return { error: 'Invalid product.' };
  }

  const supabase = (await createClient());
  const { error } = await supabase
    .from('products')
    .update({
      min_stock: parsed.data.minStock,
      reorder_level: parsed.data.reorderLevel,
      max_stock: parsed.data.maxStock,
    } as unknown as never)
    .eq('id', productId);

  if (error) return { error: error.message };

  revalidatePath('/admin/inventory/products');
  revalidatePath('/admin/inventory/low-stock');
  revalidatePath(`/admin/products/${productId}`);
  return null;
}

const settingsSchema = z
  .object({
    expiryCriticalDays: z.coerce.number().int().min(0).max(365),
    expiryWarningDays: z.coerce.number().int().min(0).max(730),
    cooldownHours: z.coerce.number().int().min(0).max(24 * 30),
  })
  .refine((v) => v.expiryCriticalDays <= v.expiryWarningDays, {
    message: 'The critical window must be shorter than (or equal to) the warning window.',
  });

/** Global inventory settings singleton (expiry windows, alert cooldown). */
export async function updateInventorySettingsAction(
  _prevState: StockAdjustmentFormState,
  formData: FormData
): Promise<StockAdjustmentFormState> {
  const user = await requirePermission('inventory.manage');
  // RLS already limits settings writes to admin/super_admin — mirror that
  // here so staff get a clear message instead of a silent no-op.
  if (user.role !== 'admin' && user.role !== 'super_admin') {
    return { error: 'Only administrators can change inventory settings.' };
  }

  const parsed = settingsSchema.safeParse({
    expiryCriticalDays: formData.get('expiryCriticalDays'),
    expiryWarningDays: formData.get('expiryWarningDays'),
    cooldownHours: formData.get('cooldownHours'),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }

  const supabase = (await createClient());
  const { error } = await supabase
    .from('inventory_settings')
    .update({
      expiry_critical_days: parsed.data.expiryCriticalDays,
      expiry_warning_days: parsed.data.expiryWarningDays,
      low_stock_alert_cooldown_hours: parsed.data.cooldownHours,
    } as unknown as never)
    .eq('id', true);

  if (error) return { error: error.message };

  revalidatePath('/admin/inventory/expiry');
  revalidatePath('/admin/inventory');
  return null;
}

const batchLossSchema = z.object({
  batchId: z.string().uuid('Select a batch.'),
  quantity: z.coerce.number().int('Enter a whole number.').positive('Quantity must be positive.'),
  reason: z.string().min(3, 'Enter a reason for this write-off.'),
});

/**
 * Writes damaged or expired units off a batch via the record_batch_loss
 * RPC. Reserved stock can never be written off (the RPC enforces this).
 */
export async function recordBatchLossAction(
  lossType: 'damage' | 'expiry',
  _prevState: StockAdjustmentFormState,
  formData: FormData
): Promise<StockAdjustmentFormState> {
  await requirePermission('inventory.manage');

  const parsed = batchLossSchema.safeParse({
    batchId: formData.get('batchId'),
    quantity: formData.get('quantity'),
    reason: formData.get('reason'),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }
  const d = parsed.data;

  const supabase = (await createClient());
  const { error } = await supabase.rpc('record_batch_loss' as never, {
    p_batch_id: d.batchId,
    p_quantity: d.quantity,
    p_loss_type: lossType,
    p_reason: d.reason,
  } as never);

  if (error) return { error: rpcErrorMessage(error) };

  revalidatePath('/admin/inventory/batches');
  revalidatePath('/admin/inventory/expiry');
  revalidatePath('/admin/inventory');
  return null;
}
