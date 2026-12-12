'use client';

import { useFormState } from 'react-dom';
import { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { createAccountAction, type AccountFormState } from '@/lib/admin/account-actions';
import { DIRECT_CREATE_ACCOUNTS } from '@/lib/accounts/rules';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';

const initialState: AccountFormState = null;

interface Option {
  id: string;
  name: string;
}

/**
 * Staff Add screen — one form for all three account types:
 *   Staff (existing flow) · AJAY GENERAL Business Admin · Chartered Accountant (CA).
 *
 * The privileged types are only offered when `canCreatePrivileged` (Super
 * Admin) is true; the Server Action refuses them for every other role anyway
 * (requireSuperAdmin), so hiding them is UX, not the security boundary.
 * The password is submitted once, over the Server Action POST, and is never
 * displayed again — the success panel shows name, email, role and status only.
 */
export function AccountCreateForm({
  areas,
  warehouses,
  canCreatePrivileged,
}: {
  areas: Option[];
  warehouses: Option[];
  canCreatePrivileged: boolean;
}) {
  const [state, formAction] = useFormState(createAccountAction, initialState);
  const [accountType, setAccountType] = useState('staff');
  const [staffRole, setStaffRole] = useState('staff');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const isPrivileged = accountType === 'business_admin' || accountType === 'chartered_accountant';
  const pinned = isPrivileged
    ? DIRECT_CREATE_ACCOUNTS[accountType as 'business_admin' | 'chartered_accountant']
    : null;

  if (state?.created) {
    const created = state.created;
    return (
      <div className="space-y-4" data-testid="account-created">
        <div className="rounded-xl border border-success-200 bg-success-50 px-4 py-3 text-sm text-success-800">
          <p className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            Account created
          </p>
        </div>
        <dl className="divide-y divide-ink-100 rounded-xl border border-ink-200 bg-white text-sm">
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <dt className="text-ink-500">Name</dt>
            <dd className="font-medium text-ink-900">{created.fullName}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <dt className="text-ink-500">Email</dt>
            <dd className="break-all text-right font-medium text-ink-900">{created.email}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <dt className="text-ink-500">Role</dt>
            <dd className="font-medium text-ink-900">{created.roleLabel}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <dt className="text-ink-500">Account status</dt>
            <dd className="font-medium text-success-700">{created.status}</dd>
          </div>
        </dl>
        <p className="text-xs text-ink-500">
          The password is never shown again, stored in the app, or written to any report — the
          person signs in with the password you just set.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button
            type="button"
            onClick={() => window.location.reload()}
          >
            Create another account
          </Button>
          <Link
            href="/admin/team"
            className="inline-flex h-11 items-center rounded-xl border border-ink-200 bg-white px-5 text-sm font-semibold text-ink-700 hover:bg-ink-50"
          >
            Back to team
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-4">
      {state?.error ? (
        <div
          role="alert"
          className="rounded-xl border border-primary-200 bg-primary-50 px-4 py-3 text-sm text-primary-700"
        >
          {state.error}
        </div>
      ) : null}

      <div>
        <Label htmlFor="accountType">Account type</Label>
        <Select
          id="accountType"
          name="accountType"
          value={accountType}
          onChange={(event) => setAccountType(event.target.value)}
          required
        >
          <option value="staff">Staff</option>
          {canCreatePrivileged ? (
            <>
              <option value="business_admin">AJAY GENERAL Business Admin</option>
              <option value="chartered_accountant">Chartered Accountant (CA)</option>
            </>
          ) : null}
        </Select>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="fullName">Full name</Label>
          <Input
            id="fullName"
            name="fullName"
            placeholder={isPrivileged ? 'e.g. Ajay Kumar' : 'e.g. Ramesh Kumar'}
            defaultValue={pinned?.fullName || undefined}
            required
            minLength={2}
            autoComplete="off"
          />
        </div>

        {accountType === 'staff' ? (
          <div>
            <Label htmlFor="role">Role</Label>
            <Select
              id="role"
              name="role"
              value={staffRole}
              onChange={(event) => setStaffRole(event.target.value)}
              required
            >
              <option value="staff">Staff</option>
              <option value="salesman">Salesman</option>
            </Select>
          </div>
        ) : null}

        {accountType === 'staff' ? (
          <div>
            <Label htmlFor="phone">Phone</Label>
            <Input
              id="phone"
              name="phone"
              type="tel"
              placeholder="10-digit mobile number"
              required
              inputMode="numeric"
              autoComplete="off"
            />
          </div>
        ) : null}

        <div>
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            name="email"
            type="email"
            placeholder="you@business.com"
            defaultValue={pinned?.email}
            readOnly={Boolean(pinned)}
            required
            autoComplete="off"
            className={pinned ? 'bg-ink-50 text-ink-600' : undefined}
            title={pinned ? 'Fixed by the owner for this account type' : undefined}
          />
          {pinned ? (
            <p className="mt-1 text-xs text-ink-500">Fixed by the owner for this account type.</p>
          ) : null}
        </div>

        <div>
          <Label htmlFor="password">{accountType === 'staff' ? 'Temporary password' : 'Password'}</Label>
          <div className="relative">
            <Input
              id="password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              placeholder="Min. 8 characters"
              required
              minLength={8}
              maxLength={128}
              autoComplete="new-password"
              className="pr-10"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-400 hover:text-ink-600"
              tabIndex={-1}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {isPrivileged ? (
          <div>
            <Label htmlFor="confirmPassword">Confirm password</Label>
            <div className="relative">
              <Input
                id="confirmPassword"
                name="confirmPassword"
                type={showConfirm ? 'text' : 'password'}
                placeholder="Re-enter the password"
                required
                minLength={8}
                maxLength={128}
                autoComplete="new-password"
                className="pr-10"
              />
              <button
                type="button"
                onClick={() => setShowConfirm((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-400 hover:text-ink-600"
                tabIndex={-1}
                aria-label={showConfirm ? 'Hide password' : 'Show password'}
              >
                {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
        ) : null}

        {accountType === 'staff' ? (
          <div>
            <Label htmlFor="areaId">Area</Label>
            <Select id="areaId" name="areaId" defaultValue="">
              <option value="">— None —</option>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </div>
        ) : null}

        {accountType === 'staff' ? (
          <div>
            <Label htmlFor="warehouseId">Warehouse</Label>
            <Select id="warehouseId" name="warehouseId" defaultValue="">
              <option value="">— None —</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
      </div>

      <SubmitButton pendingLabel="Creating…">Create account</SubmitButton>
    </form>
  );
}
