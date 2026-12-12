import { createClient } from '@/lib/supabase/server';
import { requirePagePermission } from '@/lib/admin/guard';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { AccountCreateForm } from '@/components/admin/account-create-form';

export default async function NewStaffPage() {
  // Page-level gate (not just the action) since this whole screen is
  // pointless without team.manage — same reasoning as any admin write
  // flow that isn't useful in a read-only view. The privileged account
  // types additionally require super_admin inside the Server Action
  // (requireSuperAdmin) and are not even offered to other roles here.
  const user = await requirePagePermission('team.manage');

  const supabase = (await createClient());
  const [{ data: areas }, { data: warehouses }] = await Promise.all([
    supabase.from('areas').select('id, name').eq('is_active', true).order('name'),
    supabase.from('warehouses').select('id, name').eq('is_active', true).order('name'),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-ink-950">Add account</h1>
        <p className="mt-1 text-sm text-ink-500">
          Create a login account: staff or salesman, and — as the Super Admin — the AJAY GENERAL
          Business Admin or the read-only Chartered Accountant. The password is set here directly;
          no invitation email is sent.
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Account details</CardTitle>
        </CardHeader>
        <AccountCreateForm
          areas={areas ?? []}
          warehouses={warehouses ?? []}
          canCreatePrivileged={user.role === 'super_admin'}
        />
      </Card>
    </div>
  );
}
