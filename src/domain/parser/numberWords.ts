import { ASIDE_WORDS, CURRENCY_WORDS, EACH_WORDS, HALF_WORDS, JOIN_WORDS, LETTER, SCALE_WORDS, SUBUNIT_WORDS, alt, escapeRe } from './lexicon';

const L = LETTER;
const key = (w: string) => w.normalize('NFC').toLowerCase();

const BANGLA: [number, string][] = [
  [1, 'এক'], [2, 'দুই দু'], [3, 'তিন'], [4, 'চার'], [5, 'পাঁচ'], [6, 'ছয় ছ'], [7, 'সাত'], [8, 'আট'], [9, 'নয়'], [10, 'দশ'],
  [11, 'এগারো এগার'], [12, 'বারো বার'], [13, 'তেরো তের'], [14, 'চৌদ্দ চোদ্দ'], [15, 'পনেরো পনের'], [16, 'ষোলো ষোল'], [17, 'সতেরো সতের'], [18, 'আঠারো আঠার'], [19, 'উনিশ'], [20, 'বিশ কুড়ি'],
  [21, 'একুশ'], [22, 'বাইশ'], [23, 'তেইশ'], [24, 'চব্বিশ'], [25, 'পঁচিশ'], [26, 'ছাব্বিশ'], [27, 'সাতাশ'], [28, 'আটাশ আঠাশ'], [29, 'উনত্রিশ'], [30, 'ত্রিশ তিরিশ'],
  [31, 'একত্রিশ'], [32, 'বত্রিশ'], [33, 'তেত্রিশ'], [34, 'চৌত্রিশ'], [35, 'পঁয়ত্রিশ'], [36, 'ছত্রিশ'], [37, 'সাঁইত্রিশ'], [38, 'আটত্রিশ'], [39, 'উনচল্লিশ'], [40, 'চল্লিশ'],
  [41, 'একচল্লিশ'], [42, 'বিয়াল্লিশ'], [43, 'তেতাল্লিশ'], [44, 'চুয়াল্লিশ'], [45, 'পঁয়তাল্লিশ'], [46, 'ছেচল্লিশ'], [47, 'সাতচল্লিশ'], [48, 'আটচল্লিশ'], [49, 'উনপঞ্চাশ'], [50, 'পঞ্চাশ'],
  [51, 'একান্ন'], [52, 'বায়ান্ন বাহান্ন'], [53, 'তিপ্পান্ন'], [54, 'চুয়ান্ন'], [55, 'পঞ্চান্ন'], [56, 'ছাপ্পান্ন'], [57, 'সাতান্ন'], [58, 'আটান্ন'], [59, 'উনষাট'], [60, 'ষাট'],
  [61, 'একষট্টি'], [62, 'বাষট্টি'], [63, 'তেষট্টি'], [64, 'চৌষট্টি'], [65, 'পঁয়ষট্টি'], [66, 'ছেষট্টি'], [67, 'সাতষট্টি'], [68, 'আটষট্টি'], [69, 'উনসত্তর'], [70, 'সত্তর'],
  [71, 'একাত্তর'], [72, 'বাহাত্তর'], [73, 'তিয়াত্তর'], [74, 'চুয়াত্তর'], [75, 'পঁচাত্তর'], [76, 'ছিয়াত্তর'], [77, 'সাতাত্তর'], [78, 'আটাত্তর'], [79, 'উনআশি'], [80, 'আশি আসি'],
  [81, 'একাশি'], [82, 'বিরাশি'], [83, 'তিরাশি'], [84, 'চুরাশি'], [85, 'পঁচাশি'], [86, 'ছিয়াশি'], [87, 'সাতাশি'], [88, 'অষ্টাশি আটাশি'], [89, 'উননব্বই'], [90, 'নব্বই'],
  [91, 'একানব্বই'], [92, 'বিরানব্বই'], [93, 'তিরানব্বই'], [94, 'চুরানব্বই'], [95, 'পঁচানব্বই'], [96, 'ছিয়ানব্বই'], [97, 'সাতানব্বই'], [98, 'আটানব্বই'], [99, 'নিরানব্বই'],
];
const BANGLISH: [number, string][] = [
  [1, 'ek'], [2, 'dui du'], [3, 'tin'], [4, 'char'], [5, 'pach panch paanch'], [6, 'choy chhoy soy'], [7, 'sat saat'], [8, 'at aat'], [9, 'noy'], [10, 'dosh dos'],
  [11, 'egaro'], [12, 'baro'], [13, 'tero'], [14, 'choddo'], [15, 'ponero ponoro'], [16, 'sholo'], [17, 'sotero'], [18, 'atharo'], [19, 'unish'], [20, 'bish kuri'],
  [25, 'pochish pachish'], [30, 'tirish trish'], [35, 'poytrish'], [40, 'chollish'], [45, 'poytallish'], [50, 'ponchash panchash pachash'], [60, 'shat shaat'],
  [70, 'shottor sottor'], [75, 'pochattor pachattor'], [80, 'ashi'], [90, 'nobboi'],
];
const ENGLISH: [number, string][] = [
  [1, 'one'], [2, 'two'], [3, 'three'], [4, 'four'], [5, 'five'], [6, 'six'], [7, 'seven'], [8, 'eight'], [9, 'nine'], [10, 'ten'],
  [11, 'eleven'], [12, 'twelve'], [13, 'thirteen'], [14, 'fourteen'], [15, 'fifteen'], [16, 'sixteen'], [17, 'seventeen'], [18, 'eighteen'], [19, 'nineteen'],
  [20, 'twenty'], [30, 'thirty'], [40, 'forty fourty'], [50, 'fifty'], [60, 'sixty'], [70, 'seventy'], [80, 'eighty'], [90, 'ninety'],
];
/** আড়াই হাজার is 2500. Alone these words are rarely an amount. */
const WITH_HALF: [number, string][] = [[1.5, 'দেড় der dher'], [2.5, 'আড়াই arai aarai']];

const SCALE_VALUE = new Map(SCALE_WORDS.flatMap(([n, ws]) => ws.map((w) => [key(w), n] as const)));
const entries = (list: [number, string][]) => list.flatMap(([n, ws]) => ws.split(' ').map((w) => [key(w), n] as const));
const spellings = (w: string) => [w, w.replace(/ঁ/g, ''), w.replace(/^উন/, 'ঊন')];
export const VALUE = new Map<string, number>([
  ...entries(BANGLA).flatMap(([w, n]) => spellings(w).map((x) => [x, n] as const)),
  ...entries(BANGLISH), ...entries(ENGLISH), ...entries(WITH_HALF),
]);
/** Everyday words too, so they count as numbers only next to a currency or a word like হাজার. */
const COMMON = new Set([...entries(BANGLISH).map(([w]) => w), ...entries(WITH_HALF).map(([w]) => w), key('বার'), key('ছ'), key('দু'), key('তের'), key('আসি')]);
const ENGLISH_WORDS = new Set(entries(ENGLISH).map(([w]) => w));

const body = (ws: Iterable<string>) => [...ws].sort((a, b) => b.length - a.length).map(escapeRe).join('|');
const CURRENCY = body(Object.values(CURRENCY_WORDS).flat().concat(SUBUNIT_WORDS).map(key));
const SCALE = body(SCALE_WORDS.flatMap(([, ws]) => ws).filter((w) => w !== 'k').map(key));
const CASE_END = '(?:ের|র|ে)?'.normalize('NFC');
export const WORD = `(?:${body(VALUE.keys())})`;
const SCALE_WORD = `(?:${SCALE})${CASE_END}`;
const CASE_END_RE = new RegExp(`${CASE_END}$`, 'u');
const WORD_OR_SCALE = `(?:${WORD}(?:${SCALE_WORD})?|${SCALE_WORD})(?![${L}])`;
/** "at fifty taka" and "on sat two hundred" are English, not আট and সাত. */
const NOT_BANGLISH = `(?!(?:${body(entries(BANGLISH).map(([w]) => w))})\\s+(?:${body(ENGLISH_WORDS)})(?![${L}]))`;
const RUN_RE = new RegExp(`(?<![${L}])${NOT_BANGLISH}(?:(?:a|an)\\s+(?=(?:${SCALE})(?![${L}]))${SCALE_WORD}|${WORD}(?:${SCALE_WORD})?)(?![${L}])(?:(?:\\s+(?:and\\s+)?|\\s*-\\s*)${WORD_OR_SCALE})*`, 'giu');
const TOKEN_RE = new RegExp(`(${WORD})(?=${SCALE_WORD}(?![${L}])|(?![${L}]))|(${SCALE_WORD})(?![${L}])|(?<![${L}])(an?)(?![${L}])`, 'giu');
const CURRENCY_NEXT = new RegExp(`^\\s*(?:(?:${CURRENCY})(?![${L}])|[৳$])`, 'iu');
/** The sign in "ten ৳5 pens" belongs to the 5. */
const SIGN_NEXT = /^\s*[৳$]\d/u;
/** "at tk 500" is not eight taka, while "dui taka 50 poisha" is two. */
const LABEL_NEXT = new RegExp(`^\\s*(?:(?:${CURRENCY})\\s|[৳$])\\s*\\d+(?!\\d*\\s*(?:${body(SUBUNIT_WORDS.map(key))})(?![${L}]))`, 'iu');
const JOINED = [...JOIN_WORDS, ...ASIDE_WORDS].map(key);
const JOINED_NEXT = new RegExp(`^[\\s,]*(?:${body(JOINED)})[\\s,]+(?:\\d|${WORD_OR_SCALE})`, 'iu');

/** "thousand taka" means one thousand, "hundred thousand taka" one lakh. */
const BARE_SCALE = body(['hundred', 'thousand', 'lakh', 'lac', 'crore', 'hajar', 'hazar', 'হাজার', 'লাখ', 'কোটি'].map(key));
// The cheap test comes first: this runs on every command.
const BARE_SCALE_RE = new RegExp(
  `(?<![${L}])(?<!(?<![${L}])(?:couple|few|several|some|many|কয়েক|koyek)\\s+(?:of\\s+)?)(?=(?:hundred\\s+)?(?:${BARE_SCALE})\\s*(?:(?:${CURRENCY})(?![${L}])|[৳$]))(?<!(?:[\\d০-৯]|(?<![${L}])(?:${WORD}|${BARE_SCALE}|an?))\\s*)(${BARE_SCALE})`,
  'giu',
);

/** "ঊন চল্লিশ" is 39, not 40. */
const LOOSE_UN_RE = new RegExp(`(?<![${L}])[উঊ]নো?\\s+(?=(?:ত্রিশ|চল্লিশ|পঞ্চাশ|ষাট|সত্তর|আশি|নব্বই)(?![${L}]))`, 'gu');

const EACH_RE = new RegExp(alt(EACH_WORDS), 'iu');
/** সাড়ে তিনশো, ২ হাজার পাঁচশ: this run continues what stands before it. */
const CONTINUES = new RegExp(`(?:\\d|(?:${SCALE})${CASE_END}|(?<![${L}])(?:${body(HALF_WORDS.flatMap(([, ws]) => ws).map(key))}))\\s*(?:and\\s+)?$`, 'iu');

/** Marks a number that was written as a word and may still belong to the description. */
const FIRST_TAG = 0xe000;
export const TAG = '[\\u{e000}-\\u{e0ff}]';
const TAGGED_RE = new RegExp(`(${TAG})(\\d*)`, 'gu');

export interface NumberText {
  text: string;
  /** Number words directly in front of digits, as in "two thousand 500". */
  mixed: string | null;
  /** Puts unused number words back into the description. */
  restore: (s: string) => string;
}

/** "two thousand five" -> "2 thousand 5", or null when the words do not form one number. */
function readRun(run: string): string | null {
  const out: (number | string)[] = [];
  for (const m of run.matchAll(TOKEN_RE)) {
    const last = out[out.length - 1];
    if (m[2]) { if (key(m[2]) !== last) out.push(key(m[2])); continue; } // "eight hundred hundred twenty"
    const word = key(m[1] ?? m[3]);
    const n = m[3] ? 1 : VALUE.get(word)!;
    if (typeof last !== 'number') out.push(n);
    else if (ENGLISH_WORDS.has(word)) {
      if (last < 20 || last % 10 || n > 9) return null; // "one fifty"
      out[out.length - 1] = last + n;
    } else {
      if (last >= n) return null;
      out.push('ba', n); // তিন চারশো is 300 to 400
    }
  }
  const spoken = wholeNumber(out);
  if (spoken !== null) return String(spoken);
  return out.join(' ')
    // one hundred twenty thousand
    .replace(/(?<![\d.])(\d{1,2}) hundred (?:(\d{1,2}) )?(?=thousand|lakhs?|lac|crore)/giu, (_m, h, rest) => `${Number(h) * 100 + Number(rest ?? 0)} `);
}

/** "two hundred fifty" is said as one number, while typed "2 hundred 50" may be two. */
function wholeNumber(out: (number | string)[]): number | null {
  if (out.length < 3 || typeof out[out.length - 1] !== 'number' || typeof out[out.length - 2] !== 'string' || out.includes('ba')) return null;
  let total = 0, current = 0;
  for (const x of out) {
    if (typeof x === 'number') { current += x; continue; }
    const scale = SCALE_VALUE.get(key(x)) ?? SCALE_VALUE.get(key(x).replace(CASE_END_RE, ''));
    if (!scale || !current) return null;
    if (scale === 100 && current >= 100) return null;
    if (scale === 100) current *= 100;
    else { total += current * scale; current = 0; }
  }
  return total + current;
}

/** Rewrites number words as digits where they can be an amount. */
export function numbersFromWords(input: string): NumberText {
  const words: string[] = [];
  let mixed: string | null = null;
  const said = input.replace(LOOSE_UN_RE, 'উন').replace(BARE_SCALE_RE, 'a $1');
  const text = said.replace(RUN_RE, (whole, at: number) => {
    const before = said.slice(0, at), rest = said.slice(at + whole.length);
    if (SIGN_NEXT.test(rest)) return whole;
    let run: string = whole, tokens = [...run.matchAll(TOKEN_RE)];
    const isCommon = (m: RegExpMatchArray | undefined) => !!m?.[1] && COMMON.has(key(m[1]));
    const priced = CURRENCY_NEXT.test(rest) && !(tokens.some(isCommon) && LABEL_NEXT.test(rest));
    if (!priced && tokens.length > 1 && isCommon(tokens[tokens.length - 1])) { // একশ বার: a hundred times
      run = run.slice(0, tokens[tokens.length - 1].index).trimEnd();
      tokens = tokens.slice(0, -1);
    }
    const after = whole.slice(run.length) + rest;
    const sure = priced || tokens.some((m) => m[2]);
    const first = tokens[0][1] ? VALUE.get(key(tokens[0][1])) ?? 0 : 1;
    const small = first < 10 || first % 1 || tokens.some(isCommon);
    if (!sure && small && !JOINED_NEXT.test(after) && !(EACH_RE.test(said) && !tokens.some(isCommon))) return whole;
    // The first half of "পাশ-সাতশো", "half a thousand" or "one point five" would be lost.
    const read = /(?:(?<![\p{L}])(?:half|point|doshomik|দশমিক|minus|negative|মাইনাস)\s+|[\p{L}\p{M}]\s*-\s*)$/iu.test(before) ? null : readRun(run);
    if (read === null) return whole;
    if (sure && /^\s*[৳$]?\s+\d/u.test(after)) mixed ??= run;
    const left = whole.slice(run.length);
    if (priced || CONTINUES.test(before) || words.length > 0xff) return read + left;
    words.push(run);
    return String.fromCodePoint(FIRST_TAG + words.length - 1) + read + left;
  });
  return {
    text, mixed,
    restore: (s) => s.replace(TAGGED_RE, (_m, tag: string, digits: string) => (digits ? words[tag.codePointAt(0)! - FIRST_TAG] : '')),
  };
}
