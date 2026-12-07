import { InfoCard } from '@/components/legal/public-info-shell';
import {
  PLATFORM_IDENTITY,
  PLATFORM_OPERATOR_PENDING_TEXT,
  MARKETPLACE_SELLER_POLICY,
  type PlatformOperator,
} from '@/lib/platform-identity';

/**
 * The platform's role, stated where a reader actually looks for it.
 *
 * This is rendered from code rather than from the managed content because it is
 * a structural fact of the business model, not an editorial page: it must be
 * identical everywhere and it must not be editable into a different claim.
 *
 * What it deliberately does NOT do is name the platform operator.
 * `PLATFORM_IDENTITY.operator.status` is `proposed_pending_consent` and its
 * `publishable` field is the literal `false`, so the panel publishes the honest
 * not-yet-published statement instead. Naming a person who has not consented
 * would be a false statement to every reader, so there is no data path here that
 * can do it by accident.
 */
/**
 * The operator's name is only rendered when the identity module says it is
 * publishable. That is a literal `false` today, so TypeScript narrows the
 * published branch away — which is the correct, intentional outcome: publishing
 * a name requires changing the module, not the data.
 */
function operatorIsPublishable(operator: PlatformOperator): boolean {
  // Widened to boolean on purpose: `publishable` is the literal `false` today, so
  // a direct comparison would be flagged as having no overlap. Return annotating
  // the value keeps the branch reachable-but-closed rather than dead code.
  const publishable: boolean = operator.publishable;
  return publishable;
}

export function PlatformRoleDisclosure() {
  const { operator, roleDisclosures } = PLATFORM_IDENTITY;
  const operatorPublished = operatorIsPublishable(operator);

  return (
    <>
      <InfoCard title="Who operates this platform, and who sells the goods">
        <ul className="list-disc space-y-1.5 pl-5">
          {roleDisclosures.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p className="mt-3">
          <strong>Who sells the goods.</strong> {MARKETPLACE_SELLER_POLICY.reason}
        </p>
        <p className="mt-2 text-sm">
          Every seller must hold its own approved and unexpired compliance review before its goods can be sold,
          and each product must hold its own approved review. One seller&apos;s verification never covers another
          seller&apos;s goods. A seller account cannot be self-registered: it exists only by invitation.
        </p>
      </InfoCard>

      <InfoCard title="Platform operator">
        {operatorPublished ? (
          // Unreachable today by design: the module exposes no way to become
          // publishable, so turning this on requires a reviewed code change that
          // also adds the consented operator's real, supplied details.
          <p>{operator.proposedName}</p>
        ) : (
          <p>{PLATFORM_OPERATOR_PENDING_TEXT}</p>
        )}
      </InfoCard>
    </>
  );
}
