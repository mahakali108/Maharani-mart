import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/session';
import { can } from '@/lib/permissions/permissions';
import { createClient } from '@/lib/supabase/server';
import { toCsv, csvStamp } from '@/lib/admin/csv';
import {
  CA_PREPARATION_DISCLAIMER,
  CA_REPORT_CSV_COLUMNS,
  findCaReport,
  validateReportPeriod,
} from '@/lib/accounts/rules';

/**
 * CSV export of the Chartered Accountant preparation reports.
 *
 * Authorization is server-side and layered:
 *   * `requireUser()` — authenticated, active, not a retired role;
 *   * `can(role, 'finance.reports.export')` — the CA (or an admin/super admin
 *     for oversight) only; a Business Admin, staff, salesman or retailer is
 *     refused with 403 even with a hand-written URL;
 *   * the SECURITY DEFINER report function re-checks the role again.
 *
 * The CSV carries the preparation disclaimer as its first row so a file that
 * is detached from this application cannot be mistaken for a filed return.
 */
export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ report: string }> }
) {
  const user = await requireUser();
  if (!can(user.role, 'finance.reports.export')) {
    return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  }

  const { report: key } = await params;
  const report = findCaReport(key);
  const columns = CA_REPORT_CSV_COLUMNS[key];
  if (!report || !columns) {
    return NextResponse.json({ error: 'Unknown report.' }, { status: 404 });
  }

  const url = new URL(request.url);
  const period = validateReportPeriod(url.searchParams.get('from'), url.searchParams.get('to'));
  if (!period.ok) {
    return NextResponse.json({ error: period.error }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc(report.rpc as never, { p_from: period.from, p_to: period.to } as never)
    .returns<Record<string, unknown>>();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 503 });
  }

  const payload = (data ?? {}) as { rows?: Record<string, unknown>[] };
  const rows = payload.rows ?? [];

  const body = toCsv(
    columns,
    rows.map((row) =>
      columns.map((column) => {
        const value = row[column];
        if (value === null || value === undefined) return '';
        if (typeof value === 'boolean') return value ? 'yes' : 'no';
        return String(value);
      })
    )
  );
  // A single leading comment line, so the file itself states what it is even
  // when it is opened outside this application.
  const csv = `# ${CA_PREPARATION_DISCLAIMER} Period ${period.from} to ${period.to}.\n${body}`;

  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="ca-${key}-${csvStamp(new Date().toISOString())}.csv"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
