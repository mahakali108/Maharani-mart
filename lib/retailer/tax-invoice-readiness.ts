/**
 * Fail-closed tax-document publication guard.
 *
 * The presence of plausible-looking environment variables is not evidence of a
 * verified GSTIN, registered address, invoice series, CA-approved HSN-wise tax
 * mapping, or required invoice particulars. The application currently has no
 * evidence-backed tax-configuration record to validate, so a statutory tax
 * invoice must remain unavailable. Order history and existing amounts remain
 * readable; this guard does not relabel an order confirmation or payment
 * attestation as an invoice.
 *
 * Any order carrying a seller line is blocked outright. Since migration 0126
 * restored the marketplace this is not only a historical case: a current order
 * can mix lines, and there is no per-seller invoice configuration, so the
 * document cannot name an issuer for those goods without naming the wrong
 * business. One seller's verified particulars may never be printed on another
 * seller's supply.
 *
 * Re-enable issuance only after an audited Super Admin workflow supplies and
 * verifies every required owner input and CA/legal evidence PER SELLER. A
 * non-empty env var, a syntactically plausible GSTIN, or one seller's approved
 * configuration is never sufficient for another seller's orders.
 */

export type EnvLike = Readonly<Record<string, string | undefined>>;

export type TaxInvoiceReadiness =
  | {
      ready: true;
      issuer: { name: string; gstin: string; address: string; phone: string };
    }
  | {
      ready: false;
      reason: 'marketplace_issuer_model_pending' | 'tax_configuration_pending';
      message: string;
    };

export interface TaxInvoiceReadinessInput {
  hasMarketplaceSellerLine: boolean;
  /** Retained for compatibility only; values are never treated as evidence. */
  environment?: EnvLike;
}

export function getTaxInvoiceReadiness({
  hasMarketplaceSellerLine,
}: TaxInvoiceReadinessInput): TaxInvoiceReadiness {
  if (hasMarketplaceSellerLine) {
    return {
      ready: false,
      reason: 'marketplace_issuer_model_pending',
      message: 'This order contains goods supplied by a marketplace seller. The platform cannot name itself or another business as their seller or invoice issuer, and per-seller invoice configuration has not been approved. The order record remains available; request document guidance from the business.',
    };
  }

  return {
    ready: false,
    reason: 'tax_configuration_pending',
    message: 'A tax invoice is not available because verified issuer particulars, invoice numbering rules, and CA-confirmed HSN-wise tax mappings have not been recorded and approved. This order record is not a tax invoice, GST receipt, or proof of GST registration.',
  };
}
