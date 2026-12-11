'use client';

import { useFormState } from 'react-dom';
import {
  createAccountInviteAction,
  revokeAccountInviteAction,
  setAccountActiveAction,
  type AccountActionResult,
} from '@/lib/accounts/actions';
import { INVITE_ROLE_LABELS, type InvitableRole } from '@/lib/accounts/rules';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';

const initial: AccountActionResult | null = null;

/**
 * Client half of /admin/accounts.
 *
 * It renders forms only. Every rule that matters — Super Admin check, role
 * allowlist, email shape, expiry window, one-time consumption, revocation,
 * no-self-deactivation, no Super Admin target — is enforced by the Server
 * Actions and by migrations 0128/0129. Hiding a button here is a convenience,
 * never a control.
 */

export function InviteForm() {
  const [state, formAction] = useFormState(createAccountInviteAction, initial);

  return (
    <form action={formAction} className="space-y-4">
      {state?.error ? (
        <p className="rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-900" role="alert">
          {state.error}
        </p>
      ) : null}
      {state?.success ? (
        <div className="rounded-xl border border-mint-200 bg-mint-50 px-4 py-3 text-sm text-mint-900" role="status">
          <p className="font-medium">{state.success}</p>
          {state.invitationLink ? (
            <div className="mt-3 space-y-2">
              <p className="text-xs font-medium uppercase tracking-wide text-mint-800">
                One-time invitation link — shown once
              </p>
              <code className="block break-all rounded-lg bg-white px-3 py-2 text-xs text-ink-800">
                {state.invitationLink}
              </code>
              <p className="text-xs text-mint-900">
                Send it to the person privately. This application does not store or re-display it, and it expires
                with the invitation.
              </p>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Label htmlFor="invite-email">Real email address supplied by the owner</Label>
          <Input
            id="invite-email"
            name="email"
            type="email"
            placeholder="name@business.example"
            autoComplete="off"
            required
          />
          <p className="mt-1 text-xs text-ink-500">
            Never guess this. The account can only be created for this exact address.
          </p>
        </div>
        <div>
          <Label htmlFor="invite-role">Account type</Label>
          <Select id="invite-role" name="role" defaultValue="business_admin" required>
            {(Object.keys(INVITE_ROLE_LABELS) as InvitableRole[]).map((role) => (
              <option key={role} value={role}>
                {INVITE_ROLE_LABELS[role]}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="invite-hours">Expires in (hours)</Label>
          <Input id="invite-hours" name="hours" type="number" min={1} max={168} defaultValue={72} required />
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="invite-label">Internal label (optional)</Label>
          <Input id="invite-label" name="label" placeholder="e.g. AJAY GENERAL" maxLength={120} />
        </div>
      </div>

      <SubmitButton pendingLabel="Creating invitation…">Create one-time invitation</SubmitButton>
    </form>
  );
}

export function RevokeInviteForm({ inviteId }: { inviteId: string }) {
  const [state, formAction] = useFormState(revokeAccountInviteAction, initial);

  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="inviteId" value={inviteId} />
      <Input name="reason" placeholder="Reason for revoking" required minLength={4} maxLength={500} className="h-9 w-48 text-sm" />
      <SubmitButton variant="outline" size="sm" pendingLabel="Revoking…">
        Revoke
      </SubmitButton>
      {state?.error ? <span className="text-xs text-warning-800">{state.error}</span> : null}
    </form>
  );
}

export function AccountStatusForm({
  userId,
  active,
}: {
  userId: string;
  active: boolean;
}) {
  const [state, formAction] = useFormState(setAccountActiveAction, initial);

  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="active" value={active ? 'false' : 'true'} />
      <Input name="reason" placeholder="Reason" required minLength={4} maxLength={500} className="h-9 w-40 text-sm" />
      <Button type="submit" variant={active ? 'outline' : 'primary'} size="sm">
        {active ? 'Deactivate' : 'Reactivate'}
      </Button>
      {state?.error ? <span className="text-xs text-warning-800">{state.error}</span> : null}
    </form>
  );
}
