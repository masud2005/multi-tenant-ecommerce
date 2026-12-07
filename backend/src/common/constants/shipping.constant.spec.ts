import { parseStoreShippingSettings } from './shipping.constant';

describe('parseStoreShippingSettings', () => {
  it('returns null when the required regional rates are absent', () => {
    expect(parseStoreShippingSettings(undefined)).toBeNull();
    expect(parseStoreShippingSettings({ insideDhaka: 70 })).toBeNull();
  });

  it('preserves configured values without inventing a free-delivery threshold', () => {
    expect(
      parseStoreShippingSettings({
        insideDhaka: '80',
        outsideDhaka: 160,
        pickup: true,
      }),
    ).toEqual({
      insideDhaka: 80,
      outsideDhaka: 160,
      pickup: true,
    });
  });

  it('rejects invalid configured rates', () => {
    expect(
      parseStoreShippingSettings({
        insideDhaka: -1,
        outsideDhaka: 160,
      }),
    ).toBeNull();
  });
});
