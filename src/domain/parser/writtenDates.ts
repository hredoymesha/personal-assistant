import { addDays, addMonths, isValidDateStr } from '../dates';
import { CURRENCY_SYMBOLS, CURRENCY_WORDS, LETTER, MONTHS, SCALE_WORDS, UNIT_WORDS, alt, escapeRe } from './lexicon';
import { VALUE, WORD } from './numberWords';
import type { Scan } from './scan';

export interface WrittenDates {
  dates: string[];
  notes: string[];
  /** Why the day is still open, such as "last week". */
  unclear: string | null;
}

const L = LETTER;
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const re = (body: string) => new RegExp(body.normalize('NFC'), 'giu');

const MONTH_BY_WORD = new Map(MONTHS.flatMap((names, i) => names.map((w) => [w.normalize('NFC').toLowerCase(), i + 1] as const)));
const MONTH = `(${alt(MONTHS.flat())})(?:ের|ে|র)?`.normalize('NFC').replace(`(?![${L}])`, '') + `(?![${L}])`;
const ORDINAL = '(?:\\s?(?:st|nd|rd|th|লা|রা|ঠা|ই|শে))?';
const DAY = `(?<![${L}.,:/-])(0?[1-9]|[12]\\d|3[01])`;
/** "december 20 taka" and "december 15 days" are not the 20th and the 15th. */
const NOT_A_DAY = `(?![${L}:/%]|[.,]\\d|\\s*(?:[${Object.keys(CURRENCY_SYMBOLS).map(escapeRe).join('')}]|${
  alt([...Object.values(CURRENCY_WORDS).flat(), ...SCALE_WORDS.flatMap(([, ws]) => ws), ...UNIT_WORDS]).replace(`(?<![${L}])`, '')}))`;
const YEAR = `(?:\\s*,?\\s*(20\\d\\d)${NOT_A_DAY})?`;
const DAY_MONTH_RE = re(`(?:(?<![${L}])on\\s+(?:the\\s+)?)?${DAY}${ORDINAL}[\\s-]*(?:of\\s+)?(?<!\\d)${MONTH}${YEAR}`);
const TARIKH = '(?:তারিখ(?:ের|ে)?|tarikh(?:e|er)?)';
/** Also "অক্টোবর মাসের ১৫ তারিখে". */
const MONTH_DAY_RE = re(`(?:(?<![${L}])on\\s+)?${MONTH}[\\s-]+(?:(?:the|মাসের|masher|maser)\\s+)?${DAY.replace('/-]', '/]')}${ORDINAL}(?:\\s*${TARIKH}(?![${L}])|${NOT_A_DAY})${YEAR}`);

const WHICH_MONTH = `(?:(?<![${L}])(গত|goto|gato|last|আগামী|agami|next|এই|ei|this)\\s+(?:মাসের|masher|maser|month)\\s+)?`;
const NTH_RE = re(`${WHICH_MONTH}(?:${DAY}|(?<![${L}])(${WORD}))\\s*${TARIKH}(?![${L}])`);
const ON_THE_NTH_RE = re(`(?<![${L}])on\\s+(?:the\\s+)?(?:(\\d{1,2})(?:st|nd|rd|th))(?=\\s*(?:$|,|(?:at|to|for|and)(?![${L}])))`);

const YEAR_FIRST_RE = /(?<![\d/.-])(20\d\d)([/.-])(\d{1,2})\2(\d{1,2})(?![\d/-]|\.\d)/gu;
const YEAR_LAST_RE = /(?<![\d/.-])(\d{1,2})(?:([.-])(\d{1,2})\2(20\d\d)|\/(\d{1,2})\/(20\d\d|\d\d))(?![\d/-]|\.\d)/gu;
const ON_SLASH_RE = re(`(?<![${L}])on\\s+(\\d{1,2})/(\\d{1,2})(?![${L}/%])`);
const MAYBE_SLASH_RE = re(`(?<![${L}./])(\\d{1,2})/(\\d{1,2})${NOT_A_DAY}`);

const COUNT = `(\\d{1,4}|${WORD}|a|an)`;
const DAYS = '(?:days?|দিন|din)', WEEKS = '(?:weeks?|সপ্তাহ|soptaho|shoptaho)', LONGER = `(?:${WEEKS}|months?|years?|মাস|mash?|বছর|bochor)`;
const AGO = '(?:ago|back|আগে|age|aage|agey)', LATER = '(?:later|পরে|পর|pore|por)';
const DAYS_AGO_RE = re(`(?<![${L}.,])${COUNT}\\s*(?:nights?|${DAYS})\\s+(?:${AGO}(?![${L}])|before(?=\\s*(?:$|,|\\d)))`);
const ROUGHLY_RE = [
  re(`(?<![${L}.,])(?:(?:\\d{1,3}|${WORD}|an?|few|couple\\s+of|some|কয়েক|কিছু|koyek|kichu)\\s*${LONGER}|(?:few|couple\\s+of|some|কয়েক|কিছু|koyek|kichu)\\s*${DAYS})\\s+${AGO}(?![${L}])`),
  re(`(?<![${L}])(?:the\\s+other\\s+day|(?:the\\s+)?previous\\s+day|(?:the\\s+)?day\\s+before(?!\\s+yesterday)|last\\s+weekend|সেদিন|আগের\\s+দিন|তরশু(?:\\s?দিন)?|sedin|ager\\s+din|torshu)(?![${L}])`),
  // "last month rent" is paid today for last month.
  re(`(?<![${L}])(?:(?:last|past|previous)\\s+(?:week|month|year)|(?:goto|gato|গত|গেল)\\s+(?:soptahe?o?|shoptahe?o?|mash?e?|bochore?|সপ্তাহে?|মাসে?|বছরে?))(?![${L}]|'|\\s+(?:${'er rent bill bills fee fees salary vara bhara beton ভাড়া বিল বেতন ফি'.split(' ').join('|')})(?![${L}]))`),
];
const IN_WEEKS_RE = re(`(?<![${L}])(?:in|after)\\s+${COUNT}\\s+(days?|weeks?)(?![${L}])|(?<![${L}.,])${COUNT}\\s*(${DAYS}|${WEEKS})\\s+${LATER}(?![${L}])`);
const FRACTIONS = new Set(['1/2', '1/3', '2/3', '1/4', '3/4', '24/7']);

const count = (w: string) => (/^an?$/i.test(w) ? 1 : VALUE.get(w.toLowerCase()) ?? Number(w));

/**
 * Takes dates like "15 december", "১৫ তারিখে", "15/12/2026" and "3 days ago" out of the text.
 * `past` is for money already spent: a day without a year or a month is then the last one, not the next.
 */
export function takeWrittenDates(st: Scan, today: string, past: boolean): WrittenDates {
  const dates: string[] = [], notes: string[] = [];
  let unclear: string | null = null;
  const thisYear = Number(today.slice(0, 4));

  const add = (said: string, date: string, guessed = false) => {
    if (!isValidDateStr(date)) { unclear = `"${said.trim()}" is not a real calendar date.`; return; }
    dates.push(date);
    if (guessed) notes.push(`"${said.trim()}" was read as ${date}.`);
  };
  const addMonthDay = (said: string, month: number, day: number, year?: string, guessed = false) => {
    if (year) { add(said, iso(Number(year), month, day)); return; }
    let y = thisYear;
    // An expense a few days ahead is a plan, so it keeps this year and is asked about.
    if (past && iso(y, month, day) > addDays(today, 30)) y--;
    if (!past && iso(y, month, day) < today) y++;
    add(said, iso(y, month, day), guessed || y !== thisYear);
  };
  const addNth = (said: string, day: number, which = '') => {
    const step = past ? -1 : 1, month = today.slice(0, 7);
    const at = (n: number) => `${addMonths(`${month}-01`, n).slice(0, 7)}-${pad(day)}`;
    if (which) { add(said, at(/^(?:গত|goto|gato|last)$/iu.test(which) ? -1 : /^(?:এই|ei|this)$/iu.test(which) ? 0 : 1)); return; }
    let n = 0;
    while (n * step < 3 && (!isValidDateStr(at(n)) || (past ? at(n) > today : at(n) < today))) n += step;
    add(said, at(n), n !== 0);
  };
  /** 15/12/2026 is the 15th of December. Only 12/15/2026 has to be the American way round. */
  const addNumbers = (said: string, a: number, b: number, year?: string) => {
    const [day, month] = b > 12 && a <= 12 ? [b, a] : [a, b];
    const eitherWay = a <= 12 && b <= 12 && a !== b;
    if (!year) { addMonthDay(said, month, day, undefined, eitherWay); return; }
    add(said, iso(Number(year.length === 2 ? `20${year}` : year), month, day), eitherWay);
  };

  st.rest = st.rest
    .replace(YEAR_FIRST_RE, (m, y, _sep, month, day) => { add(m, iso(Number(y), Number(month), Number(day))); return ' '; })
    .replace(YEAR_LAST_RE, (m, a, _sep, b1, y1, b2, y2) => { addNumbers(m, Number(a), Number(b1 ?? b2), y1 ?? y2); return ' '; })
    .replace(DAY_MONTH_RE, (m, day, month, year) => { addMonthDay(m, MONTH_BY_WORD.get(month.toLowerCase())!, Number(day), year); return ' '; })
    .replace(MONTH_DAY_RE, (m, month, day, year) => { addMonthDay(m, MONTH_BY_WORD.get(month.toLowerCase())!, Number(day), year); return ' '; })
    .replace(NTH_RE, (m, which, day, word) => {
      const n = Number(day ?? VALUE.get(word.toLowerCase()));
      if (!Number.isInteger(n) || n > 31) return m;
      addNth(m, n, which);
      return ' ';
    })
    .replace(ON_THE_NTH_RE, (m, day) => { addNth(m, Number(day)); return ' '; })
    .replace(ON_SLASH_RE, (m, a, b) => { addNumbers(m, Number(a), Number(b)); return ' '; });
  if (!past) {
    st.rest = st.rest.replace(IN_WEEKS_RE, (m, n1, unit1, n2, unit2) => {
      const n = count(n1 ?? n2);
      if (!Number.isInteger(n)) return m;
      add(m, addDays(today, n * (re(`^${DAYS}$`).test(unit1 ?? unit2) ? 1 : 7)));
      return ' ';
    });
    return { dates, notes, unclear };
  }

  st.rest = st.rest.replace(DAYS_AGO_RE, (m, n) => {
    if (!Number.isInteger(count(n))) return m;
    add(m, addDays(today, -count(n)));
    return ' ';
  });
  if (dates.length || unclear) return { dates, notes, unclear };
  for (const rough of ROUGHLY_RE) {
    st.rest = st.rest.replace(rough, (m) => { unclear = `"${m.trim()}" is not one day - pick the date.`; return ' '; });
  }
  const slash = unclear ? null : [...st.rest.matchAll(MAYBE_SLASH_RE)].find(([m, a, b]) => !FRACTIONS.has(m) && (isValidDateStr(iso(2024, Number(b), Number(a))) || isValidDateStr(iso(2024, Number(a), Number(b)))));
  if (slash) unclear = `"${slash[0]}" can be a date - pick the date.`;
  return { dates, notes, unclear };
}
