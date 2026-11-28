'use client';

import { useState } from 'react';
import { useFormState } from 'react-dom';
import Link from 'next/link';
import { Eye, EyeOff } from 'lucide-react';
import { registerRetailerAction, type FormState } from '@/lib/auth/actions';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ServiceAreaSelect } from '@/components/areas/service-area-select';
import type { ServiceAreaOption } from '@/lib/areas/district';
import { SubmitButton } from '@/components/ui/submit-button';
import { ResendConfirmationForm } from '@/components/auth/resend-confirmation-form';
import { useAppPreferences } from '@/components/preferences/app-preferences-provider';

const initialState: FormState = null;

type Area = ServiceAreaOption;

export function RegisterRetailerForm({ areas, areasUnavailable = false }: { areas: Area[]; areasUnavailable?: boolean }) {
  const [state, formAction] = useFormState(registerRetailerAction, initialState);
  const [showPassword, setShowPassword] = useState(false);
  const { t } = useAppPreferences();

  return (
    <form action={formAction} className="space-y-5">
      {state?.error ? (
        <div className="rounded-xl border border-primary-200 bg-primary-50 px-4 py-3 text-sm text-primary-700">
          {state.error}
        </div>
      ) : null}
      {state?.success ? (
        <>
          <div className="rounded-xl border border-mint-200 bg-mint-50 px-4 py-3 text-sm text-mint-700">
            {state.success}
          </div>
          <ResendConfirmationForm />
        </>
      ) : null}

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <div>
          <Label htmlFor="fullName">Owner full name</Label>
          <Input id="fullName" name="fullName" placeholder="Ramesh Kumar" required />
          {state?.fieldErrors?.fullName ? (
            <p className="mt-1 text-xs text-primary-600">{state.fieldErrors.fullName}</p>
          ) : null}
        </div>

        <div>
          <Label htmlFor="shopName">Shop / firm name</Label>
          <Input id="shopName" name="shopName" placeholder="Kumar General Store" required />
          {state?.fieldErrors?.shopName ? (
            <p className="mt-1 text-xs text-primary-600">{state.fieldErrors.shopName}</p>
          ) : null}
        </div>

        <div>
          <Label htmlFor="phone">Mobile number</Label>
          <Input id="phone" name="phone" type="tel" inputMode="numeric" placeholder="+91 98765 43210" required />
          <p className="mt-1 text-xs text-ink-400">10 digits — +91 and spaces allowed, stored as 10 digits.</p>
          {state?.fieldErrors?.phone ? (
            <p className="mt-1 text-xs text-primary-600">{state.fieldErrors.phone}</p>
          ) : null}
        </div>

        <div>
          <Label htmlFor="email">Email address</Label>
          <Input id="email" name="email" type="email" placeholder="you@business.com" required />
          {state?.fieldErrors?.email ? (
            <p className="mt-1 text-xs text-primary-600">{state.fieldErrors.email}</p>
          ) : null}
        </div>

        <div className="sm:col-span-2">
          <ServiceAreaSelect unavailable={areasUnavailable} areas={areas} error={state?.fieldErrors?.areaId} />
          {areas.length === 0 && !areasUnavailable ? (
            <p className="mt-1 text-xs text-ink-500">
              Areas haven&apos;t been set up yet — contact the distributor to have your area added before registering.
            </p>
          ) : null}
        </div>

        <div className="sm:col-span-2">
          <Label htmlFor="password">Password</Label>
          <div className="relative">
            <Input
              id="password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              minLength={8}
              placeholder="At least 8 characters"
              className="pr-11"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? t.auth.hidePassword : t.auth.showPassword}
              className="absolute right-1.5 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-ink-500 hover:text-primary-600"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {state?.fieldErrors?.password ? (
            <p className="mt-1 text-xs text-primary-600">{state.fieldErrors.password}</p>
          ) : null}
        </div>
      </div>

      <div>
        <Label htmlFor="address">Shop address</Label>
        <Input id="address" name="address" placeholder="Full shop address with landmark" required />
        {state?.fieldErrors?.address ? (
          <p className="mt-1 text-xs text-primary-600">{state.fieldErrors.address}</p>
        ) : null}
      </div>

      <label
        htmlFor="acceptTerms"
        className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-ivory-50 p-3 text-xs leading-relaxed text-slate-700"
      >
        <input
          id="acceptTerms"
          name="acceptTerms"
          type="checkbox"
          required
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-400 text-primary-600 focus:ring-primary-600"
        />
        <span>
          {t.auth.acceptTermsLabel}{' '}
          <Link href="/legal" className="font-semibold text-primary-600 underline hover:text-primary-700">
            Policies
          </Link>
        </span>
      </label>

      <SubmitButton pendingLabel="Creating account…" disabled={areasUnavailable || areas.length === 0} className="mt-2">
        Register shop
      </SubmitButton>

      <p className="text-center text-sm text-ink-500">
        Already registered?{' '}
        <Link href="/login" className="font-medium text-primary-600 hover:text-primary-700">
          Sign in
        </Link>
      </p>
    </form>
  );
}
