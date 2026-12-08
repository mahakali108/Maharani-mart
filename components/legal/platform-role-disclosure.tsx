import { InfoCard } from '@/components/legal/public-info-shell';
import {
  PLATFORM_IDENTITY,
  PLATFORM_OPERATOR_STATEMENT,
  SINGLE_SELLER_POLICY,
} from '@/lib/platform-identity';

/**
 * The platform's role, stated where a reader actually looks for it.
 *
 * Rendered from code rather than from managed content: it is a structural fact
 * of the single-seller business model, must be identical everywhere, and must
 * not be editable into a marketplace claim.
 */
export function PlatformRoleDisclosure() {
  const { roleDisclosures } = PLATFORM_IDENTITY;

  return (
    <>
      <InfoCard title="Who operates this platform, and who sells the goods">
        <ul className="list-disc space-y-1.5 pl-5">
          {roleDisclosures.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p className="mt-3">
          <strong>Who sells the goods.</strong> {SINGLE_SELLER_POLICY.reason}
        </p>
        <p className="mt-2 text-sm">
          {SINGLE_SELLER_POLICY.productScope} {SINGLE_SELLER_POLICY.notOffered[1]}.
        </p>
      </InfoCard>

      <InfoCard title="Legal seller and invoice issuer">
        <p>{PLATFORM_OPERATOR_STATEMENT}</p>
      </InfoCard>
    </>
  );
}
