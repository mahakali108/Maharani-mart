import { NextResponse } from 'next/server';

import { createClient } from '@/lib/supabase/server';
import { gatherSystemUsageReport } from '@/lib/system-usage/report';
import type { UserRole } from '@/lib/auth/roles';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/system-usage
 *
 * Super Admin-only JSON view of the same measured report rendered by
 * /admin/system-usage. Read-only; never upgrades plans or purchases
 * resources. Unavailable provider metrics are returned as such — never
 * estimated from nothing.
 */
export async function GET() {
  const supabase = (await createClient());
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 });
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, is_active')
    .eq('id', user.id)
    .single<{ role: UserRole; is_active: boolean }>();

  if (!profile || profile.is_active !== true || profile.role !== 'super_admin') {
    return NextResponse.json({ error: 'Not authorised.' }, { status: 403 });
  }

  const report = await gatherSystemUsageReport();
  return NextResponse.json(report, { headers: { 'Cache-Control': 'no-store' } });
}
