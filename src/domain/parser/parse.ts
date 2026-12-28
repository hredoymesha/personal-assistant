import { addDays, isValidDateStr, parseTimeInput } from '../dates';
import { DEFAULT_CURRENCY, normalizeDigits } from '../money';
import type { Priority, Recurrence } from '../types';
import { CURRENCY_QUESTION, extractAmount, plainTaka, type AmountChoice, type AmountOut } from './amount';
import { kindDoubt } from './doubt';
import {
  AHEAD_WORDS, COUNTED_ITEM_WORDS, CURRENCY_WORDS, DATE_WORDS, EDGE_STOPWORDS, ENGLISH_PERIOD_WORDS, ENTRY_JOINERS, EXPENSE_CATEGORY_WORDS, EXPENSE_WORDS, FILLER_WORDS, GAVE_WORDS, HALF_WORDS,
  LETTER, NOTE_VERBS, NOUN_ENDING, OTHER_CURRENCY_WORDS, OTHER_MONEY_WORDS, PERIOD_WORDS, PRICE_VERBS, REMINDER_WORDS, SCALE_WORDS, SCHOOL_FEE_WORDS, STILL_TO_PAY_WORDS, TAKE_BACK_WORDS, TASK_WORDS, UNIT_WORDS, WEEKDAYS, alt, rx, rxAll, type Period,
} from './lexicon';
import { VALUE, WORD, numbersFromWords } from './numberWords';
import { take, takeAll, type Scan } from './scan';
import { takeDelay, takePriority, takeRepeat } from './taskWords';
import { tidyWords } from './tidyWords';
import { takeWrittenDates, type WrittenDates } from './writtenDates';

export type CommandKind = 'expense' | 'task' | 'reminder';
export type DraftField = 'kind' | 'title' | 'amount' | 'currency' | 'date' | 'time' | 'category';

/** Editable result of parsing. Nothing here is saved; see draft.ts for validation and conversion. */
export interface CommandDraft {
  original: string;
  kind: CommandKind | null;
  /** One candidate with no `kind` means "it reads like this, but check with the user". */
  candidates: CommandKind[];
  title: string;
  amountText: string;
  amountChoices: AmountChoice[];
  currency: string | null;
  date: string | null;
  time: string | null;
  /** Offered as buttons when the sentence leaves am or pm open. */
  timeChoices: string[];
  category: string | null;
  priority: Priority;
  recurrence: Recurrence;
  /** "in 2 hours": `fillDay` turns it into a date and a time. */
  inMinutes?: number;
  assumptions: string[];
  /** Why a field is unresolved (shown only while that field is still empty/invalid). */
  questions: Partial<Record<DraftField, string>>;
}

export type ParseResult = { ok: true; draft: CommandDraft } | { ok: false; error: string; original: string };

export const MAX_COMMAND_LENGTH = 500;
export const DATE_QUESTION = 'Which date?';
export const SUPPORTED_HELP = 'Try "I spent 120 taka on transport yesterday", "Remind me to pay the bill tomorrow" or "Add a task to buy groceries".';

const L = LETTER;

const HOURS = 'one two three four five six seven eight nine ten eleven twelve'.split(' ');
const MINUTES = ['', 'oh five', 'ten', 'fifteen', 'twenty', 'twenty five', 'thirty', 'thirty five', 'forty', 'forty five', 'fifty', 'fifty five'];
const MINUTE_BODY = MINUTES.slice(1).reverse().join('|').replace(/ /g, '[\\s-]+');
/** "eight pm", "seven thirty p.m.", "at eight tomorrow", but not "at five star hotel". */
const HOUR_WORD_RE = new RegExp(
  `(?<![\\p{L}\\p{M}\\p{N}-])(at\\s+)?(?<!(?:${MINUTE_BODY}|${HOURS.join('|')}|oh)[\\s-]+)(${HOURS.join('|')})(?:[\\s-]+(${MINUTE_BODY}))?` +
  `(?=(\\s*(?:[ap]\\.?\\s?m|o\\s?'?\\s?clock)(?![\\p{L}\\p{N}]))|\\s*(?:$|[.,]|(?:today|tonight|tomorrow|in\\s+the|every)(?![\\p{L}]))|\\s+(?:to|for|about|and)\\s+(?!(?:${HOURS.join('|')})(?![\\p{L}])))`, 'giu',
);
/** "eight seventeen pm", "রাত আটটায়", "sokal dosh tay": a time, but not one that is read. */
const WORD_TIME_RE = new RegExp(
  `(?<![${L}])(?:at\\s+)?(?:${WORD}[\\s-]+)+(?:[ap]\\.?\\s?m|o\\s?'?\\s?clock)(?![${L}])` +
  `|(?<![${L}])(?:${alt(Object.values(PERIOD_WORDS).flat())}\\s*)?${WORD}\\s*(?:টায়|টার\\s+(?:সময়|দিকে)|tay|tar\\s+(?:somoy|dike))(?![${L}])` +
  `|${alt(Object.values(PERIOD_WORDS).flat().filter((w) => !/(?:ে|য়|[ey])$/.test(w.normalize('NFC'))))}\\s*${WORD}\\s*(?:টা|টে|ta|te)(?:\\s+${WORD}\\s*(?:মিনিটে?|minute?e?))?(?![${L}])`.normalize('NFC'),
  'iu',
);

/** "সোয়া-৩০০", the way voice typing writes it. */
const HALF_DASH_RE = new RegExp(`(${HALF_WORDS.flatMap(([, ws]) => ws).join('|')})-(?=\\d)`.normalize('NFC'), 'giu');

function normalizeInput(s: string): string {
  return tidyWords(plainTaka(normalizeDigits(s.normalize('NFC'))))
    .replace(/(?<=\p{L})’(?=\p{L})/gu, "'") // don’t
    .replace(/[।!?;"“”‘’()]/g, ' ')
    // ".5" typed on a phone keypad means 0.5; "10.30" and "Rs.5" are left alone.
    .replace(/(^|\s|[৳$€£₹¥])\.(\d)/gu, '$10.$2')
    .replace(HALF_DASH_RE, '$1 ')
    .replace(HOUR_WORD_RE, (m, at: string | undefined, h: string, min: string | undefined, half: string | undefined) => {
      if (!at && !half) return m;
      const minute = MINUTES.indexOf((min ?? '').toLowerCase().replace(/[\s-]+/, ' ')) * 5;
      return `${at ?? ''}${HOURS.indexOf(h.toLowerCase()) + 1}${min ? `:${String(minute).padStart(2, '0')}` : ''}`;
    })
    .replace(/(?<![\p{L}\p{M}])at (noon|midnight)(?![\p{L}\p{M}])/giu, 'at 12 $1')
    // "8:00 p.m.", "8 P.M" and "8 o'clock", the way voice typing writes them.
    .replace(/(\d)\s*([ap])(?:\.\s?|\s)m(?![\p{L}\p{M}\p{N}])\.?/giu, '$1 $2m')
    .replace(/(?:(?<![\p{L}\p{M}\p{N}])at\s+)?(?<![\d:.])(\d{1,2}(?:[:.][0-5]\d)?)\s*o\s?'?\s?clock(?![\p{L}\p{M}\p{N}])/giu, 'at $1')
    .replace(/\.(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------- time ----------
function periodHour(h: number, p: Period): number | null {
  switch (p) {
    case 'morning': return h >= 1 && h <= 11 ? h : null;
    case 'noon': return h === 12 ? 12 : h === 11 ? 11 : h >= 1 && h <= 3 ? h + 12 : null;
    case 'afternoon': return h === 12 ? 12 : h >= 1 && h <= 6 ? h + 12 : null;
    case 'evening': return h >= 5 && h <= 8 ? h + 12 : null;
    case 'night': return h >= 7 && h <= 11 ? h + 12 : h === 12 ? 0 : h >= 1 && h <= 4 ? h : null;
  }
}
const hhmm = (h: number, m: number) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
const PERIOD_ALT = Object.values(PERIOD_WORDS).flat();
const PERIOD_BODY = alt(PERIOD_ALT).replace(`(?<![${L}])`, '');
const CLOCK = '\\d{1,2}(?:[:.][0-5]\\d)?';
/** "half past 8 pm", "7 ta 15 te", "রাত বারোটায়": reading only the hour would set the wrong time. */
const SPLIT_TIME_RE = new RegExp(
  `(?<![${L}])(?:at\\s+)?(?:half\\s+past|quarter\\s+(?:past|to))\\s+${CLOCK}(?:\\s*(?:am|pm))?(?![${L}])` +
  `|(?<![${L}])(?:${PERIOD_BODY}\\s*)?(?:সাড়ে|পৌনে|সোয়া|sare|saare|poune|soya)\\s+(?:${CLOCK}|${WORD})\\s*(?:টায়|টার|টা|tay|ta)(?![${L}])`.normalize('NFC') +
  `|(?<![${L}])(?:${PERIOD_BODY}\\s*)?${CLOCK}\\s*(?:টায়|টা|tay|ta)\\s+\\d{1,2}\\s*(?:মিনিটে|মিনিট|minute|min|te|e)(?![${L}])`.normalize('NFC') +
  `|(?<![${L}])${PERIOD_BODY}\\s+[\\p{L}\\p{M}]+(?:টায়|tay)(?![${L}])`.normalize('NFC'),
  'iu',
);
/** "at eleven" that was not read: a reminder must not lose it without a word. */
const AT_HOUR_WORD_RE = new RegExp(`(?<![${L}])at\\s+(?:${HOURS.join('|')})(?![${L}])`, 'iu');
/** "রাতে ১২ জনের", "রাতে ১২ হাজার": no hour in front of these, though "রাত ১২টা" is one. */
const NO_HOUR = alt([...UNIT_WORDS.filter((w) => !['ta', 'টা', 'am', 'pm'].includes(w)), ...CURRENCY_WORDS.BDT, ...SCALE_WORDS.flatMap(([, ws]) => ws)], NOUN_ENDING).replace(`(?<![${L}])`, '');
const MIDNIGHT_RE = new RegExp(
  `${alt(PERIOD_WORDS.night)}\\s*(?:12(?:[:.][0-5]\\d)?(?!:?\\d|[.,]\\d)|(?:baro|বারো)(?=(?:\\s*(?:টায়|টার|টা|tay|tar|ta))?(?![${L}])))(?!\\s*${NO_HOUR})`.normalize('NFC'),
  'iu',
);
const PERIOD_BY_WORD = new Map([PERIOD_WORDS, ENGLISH_PERIOD_WORDS].flatMap((list) =>
  (Object.entries(list) as [Period, string[]][]).flatMap(([p, ws]) => ws.map((w) => [w.normalize('NFC').toLowerCase(), p] as const))));
const periodOf = (w: string) => PERIOD_BY_WORD.get(w.normalize('NFC').toLowerCase())!;
/** The hour on a 24-hour clock, or null when it does not fit that part of the day. */
function hourIn(h: number, word: string): number | null {
  const p = periodOf(word);
  if (h === 0) return p === 'night' ? 0 : null;
  if (/^tonight$/i.test(word) && h % 12 >= 5) return (h % 12) + 12;
  return h > 12 ? (periodHour(h - 12, p) === h ? h : null) : periodHour(h, p);
}
const NIGHT_RE = rx([...PERIOD_WORDS.night, ...ENGLISH_PERIOD_WORDS.night]);
const ANY_PERIOD = alt([...PERIOD_BY_WORD.keys()]);
const CLOCK_PARTS = '(2[0-3]|[01]?\\d)(?:[:.]([0-5]\\d))?(?![\\d:]|\\.\\d)';
const TAY = '(?:টায়|টার(?:\\s+(?:সময়|দিকে))?|tay|tae|tar\\s+(?:somoy|dike))';
const HOUR_IN_WORDS = [...VALUE].filter(([, n]) => Number.isInteger(n) && n <= 12).map(([w]) => w).sort((a, b) => b.length - a.length).join('|');
/** "রাত আটটায়", "sokal dosh tay" */
const PERIOD_WORD_HOUR_RE = new RegExp(`(${ANY_PERIOD}\\s*)(${HOUR_IN_WORDS})(?=\\s*${TAY}(?![${L}]))`.normalize('NFC'), 'giu');
/** "রাত আটটা" can be a time or eight of something, and "আটটায়" does not say which half of the day. */
const MAYBE_HOUR_RE = new RegExp(`^(?:(${ANY_PERIOD})\\s*)?(?:(${HALF_WORDS.flatMap(([, ws]) => ws).join('|')})\\s+)?(\\d{1,2}|${HOUR_IN_WORDS})\\s*(?:টা|টে|ta|te|${TAY})$`.normalize('NFC'), 'iu');
/** "9:30" is open, "09:30" and "17:30" are not. */
const isTwelveHour = (h: string) => !h.startsWith('0') && Number(h) <= 12;
const bothHalves = (h: number, m = 0) => (h >= 1 && h <= 12 ? [hhmm(h % 12, m), hhmm((h % 12) + 12, m)] : []);
const HALF_RE = rx(HALF_WORDS.flatMap(([, ws]) => ws));
/** সাড়ে ৮টায় is 8:30, পৌনে ৮টায় is 7:45. */
function hourChoices(said: string): string[] {
  const m = said.match(MAYBE_HOUR_RE);
  if (!m) return [];
  const part = HALF_WORDS.find(([, ws]) => ws.some((w) => w.normalize('NFC') === m[2]?.toLowerCase()))?.[0] ?? 0;
  const said24 = VALUE.get(m[3].toLowerCase()) ?? Number(m[3]), hh = m[1] ? hourIn(said24, m[1]) : said24;
  if (hh === null || hh < 1 || (m[1] && hh < 5) || said24 > 12) return [];
  const at = hh * 60 + part * 60, h = Math.floor(at / 60), mm = at % 60;
  return m[1] ? [hhmm(h, mm)] : bothHalves(h || 12, mm);
}
/** "রাত ৮:০০", "রাতে ৮টায়", "tomorrow evening at 7:30" */
const PERIOD_FIRST_RE = new RegExp(
  `(?:(?<![${L}])(?:in\\s+the|this|at)\\s+)?(${ANY_PERIOD})\\s*,?\\s*(?=at\\s|\\d{1,2}:|\\d{1,2}(?:\\.\\d{2})?\\s*${TAY})(?:at\\s+)?${CLOCK_PARTS}(?:\\s*(?:${TAY}|টা|ta)(?![${L}]))?`.normalize('NFC'), 'giu',
);
/** "at 8 tonight", "8:00 tomorrow evening", "7:30 in the evening". Where money is possible, a bare "20 at night" is the amount. */
const periodLast = (mayBeAmount: boolean) => new RegExp(
  `(?:(?<![${L}])at\\s+|(?<![${L}\\d:.,])(?=\\d{1,2}:${mayBeAmount ? '' : '|\\d{1,2}\\s+(?:in|at|noon|midnight)(?![\\p{L}])'}))${CLOCK_PARTS}\\s*` +
  `(?:(?:in\\s+the|at|this|(today|tomorrow|yesterday))\\s+(${alt(Object.values(ENGLISH_PERIOD_WORDS).flat())})|(${alt(['tonight', 'noon', 'midnight'])}))`, 'giu',
);
const PERIOD_LAST_RE = periodLast(false), PERIOD_LAST_BY_MONEY_RE = periodLast(true);
const AT = `(?:(?<![${L}])at\\s+)?`;
const AM_PM_RE = new RegExp(`${AT}(?<![${L}\\d:.])(\\d{1,2})(?:[:.]([0-5]\\d))?\\s*(am|pm)(?![${L}])`, 'giu');
const CLOCK_RE = new RegExp(`${AT}(?<![\\d:.])([01]?\\d|2[0-3]):([0-5]\\d)(?![\\d:])(?:\\s*${TAY}(?![${L}]))?`.normalize('NFC'), 'giu');
const ANY_PERIOD_RE = new RegExp(ANY_PERIOD, 'iu');
const AT_DOT_RE = new RegExp(`(?<![${L}])at\\s+([01]?\\d|2[0-3])\\.([0-5]\\d)(?![\\d:.])`, 'giu');
const AT_HOUR_RE = new RegExp(`(?<![${L}])at\\s+(\\d{1,2})([:.]\\d{1,2})?(?![${L}\\d:])`, 'giu');
const hourTay = (part: string, suffix: string) => new RegExp(`${part}(?<![\\d:.,])(\\d{1,2})(?:[:.]([0-5]\\d))?\\s*${suffix}(?![${L}])`.normalize('NFC'), 'giu');
const HOUR_TAY_RE = hourTay(`(?:(${PERIOD_BODY})\\s*)?`, `(?:${TAY}|টা|ta)`);
/** "2 ta shirt" in an expense is a count. */
const EXPENSE_HOUR_TAY_RE = hourTay(`(?:(${PERIOD_BODY})\\s*)`, TAY);

/** `mixed`: something else is said too, so a time that is easy to misplace stays a question. */
function extractTime(st: Scan, kind: CommandKind | null, mixed = false): { time: string | null; question?: string; choices?: string[] } {
  const isExpense = kind === 'expense', mayBeAmount = isExpense || kind === null;
  const found: (string | { q: string; choices?: string[] })[] = [];
  const clockIn = (word: string, hour: string, minute: string | undefined, said: string) => {
    const hh = hourIn(Number(hour), word);
    found.push(hh === null ? { q: `"${said.trim()}" doesn't look like a valid time for that part of the day.` } : hhmm(hh, Number(minute ?? 0)));
    return /^tonight$/i.test(word) ? ' tonight ' : ' '; // still needed for the date
  };
  st.rest = st.rest.replace(PERIOD_WORD_HOUR_RE, (_m, part, hour) => `${part}${VALUE.get(hour.toLowerCase())}`);
  const split = take(st, SPLIT_TIME_RE) ?? (mayBeAmount ? null : take(st, WORD_TIME_RE));
  if (split) {
    const said = split[0].trim(), choices = hourChoices(said);
    if (choices.length === 1 && !mixed && HALF_RE.test(said) && ![SPLIT_TIME_RE, WORD_TIME_RE].some((re) => re.test(st.rest))) found.push(choices[0]); // সকাল সাড়ে দশটায়
    else found.push({ q: `"${said}" - ${choices.length ? 'tap the time, or write it in digits' : 'write the time in digits'}, like 20:30 or 8:30 pm.`, choices });
  }
  for (const m of takeAll(st, AM_PM_RE)) {
    const h = Number(m[1]), mm = Number(m[2] ?? 0);
    if (h < 1 || h > 12) found.push({ q: `"${m[0].trim()}" is not a valid 12-hour time.` });
    else found.push(hhmm((h % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0), mm));
  }
  // "this evening at 7" also says the day
  const thisDay = (m: string) => (/(?<![\p{L}])this\s/iu.test(m) ? 'today ' : '');
  st.rest = st.rest.replace(PERIOD_FIRST_RE, (m, word, h, min) => `${clockIn(word, h, min, m)}${thisDay(m)}`);
  st.rest = st.rest.replace(mayBeAmount ? PERIOD_LAST_BY_MONEY_RE : PERIOD_LAST_RE, (m, h, min, day, w1, w2) => `${clockIn(w1 ?? w2, h, min, m)}${day ?? thisDay(m)} `);
  for (const m of takeAll(st, CLOCK_RE)) {
    const h = Number(m[1]), word = st.rest.match(ANY_PERIOD_RE)?.[0];
    // "at 8:00 to attend the evening class" does not say which 8 it is.
    if (word && h >= 1 && h <= 12 && hourIn(h, word) !== h) found.push({ q: `"${m[0].trim()}" and "${word}" do not say if it is am or pm. Use 24-hour time like 20:00.`, choices: bothHalves(h, Number(m[2])) });
    else if (!word && !isExpense && isTwelveHour(m[1])) found.push({ q: `"${m[0].trim()}" can be am or pm. Pick one, or use 24-hour time like 21:30.`, choices: bothHalves(h, Number(m[2])) });
    else found.push(hhmm(h, Number(m[2])));
  }
  // "at 10.30" is a time; "10.30" alone stays an amount.
  for (const m of takeAll(st, AT_DOT_RE)) {
    const h = Number(m[1]), mm = Number(m[2]);
    found.push(!isExpense && isTwelveHour(m[1]) ? { q: `"${m[0].trim()}" can be am or pm. Pick one, or use 24-hour time like 21:30.`, choices: bothHalves(h, mm) } : hhmm(h, mm));
  }
  for (const m of takeAll(st, isExpense ? EXPENSE_HOUR_TAY_RE : HOUR_TAY_RE)) {
    const h = Number(m[2]), mm = Number(m[3] ?? 0);
    if (!m[1]) { found.push({ q: `"${m[0].trim()}" needs সকাল / বিকাল / রাত or am/pm.`, choices: /(?:টা|ta)$/iu.test(m[0].trim().normalize('NFC')) ? [] : bothHalves(h, mm) }); continue; }
    const hh = periodHour(h, periodOf(m[1]));
    found.push(hh === null ? { q: `"${m[0].trim()}" doesn't look like a valid time for that part of the day.` } : hhmm(hh, mm));
  }
  const bare = takeAll(st, AT_HOUR_RE);
  for (const m of bare) {
    // Valid "at 10:30" / "at 10.30" were taken above, so minutes left here mean the time is impossible.
    found.push({ q: m[2] ? `"${m[0].trim()}" is not a real time. Use 24-hour time like 17:00, or add am or pm.` : `"${m[0].trim()}" is ambiguous. Add am or pm, or use 24-hour time like 17:00.`, choices: m[2] ? [] : bothHalves(Number(m[1])) });
  }
  const unread = isExpense || found.length ? null : AT_HOUR_WORD_RE.exec(st.rest);
  if (unread) found.push({ q: `"${unread[0].trim()}" - write the time in digits, like 20:30 or 8:30 pm.` });
  if (!found.length) return { time: null };
  const q = found.find((f): f is { q: string; choices?: string[] } => typeof f !== 'string');
  if (q) return { time: null, question: q.q, choices: found.length === 1 ? q.choices : [] };
  const times = [...new Set(found as string[])];
  return times.length === 1 ? { time: times[0] } : { time: null, question: 'More than one time was mentioned. Pick one.' };
}

// ---------- dates ----------
const IN_DAYS_RE = new RegExp(`(?:(?<![${L}])in\\s+(\\d{1,3})\\s+days?(?![${L}])|(?<![${L}\\d])(\\d{1,3})\\s*(?:দিন|din)\\s*(?:পরে|পর|pore|por)(?![${L}]))`, 'giu');
const DAY_AFTER_TOMORROW_RE = rx(DATE_WORDS.dayAfterTomorrow), DAY_BEFORE_YESTERDAY_RE = rx(DATE_WORDS.dayBeforeYesterday), YESTERDAY_RE = rx(DATE_WORDS.yesterday), TOMORROW_RE = rx(DATE_WORDS.tomorrow), TODAY_RE = rx(DATE_WORDS.today);
const PORSHU_RE = rx(DATE_WORDS.porshu), BARE_KAL_RE = rx(DATE_WORDS.bareKal);
const weekdays = (before: string) => WEEKDAYS.map((names) => new RegExp(`(?:(?<![${L}])(${before}on|next|this|coming)\\s+)?${alt(names, true)}[${L}]*`, 'iu'));
const WEEKDAY_RES = weekdays(''), PAST_WEEKDAY_RES = weekdays('last|goto|গত|গেল|');

interface DateOut { date: string | null; bareKal: boolean; question?: string; assumption?: string }

/** "the 28th" with nothing that says if it is behind or ahead. */
function nearestWritten(st: Scan, today: string): WrittenDates {
  const behind: Scan = { rest: st.rest }, ahead: Scan = { rest: st.rest };
  const past = takeWrittenDates(behind, today, true), next = takeWrittenDates(ahead, today, false);
  const far = (d: string) => Math.abs(Date.parse(d) - Date.parse(today));
  const useNext = next.dates.length === 1 && (past.dates.length !== 1 || far(next.dates[0]) < far(past.dates[0]));
  st.rest = (useNext ? ahead : behind).rest;
  return useNext ? next : past;
}

/** `priced`: no kind was named, but there is a price, so a day can be behind or ahead. `ahead`: "পরশু" and "কাল" stay open. */
function extractDate(st: Scan, today: string, kind: CommandKind | null, priced: boolean, ahead: boolean): DateOut {
  const isExpense = kind === 'expense';
  const written = kind || priced ? takeWrittenDates(st, today, isExpense || priced) : nearestWritten(st, today);
  const dates = new Set(written.dates), { notes } = written;
  let bareKal = false, { unclear } = written;
  const add = (d: string) => dates.add(d);

  for (const m of takeAll(st, IN_DAYS_RE)) {
    add(addDays(today, Number(m[1] ?? m[2])));
  }
  if (take(st, DAY_AFTER_TOMORROW_RE)) add(addDays(today, 2));
  if (take(st, DAY_BEFORE_YESTERDAY_RE)) add(addDays(today, -2));
  if (take(st, YESTERDAY_RE)) add(addDays(today, -1));
  if (take(st, TOMORROW_RE)) add(addDays(today, 1));
  if (take(st, TODAY_RE)) add(today);

  const [y, mo, d] = today.split('-').map(Number);
  const todayWd = new Date(y, mo - 1, d).getDay();
  WEEKDAYS.forEach((names, wd) => {
    const m = take(st, (isExpense || priced ? PAST_WEEKDAY_RES : WEEKDAY_RES)[wd]);
    if (m && priced && !/^(next|coming|last|goto|গত|গেল)/i.test(m[0])) unclear = `"${names[0]}" can be the last one or the next one - pick the date.`;
    else if (m && (isExpense || priced) && !/^(next|coming)/i.test(m[0])) {
      const ago = (todayWd - wd + 7) % 7;
      if (!ago) { unclear = `"${names[0]}" can mean today or a week ago - pick the date.`; return; }
      add(addDays(today, -ago));
      notes.push(`"${names[0]}" was read as the last one before today - ${addDays(today, -ago)}.`);
    } else if (m) {
      const delta = (wd - todayWd + 7) % 7 || 7;
      const target = addDays(today, delta);
      add(target);
      notes.push(`"${names[0]}" was read as the next one after today - ${target}.`);
    }
  });
  if (take(st, PORSHU_RE)) {
    if (!kind || ahead) unclear = '"পরশু/porshu" can mean the day after tomorrow or the day before yesterday - pick the date.';
    else {
      add(addDays(today, isExpense ? -2 : 2));
      notes.push(`"পরশু" was read as the day ${isExpense ? 'before yesterday' : 'after tomorrow'}. Change it if needed.`);
    }
  }
  if (take(st, BARE_KAL_RE)) bareKal = true;

  if (unclear) return { date: null, bareKal: false, question: unclear };
  if (dates.size + (bareKal ? 1 : 0) > 1) return { date: null, bareKal: false, question: 'More than one date was mentioned. Pick one.' };
  if (dates.size === 1) return { date: [...dates][0], bareKal: false, assumption: notes[0] };
  return { date: null, bareKal };
}

/** "tomorrow at 9 am, no wait, make it the day after" */
const CHANGE_RE = new RegExp(`(?:${alt(TAKE_BACK_WORDS)}[\\s,]*)+(?:(?:make|change|move)\\s+(?:it|that)\\s+(?:to\\s+)?)?(?:for\\s+)?the\\s+(?:next\\s+)?day\\s+(after|before)\\s*$|(?<![${L}])(?:make|change|move)\\s+(?:it|that)\\s+(?:to\\s+)?the\\s+day\\s+(after|before)\\s*$`, 'iu');

function takeChange(st: Scan): 'after' | 'before' | null {
  const m = take(st, CHANGE_RE);
  return m ? ((m[1] ?? m[2]).toLowerCase() as 'after' | 'before') : null;
}

const NEW_TIME_RE = new RegExp(`(?:${alt(TAKE_BACK_WORDS)}[\\s,]*)+(?:make|change|move|set)\\s+(?:it|that)\\s+(?:(?:to|for|at)\\s+)?(\\d{1,2}(?:[:.][0-5]\\d)?(?:\\s*[ap]m)?)\\s*$`, 'iu');

/** "at 5 pm, no, make it 6 pm": the time said last counts. */
function takeNewTime(st: Scan): ReturnType<typeof extractTime> | null {
  const said = st.rest, m = take(st, NEW_TIME_RE);
  if (!m) return null;
  const before = extractTime({ rest: st.rest }, 'reminder');
  if (/^\d+$/.test(m[1]) && !before.time && !before.question) { // "call 2 people, no, make it 3"
    st.rest = said;
    return null;
  }
  return extractTime({ rest: `at ${m[1]}` }, 'reminder');
}

function applyChange(d: DateOut, change: 'after' | 'before', today: string): void {
  const step = change === 'after' ? 1 : -1;
  const clear = d.date === addDays(today, step); // the day after tomorrow, the day before yesterday
  d.question = clear ? undefined : d.question ?? `Which day is "the day ${change}"? Pick the date.`;
  d.date = clear ? addDays(today, 2 * step) : null;
}

// ---------- title / category ----------
function titleFrom(rest: string): string {
  const strip = (t: string) => t.replace(/^[\s,:;\-–—]+|[\s,:;\-–—]+$/g, '');
  const tokens = rest.split(/\s+/).map(strip).filter(Boolean);
  const isStop = (t: string) => EDGE_STOPWORDS.has(t.normalize('NFC').toLowerCase());
  while (tokens.length && isStop(tokens[0])) tokens.shift();
  while (tokens.length && isStop(tokens[tokens.length - 1])) tokens.pop();
  const t = tokens.join(' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const CATEGORY_RES = Object.entries(EXPENSE_CATEGORY_WORDS).map(([category, ws]) => [category, rx([...ws, ...(COUNTED_ITEM_WORDS[category] ?? [])], NOUN_ENDING)] as const);

/** চার is four, "এর ফলে" is "because of this", and ঘরের চাল is a roof. */
const LOOKS_ALIKE_RE = new RegExp(`(?<![${L}])(?:চার|(?:এর|যার|তার)\\s+ফলে|(?:ঘরের|বাড়ির|বাসার|টিনের|দোকানের)\\s+চাল(?:ের|ে|টা)?)(?![${L}])`.normalize('NFC'), 'gu');

function categoryFrom(said: string): { category: string | null; question?: string } {
  const title = said.replace(LOOKS_ALIKE_RE, ' ');
  const hits = CATEGORY_RES.filter(([, re]) => re.test(title)).map(([c]) => c);
  if (hits.length === 1) return { category: hits[0] };
  if (hits.length > 1) return { category: null, question: `"${title}" could be ${hits.join(' or ')} - pick a category.` };
  return { category: null, question: 'Which category?' };
}

// ---------- main ----------
const KIND_RES = { reminder: rx(REMINDER_WORDS, true), expense: rx(EXPENSE_WORDS, true), task: rx(TASK_WORDS, true) };
const STILL_TO_PAY_RE = rx(STILL_TO_PAY_WORDS), OTHER_MONEY_RE = rx(OTHER_MONEY_WORDS), TAKE_BACK_RE = rx(TAKE_BACK_WORDS);
export const AHEAD_RE = rx(AHEAD_WORDS);
const SCHOOL_FEE_RE = rxAll(SCHOOL_FEE_WORDS), NOTE_VERB_RE = rx(NOTE_VERBS);
export const PRICE_VERB_RE = rx(PRICE_VERBS);
export const isOtherMoney = (s: string) => OTHER_MONEY_RE.test(s.replace(SCHOOL_FEE_RE, ' '));
/** "to do water the plants", but not "to do with the car". */
const TO_DO_RE = /^(?:(?:please|also|and)\s+)*(?:(?:(?:i\s+)?(?:had|have|got)\s+)?a\s+|to\s+)?to do(?:\s+list)?\s+(?!(?:with|about|it|this|that|so)(?![\p{L}]))/iu;
const TITLE_VERBS = PRICE_VERBS.filter((w) => !GAVE_WORDS.includes(w)); // "বোনাস দিলাম" reads better whole
const EDGE_VERBS_RE = new RegExp(`^(?:${alt([...TITLE_VERBS, ...NOTE_VERBS])}\\s*)+|(?:\\s*${alt([...TITLE_VERBS, 'came'])}(?:\\s+me)?)+$`, 'giu');
/** "বিল ১৫০০ টাকা দিতে" lost its last word (হবে) to the speech service: not money spent yet. */
const UNFINISHED_RE = new RegExp(`(?<![${L}])(?:দিতে|করতে|কিনতে|dite|korte|kinte)\\s*$`.normalize('NFC'), 'iu');
/** "সুমনের কাছ থেকে" can be heard as "কাজ থেকে": a bare কাজ next to a price is not clearly a task. */
const LOOSE_TASK_RE = rx(['কাজ', 'kaaj', 'kaj'], true), TASK_NAME_RE = rx(TASK_WORDS.filter((w) => !['কাজ', 'kaaj', 'kaj'].includes(w)), true);
export const PRICE_NOTE = 'Read as an expense because a price was said.';
const TODAY_NOTE = 'No date was said, so today is used. Change it if needed.';
const REMIND_WHEN = 'When should I remind you?';
/** Only the plain "which day?" question; "kal" or midnight questions stay. */
const dayOpen = (d: CommandDraft) => !d.date && (d.questions.date === DATE_QUESTION || d.questions.date === REMIND_WHEN);
const KIND_QUESTION = 'Expense, task or reminder? No word like "spent", "task" or "remind" was found.';
const NOT_TITLE_RES = [rxAll(REMINDER_WORDS, true), rxAll(EXPENSE_WORDS, true), rxAll(TASK_WORDS, true), rxAll(FILLER_WORDS)];

const JOINED_RE = new RegExp(`${alt(ENTRY_JOINERS)}|,`, 'iu'), ANY_KIND_RE = rxAll([...REMINDER_WORDS, ...EXPENSE_WORDS, ...TASK_WORDS], true);
const PRICE_LIKE_RE = new RegExp(`(?<![\\d:.,/-])(?:1[3-9]|[2-9]\\d|\\d{3,})(?![\\d:/-]|\\s*(?:${alt(UNIT_WORDS)}|[ap]m))|${alt(Object.values(CURRENCY_WORDS).flat())}`, 'iu');
/** "remind me at 8 and 680 taka went on rickshaw" can hold two entries. */
const namesTwo = (text: string) => JOINED_RE.test(text) && (text.match(ANY_KIND_RE)?.length ?? 0) > 1;
const isMixed = (text: string) => namesTwo(text) || (JOINED_RE.test(text) && PRICE_LIKE_RE.test(numbersFromWords(text).text));

/** The price in a sentence that names no kind. Digits of a date next to it are not a second amount. */
function priceIn(text: string, today: string, customCurrencies: readonly string[]): AmountOut {
  const st: Scan = { rest: text };
  takeWrittenDates(st, today, true);
  return extractAmount(st, customCurrencies);
}

/** What one part of a longer sentence takes over from the parts around it. */
export interface Context { kind: CommandKind; date: string | null; /** the list names a plan somewhere else */ ahead?: boolean }

/**
 * Parse one pasted/typed command. Pure and local: `today` is the device's LOCAL calendar date
 * (YYYY-MM-DD) and all relative dates are computed from it. Anything missing or ambiguous is left
 * empty with a question, and a day or price that was read in one of two ways is told or offered as well.
 */
export const parseCommand = (input: string, today: string, customCurrencies: readonly string[] = []) => readCommand(input, today, customCurrencies);

export function readCommand(input: string, today: string, customCurrencies: readonly string[], context?: Context): ParseResult {
  if (!isValidDateStr(today)) return { ok: false, error: 'Internal error: invalid current date.', original: input };
  if (!input.trim()) return { ok: false, error: 'Type or paste a command first.', original: input };
  if (input.length > MAX_COMMAND_LENGTH) return { ok: false, error: `That is too long (max ${MAX_COMMAND_LENGTH} characters).`, original: input };

  const text = normalizeInput(input), ahead = context?.ahead || AHEAD_RE.test(text);
  const isRem = KIND_RES.reminder.test(text);
  const isExp = KIND_RES.expense.test(text);
  const mixed = !context && isMixed(text);
  const isTask = KIND_RES.task.test(text) || (!mixed && TO_DO_RE.test(text));

  let kind: CommandKind | null = null;
  let candidates: CommandKind[] = [];
  const questions: CommandDraft['questions'] = {};
  if (isRem) candidates.push('reminder');
  else if (isTask) candidates.push('task');
  if (isExp) candidates.push('expense');
  if (!candidates.length && context) candidates.push(context.kind);

  let priced = false, noted = false;
  if (!candidates.length) {
    if (!/\d/.test(numbersFromWords(text).text)) return { ok: false, error: `Not understood as an expense, task or reminder. ${SUPPORTED_HELP}`, original: input };
    // "চা বিস্কুট ৪০ টাকা": a price on its own is money spent
    const price = STILL_TO_PAY_RE.test(text) || isOtherMoney(text) || UNFINISHED_RE.test(text) ? null : priceIn(text, today, customCurrencies);
    // "রিকশায় ৫০০ না না ৬০০ টাকা" is a price even while it asks which one
    priced = !!price?.currency && (!!price.amountText || (price.choices.length === 2 && TAKE_BACK_RE.test(text)));
    // "medicine took 310": a price without its currency
    if (price?.question === CURRENCY_QUESTION && categoryFrom(text).category) {
      noted = !PRICE_VERB_RE.test(text) && NOTE_VERB_RE.test(text);
      priced = noted || PRICE_VERB_RE.test(text);
    }
    candidates = priced ? ['expense'] : ['expense', 'task'];
    if (priced) kind = 'expense';
    else questions.kind = KIND_QUESTION;
  } else if (candidates.length === 1) kind = candidates[0];
  else questions.kind = 'This mentions both an expense and a task/reminder. What should I create?';
  if (kind === 'task' && LOOSE_TASK_RE.test(text) && !TASK_NAME_RE.test(text) && extractAmount({ rest: text }, customCurrencies).currency) {
    kind = null;
    candidates = ['task', 'expense'];
    questions.kind = 'This has a price in it. Should it be a task or an expense?';
  }

  const st: Scan = { rest: kind === 'task' ? text.replace(TO_DO_RE, '') : text };
  const planned = kind === 'task' || kind === 'reminder';
  const repeat = planned ? takeRepeat(st) : 'none', recurrence = repeat ?? 'none';
  let inMinutes = planned ? takeDelay(st) : null;
  const change = takeChange(st), changed = planned && !change ? takeNewTime(st) : null;
  const timeOut = extractTime(st, kind, mixed);
  if (changed) Object.assign(timeOut, { time: null, question: undefined, choices: [] }, changed);
  const unnamed = kind === null && !isRem && !isTask ? priceIn(text, today, customCurrencies) : null;
  const dateOut: DateOut = repeat ? extractDate(st, today, kind, noted || (!!unnamed && (!!unnamed.amountText || unnamed.choices.length > 0)), mixed || (kind === 'expense' && ahead)) : { date: null, bareKal: false };
  if (change) applyChange(dateOut, change, today);
  if (priced && dateOut.date && dateOut.date > today) { // a price for a later day is a bill to pay, or a plan
    priced = false;
    kind = null;
    candidates = ['expense', 'task'];
    questions.kind = KIND_QUESTION;
  }
  const wantsAmount = kind === 'expense' || kind === null;
  const amt: AmountOut = wantsAmount ? extractAmount(st, customCurrencies) : { amountText: '', currency: null, choices: [] };

  let priority = planned ? takePriority(st, true) : null;
  for (const re of NOT_TITLE_RES) takeAll(st, re);
  if (planned) priority ??= takePriority(st, false);
  const title = titleFrom(kind === 'expense' ? titleFrom(st.rest).replace(EDGE_VERBS_RE, ' ') : st.rest);

  const assumptions: string[] = [];
  if (amt.note) assumptions.push(amt.note);
  let date = dateOut.date;
  if (dateOut.assumption) assumptions.push(dateOut.assumption);
  if (dateOut.bareKal) {
    if (kind === 'task' || kind === 'reminder') {
      date = addDays(today, 1);
      assumptions.push('"কাল" can mean yesterday or tomorrow. Tomorrow is used for tasks and reminders. Change it if needed.');
    } else if (kind === 'expense' && !ahead) {
      date = addDays(today, -1);
      assumptions.push('"কাল" was read as yesterday. Change it if needed.');
    } else questions.date = '"কাল / kal" can mean yesterday or tomorrow - pick the date.';
  }
  if (dateOut.question) questions.date = dateOut.question;
  if (!date && !questions.date && context) date = context.date;
  if (timeOut.question) questions.time = timeOut.question;
  if (inMinutes && (timeOut.time || timeOut.question || dateOut.question || (date && date !== today))) {
    inMinutes = null;
    timeOut.time = null;
    questions.time = 'More than one time was mentioned. Pick one.';
  }
  if (kind !== 'expense' && date === today && (timeOut.time === '00:00' || MIDNIGHT_RE.test(text))) {
    date = null;
    questions.date = 'Midnight belongs to the next day. Pick the date.';
  } else if (kind !== 'expense' && date && timeOut.time && timeOut.time < '05:00' && NIGHT_RE.test(text) && !text.includes(date)) {
    date = null; // "tomorrow night at 2" is already the day after
    questions.date = `${timeOut.time} at night belongs to the next day. Pick the date.`;
  }
  if (amt.question) { questions[amt.amountText ? 'currency' : 'amount'] = amt.question; }
  const cat = kind === 'expense' || kind === null ? categoryFrom(title) : { category: null as string | null };
  if (cat.question) questions.category = cat.question;
  const doubt = isRem && isExp ? null : kindDoubt(input, text, kind, amt);
  if (doubt) {
    candidates = [kind ?? 'expense'];
    kind = null;
    questions.kind = doubt;
  }
  if (priced && kind === 'expense') assumptions.unshift(PRICE_NOTE);
  if (!title) questions.title = kind === 'expense' ? undefined : 'What is the task or reminder about?';
  if (!date && !questions.date) questions.date = kind === 'reminder' || inMinutes ? REMIND_WHEN : kind === 'task' && recurrence === 'none' ? undefined : DATE_QUESTION;

  const draft: CommandDraft = {
    original: input, kind, candidates, title,
    amountText: amt.amountText, amountChoices: amt.choices, currency: amt.currency, date, time: timeOut.time, timeChoices: timeOut.choices ?? [],
    category: cat.category, priority: priority ?? 'medium', recurrence, ...(inMinutes ? { inMinutes } : {}), assumptions, questions,
  };
  // One part of a longer sentence may still take its date from the others.
  return { ok: true, draft: context ? draft : spentToday(draft, today) };
}

/** Money is mostly noted the day it is spent, so an expense without a date is for today. */
export function spentToday(d: CommandDraft, today: string): CommandDraft {
  if (d.kind !== 'expense' || !dayOpen(d)) return d;
  const { date: _asked, ...questions } = d.questions;
  return { ...d, date: today, questions, assumptions: [...d.assumptions, TODAY_NOTE] };
}

/** "রাত দশটায় মনে করিয়ে দিও": the next time the clock shows 22:00. `now` is "HH:MM". */
export function nextTime(d: CommandDraft, today: string, now: string): CommandDraft {
  const time = d.time && parseTimeInput(d.time), daily = d.recurrence === 'daily';
  if ((d.kind !== 'reminder' && d.recurrence === 'none') || d.kind === 'expense' || !dayOpen(d) || !(time || (daily && !d.questions.time))) return d;
  const { date: _asked, ...questions } = d.questions;
  const later = !time || time > now;
  if (daily) return { ...d, date: later ? today : addDays(today, 1), questions };
  const note = `No day was said, so ${later ? 'today' : 'tomorrow'} is used because ${time} is ${later ? 'still ahead' : 'already past'}. Change it if needed.`;
  return { ...d, date: later ? today : addDays(today, 1), questions, assumptions: [...d.assumptions, note] };
}

/** "in 2 hours" from `now`, which can be past midnight. */
function afterDelay(d: CommandDraft, today: string, now: string): CommandDraft {
  if (!d.inMinutes || d.kind === 'expense') return d;
  const { date: _date, time: _time, ...questions } = d.questions;
  const { inMinutes, ...rest } = d;
  const at = Number(now.slice(0, 2)) * 60 + Number(now.slice(3)) + inMinutes;
  return { ...rest, date: addDays(today, Math.floor(at / 1440)), time: hhmm(Math.floor((at % 1440) / 60), at % 60), questions };
}

/** "meeting in 2 hours" names no kind. Once a task or reminder is picked, its time, repeat and priority are read too. */
export function asPlanned(d: CommandDraft, kind: 'task' | 'reminder', today: string): CommandDraft | null {
  const r = readCommand(d.original, today, [], { kind, date: null });
  return r.ok && (r.draft.inMinutes || r.draft.recurrence !== 'none') ? r.draft : null;
}

/** The dates the card fills in by itself, also after the kind is picked on the card. */
export const fillDay = (d: CommandDraft, today: string, now: string) => nextTime(spentToday(afterDelay(d, today, now), today), today, now);

const NAMES_CURRENCY_RE = rx([...Object.values(CURRENCY_WORDS).flat(), ...OTHER_CURRENCY_WORDS]);

/** The default currency from Settings goes to prices said without one, unless the sentence names another. */
export function fillCurrency(drafts: CommandDraft[], currency: string, customCurrencies: readonly string[] = []): CommandDraft[] {
  if (!drafts.length || drafts.some((d) => d.currency)) return drafts;
  const text = normalizeInput(drafts[0].original);
  if (NAMES_CURRENCY_RE.test(text) || (customCurrencies.length && rx([...customCurrencies]).test(text)) || (drafts.length === 1 && namesTwo(text))) return drafts;
  return drafts.map((d) => {
    if (d.questions.currency === CURRENCY_QUESTION && d.amountText) {
      const { currency: _asked, ...questions } = d.questions;
      return { ...d, currency, questions, amountChoices: d.amountChoices.length > 1 ? d.amountChoices.map((x) => ({ ...x, currency })) : [] };
    }
    // Only bare numbers are offered as taka here.
    return d.amountChoices.every((x) => x.currency === DEFAULT_CURRENCY) ? { ...d, amountChoices: d.amountChoices.map((x) => ({ ...x, currency })) } : d;
  });
}
