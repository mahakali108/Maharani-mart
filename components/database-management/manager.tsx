'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Archive, Download, Eye, Loader2, RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import {
  archiveRecordAction,
  deleteUnusedFilesAction,
  executeCriteriaDeletionAction,
  executeDeletionAction,
  exportRecordsAction,
  getRecordDetailAction,
  issueStorageDeleteToken,
  listUnusedStorageFilesAction,
  prepareBulkDeletionAction,
  prepareCriteriaDeletionAction,
  prepareDeletionAction,
  restoreRecordAction,
  runTemporaryDataDryRunAction,
  type BrowseResult,
  type CriteriaPreview,
  type DeletionPreview,
  type ExportResult,
  type RecordDetail,
  type TableOverview,
  type UnusedFile,
} from '@/lib/database-management/actions';
import { cn } from '@/lib/utils/cn';
import { formatIndiaDateTime } from '@/lib/datetime/india';

interface TableOption {
  table: string;
  label: string;
  category: string;
  protection: 'protected' | 'archive_only' | 'deletable';
}

interface Filters {
  table: string;
  search: string;
  status: string;
  from: string;
  to: string;
}

function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function protectionBadge(protection: TableOption['protection']) {
  if (protection === 'protected') return 'bg-error-50 text-error-700 border-error-100';
  if (protection === 'archive_only') return 'bg-amber-50 text-amber-700 border-amber-200';
  return 'bg-mint-50 text-mint-700 border-mint-200';
}

export function DatabaseManager({
  tables,
  overview,
  browse,
  filters,
}: {
  tables: TableOption[];
  overview: TableOverview;
  browse: BrowseResult;
  filters: Filters;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [detail, setDetail] = useState<RecordDetail | null>(null);
  const [preview, setPreview] = useState<DeletionPreview | null>(null);
  const [criteriaPreview, setCriteriaPreview] = useState<CriteriaPreview | null>(null);
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const [backup, setBackup] = useState<ExportResult | null>(null);
  const [unusedFiles, setUnusedFiles] = useState<UnusedFile[] | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set());
  const [storageToken, setStorageToken] = useState<string | null>(null);
  const [storageTyped, setStorageTyped] = useState('');
  const [dryRun, setDryRun] = useState<string | null>(null);
  const [criteria, setCriteria] = useState({ status: '', from: '', to: '' });

  const columns = useMemo(() => {
    const cols = new Set<string>();
    for (const row of browse.rows) for (const key of Object.keys(row)) cols.add(key);
    return [...cols].slice(0, 8);
  }, [browse.rows]);

  function run(fn: () => Promise<void>) {
    setMessage(null);
    startTransition(async () => {
      try {
        await fn();
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'Action failed.');
      }
    });
  }

  function navigate(params: Partial<Filters> & { page?: number }) {
    const next = new URLSearchParams();
    next.set('table', params.table ?? filters.table);
    const page = params.page ?? 1;
    if (page > 1) next.set('page', String(page));
    const search = params.search ?? filters.search;
    const status = params.status ?? filters.status;
    const from = params.from ?? filters.from;
    const to = params.to ?? filters.to;
    if (search) next.set('search', search);
    if (status) next.set('status', status);
    if (from) next.set('from', from);
    if (to) next.set('to', to);
    router.push(`/admin/database-management?${next.toString()}`);
  }

  function toggleRow(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (selected.size === browse.rows.length) setSelected(new Set());
    else setSelected(new Set(browse.rows.map((r) => String(r.id))));
  }

  const selectedIds = [...selected];

  return (
    <div className="space-y-6">
      {message ? (
        <p className="rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900">{message}</p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <Card className="h-fit">
          <CardHeader>
            <CardTitle>Tables</CardTitle>
          </CardHeader>
          <div className="max-h-[60vh] space-y-1 overflow-y-auto">
            {tables.map((t) => (
              <button
                key={t.table}
                type="button"
                onClick={() => navigate({ table: t.table })}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-ink-50',
                  t.table === filters.table && 'bg-ink-950 text-white hover:bg-ink-950',
                )}
              >
                <span>
                  <span className="block font-medium">{t.label}</span>
                  <span className={cn('block text-xs', t.table === filters.table ? 'text-ink-300' : 'text-ink-500')}>
                    {t.table} · {t.category}
                  </span>
                </span>
                <span
                  className={cn(
                    'shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium',
                    protectionBadge(t.protection),
                  )}
                >
                  {t.protection === 'protected' ? 'Protected' : t.protection === 'archive_only' ? 'Archive only' : 'Deletable'}
                </span>
              </button>
            ))}
          </div>
        </Card>

        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>
                {overview.label} <span className="text-sm font-normal text-ink-500">({overview.table})</span>
              </CardTitle>
            </CardHeader>
            <p className="text-sm text-ink-600">{overview.description}</p>
            <dl className="mt-3 grid gap-2 text-sm text-ink-700 sm:grid-cols-3">
              <div>
                <dt className="text-xs uppercase tracking-wide text-ink-500">Row count (exact)</dt>
                <dd className="font-medium">{overview.rowCount === null ? 'Not Available' : overview.rowCount.toLocaleString('en-IN')}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-ink-500">Last updated</dt>
                <dd className="font-medium">
                  {overview.lastUpdated ? formatIndiaDateTime(overview.lastUpdated) : 'Not Available'}
                </dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-ink-500">Deletion</dt>
                <dd className="font-medium">
                  {overview.canDelete ? 'Allowed with safeguards' : overview.protection === 'protected' ? 'Permanently disabled (protected)' : 'Archive only'}
                </dd>
              </div>
            </dl>
            {overview.protectionReason ? (
              <p className="mt-2 rounded-lg border border-error-100 bg-error-50 px-3 py-2 text-xs text-error-700">
                {overview.protectionReason}
              </p>
            ) : null}
            <p className="mt-2 text-xs text-ink-500">
              Approximate table sizes: see /admin/system-usage (largest tables). Columns: {overview.columns.join(', ') || 'Not Available'}.
            </p>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Search & Browse</CardTitle>
            </CardHeader>
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                navigate({
                  search: String(form.get('search') ?? ''),
                  status: String(form.get('status') ?? ''),
                  from: String(form.get('from') ?? ''),
                  to: String(form.get('to') ?? ''),
                });
              }}
            >
              <label className="text-xs text-ink-600">
                Search
                <input name="search" defaultValue={filters.search} className="mt-1 block w-56 rounded-lg border border-ink-200 px-3 py-2 text-sm" placeholder="Name, code, title…" />
              </label>
              <label className="text-xs text-ink-600">
                Status
                <input name="status" defaultValue={filters.status} className="mt-1 block w-40 rounded-lg border border-ink-200 px-3 py-2 text-sm" placeholder="e.g. active" />
              </label>
              <label className="text-xs text-ink-600">
                From
                <input name="from" type="date" defaultValue={filters.from} className="mt-1 block rounded-lg border border-ink-200 px-3 py-2 text-sm" />
              </label>
              <label className="text-xs text-ink-600">
                To
                <input name="to" type="date" defaultValue={filters.to} className="mt-1 block rounded-lg border border-ink-200 px-3 py-2 text-sm" />
              </label>
              <Button type="submit" size="sm">Apply</Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  run(async () => {
                    const result = await exportRecordsAction(filters.table, {
                      page: 1,
                      search: filters.search || undefined,
                      status: filters.status || undefined,
                      from: filters.from || undefined,
                      to: filters.to || undefined,
                    });
                    downloadText(result.filename, result.csv);
                    setBackup(result);
                    setMessage(`Exported ${result.rowCount} record(s). Backup checksum: ${result.hash} (required for bulk deletion).`);
                  })
                }
              >
                <Download className="h-4 w-4" /> Export (CSV)
              </Button>
            </form>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b border-ink-100 text-left text-xs uppercase tracking-wide text-ink-500">
                    <th className="py-2 pr-3">
                      <input type="checkbox" checked={browse.rows.length > 0 && selected.size === browse.rows.length} onChange={toggleAll} aria-label="Select all on page" />
                    </th>
                    {columns.map((c) => (
                      <th key={c} className="py-2 pr-3 font-medium">{c}</th>
                    ))}
                    <th className="py-2 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {browse.rows.map((row) => {
                    const id = String(row.id);
                    return (
                      <tr key={id}>
                        <td className="py-2 pr-3">
                          <input type="checkbox" checked={selected.has(id)} onChange={() => toggleRow(id)} aria-label={`Select ${id}`} />
                        </td>
                        {columns.map((c) => (
                          <td key={c} className="max-w-[220px] truncate py-2 pr-3 text-ink-700">
                            {row[c] === null || row[c] === undefined ? '—' : typeof row[c] === 'object' ? JSON.stringify(row[c]) : String(row[c])}
                          </td>
                        ))}
                        <td className="py-2">
                          <div className="flex flex-wrap gap-1">
                            <Button size="sm" variant="ghost" onClick={() => run(async () => setDetail(await getRecordDetailAction(filters.table, id)))}>
                              <Eye className="h-3.5 w-3.5" /> View
                            </Button>
                            {overview.canArchive ? (
                              <Button size="sm" variant="ghost" onClick={() => run(async () => { await archiveRecordAction(filters.table, id); setMessage('Record archived.'); router.refresh(); })}>
                                <Archive className="h-3.5 w-3.5" /> Archive
                              </Button>
                            ) : null}
                            {overview.canArchive ? (
                              <Button size="sm" variant="ghost" onClick={() => run(async () => { await restoreRecordAction(filters.table, id); setMessage('Record restored.'); router.refresh(); })}>
                                <RotateCcw className="h-3.5 w-3.5" /> Restore
                              </Button>
                            ) : null}
                            {overview.canDelete ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-error-700"
                                onClick={() =>
                                  run(async () => {
                                    setPreview(await prepareDeletionAction(filters.table, [id]));
                                    setTyped('');
                                  })
                                }
                              >
                                <Trash2 className="h-3.5 w-3.5" /> Delete
                              </Button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {browse.rows.length === 0 ? <p className="py-6 text-sm text-ink-500">No records match these filters.</p> : null}
            </div>

            <div className="mt-3 flex items-center justify-between text-sm text-ink-600">
              <span>
                Page {browse.page} of {browse.totalPages} · {browse.total.toLocaleString('en-IN')} record(s)
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={browse.page <= 1} onClick={() => navigate({ page: browse.page - 1 })}>
                  Previous
                </Button>
                <Button size="sm" variant="outline" disabled={browse.page >= browse.totalPages} onClick={() => navigate({ page: browse.page + 1 })}>
                  Next
                </Button>
              </div>
            </div>

            {selectedIds.length > 0 ? (
              <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-ink-100 bg-ink-50 px-3 py-2">
                <span className="text-sm text-ink-900">{selectedIds.length} selected</span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    run(async () => {
                      const result = await exportRecordsAction(filters.table, { page: 1, ids: selectedIds });
                      downloadText(result.filename, result.csv);
                      setBackup(result);
                      setMessage(`Backup downloaded to this device: ${result.rowCount} record(s), checksum ${result.hash}. The server does not store backup files — keep the downloaded CSV safe.`);
                    })
                  }
                >
                  <Download className="h-4 w-4" /> Export selected (backup)
                </Button>
                {overview.canDelete ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-error-700"
                    onClick={() =>
                      run(async () => {
                        if (selectedIds.length > 10) {
                          if (!backup) throw new Error('Export a backup first (button above), then prepare bulk deletion.');
                          setPreview(await prepareBulkDeletionAction(filters.table, selectedIds, backup.hash));
                        } else {
                          setPreview(await prepareDeletionAction(filters.table, selectedIds));
                        }
                        setTyped('');
                      })
                    }
                  >
                    <Trash2 className="h-4 w-4" /> Delete selected
                  </Button>
                ) : null}
              </div>
            ) : null}
          </Card>

          {overview.canDelete ? (
            <Card>
              <CardHeader>
                <CardTitle>Delete by Date Range / Status</CardTitle>
              </CardHeader>
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-xs text-ink-600">
                  Status
                  <input value={criteria.status} onChange={(e) => setCriteria({ ...criteria, status: e.target.value })} className="mt-1 block w-40 rounded-lg border border-ink-200 px-3 py-2 text-sm" placeholder="e.g. archived" />
                </label>
                <label className="text-xs text-ink-600">
                  From
                  <input type="date" value={criteria.from} onChange={(e) => setCriteria({ ...criteria, from: e.target.value })} className="mt-1 block rounded-lg border border-ink-200 px-3 py-2 text-sm" />
                </label>
                <label className="text-xs text-ink-600">
                  To
                  <input type="date" value={criteria.to} onChange={(e) => setCriteria({ ...criteria, to: e.target.value })} className="mt-1 block rounded-lg border border-ink-200 px-3 py-2 text-sm" />
                </label>
                <Button
                  size="sm"
                  variant="outline"
                  className="text-error-700"
                  onClick={() =>
                    run(async () => {
                      setCriteriaPreview(await prepareCriteriaDeletionAction(filters.table, criteria));
                      setTyped('');
                    })
                  }
                >
                  Preview criteria deletion
                </Button>
              </div>
              <p className="mt-2 text-xs text-ink-500">
                Bounded to 500 records per operation. Expired temporary data is handled by the scheduled retention job —
                run a dry-run below instead of manual mass deletion.
              </p>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>Expired Temporary Data</CardTitle>
            </CardHeader>
            <p className="text-sm text-ink-600">
              Runs a dry-run audit of retention-eligible rows (temporary 90-day and business 120-day rules). It deletes
              nothing; actual cleanup runs on the production scheduler only.
            </p>
            <Button
              size="sm"
              variant="outline"
              className="mt-3"
              onClick={() =>
                run(async () => {
                  const result = await runTemporaryDataDryRunAction();
                  if (!result.ok) throw new Error(result.error);
                  const eligible = result.report.totals.temporary + result.report.totals['120_day'];
                  setDryRun(`Dry run ${result.report.run_id}: ${eligible} row(s) eligible. Nothing was deleted.`);
                })
              }
            >
              Run retention dry-run
            </Button>
            {dryRun ? <p className="mt-2 text-sm text-ink-700">{dryRun}</p> : null}
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Unused Storage Files</CardTitle>
            </CardHeader>
            <p className="text-sm text-ink-600">
              Scans storage buckets for objects not referenced by product images, banners, brand/category media,
              avatars or retailer documents. Deletion requires typed confirmation and is audited. Verify each file
              before deleting — a missing reference table makes its files appear here.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  run(async () => {
                    setUnusedFiles(await listUnusedStorageFilesAction());
                    setSelectedFiles(new Set());
                    setStorageToken(null);
                  })
                }
              >
                Scan for unused files
              </Button>
              {unusedFiles && selectedFiles.size > 0 ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="text-error-700"
                  onClick={() =>
                    run(async () => {
                      const files = unusedFiles
                        .filter((f) => selectedFiles.has(`${f.bucket}/${f.path}`))
                        .map((f) => ({ bucket: f.bucket, path: f.path }));
                      setStorageToken(await issueStorageDeleteToken(files));
                      setMessage('Files selected. Type DELETE FILES below to confirm.');
                    })
                  }
                >
                  Prepare file deletion ({selectedFiles.size})
                </Button>
              ) : null}
            </div>
            {unusedFiles ? (
              unusedFiles.length === 0 ? (
                <p className="mt-3 text-sm text-ink-500">No unreferenced files found.</p>
              ) : (
                <div className="mt-3 max-h-64 overflow-y-auto">
                  <table className="w-full text-sm">
                    <tbody className="divide-y divide-ink-100">
                      {unusedFiles.map((f) => {
                        const key = `${f.bucket}/${f.path}`;
                        return (
                          <tr key={key}>
                            <td className="py-1.5 pr-3">
                              <input
                                type="checkbox"
                                checked={selectedFiles.has(key)}
                                onChange={() =>
                                  setSelectedFiles((current) => {
                                    const next = new Set(current);
                                    if (next.has(key)) next.delete(key);
                                    else next.add(key);
                                    return next;
                                  })
                                }
                                aria-label={`Select ${key}`}
                              />
                            </td>
                            <td className="max-w-md truncate py-1.5 pr-3 text-ink-700">{f.path}</td>
                            <td className="py-1.5 pr-3 text-ink-500">{f.bucket}</td>
                            <td className="py-1.5 text-ink-500">{f.size === null ? 'Unknown size' : `${(f.size / 1024).toFixed(1)} KB`}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            ) : null}
            {storageToken ? (
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <label className="text-xs text-ink-600">
                  Type DELETE FILES to confirm
                  <input value={storageTyped} onChange={(e) => setStorageTyped(e.target.value)} className="mt-1 block w-48 rounded-lg border border-ink-200 px-3 py-2 text-sm" />
                </label>
                <Button
                  size="sm"
                  variant="outline"
                  className="text-error-700"
                  disabled={storageTyped !== 'DELETE FILES'}
                  onClick={() =>
                    run(async () => {
                      const files = (unusedFiles ?? [])
                        .filter((f) => selectedFiles.has(`${f.bucket}/${f.path}`))
                        .map((f) => ({ bucket: f.bucket, path: f.path }));
                      const result = await deleteUnusedFilesAction({ files, token: storageToken, typedConfirmation: storageTyped, reason });
                      setMessage(`Deleted ${result.deleted} file(s).`);
                      setStorageToken(null);
                      setUnusedFiles(await listUnusedStorageFilesAction());
                      router.refresh();
                    })
                  }
                >
                  Delete files
                </Button>
              </div>
            ) : null}
          </Card>
        </div>
      </div>

      {detail ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="max-h-[80vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5">
            <div className="flex items-start justify-between gap-4">
              <h2 className="text-lg font-semibold text-ink-950">Record detail</h2>
              <Button size="sm" variant="ghost" onClick={() => setDetail(null)}>Close</Button>
            </div>
            <pre className="mt-3 overflow-x-auto rounded-lg bg-ink-50 p-3 text-xs text-ink-900">
              {JSON.stringify(detail.row, null, 2)}
            </pre>
            {detail.relatedCounts.length > 0 ? (
              <div className="mt-3">
                <h3 className="text-sm font-medium text-ink-900">Related records</h3>
                <ul className="text-sm text-ink-700">
                  {detail.relatedCounts.map((r) => (
                    <li key={r.table}>
                      {r.label} ({r.table}): {r.count === null ? 'Not Available' : r.count}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {preview ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-error-700">
              <AlertTriangle className="h-5 w-5" /> Confirm permanent deletion
            </h2>
            <dl className="mt-3 space-y-1 text-sm text-ink-700">
              <div className="flex justify-between gap-4"><dt>Table</dt><dd className="font-medium">{preview.table}</dd></div>
              <div className="flex justify-between gap-4"><dt>Records</dt><dd className="font-medium">{preview.count}</dd></div>
              <div className="flex justify-between gap-4"><dt>Backup checksum</dt><dd className="font-medium">{preview.backupHash ?? 'Not required (≤10 records)'}</dd></div>
            </dl>
            {preview.related.length > 0 ? (
              <div className="mt-3">
                <h3 className="text-sm font-medium text-ink-900">Related records</h3>
                <ul className="text-sm text-ink-700">
                  {preview.related.map((r) => (
                    <li key={r.table}>{r.label} ({r.table}): {r.count}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {preview.storageFiles.length > 0 ? (
              <p className="mt-3 text-sm text-ink-700">
                Storage files attached: {preview.storageFiles.length} reference(s). They are NOT deleted automatically.
              </p>
            ) : null}
            {preview.warnings.map((w) => (
              <p key={w} className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{w}</p>
            ))}
            <p className="mt-3 text-xs text-ink-500">
              Restoration limitation: permanent deletion cannot be undone. Only a previously downloaded backup (CSV — the server stores no backup files) can be
              re-imported manually, and only if the table accepts it. An immutable audit event is written before deletion.
            </p>
            <label className="mt-3 block text-sm text-ink-900">
              Type the exact table name <strong>{preview.table}</strong> to confirm
              <input value={typed} onChange={(e) => setTyped(e.target.value)} className="mt-1 block w-full rounded-lg border border-ink-200 px-3 py-2 text-sm" autoComplete="off" />
            </label>
            <label className="mt-3 block text-sm text-ink-900">
              Reason (recorded in the audit log)
              <input value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 block w-full rounded-lg border border-ink-200 px-3 py-2 text-sm" placeholder="Why is this deletion required?" />
            </label>
            <div className="mt-4 flex gap-2">
              <Button
                variant="outline"
                className="text-error-700"
                disabled={typed !== preview.table || pending}
                onClick={() =>
                  run(async () => {
                    const result = await executeDeletionAction({
                      table: preview.table,
                      ids: preview.ids,
                      token: preview.token,
                      typedConfirmation: typed,
                      backupHash: preview.backupHash,
                      reason,
                    });
                    setPreview(null);
                    setSelected(new Set());
                    setMessage(`Deleted ${result.deleted} record(s) from ${preview.table}.`);
                    router.refresh();
                  })
                }
              >
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Delete permanently
              </Button>
              <Button variant="ghost" onClick={() => setPreview(null)}>Cancel</Button>
            </div>
          </div>
        </div>
      ) : null}

      {criteriaPreview ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-xl rounded-2xl bg-white p-5">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-error-700">
              <AlertTriangle className="h-5 w-5" /> Confirm criteria deletion
            </h2>
            <p className="mt-2 text-sm text-ink-700">
              This will permanently delete <strong>{criteriaPreview.count}</strong> record(s) from{' '}
              <strong>{criteriaPreview.table}</strong> matching the previewed criteria.
            </p>
            {criteriaPreview.warnings.map((w) => (
              <p key={w} className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{w}</p>
            ))}
            <label className="mt-3 block text-sm text-ink-900">
              Type the exact table name <strong>{criteriaPreview.table}</strong> to confirm
              <input value={typed} onChange={(e) => setTyped(e.target.value)} className="mt-1 block w-full rounded-lg border border-ink-200 px-3 py-2 text-sm" autoComplete="off" />
            </label>
            <div className="mt-4 flex gap-2">
              <Button
                variant="outline"
                className="text-error-700"
                disabled={typed !== criteriaPreview.table || pending}
                onClick={() =>
                  run(async () => {
                    const result = await executeCriteriaDeletionAction({
                      table: criteriaPreview.table,
                      ids: criteriaPreview.ids,
                      token: criteriaPreview.token,
                      typedConfirmation: typed,
                      reason,
                    });
                    setCriteriaPreview(null);
                    setMessage(`Deleted ${result.deleted} record(s) from ${criteriaPreview.table}.`);
                    router.refresh();
                  })
                }
              >
                Delete permanently
              </Button>
              <Button variant="ghost" onClick={() => setCriteriaPreview(null)}>Cancel</Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
