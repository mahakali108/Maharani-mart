import { Skeleton } from '@/components/ui/skeleton';

/**
 * Streaming fallback for /admin/accounts. The page is force-dynamic and does
 * two server-side reads (invitations + the account overview RPC), so on a
 * cold navigation there is a real wait — this is the honest loading state
 * instead of a blank frame or (worse) a premature empty state.
 */
export default function AccountsLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading accounts and access">
      <p className="text-sm text-ink-500">Loading accounts &amp; access…</p>
      <Skeleton className="h-7 w-56" />
      <Skeleton className="h-4 w-80 max-w-full" />
      <Skeleton className="h-44 rounded-2xl" />
      <Skeleton className="h-52 rounded-2xl" />
      <Skeleton className="h-64 rounded-2xl" />
    </div>
  );
}
