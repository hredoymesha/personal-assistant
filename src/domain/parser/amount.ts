import { DEFAULT_CURRENCY } from '../money';
import {
  ASIDE_WORDS, TAKE_BACK_WORDS, CURRENCY_SYMBOLS, CURRENCY_WORDS, EACH_WORDS, EDGE_STOPWORDS, EXPENSE_CATEGORY_WORDS, EXPENSE_WORDS, FILLER_WORDS, HALF_WORDS,
  DATE_WORDS, JOIN_WORDS, LABEL_WORDS, LETTER, MAYBE_HALF_WORDS, MONTH_WORDS, NOUN_ENDING, PERIOD_WORDS, PLACE_WORDS, PRICE_VERBS, SCALE_WORDS, SUBUNIT_WORDS, UNIT_WORDS, alt, escapeRe, rx,
} from './lexicon';
import { TAG, WORD, numbersFromWords } from './numberWords';
import type { Scan } from './scan';

export interface AmountChoice { amountText: string; currency: string | null }
export interface AmountOut extends AmountChoice {
  question?: string;
  /** Shown with the entry, such as which of two amounts was taken. */
  note?: string;
  /** Amounts worth offering as buttons, most likely first. */
  choices: AmountChoice[];
}

export const CURRENCY_QUESTION = 'No currency was written next to the amount. Choose one.';
/** "bought 5 pens": the number can be a count. */
const PRICE_QUESTION = 'Is this number the price? Choose a currency.';

const L = LETTER;
/** 250 | 1,250.50 | 1,50,000 */
const NUM = '(?:\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d{1,2}(?:,\\d{2})+,\\d{3}(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)';
const NUM_END = `(?![${L}:]|[.,]\\d)`;
const MAX_CHOICES = 4;
const unique = (list: AmountChoice[]) => list.filter((x, i) => list.findIndex((y) => y.amountText === x.amountText && y.currency === x.currency) === i);
const toNumber = (s: string) => Number(s.replace(/,/g, ''));
/** Two decimals at most, without float noise: 1.2 lakh is exactly 120000. */
const toText = (n: number) => String(Math.round(n * 100) / 100);

// ---------- currency next to a number ----------
const CUR_BY_WORD = new Map<string, string>();
for (const [code, ws] of Object.entries(CURRENCY_WORDS)) for (const w of ws) CUR_BY_WORD.set(w.normalize('NFC').toLowerCase(), code);
const CUR_WORDS = [...CUR_BY_WORD.keys()].sort((a, b) => b.length - a.length).map(escapeRe).join('|');
const SYMS = Object.keys(CURRENCY_SYMBOLS).map(escapeRe).join('');
const AMOUNT_RE = new RegExp(
  `(?<![${L}.,])(-)?(${NUM})\\s*(?:(${CUR_WORDS})(?![${L}])|([${SYMS}])(?!\\d))` + // 250 taka | 250৳
  `|([${SYMS}])\\s*(-\\s*)?(${NUM})(?![${L}]|[.,]\\d)(?:\\s*(${CUR_WORDS})(?![${L}]))?` + // ৳250 | $250 taka
  `|(?<![${L}])(${CUR_WORDS})(?:\\s+(-\\s*)?)?(${NUM})(?![${L}]|[.,]\\d)`, // tk 250 | tk250
  'giu',
);
const SPACED_RE = new RegExp(`(?<![${L}.,])\\d{1,2}(?: \\d{3})+(?=\\s*(?:(?:${CUR_WORDS})(?![${L}])|[${SYMS}]))`, 'iu');

/** "500/-" and "500/=" are the usual way to write whole taka. */
const TAKA_END_RE = new RegExp(`(?<![${L}.,])((?:(?:${CUR_WORDS})\\.?\\s*|[${SYMS}]\\s*)?)(${NUM})\\s?/[-–=](?!\\d)(\\s*(?:(?:${CUR_WORDS})(?![${L}])|[${SYMS}]))?`, 'giu');
export const plainTaka = (s: string) => s.replace(TAKA_END_RE, (_m, before, n, after) => (before || after ? `${before}${n}${after ?? ''} ` : `${n} taka `));

// Custom currencies are only matched as written codes ("5 kwd", "KWD 5"), never guessed.
function customAmountRe(codes: readonly string[]): RegExp | null {
  if (!codes.length) return null;
  const body = codes.map(escapeRe).join('|');
  return new RegExp(
    `(?<![${L}.,])(-)?(${NUM})\\s*(${body})(?![${L}])` +
    `|(?<![${L}])(${body})\\s+(-\\s*)?(${NUM})(?![${L}.,])`,
    'giu',
  );
}

// ---------- 2 thousand 500, ২ হাজার, 5 taka 50 poisha ----------
const SCALE_BY_WORD = new Map<string, number>();
for (const [value, ws] of SCALE_WORDS) for (const w of ws) SCALE_BY_WORD.set(w.normalize('NFC').toLowerCase(), value);
const scaleOf = (w: string) => SCALE_BY_WORD.get(w.normalize('NFC').toLowerCase())!;
const SCALE_BODY = [...SCALE_BY_WORD.keys()].sort((a, b) => b.length - a.length).map(escapeRe).join('|');
const CASE_END = '(?:ের|র|ে)?';
const PART = `${NUM}\\s*(?:${SCALE_BODY})${CASE_END}(?![${L}])`;
const MAYBE_HALF_RE = new RegExp(`${alt(MAYBE_HALF_WORDS)}\\s*$`, 'iu');
const HALVES = Object.fromEntries(HALF_WORDS.flatMap(([v, ws]) => ws.map((w) => [w.normalize('NFC'), v])));
const HALF_BODY = Object.keys(HALVES).map(escapeRe).join('|');
const SCALED_RE = new RegExp(
  `(?<![${L}.,])(?:(${HALF_BODY})\\s+)?(${PART}(?:\\s+(?:and\\s+)?${PART})*)(?:\\s+(?:and\\s+)?(${NUM})${NUM_END})?`, 'giu',
);
const HALF_LEFT_RE = new RegExp(`(?<![${L}])(${HALF_BODY})\\s+[¤\\d]`, 'iu');
const RANGE_RE = new RegExp(`(?<![${L}.,])(\\d+(?:\\.\\d+)?)(\\s*[-–]\\s*|\\s+(?:to|or|theke|ba|থেকে|বা)\\s+)(?=(\\d+(?:\\.\\d+)?)\\s*(${SCALE_BODY})(?![${L}]))`, 'giu');
/** "1 lakh" left over after the digits were read: part of the amount is still in words. */
const WORD_SCALE_RE = new RegExp(
  `(?<![${L}])(?:এক|দুই|দু|তিন|চার|পাঁচ|পাচ|ছয়|ছ|সাত|আট|নয়|ek|dui|tin|char|pach|panch|choy|sat|at|noy)?(?:${[...SCALE_BY_WORD.keys()].filter((w) => w !== 'k').map(escapeRe).join('|')})${CASE_END}(?![${L}])`.normalize('NFC'), 'iu',
);
const SUBUNIT = alt(SUBUNIT_WORDS).replace(`(?<![${L}])`, '');
const ENDS_AMOUNT = new RegExp(`^\\s*(?:$|[,${SYMS}]|(?:${CUR_WORDS})(?![${L}])|${alt(EXPENSE_WORDS, true)})`, 'iu');

const WITH_SUBUNIT_RE = new RegExp(`(?<![${L}.,])(\\d+)\\s*(${CUR_WORDS})\\s+(?:(?:and|ar|আর)\\s+)?(\\d{1,2})\\s*${SUBUNIT}`, 'giu');
const SUBUNIT_RE = new RegExp(`(?<![${L}.,])(\\d{1,2})\\s*${SUBUNIT}`, 'giu');
const SCALED_PART_RE = new RegExp(`(${NUM})\\s*(${SCALE_BODY})`, 'giu'), SCALE_RE = new RegExp(SCALE_BODY, 'giu');

function joinSubunits(s: string): string {
  return s
    .replace(WITH_SUBUNIT_RE, (_m, whole, cur, part) => `${whole}.${part.padStart(2, '0')} ${cur}`)
    .replace(SUBUNIT_RE, (_m, part) => `0.${part.padStart(2, '0')}`);
}

function readScaled(half: string | undefined, body: string): number | null {
  const parts = [...body.matchAll(SCALED_PART_RE)];
  let total = 0, last = Infinity;
  for (const [i, m] of parts.entries()) {
    const scale = scaleOf(m[2]);
    const n = toNumber(m[1]) + (i === 0 && half ? HALVES[half.toLowerCase()] : 0);
    if (n >= (scale === 100 ? 100 : 1000) || n * scale >= last) return null;
    if (parts.length > 1 && !Number.isInteger(n)) return null;
    total += n * scale;
    last = scale;
  }
  return total;
}

/** সাড়ে তিনশো often arrives as "সাড়ে ৩০০". It means 350. */
function halfMore(word: string, amountText: string): string | null {
  const n = Number(amountText), share = HALVES[word.toLowerCase()];
  const scale = [10000000, 100000, 1000, 100].find((x) => n % x === 0);
  return share && n > 0 && scale ? toText(n + share * scale) : null;
}

/** Writes "2 thousand 500" as 2500. `maybe` holds a reading that fits but is not certain. */
function expandScales(s: string): { text: string; maybe: string[] } {
  const maybe: string[] = [];
  const even = s.replace(RANGE_RE, (m, a, sep, b, scale) => (
    Number(a) < Number(b) ? toText(Number(a) * scaleOf(scale)) + sep : m
  ));
  const text = even.replace(SCALED_RE, (m, half, body, tail, at: number) => {
    const total = readScaled(half, body);
    if (total === null) return m;
    if (MAYBE_HALF_RE.test(even.slice(0, at))) maybe.push(toText(total + readScaled(undefined, body.replace(/^[\d.,]+/, '1'))! / 2));
    if (!tail) return toText(total);
    const n = toNumber(tail), rest = even.slice(at + m.length);
    const smallest = Math.min(...[...body.matchAll(SCALE_RE)].map((x) => scaleOf(x[0])));
    if (half || n >= smallest || !Number.isInteger(total)) return `${toText(total)} ${tail}`;
    if (ENDS_AMOUNT.test(rest)) return toText(total + n);
    maybe.push(toText(total + n));
    return `${toText(total)} ${tail}`;
  });
  return { text, maybe };
}

// ---------- numbers that stand alone ----------
const MARK = '¤';
const MARK_RE = new RegExp(MARK, 'g');
const UNIT = alt(UNIT_WORDS).replace(`(?<![${L}])`, '');
const NUMBER_RE = new RegExp(`(?<![${L}.,:])((?<!\\d)(?<!\\d\\s)-)?(${NUM})(?:${NUM_END}|(?=${UNIT}))`, 'giu');
const word = (ws: string[], prefix = false) => new RegExp(`^${alt(ws, prefix)}$`, 'iu');
const UNIT_RE = new RegExp(`^(?:%|${alt(UNIT_WORDS, true)})`, 'iu');
const RANGE_JOIN_RE = new RegExp(`([\\d${MARK}])\\s*(?:to|or|theke|ba|থেকে|বা)\\s*(?=[\\d${MARK}])`, 'giu');
const MONTH_RE = word(MONTH_WORDS, true), PLACE_RE = word(PLACE_WORDS, true), JOIN_RE = word(JOIN_WORDS), ASIDE_RE = word(ASIDE_WORDS);
const PAID_RE = word(EXPENSE_WORDS.filter((w) => w !== 'bought'), true), CATEGORY_RE = word(Object.values(EXPENSE_CATEGORY_WORDS).flat());
const CATEGORY_START_RE = new RegExp(`^${alt(Object.values(EXPENSE_CATEGORY_WORDS).flat().map((w) => w.split(' ')[0]), NOUN_ENDING)}$`, 'iu');
const VERB_RE = word([...EXPENSE_WORDS, ...FILLER_WORDS], true);

type Role = 'measure' | 'count' | 'amount';
const TAG_RE = new RegExp(TAG, 'gu'), TAG_END_RE = new RegExp(`${TAG}$`, 'u');
/** What voice typing leaves behind when it mishears "taka": "500 to go on lunch", "15 taco on tea". */
const HEARD_TAKA_RE = new RegExp(`(?<=(?:${MARK}|\\d)\\s*)(?:tacos?|talker|talk|to go|take off)(?=\\s+(?:on|for)(?![${L}]))`, 'giu');

/** "minus 50 taka", "five point 5 taka": taking only the last number would be wrong. */
const PART_LEFT_RE = new RegExp(`((?<![${L}])(?:minus|negative|মাইনাস)|(?<=(?:\\d|(?<![${L}])${WORD})\\s+)(?:point|doshomik|দশমিক))\\s*${MARK}`, 'iu');

interface Spare { raw: string; text: string; role: Role; at: number; clear: boolean }

/**
 * What a number without a currency is doing in the sentence. "2 kg" and "room 12" are measures,
 * "2 shirts" is a count, and "bus 20 and ..." or "sorry 600" may be money.
 */
function roleOf(value: number, prev: string, next: string, inWords: boolean): Role {
  if (UNIT_RE.test(next) || PLACE_RE.test(prev) || (value <= 31 && (MONTH_RE.test(next) || MONTH_RE.test(prev)))) return 'measure';
  if (inWords && value >= 100) return 'amount'; // "one thousand something two hundred taka"
  if (!next || /^[,/–-]/.test(next) || next.startsWith(MARK) || /^\d/.test(next) || JOIN_RE.test(next) || ASIDE_RE.test(next) || ASIDE_RE.test(prev)) return 'amount';
  if (value > 12 && (PAID_RE.test(prev) || CATEGORY_RE.test(next))) return 'amount'; // "paid 500 rent, 20 taka bus"
  if (!prev || VERB_RE.test(prev) || (EDGE_STOPWORDS.has(prev.toLowerCase()) && !JOIN_RE.test(prev))) return 'count';
  if (prev === MARK || prev === ',' || JOIN_RE.test(prev)) return value > 12 ? 'amount' : 'count';
  return 'amount';
}

const FOR_RE = /^(?:on|for)$/i, LABEL_RE = word(LABEL_WORDS), YEAR_RE = /^20[2-3]\d$/;
const SPENT_NEXT_RE = word(['on', 'for', 'diye', 'দিয়ে', ...PRICE_VERBS, ...EXPENSE_WORDS]);
const AFTER_PRICE_RE = word([...Object.values(DATE_WORDS), ...Object.values(PERIOD_WORDS)].flat().map((w) => w.split(' ')[0]));

/** A bare number that can only be the price, so just the currency is open. */
function clearPrice(value: number, text: string, prev: string, next: string, role: Role): boolean {
  if (LABEL_RE.test(prev) || YEAR_RE.test(text)) return false;
  if (value <= 12) return FOR_RE.test(next) && PAID_RE.test(prev);
  if (SPENT_NEXT_RE.test(next)) return role !== 'measure';
  return role === 'amount' && (!next || /^[,/]/.test(next) || AFTER_PRICE_RE.test(next) || CATEGORY_START_RE.test(next) || PAID_RE.test(prev));
}

function spareNumbers(s: string): Spare[] {
  return [...s.matchAll(NUMBER_RE)].flatMap((m) => {
    const before = s.slice(0, m.index).replace(TAG_RE, ''), after = s.slice(m.index + m[0].length).replace(TAG_RE, '').trimStart();
    if (/^0\d{6,}$/.test(m[2])) return []; // a phone number
    if (/^\d{1,2}$/.test(m[2]) && (/^\/\d{1,2}(?:\/\d{2,4})?(?!\d)/.test(after) || /(?<!\d)\d{1,2}\/$/.test(before))) return []; // 12/10
    const prev = before.trimEnd().match(/[^\s,]+$|,$/)?.[0] ?? '';
    const next = after.match(/^(?:[,/–-]|[^\s,]+)/)?.[0] ?? '';
    const text = (m[1] ? '-' : '') + m[2].replace(/,/g, '');
    const value = toNumber(m[2]), role = roleOf(value, prev, next, TAG_END_RE.test(s.slice(0, m.index)));
    return [{ raw: m[0].trim(), text, role, at: m.index, clear: clearPrice(value, text, prev, next, role) }];
  });
}

const ASIDE_NUMBER_RE = new RegExp(`(?:${alt(ASIDE_WORDS)}[\\s,]*)+(?:(?:it|was|is|make)\\s+)*(?=-?${NUM}|${MARK})`, 'giu');
const PART_OF_RE = new RegExp(
  `(?:(?<![${L}])(?:half|ordhek|অর্ধেক)|%)\\s+(?:of\\s+)?(?:the\\s+)?${MARK}|${MARK}\\s+(?:er\\s+)?(?:ordhek|অর্ধেক)`.normalize('NFC'), 'iu',
);
const PRICE_EACH_RE = new RegExp(`${alt(EACH_WORDS)}|${MARK}\\s*(?:per|kore|করে)(?![${L}])`, 'iu');

const ASIDE_ANYWHERE_RE = rx(ASIDE_WORDS);
const TAKE_BACK_RE = rx(TAKE_BACK_WORDS);
/** "500, no wait, four fifty taka": the new amount was said but could not be read. */
const TAKEN_BACK_RE = new RegExp(`${TAKE_BACK_RE.source}[^\\d]*(?<![${L}])(?:${CUR_WORDS})(?![${L}])`, 'iu');
const WORD_BETWEEN_RE = new RegExp(`${MARK}\\s+([^\\s,\\d]+)\\s+(${CUR_WORDS})(?![${L}])`, 'iu');

const CUR_NEXT = `(?:(?:${CUR_WORDS})(?![${L}])[\\s,]*)?`;
/** "৫০০ না না ৬০০", "500 taka on food, sorry 600". A lone "no" needs a pause or the amount right in front: "room no 12" is a label. */
const TAKE_BACK_NEXT_RE = new RegExp(
  `(^|.*?[\\s,])((?:${alt(ASIDE_WORDS)}[\\s,]*)+)(?:(?:it|its|was|is|make)\\s+)*$`, 'iu',
);
const PAUSE_ONLY_RE = /^(?:(?:মানে|mane|i\s+mean)[\s,]*)+$/iu;
const ONLY_CURRENCY_RE = new RegExp(`^[\\s,]*${CUR_NEXT}$`, 'iu');
const ENDS_HERE_RE = new RegExp(`^[\\s,]*${CUR_NEXT}(?:${alt([...EXPENSE_WORDS, ...PRICE_VERBS, ...FILLER_WORDS, ...DATE_WORDS.today, ...DATE_WORDS.yesterday])}[\\s,]*)*$`, 'iu');

/** The second of two amounts when it clearly replaces the first. */
function takesBack(line: string, a: { at: number; raw: string; amountText: string }, b: { at: number; raw: string; amountText: string }): boolean {
  const end = (x: { at: number; raw: string }) => x.at + (line[x.at] === MARK ? 1 : x.raw.length);
  const m = line.slice(end(a), b.at).replace(TAG_RE, '').match(TAKE_BACK_NEXT_RE);
  if (!m || !TAKE_BACK_RE.test(m[2])) return false;
  const near = ONLY_CURRENCY_RE.test(m[1]);
  if (!near && (!ENDS_HERE_RE.test(line.slice(end(b)).replace(TAG_RE, '')) || (/^no[\s]*$/i.test(m[2]) && !/,\s*$/.test(m[1])))) return false;
  const from = Number(a.amountText), to = Number(b.amountText);
  // "দুইশ মানে চল্লিশ টাকা" is mostly 240 said with a pause.
  if (PAUSE_ONLY_RE.test(m[2]) && to < from && from % 10 ** String(Math.trunc(to)).length === 0) return false;
  const share = to / from; // "550 sorry 5 taka" lost something
  return share >= 0.1 && share <= 10;
}

function readAmount(st: Scan, customCurrencies: readonly string[]): AmountOut {
  const spaced = st.rest.match(SPACED_RE)?.[0];
  // "1 point 5 thousand"
  const expanded = expandScales(st.rest.replace(/(\d)\s+(?:point|doshomik|দশমিক)\s+(?=\d)/giu, '$1.')), { maybe } = expanded;
  const text = joinSubunits(expanded.text);
  const written: (AmountChoice & { raw: string })[] = [];
  let dollarSign = false;
  const keep = (raw: string, neg: string | undefined, num: string, currency: string | null) => {
    written.push({ raw: raw.trim(), amountText: (neg ? '-' : '') + num.replace(/,/g, ''), currency });
    return ` ${MARK} `;
  };
  let rest = text.replace(AMOUNT_RE, (m, n1, v1, w1, s1, s2, n2, v2, w3, w2, n3, v3) => {
    const symbol = CURRENCY_SYMBOLS[s1 ?? s2 ?? ''] ?? null, named = CUR_BY_WORD.get((w1 ?? w2 ?? w3 ?? '').normalize('NFC').toLowerCase()) ?? null;
    if (symbol === 'USD' && named !== 'USD') dollarSign = true;
    return keep(m, n1 ?? n2 ?? n3, v1 ?? v2 ?? v3, symbol ?? named);
  });
  const customRe = customAmountRe(customCurrencies);
  if (customRe) rest = rest.replace(customRe, (m, n1, v1, c1, c2, n2, v2) => keep(m, n1 ?? n2, v1 ?? v2, (c1 ?? c2).toUpperCase()));

  const spare = spareNumbers(rest);
  const shared = new Set(written.map((w) => w.currency)).size === 1 ? written[0].currency : null;
  const plain = spare.filter((n) => (written.length ? n.role === 'amount' : n.role !== 'measure'));
  const marks = [...rest.matchAll(MARK_RE)].map((m) => m.index);
  const all = [
    ...written.map((w, i) => ({ ...w, at: marks[i] })),
    ...plain.map((n) => ({ raw: n.raw, amountText: n.text, currency: shared, at: n.at })),
  ].sort((a, b) => a.at - b.at);
  const offer = (texts: string[]): AmountChoice[] => {
    const known = all.map(({ amountText, currency }) => ({ amountText, currency }));
    const list = [...texts.map((amountText) => ({ amountText, currency: shared })), ...known];
    return unique(list).slice(0, MAX_CHOICES);
  };
  /** Voice typing often writes "$" for taka, so a bare "$" is offered both ways. */
  const bothWays = (list: AmountChoice[]) => unique(list.flatMap((x) => (
    !x.currency || (dollarSign && x.currency === 'USD') ? [{ ...x, currency: DEFAULT_CURRENCY }, ...(x.currency ? [x] : [])] : [x]
  )));

  const corrected = ASIDE_ANYWHERE_RE.test(rest);
  st.rest = plain.reduce((s, n) => s.replace(new RegExp(`(?<![${L}.,])${escapeRe(n.raw)}${NUM_END}`, 'u'), ' '), rest.replace(HEARD_TAKA_RE, ' ').replace(ASIDE_NUMBER_RE, ' ').replace(RANGE_JOIN_RE, '$1 ')).replaceAll(MARK, ' ');

  if (!all.length) return { amountText: '', currency: null, question: 'No amount was found.', choices: [] };
  const left = rest.match(WORD_SCALE_RE)?.[0] ?? rest.match(HALF_LEFT_RE)?.[1] ?? rest.match(PART_LEFT_RE)?.[1];
  const half = left && all.length === 1 ? halfMore(left, all[0].amountText) : null;
  if (half) {
    st.rest = st.rest.replace(left!, ' ');
    return { amountText: '', currency: shared, question: `"${left}" with ${all[0].raw} can be read two ways. Pick the right one.`, choices: bothWays([half, all[0].amountText].map((amountText) => ({ amountText, currency: shared }))) };
  }
  if (left) return { amountText: '', currency: shared, question: `Part of the amount is in words ("${left}"). Enter it in digits.`, choices: [] };
  if (all.length === 2 && !dollarSign && !maybe.length && !spaced && takesBack(rest, all[0], all[1])) {
    const { amountText, currency } = all[1];
    return { amountText, currency, ...(currency ? {} : { question: CURRENCY_QUESTION }), choices: bothWays([all[1], all[0]].map((x) => ({ amountText: x.amountText, currency: x.currency }))) };
  }
  if (all.length > 1) {
    const choices = offer([...maybe, ...(spaced ? [spaced.replace(/ /g, '')] : [])]);
    const found = all.map((x) => x.raw).join(', ');
    return {
      amountText: '', currency: shared, choices: bothWays(corrected ? choices.reverse() : choices),
      question: written.length
        ? (all.length === 2 ? `Two amounts were found (${found}). Pick one.` : `More than one amount was found (${found}). Pick the one to save.`)
        : `More than one number was found (${found}). Pick the amount to save.`,
    };
  }

  const only = all[0];
  if (/^0\d/.test(only.amountText)) { // "০০৫০" from the speech service, said as 650
    return { amountText: '', currency: only.currency, question: `"${only.raw}" is not clear. Enter the amount in digits.`, choices: [] };
  }
  if (!only.currency && TAKEN_BACK_RE.test(rest.slice(only.at))) {
    return { amountText: '', currency: null, question: `${only.raw} was taken back and the new amount is not clear. Enter it in digits.`, choices: [] };
  }
  if (maybe.length) return { amountText: '', currency: only.currency, question: 'The amount can be read two ways. Pick the right one.', choices: bothWays(offer(maybe).reverse()) };
  const line = written.length ? rest : rest.replace(only.raw, MARK);
  const between = written.length ? null : line.match(WORD_BETWEEN_RE);
  if (between) { // "2 hajr taka" must not become 2
    return { amountText: '', currency: CUR_BY_WORD.get(between[2].normalize('NFC').toLowerCase()) ?? null, question: `"${only.raw} ${between[1]}" is not clear. Enter the amount in digits.`, choices: [] };
  }
  if (PART_OF_RE.test(line)) {
    return { amountText: '', currency: only.currency, question: `This is only part of ${only.raw}. Enter the amount you spent.`, choices: [] };
  }
  if (PRICE_EACH_RE.test(line)) {
    const counts = spare.filter((n) => n.text !== only.amountText && /^\d{1,3}$/.test(n.text) && Number(n.text) > 1);
    const total = counts.length === 1 ? [toText(Number(only.amountText) * Number(counts[0].text))] : [];
    return { amountText: '', currency: only.currency, question: `${only.raw} looks like the price of one. Pick or enter the total.`, choices: bothWays(offer(total)) };
  }
  if (dollarSign) {
    return { amountText: only.amountText, currency: only.currency, question: 'Voice typing can write "$" for taka. Pick the right one.', choices: bothWays([only].map(({ amountText, currency }) => ({ amountText, currency }))) };
  }
  if (written.length) return { amountText: only.amountText, currency: only.currency, choices: [] };
  return {
    amountText: only.amountText, currency: null, question: spare.find((n) => n.at === only.at)?.clear ? CURRENCY_QUESTION : PRICE_QUESTION,
    choices: [{ amountText: only.amountText, currency: DEFAULT_CURRENCY }],
  };
}

/** ষাট and সাত sound alike, and so do "shat" and "sat". */
const SHAT = `(?<![${L}])(?:shat|shaat|sat|saat)`;
const SIXTY_OR_SEVEN_RE = new RegExp(`${SHAT}(?=\\s*(?:${SCALE_WORDS.slice(1).flatMap(([, ws]) => ws).map(escapeRe).join('|')}|${CUR_WORDS})(?![${L}]))`, 'iu');
/** Nobody says "sixty hundred", so this one is 700. */
const SEVEN_HUNDRED_RE = new RegExp(`${SHAT}(?=\\s*(?:sho|shoto)(?![${L}]))`, 'giu');
const HEARD_SEVEN_RE = new RegExp(`(?<![${L}.,])(?:7|সাত)\\s*টাকা`, 'u');

export function extractAmount(st: Scan, customCurrencies: readonly string[]): AmountOut {
  const said = st.rest.replace(SEVEN_HUNDRED_RE, 'sat');
  const { text, mixed, restore } = numbersFromWords(said);
  st.rest = text;
  const out = readAmount(st, customCurrencies);
  st.rest = restore(st.rest);
  const whole = out.amountText && out.currency ? [{ amountText: out.amountText, currency: out.currency }] : out.choices;
  if (mixed) return { amountText: '', currency: out.currency, question: `Part of the amount is in words ("${mixed.trim()}"). Pick it or enter it in digits.`, choices: whole };
  if (out.question || !out.currency) return out;
  if (SIXTY_OR_SEVEN_RE.test(said)) {
    const [sixty, seven] = ['60', '7'].map((n) => readAmount({ rest: numbersFromWords(said.replace(SIXTY_OR_SEVEN_RE, n)).text }, customCurrencies));
    return { amountText: '', currency: out.currency, question: '"shat" can be 60 or 7. Pick the right one.', choices: unique([sixty, seven].filter((x) => x.amountText).map(({ amountText, currency }) => ({ amountText, currency }))) };
  }
  if (out.amountText === '7' && HEARD_SEVEN_RE.test(said)) {
    return { amountText: '', currency: out.currency, question: 'Voice typing can write ৭ for ষাট. Pick the right one.', choices: [{ amountText: '7', currency: out.currency }, { amountText: '60', currency: out.currency }] };
  }
  return out;
}
