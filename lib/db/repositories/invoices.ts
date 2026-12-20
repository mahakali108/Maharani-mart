/**
 * Invoice register — READINESS-GATED, PREPARATION-ONLY.
 *
 * WHAT THIS MODULE DOES NOT DO
 *   It does not file GST, does not talk to the GSTN, does not generate an
 *   IRN/e-invoice, and does not claim that a document is a valid tax invoice.
 *   There is no such integration in this repository, so no code here may imply
 *   one. The CA surfaces must label this data "preparation only" — see
 *   docs/neon/SECURITY_REPORT.md § Compliance claims.
 *
 * WHY A GATE AT ALL
 *   The existing application refuses to issue a tax invoice until the seller
 *   identity and tax policy are configured (docs/tax-invoice-readiness,
 *   migrations 0124 + docs/PR155_CA_REPORT_COMPLETENESS.md). That fail-closed
 *   behaviour is preserved here in code AND in the table's CHECK constraints:
 *   an `issued` row cannot exist without a seller legal name and GSTIN, and this
 *   function refuses to attempt issuance while any blocker is present.
 *
 * BLOCKERS ARE REPORTED, NOT HIDDEN
 *   `invoiceReadiness()` returns every unmet condition with a stable code, so the
 *   UI can tell the operator exactly what is missing instead of a generic
 *   "cannot issue". Nothing is defaulted, guessed or auto-filled.
 */
import { BusinessRuleError } from '@/lib/db/errors';
import { clampLimit, decodeCursor, nextCursor } from '@/lib/db/pagination';
import { toNumber } from '@/lib/db/sql';
import type { Queryable } from '@/lib/db/types';
import { invoiceConfiguration } from '@/lib/db/repositories/settings';

/** Order statuses at which an invoice may be prepared. */
const INVOICEABLE_STATUSES = ['dispatched', 'delivered'] as const;

export interface InvoiceBlocker {
  code: string;
  message: string;
}

export interface InvoiceReadiness {
  ready: boolean;
  blockers: InvoiceBlocker[];
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  customerId: string;
  sellerLegalName: string | null;
  sellerGstin: string | null;
  placeOfSupply: string | null;
  subtotal: number;
  gstTotal: number;
  grandTotal: number;
  lines: {
    productId: string;
    description: string;
    hsnCode: string | null;
    quantity: number;
    unitPrice: number;
    gstPercent: number;
    lineTotal: number;
  }[];
}

/**
 * Evaluates every precondition for issuing a tax invoice.
 *
 * `db` may be the plain queryable: this is read-only and takes no lock.
 */
export async function invoiceReadiness(db: Queryable, orderId: string): Promise<InvoiceReadiness> {
  const [order] = await db.query<{
    id: string;
    order_number: string;
    status: string;
    retailer_id: string;
    subtotal: string | number;
    gst_total: string | number;
    grand_total: string | number;
  }>(
    `select id, order_number, status, retailer_id, subtotal, gst_total, grand_total
       from business.orders where id = $1::uuid`,
    [orderId]
  );
  if (!order) throw new BusinessRuleError('order_not_found', 'That order does not exist.', 404);

  const config = await invoiceConfiguration(db);

  const lines = await db.query<{
    product_id: string;
    description: string;
    hsn_code: string | null;
    quantity: number;
    unit_price: string | number;
    gst_percent: string | number;
    line_total: string | number;
  }>(
    `select oi.product_id, p.name as description, p.hsn_code, oi.quantity,
            oi.unit_price, oi.gst_percent, oi.line_total
       from business.order_items oi
       join business.products p on p.id = oi.product_id
      where oi.order_id = $1::uuid
      order by oi.id`,
    [orderId]
  );

  const blockers: InvoiceBlocker[] = [];
  if (!(INVOICEABLE_STATUSES as readonly string[]).includes(order.status)) {
    blockers.push({
      code: 'order_not_invoiceable',
      message: `The order is ${order.status}; an invoice can be prepared once it is dispatched or delivered.`,
    });
  }
  if (!config.sellerLegalName) {
    blockers.push({
      code: 'seller_legal_name_missing',
      message: 'Configure the seller legal name (setting invoice.seller_legal_name) before issuing invoices.',
    });
  }
  if (!config.sellerGstin) {
    blockers.push({
      code: 'seller_gstin_missing',
      message: 'Configure the registered seller GSTIN (setting invoice.seller_gstin) before issuing tax invoices.',
    });
  }
  if (!config.pricingBasis) {
    blockers.push({
      code: 'tax_pricing_basis_missing',
      message:
        'The tax pricing basis (setting tax.pricing_basis) is not configured, so tax cannot be computed on these prices.',
    });
  }
  const missingHsn = lines.filter((line) => !line.hsn_code || !line.hsn_code.trim()).length;
  if (missingHsn > 0) {
    blockers.push({
      code: 'hsn_missing',
      message: `${missingHsn} line(s) have no HSN code. HSN codes are never invented; correct the product record first.`,
    });
  }
  if (lines.length === 0) {
    blockers.push({ code: 'no_lines', message: 'The order has no lines to invoice.' });
  }

  return {
    ready: blockers.length === 0,
    blockers,
    orderId: order.id,
    orderNumber: order.order_number,
    orderStatus: order.status,
    customerId: order.retailer_id,
    sellerLegalName: config.sellerLegalName,
    sellerGstin: config.sellerGstin,
    placeOfSupply: config.placeOfSupply,
    subtotal: toNumber(order.subtotal),
    gstTotal: toNumber(order.gst_total),
    grandTotal: toNumber(order.grand_total),
    lines: lines.map((line) => ({
      productId: line.product_id,
      description: line.description,
      hsnCode: line.hsn_code,
      quantity: line.quantity,
      unitPrice: toNumber(line.unit_price),
      gstPercent: toNumber(line.gst_percent),
      lineTotal: toNumber(line.line_total),
    })),
  };
}

/**
 * Issues an invoice for a ready order. MUST run inside a transaction.
 *
 * `invoiceNumber` is supplied by the caller from the business's own numbering —
 * this function never invents one, and the register's unique index rejects a
 * duplicate.
 */
export async function issueInvoice(
  db: Queryable,
  input: { orderId: string; invoiceNumber: string; actorId: string; notes?: string | null }
): Promise<{ invoiceId: string; invoiceNumber: string }> {
  const invoiceNumber = input.invoiceNumber.trim();
  if (!invoiceNumber) {
    throw new BusinessRuleError('invoice_number_required', 'An invoice number is required.');
  }

  const readiness = await invoiceReadiness(db, input.orderId);
  if (!readiness.ready) {
    throw new BusinessRuleError(
      'invoice_not_ready',
      `This order cannot be invoiced yet: ${readiness.blockers.map((b) => b.code).join(', ')}.`,
      409
    );
  }

  const [existing] = await db.query<{ id: string }>(
    `select id from business.invoices where order_id = $1::uuid`,
    [input.orderId]
  );
  if (existing) {
    throw new BusinessRuleError('invoice_already_exists', 'This order already has an invoice record.', 409);
  }

  const [buyer] = await db.query<{ shop_name: string; gstin: string | null }>(
    `select shop_name, gstin from business.retailers where id = $1::uuid`,
    [readiness.customerId]
  );

  const [invoice] = await db.query<{ id: string; invoice_number: string }>(
    `insert into business.invoices
       (invoice_number, order_id, status, issued_at, seller_legal_name, seller_gstin,
        buyer_shop_name, buyer_gstin, place_of_supply, subtotal, discount_total,
        gst_total, grand_total, notes, created_by)
     values ($1, $2::uuid, 'issued', now(), $3, $4, $5, $6, $7, $8, 0, $9, $10, $11, $12::uuid)
     returning id, invoice_number`,
    [
      invoiceNumber,
      input.orderId,
      readiness.sellerLegalName,
      readiness.sellerGstin,
      buyer?.shop_name ?? null,
      buyer?.gstin ?? null,
      readiness.placeOfSupply,
      readiness.subtotal,
      readiness.gstTotal,
      readiness.grandTotal,
      input.notes ?? null,
      input.actorId,
    ]
  );

  for (const line of readiness.lines) {
    await db.query(
      `insert into business.invoice_lines
         (invoice_id, product_id, description, hsn_code, quantity, unit_price, gst_percent, line_total)
       values ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8)`,
      [
        invoice!.id,
        line.productId,
        line.description,
        line.hsnCode,
        line.quantity,
        line.unitPrice,
        line.gstPercent,
        line.lineTotal,
      ]
    );
  }

  await db.query(
    `insert into business.audit_logs (table_name, record_id, action, changed_by, new_data)
     values ('invoices', $1::uuid, 'insert', $2::uuid, $3::jsonb)`,
    [
      invoice!.id,
      input.actorId,
      JSON.stringify({ invoice_number: invoiceNumber, order_id: input.orderId, status: 'issued' }),
    ]
  );

  return { invoiceId: invoice!.id, invoiceNumber: invoice!.invoice_number };
}

export interface InvoiceRegisterRow {
  id: string;
  invoiceNumber: string | null;
  issuedAt: string | null;
  status: string;
  orderId: string;
  orderNumber: string;
  customerId: string;
  shopName: string;
  subtotal: number;
  gstTotal: number;
  grandTotal: number;
}

/**
 * The Chartered Accountant's register: issued/draft invoices in a date window.
 * Read-only by construction — this module exposes no mutation the CA role can
 * reach (see lib/auth/business-access.ts).
 */
export async function invoiceRegister(
  db: Queryable,
  options: { from?: string | null; to?: string | null; limit?: number; cursor?: string | null } = {}
): Promise<{ rows: InvoiceRegisterRow[]; nextCursor: string | null }> {
  const limit = clampLimit(options.limit, 50);
  const cursor = decodeCursor(options.cursor);
  const rows = await db.query<{
    id: string;
    invoice_number: string | null;
    issued_at: Date | string | null;
    status: string;
    order_id: string;
    order_number: string;
    retailer_id: string;
    shop_name: string;
    subtotal: string | number;
    gst_total: string | number;
    grand_total: string | number;
    created_at: Date | string;
  }>(
    `select i.id, i.invoice_number, i.issued_at, i.status, i.order_id, o.order_number,
            o.retailer_id, r.shop_name, i.subtotal, i.gst_total, i.grand_total, i.created_at
       from business.invoices i
       join business.orders o on o.id = i.order_id
       join business.retailers r on r.id = o.retailer_id
      where ($1::timestamptz is null or i.created_at >= $1::timestamptz)
        and ($2::timestamptz is null or i.created_at < $2::timestamptz)
        and ($3::timestamptz is null or (i.created_at, i.id) < ($3::timestamptz, $4::uuid))
      order by i.created_at desc, i.id desc
      limit $5`,
    [options.from ?? null, options.to ?? null, cursor?.at ?? null, cursor?.id ?? null, limit]
  );

  return {
    rows: rows.map((row) => ({
      id: row.id,
      invoiceNumber: row.invoice_number,
      issuedAt: row.issued_at ? new Date(row.issued_at).toISOString() : null,
      status: row.status,
      orderId: row.order_id,
      orderNumber: row.order_number,
      customerId: row.retailer_id,
      shopName: row.shop_name,
      subtotal: toNumber(row.subtotal),
      gstTotal: toNumber(row.gst_total),
      grandTotal: toNumber(row.grand_total),
    })),
    nextCursor: nextCursor(rows, (row) => row.created_at),
  };
}

/** A customer's own invoice, or null when it is not theirs. */
export async function getInvoiceForCustomer(
  db: Queryable,
  options: { invoiceId: string; customerId: string }
) {
  const [row] = await db.query<{
    id: string;
    invoice_number: string | null;
    status: string;
    issued_at: Date | string | null;
    order_id: string;
    subtotal: string | number;
    gst_total: string | number;
    grand_total: string | number;
  }>(
    `select i.id, i.invoice_number, i.status, i.issued_at, i.order_id,
            i.subtotal, i.gst_total, i.grand_total
       from business.invoices i
       join business.orders o on o.id = i.order_id
      where i.id = $1::uuid and o.retailer_id = $2::uuid`,
    [options.invoiceId, options.customerId]
  );
  if (!row) return null;

  const lines = await db.query<{
    description: string;
    hsn_code: string | null;
    quantity: number;
    unit_price: string | number;
    gst_percent: string | number;
    line_total: string | number;
  }>(
    `select description, hsn_code, quantity, unit_price, gst_percent, line_total
       from business.invoice_lines where invoice_id = $1::uuid order by id`,
    [options.invoiceId]
  );

  return {
    id: row.id,
    invoiceNumber: row.invoice_number,
    status: row.status,
    issuedAt: row.issued_at ? new Date(row.issued_at).toISOString() : null,
    orderId: row.order_id,
    subtotal: toNumber(row.subtotal),
    gstTotal: toNumber(row.gst_total),
    grandTotal: toNumber(row.grand_total),
    lines: lines.map((line) => ({
      description: line.description,
      hsnCode: line.hsn_code,
      quantity: line.quantity,
      unitPrice: toNumber(line.unit_price),
      gstPercent: toNumber(line.gst_percent),
      lineTotal: toNumber(line.line_total),
    })),
  };
}
