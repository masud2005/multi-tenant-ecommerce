import { Transform } from 'class-transformer';

/**
 * Query-string boolean. Reads the RAW value, because implicit conversion turns
 * the string "false" into `true`. Accepts true/false/1/0/yes/no; anything
 * else becomes undefined (filter not applied).
 */
export function ToBoolean() {
  return Transform(
    ({ obj, key }: { obj: Record<string, unknown>; key: string }) => {
      const raw = obj[key];
      if (typeof raw === 'boolean') return raw;
      // Query values arrive as strings; anything else is not a usable flag
      if (typeof raw !== 'string' && typeof raw !== 'number') return undefined;
      const v = String(raw).trim().toLowerCase();
      if (['true', '1', 'yes', 'on'].includes(v)) return true;
      if (['false', '0', 'no', 'off'].includes(v)) return false;
      return undefined;
    },
  );
}

/**
 * Comma separated (or repeated) query parameter as a trimmed, de-duplicated
 * string array: `?sizes=M,L` or `?sizes=M&sizes=L`.
 */
export function ToStringList() {
  return Transform(
    ({ obj, key }: { obj: Record<string, unknown>; key: string }) => {
      const raw = obj[key];
      if (raw === undefined || raw === null || raw === '') return undefined;
      const parts = (Array.isArray(raw) ? raw : [raw])
        .flatMap((v) => String(v).split(','))
        .map((v) => v.trim())
        .filter(Boolean);
      return parts.length ? Array.from(new Set(parts)) : undefined;
    },
  );
}

/** Trim a string query parameter; empty becomes undefined. */
export function ToTrimmed() {
  return Transform(
    ({ obj, key }: { obj: Record<string, unknown>; key: string }) => {
      const raw = obj[key];
      if (typeof raw !== 'string' && typeof raw !== 'number') return undefined;
      const v = String(raw).trim();
      return v === '' ? undefined : v;
    },
  );
}
