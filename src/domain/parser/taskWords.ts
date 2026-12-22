import type { Priority, Recurrence } from '../types';
import { DATE_WORDS, ENGLISH_PERIOD_WORDS, HALF_WORDS, LETTER, PERIOD_WORDS, TAKE_BACK_WORDS, WEEKDAYS, alt } from './lexicon';
import { VALUE, WORD } from './numberWords';
import type { Scan } from './scan';

const L = LETTER;
const re = (body: string, flags = 'iu') => new RegExp(body.normalize('NFC'), flags);
const START = `(?<![${L}])`, END = `(?![${L}])`;

// ---------- every day, প্রতি সপ্তাহে ----------
const EVERY = '(?:every|each|প্রতি|প্রত্যেক|proti|prottek)';
const PERIOD = alt([PERIOD_WORDS, ENGLISH_PERIOD_WORDS].flatMap((x) => Object.values(x).flat()));
const WEEKDAY = alt(WEEKDAYS.flat(), true);
/** "every day until friday", "every day except friday" */
const LIMITED_RE = re(`${START}(?:until|till|except|excluding|but\\s+not|porjonto|chara|bade|পর্যন্ত|ছাড়া|বাদে)${END}`);
/** "every day from tomorrow", "কাল থেকে প্রতিদিন": the first day is read as any other date. */
const FIRST_DAY = `(?:${alt([...DATE_WORDS.today, ...DATE_WORDS.tomorrow, ...DATE_WORDS.bareKal, ...WEEKDAYS.flat()])})`;
const FROM_RE = re(`${START}(?:(?:starting|beginning)(?:\\s+(?:from|on))?|from)\\s+(?=${FIRST_DAY}${END})|(?<=${START}${FIRST_DAY})\\s+(?:থেকে|theke)${END}`);
/** "take medicine daily at 9", but not "write the daily report". */
const ALONE = '(?=\\s*(?:$|,|\\d|(?:at|to|on|in|from)(?![\\p{L}])))';
const REPEATS: [Recurrence, RegExp, string][] = [
  ['daily', re(`${START}(?:(?:every|each)\\s+(?:single\\s+)?day|প্রতি\\s?দিন|প্রত্যেক\\s+দিন|রোজ|prot[io]\\s?din|prottek\\s+din|roj)${END}|${START}(?:daily|everyday)${ALONE}`), ' '],
  ['daily', re(`${START}${EVERY}\\s+(${PERIOD})`), '$1'],
  ['weekly', re(`${START}(?:(?:every|each)\\s+week|(?:প্রতি|প্রত্যেক)\\s+সপ্তাহে?|prot[io]\\s+s?h?optahe?)${END}|${START}(?<!-)weekly${ALONE}`), ' '],
  ['weekly', re(`${START}${EVERY}\\s+(?=${WEEKDAY})`), ' '],
  ['weekly', re(`${START}(?:on\\s+)?(${WEEKDAYS.map(([name]) => name).join('|')})s${END}`), ' $1 '],
  ['monthly', re(`${START}(?:of\\s+)?(?:(?:every|each)\\s+month|(?:প্রতি|প্রত্যেক)\\s+মাসের?|(?:প্রতি|প্রত্যেক)\\s+মাসে|prot[io]\\s+mas(?:h|e|er|her)?)${END}|${START}monthly${ALONE}`), ' '],
];

/** null when one task cannot repeat that way: "every day until friday", "every monday and every friday". */
export function takeRepeat(st: Scan): Recurrence | null {
  const said = REPEATS.find(([, words]) => words.test(st.rest));
  if (!said) return 'none';
  const [recurrence, words, kept] = said, rest = st.rest.replace(words, kept);
  if (LIMITED_RE.test(rest) || REPEATS.some(([, others]) => others.test(rest))) return null;
  st.rest = rest.replace(FROM_RE, ' ');
  return recurrence;
}

// ---------- in 2 hours, ৩০ মিনিট পরে ----------
const HALF_BY_WORD = new Map(HALF_WORDS.flatMap(([n, ws]) => ws.map((w) => [w.normalize('NFC').toLowerCase(), n] as const)));
const HALF = `(?:(${[...HALF_BY_WORD.keys()].join('|')})\\s+)?`;
const COUNT = `(\\d{1,4}(?:\\.\\d+)?|${WORD}|an?|half\\s+an|আধা|আধ|adha|adh)`;
const HOURS = '(?:hours?|hrs?|ঘণ্টা|ঘন্টা|ghonta|ghanta)', MINUTES = '(?:minutes?|mins?|মিনিট|minit)';
const DELAY = `${HALF}${COUNT}\\s*(?:${HOURS}(?:\\s+(?:(?:and|আর|ar)\\s+)?(\\d{1,2})\\s*${MINUTES}|\\s+(and\\s+a\\s+half))?|(and\\s+a\\s+half\\s+hours)|(${MINUTES}))`;
const BEFORE_RE = re(`${START}(?:in|after)\\s+${DELAY}${END}(?!\\s+of${END})`);
/** "৩০ মিনিট পর পর" repeats, so it is not read. */
const AFTER_RE = re(`(?<![${L}.,])(?<!${EVERY}\\s+)${DELAY}\\s+(?:later|from\\s+now|পরে|পর|pore|por)${END}(?!\\s*(?:পর|por)${END})`);

/** "in 2 hours, no, make it 3 hours" */
const CHANGED_DELAY_RE = re(`[\\s,]+(?:${alt(TAKE_BACK_WORDS)}[\\s,]*)+(?:make|change)\\s+(?:it|that)\\s+(?:(?:to|for|in|after)\\s+)?(?=${DELAY}\\s*$)`);

/** Minutes from now, or null. The clock is not known here: `fillDay` turns them into a date and a time. */
export function takeDelay(st: Scan): number | null {
  const changed = st.rest.match(CHANGED_DELAY_RE), first = { rest: st.rest.slice(0, changed?.index) };
  if (changed && takeDelay(first) !== null) st.rest = `${first.rest} in ${st.rest.slice(changed.index! + changed[0].length)}`;
  const m = st.rest.match(BEFORE_RE) ?? st.rest.match(AFTER_RE);
  if (!m || m.index === undefined) return null;
  const [said, half, count, extra, hourAndHalf, andHalfHours, minutes] = m;
  const word = count.normalize('NFC').toLowerCase();
  const n = (/^(?:half|আধ|adh)/.test(word) ? 0.5 : /^an?$/.test(word) ? 1 : VALUE.get(word) ?? Number(word)) + (half ? HALF_BY_WORD.get(half.toLowerCase())! : 0);
  const total = Math.round(minutes ? n : (n + (hourAndHalf || andHalfHours ? 0.5 : 0)) * 60 + Number(extra ?? 0));
  if (!(total > 0)) return null;
  st.rest = `${st.rest.slice(0, m.index)} ${st.rest.slice(m.index + said.length)}`;
  return total;
}

// ---------- urgent, high priority ----------
const LEVEL = '(highest|high|top|low|medium|normal)';
const NAMED = `(?:${LEVEL}\\s+priority|priority\\s*:?\\s*${LEVEL})`;
const URGENT = '(?:urgent(?:ly)?|asap|জরুরি|জরুরী|joruri)';
const KIND = '(?:task|reminder|to[\\s-]?do|টাস্ক|রিমাইন্ডার|কাজ|kaa?j)';
const LEAD = "(?:(?:and|with|it'?s|it\\s+is|is|very|খুব|khub|a)\\s+)*";
const PRIORITY_RES = [
  re(`${START}(?:${NAMED}|${URGENT})\\s+(?=${KIND}${END})`),
  re(`^[\\s,:–-]*(?:to\\s+)?(?:${NAMED}${END}[\\s,:–-]*|${URGENT}\\s*[,:–-]+)`),
  // "mark it as urgent", "list of top priority" and "not urgent" are part of the title
  re(`[\\s,:–-]+(?<!${START}(?:as|of|to|not|no|my|the|না)\\s+(?:(?:a|the|very|so)\\s+)?)${LEAD}(?:${NAMED}|${URGENT})(?=(?:\\s+(?:by|on|at|in|for|to))*[\\s,:–-]*$)`),
];

export function takePriority(st: Scan, beforeKind: boolean): Priority | null {
  for (const words of beforeKind ? PRIORITY_RES.slice(0, 1) : PRIORITY_RES.slice(1)) {
    const m = st.rest.match(words);
    if (!m) continue;
    const rest = st.rest.replace(words, ' ');
    if (!rest.trim()) return null;
    st.rest = rest;
    const level = (m[1] ?? m[2] ?? 'high').toLowerCase();
    return level === 'low' ? 'low' : level === 'medium' || level === 'normal' ? 'medium' : 'high';
  }
  return null;
}
