import { describe, expect, it, vi } from 'vitest';
import { checkDeliveryTerms, deliveryOrderBlocker } from '@/lib/config/delivery-serviceability';

const address = { district: 'Patna', state: 'Bihar', pincode: '800001' };
function client(result: unknown) {
  return { rpc: vi.fn().mockResolvedValue(result) } as never;
}

describe('configured delivery terms', () => {
  it('accepts only explicitly returned terms and blocks unimplemented fees', async () => {
    const db = client({ data: [{ area_id: 'area', minimum_order_paise: '50000', delivery_fee_paise: 1000 }], error: null });
    const terms = await checkDeliveryTerms(db, address);
    expect(terms).toEqual({ ok: true, areaId: 'area', minimumOrderPaise: 50000, deliveryFeePaise: 1000 });
    expect(deliveryOrderBlocker(terms, 60000)).toMatch(/delivery fee/i);
  });

  it.each([null, '', ' ', false, [], {}, '-1', '1.5'])('fails closed on malformed fee %j', async (fee) => {
    const terms = await checkDeliveryTerms(client({ data: [{ area_id: 'area', minimum_order_paise: 0, delivery_fee_paise: fee }], error: null }), address);
    expect(terms).toMatchObject({ ok: false, code: 'database_unavailable' });
  });

  it.each([null, '', false])('fails closed on malformed minimum %j', async (minimum) => {
    const terms = await checkDeliveryTerms(client({ data: [{ area_id: 'area', minimum_order_paise: minimum, delivery_fee_paise: 0 }], error: null }), address);
    expect(terms).toMatchObject({ ok: false, code: 'database_unavailable' });
  });

  it('distinguishes unavailable coverage from a database error', async () => {
    expect(await checkDeliveryTerms(client({ data: [], error: null }), address)).toMatchObject({ ok: false, code: 'unavailable' });
    expect(await checkDeliveryTerms(client({ data: null, error: {} }), address)).toMatchObject({ ok: false, code: 'database_unavailable' });
    expect(await checkDeliveryTerms(client({ data: [], error: null }), { ...address, pincode: '8000' })).toMatchObject({ ok: false, code: 'address_required' });
  });
});
