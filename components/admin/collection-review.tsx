'use client';

/**
 * Rejection control for a legacy pending collection.
 *
 * The VERIFY button is gone. Verification used to write a PAYMENT_CREDIT, which
 * restored spendable Coins — i.e. the platform took a customer's money and paid
 * for their next discount, which the single-seller model forbids. Migration 0120
 * refuses the write outright; this component simply stops offering it.
 *
 * Rejection stays because a pending row that already exists must be clearable
 * with a reason on the record, and a rejection credits nothing.
 */

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { XCircle } from 'lucide-react';

import { rejectCollectionAction } from '@/lib/admin/collections-actions';
import { Button } from '@/components/ui/button';

export function CollectionReviewButtons({ collectionId }: { collectionId: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [showReject, setShowReject] = useState(false);
  const [reason, setReason] = useState('');

  function reject() {
    setError(null);
    startTransition(async () => {
      const result = await rejectCollectionAction(collectionId, reason);
      if ('error' in result) setError(result.error);
      else {
        setShowReject(false);
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-2">
      {error ? <p className="text-xs text-primary-700">{error}</p> : null}
      <div className="space-y-1">
        <p className="text-[11px] text-ink-400">
          This row can only be rejected. Verifying it would credit coins, which the platform no longer does.
        </p>
        <Button size="sm" variant="outline" disabled={isPending} onClick={() => setShowReject((v) => !v)}>
          <XCircle className="h-4 w-4" />
          Reject
        </Button>
      </div>
      {showReject ? (
        <div className="space-y-2 rounded-xl border border-primary-200 bg-primary-50/50 p-2">
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            maxLength={500}
            placeholder="Reason (3–500 characters) — e.g. recorded under the old collection model; no money was ever received by Maha Bazar"
            className="w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900 focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
          <Button size="sm" variant="secondary" disabled={isPending || reason.trim().length < 3} onClick={reject}>
            {isPending ? 'Rejecting…' : 'Confirm rejection'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
