'use client';

import { useActionState } from 'react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  inviteSellerAction,
  registerSellerAction,
  setSellerSuspensionAction,
  type SellerFormState,
} from '@/lib/admin/seller-onboarding-actions';

const label = 'block text-xs font-semibold text-slate-700';
const field = 'mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm';

/**
 * Add a seller.
 *
 * The copy is deliberate: this screen creates a PENDING business record and
 * reserves an invitation. It does not verify anybody, and it says so, because an
 * operator who believes this button "approves" a seller would publish
 * unverified goods. Verification is the evidenced review workflow.
 */
export function RegisterSellerForm() {
  const [state, action, pending] = useActionState<SellerFormState, FormData>(registerSellerAction, null);

  return (
    <form action={action} className="space-y-3">
      {state?.error ? (
        <p role="alert" className="rounded-md bg-primary-50 px-3 py-2 text-xs font-semibold text-primary-700">
          {state.error}
        </p>
      ) : null}
      {state?.createdSellerId ? (
        <p className="rounded-md bg-mint-50 px-3 py-2 text-xs font-semibold text-mint-700">
          Seller created with a pending business record. It cannot trade until its compliance review is
          approved. Use “Send invitation” in the table below to give the owner a login.
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>
          Registered business name
          <Input name="businessName" required maxLength={160} className={field} placeholder="As on the GST certificate" />
        </label>
        <label className={label}>
          Account owner
          <Input name="contactName" required maxLength={120} className={field} placeholder="Full name" />
        </label>
        <label className={label}>
          Owner email
          <Input name="email" type="email" required className={field} placeholder="owner@business.example" />
        </label>
        <label className={label}>
          Owner mobile
          <Input name="phone" required inputMode="numeric" maxLength={10} className={field} placeholder="10-digit number" />
        </label>
        <label className={label}>
          GSTIN <span className="font-normal text-slate-500">(optional, not verified here)</span>
          <Input name="gstin" maxLength={15} className={`${field} uppercase`} placeholder="27AAPFU0939F1ZV" />
        </label>
        <label className={label}>
          PAN <span className="font-normal text-slate-500">(optional, not verified here)</span>
          <Input name="pan" maxLength={10} className={`${field} uppercase`} placeholder="AAPFU0939F" />
        </label>
      </div>
      <label className={label}>
        Registered address
        <Input name="addressLine" maxLength={300} className={field} placeholder="Street, city, state, PIN" />
      </label>

      <Button type="submit" disabled={pending}>
        {pending ? 'Creating…' : 'Create seller record'}
      </Button>
      <p className="text-[11px] leading-4 text-slate-500">
        A GSTIN or PAN entered here is a claim the seller made. It is not verified, and this record grants no
        right to sell. The seller may trade only after a Super Admin approves its business identity, address,
        contact, product-source and settlement evidence.
      </p>
    </form>
  );
}

/** Send or re-send the invitation that lets a pending seller's owner sign in. */
export function InviteSellerButton({ sellerId, disabled }: { sellerId: string; disabled?: boolean }) {
  const [state, action, pending] = useActionState<SellerFormState, FormData>(inviteSellerAction, null);
  return (
    <form action={action} className="inline-flex flex-col items-start gap-1">
      <input type="hidden" name="sellerId" value={sellerId} />
      <Button type="submit" size="sm" variant="outline" disabled={pending || disabled}>
        {pending ? 'Inviting…' : 'Send invitation'}
      </Button>
      {state?.error ? <span className="text-[11px] font-semibold text-primary-700">{state.error}</span> : null}
      {state?.invited ? <span className="text-[11px] font-semibold text-mint-700">Invitation sent.</span> : null}
    </form>
  );
}

/** Suspend an active seller, or reinstate a suspended one. Never activates. */
export function SellerSuspensionControl({
  sellerId,
  status,
}: {
  sellerId: string;
  status: 'pending' | 'active' | 'rejected' | 'suspended';
}) {
  const [state, action, pending] = useActionState<SellerFormState, FormData>(setSellerSuspensionAction, null);
  const [reason, setReason] = useState('');
  const suspend = status === 'active';

  if (status === 'pending' || status === 'rejected') {
    return (
      <span className="text-[11px] text-slate-500">
        {status === 'pending' ? 'Awaiting review' : 'Rejected — no access'}
      </span>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-1">
      <input type="hidden" name="sellerId" value={sellerId} />
      <input type="hidden" name="suspend" value={suspend ? 'true' : 'false'} />
      {suspend ? (
        <Input
          name="reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="Reason for suspension"
          maxLength={500}
          className="h-8 text-xs"
        />
      ) : null}
      <Button type="submit" size="sm" variant={suspend ? 'outline' : 'outline'} disabled={pending}>
        {pending ? 'Saving…' : suspend ? 'Suspend trading' : 'Reinstate (back to review)'}
      </Button>
      {state?.error ? <span className="text-[11px] font-semibold text-primary-700">{state.error}</span> : null}
    </form>
  );
}
