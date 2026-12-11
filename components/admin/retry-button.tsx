'use client';

import { RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';

/**
 * Server-component-safe retry for a failed read: it re-runs the route's
 * server render (`router.refresh()`) without a full page reload, so the
 * guard, the RPC and every state on the page are re-evaluated exactly as
 * they were on the first request.
 *
 * Used by the Accounts & Access failure panels. It changes nothing by
 * itself — a retry of a denied request is still denied, and a retry before
 * migration 0129 is applied still reports "not deployed".
 */
export function RetryButton({ label = 'Try again' }: { label?: string }) {
  const router = useRouter();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => router.refresh()}
      className="gap-1.5"
      aria-label={`${label} — reload this page`}
    >
      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </Button>
  );
}
