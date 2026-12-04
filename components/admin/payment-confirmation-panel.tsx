'use client';

/**
 * "The seller told us they were paid" — recorded, never collected.
 *
 * This panel exists because cash-on-delivery has to be reconciled per order, and
 * because an admin needs somewhere to note that Ajay General confirmed receipt.
 * It is deliberately NOT a payment form in the ordinary sense:
 *   * the money never reaches Maha Bazar, so nothing here is a receipt BY the
 *     platform;
 *   * it cannot credit Coins, top up a wallet, or settle anything;
 *   * once recorded it cannot be edited, so a correction is a new, audited
 *     conversation rather than a silent rewrite.
 *
 * The wording is the control: the button says the SELLER received the money, and
 * the confirmation spells out that Maha Bazar did not.
 */

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';

import { recordSellerPaymentConfirmationAction } from '@/lib/admin/order-payment-confirmation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

const METHODS: { value: string; label: string }[] = [
  { value: 'cash_on_delivery', label: 'Cash on delivery' },
  { value: 'cash', label: 'Cash (in person)' },
  { value: 'upi', label: 'UPI' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'other', label: 'Other' },
];

export function PaymentConfirmationPanel({
  orderId,
  orderTotalRupees,
  alreadyConfirmed,
}: {
  orderId: string;
  orderTotalRupees: number;
  alreadyConfirmed: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [showForm, setShowForm] = useState(false);
  const [method, setMethod] = useState('cash_on_delivery');
  const [amount, setAmount] = useState(orderTotalRupees.toFixed(2));
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  if (alreadyConfirmed) {
    return (
      <p className="text-sm text-ink-600">
        Ajay General has confirmed receiving this order&apos;s payment. The record is permanent — it is evidence of
        what the seller reported, so it can never be edited or deleted.
      </p>
    );
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    const amountNum = Number(amount);
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      setError('Enter the amount the seller received.');
      return;
    }
    startTransition(async () => {
      const result = await recordSellerPaymentConfirmationAction({
        orderId,
        method: method as 'cash_on_delivery' | 'cash' | 'upi' | 'bank_transfer' | 'cheque' | 'other',
        amountRupees: amountNum,
        referenceNote: reference || undefined,
        note,
      });
      if ('error' in result) {
        setError(result.error);
      } else {
        setMessage(result.message);
        setShowForm(false);
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-600">
        The customer pays <strong>Ajay General directly</strong>. Maha Bazar collects nothing and holds no balance, so
        there is no payment to take here — only the seller&apos;s word to record for reconciliation.
      </p>

      {error ? (
        <div className="rounded-xl border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-700">{error}</div>
      ) : null}
      {message ? (
        <div className="rounded-xl border border-mint-200 bg-mint-50 px-3 py-2 text-sm text-mint-700">{message}</div>
      ) : null}

      {showForm ? (
        <form onSubmit={submit} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="pc-method">How the customer paid the seller</Label>
              <Select id="pc-method" value={method} onChange={(e) => setMethod(e.target.value)}>
                {METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="pc-amount">Amount the seller received (₹)</Label>
              <Input
                id="pc-amount"
                type="number"
                min="0.01"
                step="0.01"
                max={orderTotalRupees}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
              <p className="text-[11px] text-ink-400">Cannot exceed the order total of ₹{orderTotalRupees.toFixed(2)}.</p>
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="pc-ref">Seller&apos;s reference (optional)</Label>
            <Input
              id="pc-ref"
              value={reference}
              maxLength={200}
              onChange={(e) => setReference(e.target.value)}
              placeholder="UTR, receipt number, or what the seller said"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="pc-note">How you confirmed it (required)</Label>
            <textarea
              id="pc-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              maxLength={500}
              required
              placeholder="e.g. Ajay General confirmed by phone on 3 Dec that the delivery was paid in cash"
              className="w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900 focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <Button size="sm" type="submit" disabled={isPending || note.trim().length < 3}>
              {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Record that Ajay General received the payment
            </Button>
            <Button size="sm" type="button" variant="outline" disabled={isPending} onClick={() => setShowForm(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <Button size="sm" variant="outline" onClick={() => setShowForm(true)}>
          Record the seller&apos;s payment confirmation
        </Button>
      )}
    </div>
  );
}
