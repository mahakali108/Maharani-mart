import Link from 'next/link';
import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { throwIfReadFailed } from '@/lib/supabase/read-guard';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { WalletBalanceCards } from '@/components/admin/wallet-balance-cards';
import { WalletLedgerTable } from '@/components/admin/wallet-ledger-table';
import { WalletAdjustmentForm } from '@/components/admin/wallet-adjustment-form';
import { WalletLimitForm } from '@/components/admin/wallet-limit-form';
import { rupeesToPaise, paiseToRupees, formatPaise } from '@/lib/retailer/wallet';
import { computeAvailablePaise, computeOutstandingPaise, computeOverduePaise } from '@/lib/retailer/wallet-math';
import { readAdminWalletOutstanding, type WalletBalanceRpcClient } from '@/lib/admin/wallet-balance';
import { computeCreditDueDate } from '@/lib/retailer/credit-terms';
import { formatIndiaDateTime } from '@/lib/datetime/india';

interface RetailerDetail {
  id: string;
  shop_name: string;
  gstin: string | null;
  credit_limit: number;
  outstanding_balance: number;
  status: string;
}

interface CreditAccountDetail {
  id: string;
  retailer_id: string;
  credit_limit_paise: number;
  opening_outstanding_paise: number;
  allow_overdue: boolean;
  overdue_limit_paise: number;
  payment_terms_days: number | null;
  created_at: string;
  updated_at: string;
  notes: string | null;
}

interface LedgerRow {
  id: string;
  transaction_type: string;
  amount_paise: number;
  direction: string;
  reference_type: string | null;
  reference_id: string | null;
  description: string;
  reason: string | null;
  created_at: string;
  created_by: string | null;
  notes: string | null;
  idempotency_key: string | null;
  is_reversed: boolean;
  metadata: Record<string, unknown> | null;
}

interface OrderRow {
  id: string;
  order_number: string;
  grand_total: number;
  status: string;
  placed_at: string;
}

export default async function AdminWalletDetailPage({ params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const supabase = (await createClient());

  const [{ data: retailer, error: retailerError }, { data: creditAccount, error: creditAccountError }, { data: ledgerData, error: ledgerError }, { data: orderData }, { data: profile }] =
    await Promise.all([
      supabase
        .from('retailers')
        .select('id, shop_name, gstin, credit_limit, outstanding_balance, status')
        .eq('id', params.id)
        .maybeSingle<RetailerDetail>(),
      supabase
        .from('retailer_credit_accounts')
        .select('id, retailer_id, credit_limit_paise, opening_outstanding_paise, allow_overdue, overdue_limit_paise, payment_terms_days, created_at, updated_at, notes')
        .eq('retailer_id', params.id)
        .maybeSingle<CreditAccountDetail>(),
      supabase
        .from('retailer_wallet_ledger')
        .select(
          'id, transaction_type, amount_paise, direction, reference_type, reference_id, description, reason, created_at, created_by, notes, idempotency_key, is_reversed, metadata'
        )
        .eq('retailer_id', params.id)
        .order('created_at', { ascending: false })
        .limit(100)
        .returns<LedgerRow[]>(),
      supabase
        .from('orders')
        .select('id, order_number, grand_total, status, placed_at')
        .eq('retailer_id', params.id)
        .order('placed_at', { ascending: false })
        .limit(20)
        .returns<OrderRow[]>(),
      supabase.from('profiles').select('full_name, phone').eq('id', params.id).maybeSingle<{ full_name: string; phone: string }>(),
    ]);

  // Wallet/credit reads are money: a failure must never render as "not found".
  throwIfReadFailed(retailerError, 'Retailer wallet');
  if (!retailer) notFound();
  throwIfReadFailed(creditAccountError, 'Retailer credit account');
  throwIfReadFailed(ledgerError, 'Retailer wallet ledger');
  const outstandingPaise = await readAdminWalletOutstanding(supabase as unknown as WalletBalanceRpcClient, retailer.id);

  const ledger = ledgerData ?? [];
  const orders = orderData ?? [];

  // Calculate balances from ledger + legacy
  const ledgerDebit = ledger
    .filter((l) => !l.is_reversed && l.direction === 'debit' && l.transaction_type !== 'CREDIT_LIMIT_CHANGE')
    .reduce((sum, l) => sum + Number(l.amount_paise), 0);
  const ledgerCredit = ledger
    .filter((l) => !l.is_reversed && l.direction === 'credit' && l.transaction_type !== 'CREDIT_LIMIT_CHANGE')
    .reduce((sum, l) => sum + Number(l.amount_paise), 0);

  // Authoritative: outstanding = frozen opening baseline + ledger delta. The
  // legacy mirror column is only the opening fallback before the credit account
  // row exists (a brand-new retailer with no ledger entries).
  const openingOutstandingPaise =
    creditAccount?.opening_outstanding_paise ?? rupeesToPaise(retailer.outstanding_balance);
  const limitPaise = creditAccount?.credit_limit_paise ?? rupeesToPaise(retailer.credit_limit);
  const availablePaise = computeAvailablePaise(limitPaise, outstandingPaise);

  const totalUsed = paiseToRupees(computeOutstandingPaise(openingOutstandingPaise, ledgerDebit, 0));
  const totalPaidBack = paiseToRupees(ledgerCredit);
  const overduePaise = computeOverduePaise(limitPaise, outstandingPaise);

  // Derived due date (same rule as the retailer ledger): oldest still-outstanding
  // debit + Net-N terms. Null fields mean "not set / nothing due" — never a guess.
  const termsDueDate = creditAccount && ledger.length < 100
    ? computeCreditDueDate({
        entries: ledger.map((l) => ({
          created_at: l.created_at,
          amount_paise: l.amount_paise,
          direction: l.direction as 'debit' | 'credit',
          transaction_type: l.transaction_type,
          is_reversed: l.is_reversed,
        })),
        outstandingPaise,
        openingOutstandingPaise,
        accountCreatedAt: creditAccount.created_at,
        termsDays: creditAccount.payment_terms_days,
        now: new Date(),
      })
    : null;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 text-sm text-ink-500">
        <Link href="/admin/wallets" className="hover:text-ink-900">
          Retailer coins
        </Link>
        <span>/</span>
        <span className="text-ink-900">{retailer.shop_name}</span>
      </div>

      <div>
        <h1 className="text-2xl font-semibold text-ink-950">🪙 {retailer.shop_name} — coins</h1>
        <p className="mt-1 text-sm text-ink-500">
          {profile?.full_name ?? '—'} {profile?.phone ? `· ${profile.phone}` : ''} · {retailer.status} · GSTIN:{' '}
          {retailer.gstin ?? '—'}
        </p>
      </div>

      <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
        Wallet balances may be incorrect for refunded orders because of a known legacy accounting defect.
        Do not use these amounts for financial reconciliation until reviewed.
      </p>
      <WalletBalanceCards
        creditLimit={paiseToRupees(limitPaise)}
        outstanding={paiseToRupees(outstandingPaise)}
        available={paiseToRupees(availablePaise)}
        totalUsed={totalUsed}
        totalPaidBack={totalPaidBack}
        overdue={paiseToRupees(overduePaise)}
        allowOverdue={creditAccount?.allow_overdue ?? false}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Coin funding (legacy credit limit)</CardTitle>
          </CardHeader>
          <WalletLimitForm
            retailerId={retailer.id}
            currentLimit={paiseToRupees(limitPaise)}
            currentOutstanding={paiseToRupees(outstandingPaise)}
            allowOverdue={creditAccount?.allow_overdue ?? false}
            overdueLimit={paiseToRupees(creditAccount?.overdue_limit_paise ?? 0)}
          />
          {creditAccount ? (
            <p className="mt-3 text-xs text-ink-400">
              Last updated: {formatIndiaDateTime(creditAccount.updated_at)} · Notes: {creditAccount.notes ?? '—'}
            </p>
          ) : null}
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Payment terms — retired</CardTitle>
          </CardHeader>
          <p className="text-sm text-ink-600">
            Net-15/Net-30 terms describe when the platform is owed money. Maha Bazar is never owed money, so terms are no
            longer editable and the fields below are shown for historical reference only.
          </p>
          <div className="mt-3 space-y-1 rounded-xl bg-ink-50 p-3 text-xs text-ink-600">
            <p>
              <strong>Legacy terms:</strong> {termsDueDate?.termsLabel ?? 'Not set'}
            </p>
            <p>
              <strong>Outstanding:</strong> {formatPaise(outstandingPaise)}
            </p>
            <p className="text-[11px] text-ink-400">
              Historical only. There is no due date to compute because Maha Bazar is not owed this money — the customer
              pays Ajay General.
            </p>
          </div>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>🪙 Promotional coin grants only</CardTitle>
          </CardHeader>
          <p className="text-sm text-ink-600">
            This screen no longer accepts payments. Customers pay <strong>Ajay General directly</strong>, and Maha Bazar
            collects no money, so there is no top-up to record: a coin credit funded by money received is exactly what
            the business model forbids.
          </p>
          <p className="mt-2 text-sm text-ink-600">
            Coins are a promotional discount, not money or stored value: they cannot be bought, withdrawn, transferred or
            refunded. To grant them, use the adjustment card below — it requires a reason, credits no cash, and is
            audited.
          </p>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>🪙 Add or remove coins (adjustment — reason required)</CardTitle>
        </CardHeader>
        <WalletAdjustmentForm retailerId={retailer.id} />
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Coin ledger (last 100) — every entry with reason and actor</CardTitle>
          <Link href={`/admin/retailers/${retailer.id}`} className="text-xs text-primary-600">
            View retailer profile →
          </Link>
        </CardHeader>
        <WalletLedgerTable ledger={ledger} retailerId={retailer.id} />
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Linked Orders & Invoices (last 20)</CardTitle>
        </CardHeader>
        <div className="table-scroll overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-ink-100 bg-ink-50 text-left text-xs uppercase tracking-wide text-ink-500">
              <tr>
                <th className="px-5 py-2">Order</th>
                <th className="px-5 py-2">Date</th>
                <th className="px-5 py-2">Status</th>
                <th className="px-5 py-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {orders.map((o) => (
                <tr key={o.id}>
                  <td className="px-5 py-2">
                    <Link href={`/admin/orders/${o.id}`} className="font-mono text-xs text-primary-600">
                      {o.order_number}
                    </Link>
                  </td>
                  <td className="px-5 py-2 text-xs text-ink-400">{formatIndiaDateTime(o.placed_at)}</td>
                  <td className="px-5 py-2 text-xs">{o.status}</td>
                  <td className="px-5 py-2 text-right font-medium">₹{o.grand_total.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
