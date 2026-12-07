/** Live store shipping config from Admin → Shipping (tenant.settings.shipping) */

export type StoreShippingSettings = {
  insideDhaka: number;
  outsideDhaka: number;
  freeDeliveryThreshold?: number;
  insideDhakaEst?: string;
  outsideDhakaEst?: string;
  pickup: boolean;
}

export function parseStoreShipping(raw: unknown): StoreShippingSettings | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  const sh = raw as Record<string, unknown>;
  const parseNumber = (value: unknown) => {
    if (typeof value !== 'number' && typeof value !== 'string') return undefined;
    if (typeof value === 'string' && !value.trim()) return undefined;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : undefined;
  };

  const insideDhaka = parseNumber(sh.insideDhaka);
  const outsideDhaka = parseNumber(sh.outsideDhaka);
  const thresholdValue = sh.freeDeliveryThreshold ?? sh.freeShippingThreshold;
  const freeDeliveryThreshold =
    thresholdValue === undefined || thresholdValue === null || thresholdValue === ''
      ? undefined
      : parseNumber(thresholdValue);

  if (
    insideDhaka === undefined ||
    outsideDhaka === undefined ||
    (thresholdValue !== undefined &&
      thresholdValue !== null &&
      thresholdValue !== '' &&
      freeDeliveryThreshold === undefined)
  ) {
    return null;
  };

  const insideDhakaEst =
    typeof sh.insideDhakaEst === 'string' && sh.insideDhakaEst.trim()
      ? sh.insideDhakaEst.trim()
      : undefined;
  const outsideDhakaEst =
    typeof sh.outsideDhakaEst === 'string' && sh.outsideDhakaEst.trim()
      ? sh.outsideDhakaEst.trim()
      : undefined;

  return {
    insideDhaka,
    outsideDhaka,
    ...(freeDeliveryThreshold !== undefined && { freeDeliveryThreshold }),
    ...(insideDhakaEst && { insideDhakaEst }),
    ...(outsideDhakaEst && { outsideDhakaEst }),
    pickup: sh.pickup === true,
  };
}

export function isInsideDhakaDistrict(district: string) {
  return (district || '').trim().toLowerCase() === 'dhaka';
}

/** Delivery fee for a district given live admin rates + free-delivery threshold */
export function storeDeliveryFee(
  shipping: StoreShippingSettings,
  district: string,
  subtotal: number
): number | null {
  if (!district.trim()) return null;

  const freeUnlocked =
    (shipping.freeDeliveryThreshold ?? 0) > 0 &&
    subtotal >= (shipping.freeDeliveryThreshold ?? 0);
  if (freeUnlocked) return 0;
  return isInsideDhakaDistrict(district)
    ? shipping.insideDhaka
    : shipping.outsideDhaka;
}

export function storeDeliveryEstimate(
  shipping: StoreShippingSettings,
  district: string,
  method: 'standard' | 'pickup' = 'standard'
): string | undefined {
  if (method === 'pickup' || !district.trim()) return undefined;
  return isInsideDhakaDistrict(district)
    ? shipping.insideDhakaEst
    : shipping.outsideDhakaEst;
}
