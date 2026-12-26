import { countOf } from './plural';

export const PAGE_SIZE = 50;
/** Most rows of one list on the screen. The phone runs out of memory somewhere above 2,000. */
export const MAX_ROWS = 300;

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

/** Full pages, also for a list that starts with a few rows, so its parts begin where they should. */
export function nextLimit(opened: number): number {
  return (Math.floor(opened / PAGE_SIZE) + 1) * PAGE_SIZE;
}

export type Page<T> = { visible: T[]; total: number; hidden: number; nextCount: number; caption: string | null };

export function pageOf<T>(items: readonly T[], limit: number, one: string, many?: string): Page<T> {
  const total = items.length;
  const visible = items.slice(0, Math.max(0, limit));
  const hidden = total - visible.length;
  const start = partStart(visible.length);
  const caption = total <= PAGE_SIZE ? null
    : start ? `Showing ${start + 1} to ${visible.length} of ${countOf(total, one, many)}`
    : hidden === 0 ? `Showing all ${countOf(total, one, many)}`
    : `Showing ${visible.length} of ${countOf(total, one, many)}`;
  return { visible, total, hidden, nextCount: Math.min(nextLimit(visible.length) - visible.length, hidden), caption };
}

/** Where the part on the screen starts when this many rows are opened. */
export function partStart(opened: number): number {
  return Math.max(0, Math.ceil(opened / MAX_ROWS) - 1) * MAX_ROWS;
}

/** The rows of that part, and the kept ones (being edited or just added) wherever they are in the list. */
export function rowsOf<T extends { id: string }>(items: readonly T[], opened: number, keep: readonly (string | null)[] = []): T[] {
  const start = partStart(opened);
  const kept = (from: number, to?: number) => keep.some(Boolean) ? items.slice(from, to).filter((x) => keep.includes(x.id)) : [];
  return [...kept(0, start), ...items.slice(start, opened), ...kept(opened)];
}
