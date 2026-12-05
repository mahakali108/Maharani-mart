import { Database, ShieldCheck } from 'lucide-react';
import { requirePagePermission } from '@/lib/admin/guard';
import { Card } from '@/components/ui/card';
import { DatabaseManager } from '@/components/database-management/manager';
import { TABLE_REGISTRY } from '@/lib/database-management/registry';
import {
  browseRecordsAction,
  getTableOverviewAction,
} from '@/lib/database-management/actions';

export const dynamic = 'force-dynamic';

interface SearchParams {
  table?: string;
  page?: string;
  search?: string;
  status?: string;
  from?: string;
  to?: string;
}

/**
 * Super Admin — Database Management & Deletion Control
 * (/admin/database-management).
 *
 * Authorization: requirePagePermission('database.manage') — super_admin
 * only. Every action re-verifies Super Admin server-side; tables/columns
 * come from the allowlisted registry; protected financial/legal/security
 * records cannot be permanently deleted; destructive actions require a
 * preview, backup (bulk), typed confirmation and a strict audit entry.
 * No unrestricted SQL is exposed to the browser.
 */
export default async function DatabaseManagementPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requirePagePermission('database.manage');
  const searchParams = await searchParamsPromise;

  const table = TABLE_REGISTRY.some((t) => t.table === searchParams.table)
    ? (searchParams.table as string)
    : TABLE_REGISTRY[0]!.table;
  const page = Math.max(1, Number(searchParams.page ?? '1') || 1);

  const [overview, browse] = await Promise.all([
    getTableOverviewAction(table),
    browseRecordsAction(table, {
      page,
      search: searchParams.search,
      status: searchParams.status,
      from: searchParams.from,
      to: searchParams.to,
    }),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink-950">
            <Database className="h-5 w-5 text-white" />
          </span>
          <h1 className="text-xl font-semibold text-ink-950 sm:text-2xl">Database Management</h1>
        </div>
        <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-500">
          <ShieldCheck className="h-3.5 w-3.5 text-mint-600" />
          Super Admin only · Server-authorized · Protected financial, legal and security records cannot be permanently deleted
        </p>
      </div>

      <Card className="border-ink-100 bg-ink-50 text-xs text-ink-600">
        <strong>How deletion safety works:</strong> every permanent deletion shows an exact preview (record count,
        related records, storage files), requires a backup export for bulk operations, a typed confirmation (the exact
        table name), and writes an immutable audit event <em>before</em> deleting — if the audit write fails, nothing is
        deleted. Protected tables (orders, payments, ledgers, audit logs, compliance, profiles, retailers) refuse
        permanent deletion entirely; use archive/correction workflows.
      </Card>

      <DatabaseManager
        tables={TABLE_REGISTRY.map((t) => ({
          table: t.table,
          label: t.label,
          category: t.category,
          protection: t.protection,
        }))}
        overview={overview}
        browse={browse}
        filters={{
          table,
          search: searchParams.search ?? '',
          status: searchParams.status ?? '',
          from: searchParams.from ?? '',
          to: searchParams.to ?? '',
        }}
      />
    </div>
  );
}
