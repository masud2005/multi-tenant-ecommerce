export interface StoreShippingSettings {
  insideDhaka: number;
  outsideDhaka: number;
  freeDeliveryThreshold?: number;
  pickup: boolean;
}

export function parseStoreShippingSettings(
  value: unknown,
): StoreShippingSettings | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;

  const raw = value as Record<string, unknown>;
  const parseRate = (input: unknown) => {
    if (typeof input !== 'number' && typeof input !== 'string')
      return undefined;
    if (typeof input === 'string' && !input.trim()) return undefined;
    const rate = Number(input);
    return Number.isFinite(rate) && rate >= 0 ? rate : undefined;
  };

  const insideDhaka = parseRate(raw.insideDhaka);
  const outsideDhaka = parseRate(raw.outsideDhaka);
  const thresholdValue = raw.freeDeliveryThreshold ?? raw.freeShippingThreshold;
  const freeDeliveryThreshold =
    thresholdValue === undefined ||
    thresholdValue === null ||
    thresholdValue === ''
      ? undefined
      : parseRate(thresholdValue);

  if (
    insideDhaka === undefined ||
    outsideDhaka === undefined ||
    (thresholdValue !== undefined &&
      thresholdValue !== null &&
      thresholdValue !== '' &&
      freeDeliveryThreshold === undefined)
  ) {
    return null;
  }

  return {
    insideDhaka,
    outsideDhaka,
    ...(freeDeliveryThreshold !== undefined && { freeDeliveryThreshold }),
    pickup: raw.pickup === true,
  };
}
