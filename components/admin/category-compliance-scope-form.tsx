'use client';

import { useFormState } from 'react-dom';
import {
  setCategoryComplianceScopeAction,
  type MasterDataFormState,
} from '@/lib/admin/master-data-actions';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { SubmitButton } from '@/components/ui/submit-button';

const initialState: MasterDataFormState = null;

type Scope = 'cosmetics' | 'fmcg' | 'food_blocked' | 'unapproved';

const SCOPE_OPTIONS: { value: Scope; label: string; hint: string }[] = [
  {
    value: 'cosmetics',
    label: 'Cosmetics / personal care',
    hint: 'Saleable. Products still need their own approved compliance review before publishing.',
  },
  {
    value: 'fmcg',
    label: 'FMCG (non-food)',
    hint: 'Saleable. Products still need their own approved compliance review before publishing.',
  },
  {
    value: 'food_blocked',
    label: 'Food / beverage — not sold here',
    hint: 'Never holds saleable products on this platform.',
  },
  {
    value: 'unapproved',
    label: 'Not classified (draft taxonomy only)',
    hint: 'Products in this category cannot be published.',
  },
];

/**
 * Deliberately small form: one decision column plus its written reason.
 *
 * It exists because the classification is a legal status, not a preference, so
 * it is not bundled into the name/parent/image edit. Every field the database
 * needs is named here, and the helper text says exactly what each value means
 * for product creation — that is what turns “could not be verified for
 * compliance” into an action an operator can take.
 */
export function CategoryComplianceScopeForm({
  categoryId,
  currentScope,
  currentReason,
}: {
  categoryId: string;
  currentScope: string | null;
  currentReason: string | null;
}) {
  const scope: Scope = (['cosmetics', 'fmcg', 'food_blocked', 'unapproved'] as const).includes(
    (currentScope ?? 'unapproved') as Scope
  )
    ? ((currentScope ?? 'unapproved') as Scope)
    : 'unapproved';
  const bound = setCategoryComplianceScopeAction.bind(null, categoryId);
  const [state, formAction] = useFormState(bound, initialState);

  return (
    <form action={formAction} className="space-y-3">
      <div>
        <Label htmlFor="complianceScope">Compliance classification</Label>
        <Select id="complianceScope" name="complianceScope" defaultValue={scope}>
          {SCOPE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
        <p className="mt-1 text-xs text-ink-500">
          {SCOPE_OPTIONS.find((option) => option.value === scope)?.hint}
        </p>
      </div>
      <div>
        <Label htmlFor="complianceScopeReason">Reason for this classification</Label>
        <Input
          id="complianceScopeReason"
          name="complianceScopeReason"
          defaultValue={currentReason ?? ''}
          maxLength={1000}
          placeholder="e.g. Skin and hair care only — no food or drugs."
        />
        <p className="mt-1 text-xs text-ink-500">
          Required for Cosmetics and FMCG (at least 3 characters). Stored as
          <code className="mx-1 rounded bg-ink-100 px-1 py-0.5">categories.compliance_scope_reason</code>
          and shown in the audit log.
        </p>
      </div>

      <div aria-live="polite">
        {state?.error ? (
          <p className="rounded-xl border border-error-200 bg-error-50 px-3 py-2 text-sm text-error-700">
            {state.error}
          </p>
        ) : null}
        {state?.success ? (
          <p className="rounded-xl border border-mint-200 bg-mint-50 px-3 py-2 text-sm text-mint-800">
            {state.success}
          </p>
        ) : null}
      </div>

      <SubmitButton pendingLabel="Saving…">Save classification</SubmitButton>
    </form>
  );
}
