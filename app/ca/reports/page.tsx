import Link from 'next/link';
import { AlertTriangle, Download, FileText } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { requirePagePermission } from '@/lib/admin/guard';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { indiaTodayDateKey } from '@/lib/datetime/india';
import {
  CA_PREPARATION_DISCLAIMER,
  CA_REPORTS,
  findCaReport,
  validateReportPeriod,
} from '@/lib/accounts/rules';

export const dynamic = 'force-dynamic';

type ReportPayload = Record<string, unknown> & {
  rows?: Record<string, unknown>[];
  row_count?: number;
  preparation_only?: boolean;
  filed?: boolean;
  gstn_integrated?: boolean;
  pending_inputs?: string[];
  error?: string;
};

/** First/last day of the current month in Asia/Kolkata (the shop's timezone). */
function defaultPeriod(): { from: string; to: string } {
  // Dates are always rendered through the shared India helper — never the host
  // timezone (tests/india-datetime.test.ts enforces this).
  const [year, month] = indiaTodayDateKey().split('-');
  const first = `${year}-${month}-01`;
  const lastDay = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  return { from: first, to: `${year}-${month}-${String(lastDay).padStart(2, '0')}` };
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'number') return value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export default async function CaReportsPage({
  searchParams,
}: {
  searchParams?: Promise<{ report?: string; from?: string; to?: string }>;
}) {
  // Server-side gate. A Business Admin or any operational role lacks
  // `finance.reports.view`, so it is redirected to /unauthorized even if it
  // somehow reached this URL.
  await requirePagePermission('finance.reports.view');

  const params = searchParams ? await searchParams : {};
  const defaults = defaultPeriod();
  const report = findCaReport(params.report ?? 'sales-register') ?? CA_REPORTS[0];
  const period = validateReportPeriod(params.from ?? defaults.from, params.to ?? defaults.to);
  const from = period.ok ? period.from : defaults.from;
  const to = period.ok ? period.to : defaults.to;

  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc(report.rpc as never, { p_from: from, p_to: to } as never)
    .returns<ReportPayload>();

  const payload = (data ?? null) as ReportPayload | null;
  const rows = payload?.rows ?? [];
  const columns = rows.length > 0 ? Object.keys(rows[0]!) : [];
  const isFlat = report.rowKey !== null;

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold text-ink-950 sm:text-2xl">GST preparation reports</h1>
        <p className="text-sm text-ink-500">
          Read-only records for review. Choose a period, open a report, export it as CSV for your working papers.
        </p>
      </header>

      <div className="flex items-start gap-2 rounded-2xl border border-warning-200 bg-warning-50 px-4 py-3 text-xs leading-relaxed text-warning-900">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <p className="font-semibold">Preparation data only — not filed returns.</p>
          <p className="mt-1">{CA_PREPARATION_DISCLAIMER}</p>
          <p className="mt-1">
            Where the records cannot support a figure — CGST/SGST split, outward taxable value, ITC, supplier GST,
            invoice numbers, TCS — the report returns it as unavailable with the reason, rather than estimating it.
          </p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Period and report</CardTitle>
        </CardHeader>
        <form method="get" className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="report" value={report.key} />
          <label className="text-xs font-medium text-ink-600">
            From
            <input
              type="date"
              name="from"
              defaultValue={from}
              className="mt-1 block h-10 rounded-xl border border-ink-200 px-3 text-sm text-ink-900"
            />
          </label>
          <label className="text-xs font-medium text-ink-600">
            To
            <input
              type="date"
              name="to"
              defaultValue={to}
              className="mt-1 block h-10 rounded-xl border border-ink-200 px-3 text-sm text-ink-900"
            />
          </label>
          <button
            type="submit"
            className="h-10 rounded-xl bg-ink-950 px-4 text-sm font-medium text-white hover:bg-ink-900"
          >
            Apply
          </button>
        </form>
        {!period.ok ? <p className="mt-2 text-xs text-warning-800">{period.error}</p> : null}

        <nav className="mt-4 flex flex-wrap gap-2">
          {CA_REPORTS.map((entry) => {
            const active = entry.key === report.key;
            return (
              <Link
                key={entry.key}
                href={`/ca/reports?report=${entry.key}&from=${from}&to=${to}`}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'border-ink-950 bg-ink-950 text-white'
                    : 'border-ink-200 bg-white text-ink-700 hover:bg-ink-50'
                }`}
              >
                {entry.title}
              </Link>
            );
          })}
        </nav>
      </Card>

      <Card>
        <CardHeader className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2">
              <FileText className="h-4 w-4" /> {report.title}
            </CardTitle>
            <p className="mt-1 text-xs text-ink-500">{report.description}</p>
          </div>
          {isFlat ? (
            <a
              href={`/api/ca/reports/${report.key}?from=${from}&to=${to}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-ink-200 px-3 text-xs font-medium text-ink-700 hover:bg-ink-50"
            >
              <Download className="h-3.5 w-3.5" /> Download CSV
            </a>
          ) : null}
        </CardHeader>

        {error ? (
          <p className="rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-900">
            Report unavailable: {error.message}. If this database has not received migration 0129 yet, the report
            functions do not exist — nothing is being estimated in their place.
          </p>
        ) : !payload ? (
          <p className="text-sm text-ink-500">No data returned for this period.</p>
        ) : (
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
              <div className="rounded-xl border border-ink-100 p-3">
                <dt className="text-ink-500">Preparation only</dt>
                <dd className="mt-0.5 font-semibold text-ink-900">{payload.preparation_only ? 'yes' : 'unknown'}</dd>
              </div>
              <div className="rounded-xl border border-ink-100 p-3">
                <dt className="text-ink-500">Filed return</dt>
                <dd className="mt-0.5 font-semibold text-ink-900">{payload.filed ? 'yes' : 'no'}</dd>
              </div>
              <div className="rounded-xl border border-ink-100 p-3">
                <dt className="text-ink-500">GSTN integrated</dt>
                <dd className="mt-0.5 font-semibold text-ink-900">{payload.gstn_integrated ? 'yes' : 'no'}</dd>
              </div>
              <div className="rounded-xl border border-ink-100 p-3">
                <dt className="text-ink-500">Rows</dt>
                <dd className="mt-0.5 font-semibold text-ink-900">{payload.row_count ?? rows.length}</dd>
              </div>
            </dl>

            {Array.isArray(payload.pending_inputs) && payload.pending_inputs.length > 0 ? (
              <div className="rounded-xl border border-ink-100 bg-ink-50 p-3 text-xs text-ink-700">
                <p className="font-semibold text-ink-900">Inputs still required before any return can be prepared</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  {payload.pending_inputs.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {isFlat ? (
              rows.length === 0 ? (
                <p className="text-sm text-ink-500">No records in this period.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[42rem] text-left text-sm">
                    <thead className="text-xs uppercase tracking-wide text-ink-500">
                      <tr>
                        {columns.map((column) => (
                          <th key={column} className="whitespace-nowrap py-2 pr-4">
                            {column.replaceAll('_', ' ')}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, index) => (
                        <tr key={index} className="border-t border-ink-100">
                          {columns.map((column) => (
                            <td key={column} className="whitespace-nowrap py-2 pr-4 text-ink-700">
                              {formatValue(row[column])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : (
              <pre className="max-h-[32rem] overflow-auto rounded-xl bg-ink-950 p-4 text-xs leading-relaxed text-ink-100">
                {JSON.stringify(payload, null, 2)}
              </pre>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
