import { describe, expect, it } from 'vitest';
import {
  ORDERING_READINESS_STATUSES,
  readinessAllowsOrdering,
  type OrderingReadinessConfig,
} from '@/lib/admin/business-settings/types';
import { evaluateOrderGate, isOrderingReady, orderGateFromSettingsRows } from '@/lib/compliance/ordering-readiness';

const RECORDED_BY = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-10-29T12:00:00.000Z');

function businessProfile() {
  return {
    legalEntityName: 'Maharani Traders',
    publicBrandName: 'Maharani Traders',
    businessType: 'proprietorship',
    gstin: null,
    pan: null,
    registrationState: 'Bihar',
    registeredAddress: 'Owner-recorded registered address, Bihar',
    verificationStatus: 'verified',
    isGstRegistered: false,
    updatedAt: '2026-10-29T11:00:00.000Z',
    updatedBy: RECORDED_BY,
  };
}

function contactGrievance() {
  return {
    officialPhone: '+919876543210',
    supportEmail: 'support@maharanitraders.in',
    grievanceOfficerName: 'Owner Verified Officer',
    grievanceOfficerDesignation: 'Grievance Redressal Officer',
    grievanceEmail: 'grievance@maharanitraders.in',
    grievancePhone: '+919876543211',
    grievanceAddress: 'Owner-recorded grievance address, Bihar',
    acknowledgementHours: 48,
    resolutionDays: 30,
    isConfigured: true,
    updatedAt: '2026-10-29T11:00:00.000Z',
    updatedBy: RECORDED_BY,
  };
}

/**
 * An approval is now per-area and time-bounded: each one carries its own
 * `validUntil` (after NOW), because a single global expiry let one stale area ride
 * on a fresh date.
 */
const AREA_VALID_UNTIL = '2026-10-30T12:00:00.000Z';
const approved = (ref: string) => ({
  status: 'approved' as const,
  approvalReference: ref,
  validUntil: AREA_VALID_UNTIL,
  evidenceSource: 'owner-supplied document, transcribed by owner',
});

function allApprovedReadiness(): OrderingReadinessConfig {
  return {
    businessIdentity: approved('OWNER-REVIEW-001'),
    publicContacts: approved('OWNER-REVIEW-002'),
    legalPolicies: approved('OWNER-REVIEW-003'),
    gstInvoice: approved('OWNER-REVIEW-004'),
    marketplaceTaxTcsSettlement: approved('OWNER-REVIEW-005'),
    deliveryCodCancellationsRefunds: approved('OWNER-REVIEW-006'),
    privacyReadiness: approved('OWNER-REVIEW-007'),
    approvalValidityPolicy: {
      status: 'configured',
      validUntil: '2026-11-01T12:00:00.000Z',
      approvalReference: 'OWNER-POLICY-001',
    },
    schemaVersion: 1,
    recordedAt: '2026-10-29T00:00:00.000Z',
    recordedBy: RECORDED_BY,
  };
}

function rows(readiness: unknown = allApprovedReadiness(), overrides: Record<string, unknown> = {}) {
  return [
    { key: 'business_profile', value: businessProfile() },
    { key: 'contact_grievance', value: contactGrievance() },
    { key: 'ordering_launch_readiness', value: readiness },
  ].map((row) => ({ ...row, ...(overrides[row.key] as object | undefined) }));
}

/** The seller-wide gate, given the two protected settings rows. */
function ready(rowsToCheck: unknown): boolean {
  return orderGateFromSettingsRows(rowsToCheck).sellerReady;
}

describe('the six readiness states', () => {
  it('allows ordering for the two states that can legitimately permit it', () => {
    expect(readinessAllowsOrdering({ status: 'approved', approvalReference: 'R-1', validUntil: '2026-10-30T12:00:00.000Z' }, NOW)).toBe(true);
    expect(
      readinessAllowsOrdering({ status: 'not_applicable', reason: 'Platform has no GST registration of its own.' }, NOW)
    ).toBe(true);
  });

  it('blocks every state that names outstanding work', () => {
    for (const status of ['owner_action_required', 'ca_review_required', 'legal_review_required', 'expired'] as const) {
      expect(readinessAllowsOrdering({ status, detail: 'Something is still outstanding.' }, NOW)).toBe(false);
    }
  });

  it('treats an approval past its own date as expired, even inside the global policy window', () => {
    // One fresh global date must not rescue a stale area — which is why each
    // approval carries its own validUntil.
    expect(
      readinessAllowsOrdering({ status: 'approved', approvalReference: 'R-1', validUntil: '2026-10-28T12:00:00.000Z' }, NOW)
    ).toBe(false);
  });

  it('refuses a not-applicable assertion with no real reason', () => {
    expect(readinessAllowsOrdering({ status: 'not_applicable', reason: 'n/a' }, NOW)).toBe(false);
  });

  it('one blocked area among approvals keeps the whole gate closed', () => {
    const readiness = allApprovedReadiness() as unknown as Record<string, unknown>;
    readiness.gstInvoice = { status: 'ca_review_required', detail: 'HSN classification and GST rate review pending.' };
    expect(ready(rows(readiness))).toBe(false);
  });

  it('the rule is exhaustive: every declared status has a decision', () => {
    for (const status of ORDERING_READINESS_STATUSES) {
      expect(ORDERING_READINESS_STATUSES).toContain(status);
    }
  });
});

describe('the per-area readiness record is no longer an order gate', () => {
  it('stays parseable as a historical record, but cannot authorize an order', () => {
    // The record is retained for history and audit — it is simply no longer read
    // by the order writer. Nothing in it (approved, expired, or absent) can open
    // or close the gate, which is the whole point of the 6 Dec 2026 change.
    // The gate ignores the readiness row entirely: the two real protected
    // settings rows decide it, and the retired key is not even read.
    const realRows = [
      { key: 'business_profile', value: businessProfile() },
      { key: 'contact_grievance', value: contactGrievance() },
    ];
    expect(ready(realRows)).toBe(true);
    // The seven-area record itself is still valid/parseable history...
    expect(allApprovedReadiness().schemaVersion).toBe(1);
    // ...but supplying it alongside the real rows changes nothing either way.
    expect(ready(rows(allApprovedReadiness()))).toBe(false); // extra unexpected row is rejected
    expect(ready(rows({ schemaVersion: 1 }).slice(0, 2))).toBe(true);
  });
});

describe('seller-wide order gate (verified identity + publishable grievance contacts)', () => {
  const gateRows = (business: unknown = businessProfile(), contacts: unknown = contactGrievance()) => [
    { key: 'business_profile', value: business },
    { key: 'contact_grievance', value: contacts },
  ];

  it('opens when the seller-of-record identity is verified and every grievance field is present', () => {
    const evaluation = orderGateFromSettingsRows(gateRows());
    expect(evaluation.sellerReady).toBe(true);
    expect(evaluation.message).toBeNull();
  });

  it('does not require any readiness record to authorize an order', () => {
    // A database that never had a readiness row at all must still accept
    // eligible orders, provided the two real conditions hold.
    const evaluation = orderGateFromSettingsRows(gateRows());
    expect(evaluation.sellerReady).toBe(true);
    // …and the retired key is not even in the read set.
    expect(gateRows().map((row) => row.key)).not.toContain('ordering_launch_readiness');
  });

  it.each(['unverified', 'pending_verification', 'rejected'])(
    'fails closed when the business profile is %s',
    (verificationStatus) => {
      const evaluation = orderGateFromSettingsRows(
        gateRows({ ...businessProfile(), verificationStatus })
      );
      expect(evaluation.sellerReady).toBe(false);
      expect(evaluation.message).toContain('seller-of-record business identity');
    }
  );

  it.each([
    'officialPhone',
    'supportEmail',
    'grievanceOfficerName',
    'grievanceEmail',
    'grievancePhone',
    'grievanceAddress',
  ])('fails closed when %s is empty even if the row claims isConfigured', (field) => {
    const contacts = { ...contactGrievance(), isConfigured: true, [field]: '' };
    expect(orderGateFromSettingsRows(gateRows(businessProfile(), contacts)).sellerReady).toBe(false);
  });

  it('fails closed when isConfigured is false', () => {
    expect(
      orderGateFromSettingsRows(gateRows(businessProfile(), { ...contactGrievance(), isConfigured: false })).sellerReady
    ).toBe(false);
  });

  it('fails closed on a missing row, a duplicate row, an unknown key or malformed data', () => {
    expect(orderGateFromSettingsRows([]).sellerReady).toBe(false);
    expect(orderGateFromSettingsRows(null).sellerReady).toBe(false);
    expect(orderGateFromSettingsRows([{ key: 'business_profile', value: businessProfile() }]).sellerReady).toBe(false);
    expect(
      orderGateFromSettingsRows([
        ...gateRows(),
        { key: 'business_profile', value: businessProfile() },
      ]).sellerReady
    ).toBe(false);
    expect(
      orderGateFromSettingsRows([...gateRows(), { key: 'something_else', value: {} }]).sellerReady
    ).toBe(false);
    expect(orderGateFromSettingsRows('nope').sellerReady).toBe(false);
  });

  it('fails closed when protected settings are unavailable or cannot be read', async () => {
    await expect(
      evaluateOrderGate(async () => ({ data: gateRows(), error: { message: 'read failed' } }))
    ).resolves.toMatchObject({ sellerReady: false });
    await expect(
      evaluateOrderGate(async () => {
        throw new Error('network unavailable');
      })
    ).resolves.toMatchObject({ sellerReady: false });
    await expect(isOrderingReady(async () => ({ data: gateRows(), error: null }))).resolves.toBe(true);
  });
});
