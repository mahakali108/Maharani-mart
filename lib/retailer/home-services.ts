export interface HomeService {
  id: 'dispatch' | 'delivery' | 'invoice' | 'moq' | 'pricing' | 'support';
  title: string;
  detail: string;
  href?: string;
}

/** Display-only configuration. In particular, inventory replenishment
 * lead_time_days is NOT a promised delivery time for the retailer. */
export function homeServices(config: {
  dispatch?: string;
  deliveryEstimate?: string;
  gstin?: string;
  supportPhone?: string;
  hasWholesalePrices: boolean;
}): HomeService[] {
  const services: HomeService[] = [];
  // Keep legacy config wired for backwards compatibility, but never render its
  // operator-authored text: it may contain an internal warehouse/location name.
  if (config.dispatch?.trim()) services.push({
    id: 'dispatch',
    title: 'Order dispatch',
    detail: 'Track order progress from your Orders page.',
    href: '/retailer/orders',
  });
  if (config.deliveryEstimate?.trim()) services.push({ id: 'delivery', title: 'Delivery status', detail: 'Check the current status on your Orders page.', href: '/retailer/orders' });
  // Tax-invoice issuance stays unavailable until verified issuer particulars and
  // CA-approved HSN mappings are recorded; a GSTIN environment value alone is
  // not sufficient to advertise an invoice service.
  services.push({ id: 'moq', title: 'MOQ-protected ordering', detail: 'Pack minimums checked before ordering.' });
  if (config.hasWholesalePrices) services.push({ id: 'pricing', title: 'Wholesale pricing', detail: 'Current retailer prices are shown before you order; tax treatment is pending verification.' });
  // The existing help centre is available even without a configured helpline.
  services.push({ id: 'support', title: 'Retailer support', detail: config.supportPhone?.trim() || 'Help with products, orders and payments.', href: '/retailer/help' });
  return services;
}
