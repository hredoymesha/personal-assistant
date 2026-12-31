/** Dates are stored as local calendar strings "YYYY-MM-DD" to avoid timezone drift. */
export type DateStr = string;

const pad = (n: number) => String(n).padStart(2, '0');

/** Order of stored dates and times; localeCompare took seconds on the phone with thousands of records. */
export const compareStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function toDateStr(d: Date): DateStr {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "YYYY-MM-DD HH:MM" on the phone's clock. */
export function toLocalStamp(d: Date): string {
  return `${toDateStr(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "HH:MM" on the phone's clock. */
export const timeNow = () => toLocalStamp(new Date()).slice(11);

/** A stored UTC timestamp shown on the phone's clock. */
export function localStampOf(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.replace('T', ' ').slice(0, 16) : toLocalStamp(d);
}

export function isValidDateStr(s: unknown): s is DateStr {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function addDays(s: DateStr, n: number): DateStr {
  const [y, m, d] = s.split('-').map(Number);
  return toDateStr(new Date(y, m - 1, d + n));
}

export function addMonths(s: DateStr, n: number): DateStr {
  const [y, m, d] = s.split('-').map(Number);
  const target = new Date(y, m - 1 + n, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(d, last)); // Jan 31 + 1 month -> Feb 28/29
  return toDateStr(target);
}

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** "2026-12" as "December 2026". */
export function monthTitle(month: string): string {
  return `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
}

/** "30 Dec", with the year when it is not the one of `today`. */
export function shortDate(s: DateStr, today: DateStr): string {
  const day = `${dayOf(s)} ${MONTH_NAMES[Number(s.slice(5, 7)) - 1].slice(0, 3)}`;
  return s.slice(0, 4) === today.slice(0, 4) ? day : `${day} ${s.slice(0, 4)}`;
}

export function dayOf(s: DateStr): number {
  return Number(s.slice(8, 10));
}

/** The given day in the same month, or the month's last day when it is shorter. */
export function withDay(s: DateStr, day: number): DateStr {
  const [y, m] = s.split('-').map(Number);
  return toDateStr(new Date(y, m - 1, Math.min(day, new Date(y, m, 0).getDate())));
}

export function isValidTimeStr(s: unknown): s is string {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

/**
 * Reads a time the way people type it on a phone, "4:15", "4.15", "16:15", "4:15 pm", "9 pm" or with
 * Bengali digits, and returns it as "HH:mm". Null if it isn't a real time. A bare "9" could be
 * morning or night, so without am/pm the minutes are still needed.
 */
export function parseTimeInput(input: string): string | null {
  const text = input.trim().toLowerCase().replace(/[০-৯]/g, (digit) => String('০১২৩৪৫৬৭৮৯'.indexOf(digit)));
  const m = /^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/.exec(text);
  if (!m || (m[2] === undefined && !m[3])) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2] ?? 0);
  if (m[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (m[3] === 'pm' ? 12 : 0);
  }
  const out = `${pad(hour)}:${pad(minute)}`;
  return isValidTimeStr(out) ? out : null;
}

export interface CalendarDay {
  dateStr: DateStr;
  day: number;
  isCurrentMonth: boolean;
}

export function getMonthCalendarGrid(year: number, month: number): CalendarDay[] {
  // month is 1-based (1=Jan, 12=Dec)
  const firstDayOfWeek = new Date(year, month - 1, 1).getDay(); // 0 = Sunday
  const daysInMonth = new Date(year, month, 0).getDate();
  const daysInPrevMonth = new Date(year, month - 1, 0).getDate();

  const grid: CalendarDay[] = [];

  for (let i = firstDayOfWeek - 1; i >= 0; i--) {
    const d = daysInPrevMonth - i;
    const prevDate = new Date(year, month - 2, d);
    grid.push({
      dateStr: toDateStr(prevDate),
      day: d,
      isCurrentMonth: false,
    });
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const curDate = new Date(year, month - 1, d);
    grid.push({
      dateStr: toDateStr(curDate),
      day: d,
      isCurrentMonth: true,
    });
  }

  const remainder = grid.length % 7;
  if (remainder > 0) {
    const needed = 7 - remainder;
    for (let d = 1; d <= needed; d++) {
      const nextDate = new Date(year, month, d);
      grid.push({
        dateStr: toDateStr(nextDate),
        day: d,
        isCurrentMonth: false,
      });
    }
  }

  return grid;
}

export function getDateRangePreset(
  preset: 'this_month' | 'last_7_days' | 'last_30_days',
  referenceDate: DateStr
): { from: DateStr; to: DateStr } {
  const [y, m] = referenceDate.split('-').map(Number);
  if (preset === 'this_month') {
    return { from: `${y}-${pad(m)}-01`, to: referenceDate };
  }
  if (preset === 'last_7_days') {
    return { from: addDays(referenceDate, -6), to: referenceDate };
  }
  return { from: addDays(referenceDate, -29), to: referenceDate };
}
