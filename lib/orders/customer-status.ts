/**
 * CUSTOMER-FACING VOCABULARY FOR AN ORDER.
 *
 * The database enum (`order_status`, migration 0001) is the machine truth:
 *   pending · confirmed · processing · packed · dispatched · delivered ·
 *   cancelled · returned
 *
 * The business model asks customers to see a plainer set of words:
 *   Pending · Accepted · Processing · Packed · Out for Delivery · Delivered ·
 *   Cancelled · Return Requested · Returned / Refunded
 *
 * Those two lists are NOT the same length, and this module is where that is
 * handled honestly rather than papered over:
 *
 *   * "Accepted" is the customer-facing name for the `confirmed` state. It is
 *     the point at which the seller has accepted the order. Nothing here may
 *     claim an order is accepted before that transition actually happened.
 *   * "Out for Delivery" is the customer-facing name for `dispatched`.
 *   * "Return Requested" is NOT an order status. A return is a separate record
 *     (`return_requests`, migration 0009) with its own status. An order stays
 *     `delivered` while a per-item return is open — so presenting a return as an
 *     order status would misreport the order. `RETURN_IS_NOT_AN_ORDER_STATUS`
 *     records that, and `describeOrderWithReturn()` is the only thing that
 *     combines the two.
 *   * "Returned / Refunded" maps to `returned`, which is the full
 *     return-to-warehouse state. A refund is not implied by it: a refund is a
 *     separate financial event, so the label pair is used only where the caller
 *     knows which one applies.
 *
 * WHY THIS FILE EXISTS AT ALL: these labels were duplicated across the order
 * list, the order detail page, the timeline and the ledger with slightly
 * different wording. A single map means the same order cannot read "Accepted"
 * on one screen and "Confirmed" on another.
 */

import type { OrderStatus } from '@/lib/orders/state-machine';

/** Plain-language label for each stored order status. */
export const ORDER_STATUS_LABELS: Readonly<Record<OrderStatus, string>> = {
  pending: 'Pending',
  // `confirmed` means the seller accepted the order. Never shown as accepted
  // before this state is reached.
  confirmed: 'Accepted',
  processing: 'Processing',
  packed: 'Packed',
  dispatched: 'Out for Delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  returned: 'Returned',
};

/**
 * A one-line explanation of what each state means for the customer, written so
 * it can accompany the label without promising a timeline nobody has agreed to.
 */
export const ORDER_STATUS_DESCRIPTIONS: Readonly<Record<OrderStatus, string>> = {
  pending: 'Your order request has reached the seller and is waiting to be accepted.',
  confirmed: 'The seller has accepted your order. It has not been packed or dispatched yet.',
  processing: 'The seller is preparing your order.',
  packed: 'Your order is packed and waiting to be dispatched.',
  dispatched: 'Your order has left the seller and is on its way to you.',
  delivered: 'Your order has been delivered.',
  cancelled: 'This order was cancelled. No goods will be delivered for it.',
  returned: 'The goods for this order have been returned.',
};

/**
 * Canonical customer-facing names for a return request, kept separate from the
 * order status they sit on top of.
 */
export const RETURN_STATUS_LABELS: Readonly<Record<string, string>> = {
  requested: 'Return Requested',
  approved: 'Return Approved',
  rejected: 'Return Rejected',
  completed: 'Returned / Refunded',
  cancelled: 'Return Cancelled',
};

/**
 * A return is recorded separately from the order. This constant exists so that
 * code and tests have one place to assert it, instead of someone "improving"
 * the order-status list by adding 'return_requested' to it.
 */
export const RETURN_IS_NOT_AN_ORDER_STATUS =
  'A return request is tracked in return_requests, not in orders.status. The order remains delivered while a per-item return is open.';

export interface OrderStatusDisplay {
  /** Stored enum value. */
  status: OrderStatus;
  /** What the customer reads for the order itself. */
  label: string;
  /** What it means, in plain language. */
  description: string;
}

export function describeOrderStatus(status: OrderStatus): OrderStatusDisplay {
  return {
    status,
    label: ORDER_STATUS_LABELS[status],
    description: ORDER_STATUS_DESCRIPTIONS[status],
  };
}

/**
 * Combine an order with any open return request without misreporting either.
 *
 * The order's own label is always preserved; a return adds a second line rather
 * than replacing it, because "Return Requested" is not a state the order is in.
 */
export function describeOrderWithReturn(
  status: OrderStatus,
  returnStatus: string | null | undefined,
): OrderStatusDisplay & { returnLabel: string | null } {
  const base = describeOrderStatus(status);
  if (!returnStatus) return { ...base, returnLabel: null };
  return {
    ...base,
    returnLabel: RETURN_STATUS_LABELS[returnStatus] ?? 'Return Update',
  };
}

/**
 * Payment wording, kept strictly separate from order status.
 *
 * Payment is made directly to the seller. The platform collects nothing, so
 * there is no "paid" state the application can assert on the customer's behalf:
 * a payment is either recorded as received by an authorised person, or it has
 * not been recorded, and those two must never be presented as the same thing.
 */
export const PAYMENT_STATUS_LABELS = {
  /** Nothing has been recorded as received. This is the truthful default. */
  not_recorded: 'Payment pending — pay the seller directly',
  /** The amount was recorded as received by an authorised administrator. */
  recorded_direct: 'Paid directly to the seller',
  /** A payment was reported but not yet checked against the ledger. */
  recorded_pending_verification: 'Payment confirmation pending',
} as const;

export type PaymentStatusKey = keyof typeof PAYMENT_STATUS_LABELS;

export const PLATFORM_COLLECTS_NO_PAYMENT =
  'Maha Bazar by Maharani does not collect buyer payments. Payment is made directly to the seller who supplies the goods, and that seller is named on the order.';

/**
 * THE DIRECT-PAYMENT DISCLOSURE SHOWN AT CHECKOUT.
 *
 * Requirement: a customer must be told, at the point of ordering, that the
 * payment goes to the seller and not to the platform. This lives in code rather
 * than in managed content on purpose: it is a structural fact of the payment
 * model, so it must be identical everywhere and must not be editable away.
 *
 * It is written to be true for BOTH settlement routes that actually exist:
 *   - cash on delivery, and
 *   - payment on account (cash / UPI / bank transfer / cheque) recorded against
 *     the shop, which appears as Coins.
 * It deliberately does NOT claim "the only payment is on delivery", because the
 * on-account route exists and a customer reading that claim would be misled.
 */
export const DIRECT_PAYMENT_DISCLOSURE = {
  /** One-line statement for the checkout payment panel. */
  headline: 'You pay the seller directly — not Maha Bazar.',
  /**
   * The platform has more than one seller again (migration 0126). Naming a
   * single seller here would be false, and on a basket containing two sellers'
   * goods it would be actively misleading about who is owed what. The seller of
   * record for each line is named on the order, from the order snapshot.
   */
  sellerName: null,
  /** What the customer is actually agreeing to when they place the order. */
  body: [
    'This website does not collect payments. There is no payment gateway, no wallet and no stored value: nothing is charged through this website at any point.',
    'The amount remaining after any Coins are applied is collected on delivery by the seller who supplies those goods, or — if your shop has an account with that seller — paid to the seller by cash, UPI, bank transfer or cheque and recorded against your account.',
    'An order can contain goods from more than one seller. Each part is that seller’s own sale, and the seller named against each line on your order is the one you pay and the one responsible for those goods.',
    'Coins are a balance on your account that this website applies to your order. They are never charged, topped up by card, or cashed out.',
  ],
} as const;
