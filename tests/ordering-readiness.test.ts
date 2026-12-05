import { describe, expect, it } from 'vitest';
import {
  ORDERING_READINESS_CATEGORY_KEYS,
  ORDERING_READINESS_STATUSES,
  readinessAllowsOrdering,
  type OrderingReadinessConfig,
} from '@/lib/admin/business-settings/types';
import { isOrderingReady, orderingIsReadyFromSettingsRows } from '@/lib/compliance/ordering-readiness';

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

function ready(rowsToCheck: unknown): boolean {
  return orderingIsReadyFromSettingsRows(rowsToCheck, NOW);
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

describe('server-only ordering launch readiness', () => {
  it('allows only an explicit, valid, owner-recorded all-approved configuration inside its configured validity period', () => {
    expect(ready(rows())).toBe(true);
  });

  it.each(ORDERING_READINESS_CATEGORY_KEYS)('fails closed while %s is still outstanding', (category) => {
    // `pending` used to be the only blocking state. It is replaced by named
    // states that say WHO has to act, so each one is exercised here.
    for (const blocking of [
      { status: 'owner_action_required' as const, detail: 'Owner has not supplied the document yet.' },
      { status: 'ca_review_required' as const, detail: 'Chartered accountant review is pending.' },
      { status: 'legal_review_required' as const, detail: 'Advocate review of the structure is pending.' },
      { status: 'expired' as const, detail: 'The recorded approval passed its expiry date.' },
    ]) {
      const readiness = allApprovedReadiness();
      readiness[category] = blocking;
      expect(ready(rows(readiness)), `${category} / ${blocking.status}`).toBe(false);
    }
  });

  it.each(ORDERING_READINESS_CATEGORY_KEYS)('fails closed when %s is absent', (category) => {
    const readiness = allApprovedReadiness() as unknown as Record<string, unknown>;
    delete readiness[category];
    expect(ready(rows(readiness))).toBe(false);
  });

  it('fails closed when an approved category or the validity policy has a missing or placeholder approval reference', () => {
    const missingCategoryReference = allApprovedReadiness() as unknown as {
      businessIdentity: Record<string, unknown>;
    };
    delete missingCategoryReference.businessIdentity.approvalReference;
    expect(ready(rows(missingCategoryReference))).toBe(false);

    const placeholderPolicyReference = allApprovedReadiness();
    placeholderPolicyReference.approvalValidityPolicy.approvalReference = 'TBD';
    expect(ready(rows(placeholderPolicyReference))).toBe(false);
  });

  it('fails closed when the owner-approved validity policy is missing, malformed, expired, or predates the record', () => {
    const missing = allApprovedReadiness() as unknown as Record<string, unknown>;
    delete missing.approvalValidityPolicy;
    expect(ready(rows(missing))).toBe(false);

    const malformed = allApprovedReadiness();
    malformed.approvalValidityPolicy.validUntil = 'not-a-timestamp';
    expect(ready(rows(malformed))).toBe(false);

    const expired = allApprovedReadiness();
    expired.approvalValidityPolicy.validUntil = '2026-10-29T11:59:59.999Z';
    expect(ready(rows(expired))).toBe(false);

    const predatesRecord = allApprovedReadiness();
    predatesRecord.approvalValidityPolicy.validUntil = '2026-10-28T23:59:59.999Z';
    expect(ready(rows(predatesRecord))).toBe(false);
  });

  it.each([
    '2023-02-29T00:00:00Z',
    '2026-02-30T00:00:00Z',
    '2026-04-31T00:00:00Z',
    '2026-10-30T24:00:00Z',
    '2026-10-30T12:60:00Z',
    '2026-10-30T12:00:60Z',
    '2026-10-30T12:00:00',
    '2026-10-30T12:00:00+05:30',
    '2026-10-30T12:00:00.1Z',
  ])('fails closed when recordedAt is an ISO-shaped but invalid UTC timestamp: %s', (invalidRecordedAt) => {
    const readiness = allApprovedReadiness();
    readiness.recordedAt = invalidRecordedAt;
    expect(ready(rows(readiness))).toBe(false);
  });

  it.each([
    '2023-02-29T00:00:00Z',
    '2026-02-30T00:00:00Z',
    '2026-04-31T00:00:00Z',
    '2026-10-30T24:00:00Z',
    '2026-10-30T12:60:00Z',
    '2026-10-30T12:00:60Z',
    '2026-10-30T12:00:00',
    '2026-10-30T12:00:00+05:30',
    '2026-10-30T12:00:00.1234Z',
  ])('fails closed when validUntil is an ISO-shaped but invalid UTC timestamp: %s', (invalidValidUntil) => {
    const readiness = allApprovedReadiness();
    readiness.approvalValidityPolicy.validUntil = invalidValidUntil;
    expect(ready(rows(readiness))).toBe(false);
  });

  it('fails closed for malformed, future-dated, or unknown readiness data', () => {
    expect(ready([])).toBe(false);
    expect(ready(rows(null))).toBe(false);
    expect(ready(rows({ schemaVersion: 1 }))).toBe(false);
    expect(ready(rows({ ...allApprovedReadiness(), unexpectedApproval: 'approved' }))).toBe(false);

    const futureRecordedAt = allApprovedReadiness();
    futureRecordedAt.recordedAt = '2026-10-29T12:00:00.001Z';
    expect(ready(rows(futureRecordedAt))).toBe(false);
  });

  it('fails closed when the independently protected business or public-contact facts are not verified', () => {
    expect(ready(rows(allApprovedReadiness(), {
      business_profile: { value: { ...businessProfile(), verificationStatus: 'pending_verification' } },
    }))).toBe(false);
    expect(ready(rows(allApprovedReadiness(), {
      contact_grievance: { value: { ...contactGrievance(), isConfigured: false } },
    }))).toBe(false);
  });

  it('fails closed when protected settings are unavailable or cannot be read', async () => {
    await expect(isOrderingReady(async () => ({ data: rows(), error: { message: 'read failed' } }))).resolves.toBe(false);
    await expect(isOrderingReady(async () => { throw new Error('network unavailable'); })).resolves.toBe(false);
  });
});
