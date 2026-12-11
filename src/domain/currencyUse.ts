import type { AppData } from './types';

function collect(value: unknown, out: Set<string>, depth: number) {
  if (depth > 6 || typeof value !== 'object' || value === null) return;
  if (Array.isArray(value)) {
    for (const item of value) collect(item, out, depth + 1);
    return;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.currency === 'string') out.add(record.currency);
  for (const key of Object.keys(record)) {
    if (typeof record[key] === 'object') collect(record[key], out, depth + 1);
  }
}

/**
 * Every currency a saved record or a Trash item still uses. A custom currency in this set must
 * stay in settings.customCurrencies, or restoring from Trash and loading the data would fail.
 */
export function currenciesInUse(data: AppData): Set<string> {
  const out = new Set<string>();
  const { settings: _settings, ...records } = data;
  collect(records, out, 0);
  return out;
}
