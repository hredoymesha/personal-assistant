import { countOf } from './plural';

export const PAGE_SIZE = 50;

/** How far a list is opened, tied to the filter it was opened under, so a new filter starts again at one page. */
export type Paging = { key: string; limit: number };

export function firstPage(key: string): Paging {
  return { key, limit: PAGE_SIZE };
}

/** Any change of filter, even back to an earlier one, starts again at one page. */
export function withKey(paging: Paging, key: string): Paging {
  return paging.key === key ? paging : firstPage(key);
}

export function limitFor(paging: Paging, key: string): number {
  return paging.key === key ? paging.limit : PAGE_SIZE;
}

export function showMore(paging: Paging, key: string): Paging {
  return { key, limit: limitFor(paging, key) + PAGE_SIZE };
}

export type Page<T> = { visible: T[]; total: number; hidden: number; nextCount: number; caption: string | null };

export function pageOf<T>(items: readonly T[], limit: number, one: string, many?: string): Page<T> {
  const total = items.length;
  const visible = items.slice(0, Math.max(0, limit));
  const hidden = total - visible.length;
  const caption = total <= PAGE_SIZE ? null
    : hidden === 0 ? `Showing all ${countOf(total, one, many)}`
    : `Showing ${visible.length} of ${countOf(total, one, many)}`;
  return { visible, total, hidden, nextCount: Math.min(PAGE_SIZE, hidden), caption };
}
