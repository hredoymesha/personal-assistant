import { CURRENCY_WORDS, HALF_WORDS, LETTER, MONTH_WORDS, SCALE_WORDS, WEEKDAYS, escapeRe } from './lexicon';
import { VALUE } from './numberWords';

const L = LETTER;
const START = `(?<![${L}])`, END = `(?![${L}])`;
const re = (body: string) => new RegExp(body.normalize('NFC'), 'giu');
const body = (ws: string[]) => `(?:${ws.sort((a, b) => b.length - a.length).map(escapeRe).join('|')})`;

// ---------- misspelled day words ----------
/** How many letters may be wrong. Short names are too close to other words, so only two swapped letters count there. */
const DAY_NAMES: [string, number][] = [['tomorrow', 2], ['yesterday', 2], ['wednesday', 2], ['thursday', 1], ['saturday', 1], ['tuesday', 1], ['friday', 0], ['monday', 0], ['sunday', 0]];
const MAYBE_DAY_RE = /(?<![\p{L}\p{M}\p{N}'-])[tywsfm][a-z]{4,10}(?:[wy]|ys)(?![\p{L}\p{M}\p{N}-])/giu;

const swapped = (a: string, b: string) => a.length === b.length && [...a].some((_c, i) => a.slice(0, i) + (a[i + 1] ?? '') + a[i] + a.slice(i + 2) === b);

/** "on fri", "every tues" */
const SHORT_DAY_RE = /(?<=(?<![\p{L}\p{M}\p{N}])(?:on|last|next|this|every|each|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\s+and)\s+)(?:mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)(?![\p{L}\p{M}\p{N}'-])/giu;
const fullDay = (w: string) => WEEKDAYS.flat().find((name) => name.startsWith(w.toLowerCase().slice(0, 3)))!;

function lettersOff(a: string, b: string): number {
  let row = [...b, ''].map((_c, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length];
}

function dayName(said: string): string {
  const w = said.toLowerCase().replace(/ys$/, 'y');
  const name = DAY_NAMES.find(([n, off]) => n[0] === w[0] && (swapped(w, n) || lettersOff(w, n) <= off))?.[0];
  if (!name) return said;
  return /ys$/i.test(said) && name !== 'yesterday' ? `${name}s` : name; // "on fridays" repeats
}

/** গতকল, "gotokl", "agmikal" */
const SPELLINGS: [RegExp, string][] = [
  [re(`${START}(?:গতকল্য|গতো?ক(?:াই|া)?ল|গতো?\\s+কা(?:ই)?ল)(?:কে|কা|কের|ের)?${END}`), 'গতকাল'],
  [re(`${START}আগা?ম[িী]\\s?কা?ই?ল(?:কে|কা|কের|ের)?${END}`), 'আগামীকাল'],
  [re(`${START}g[oa]?t[oa]?ka*l(?:ke|ker)?${END}|${START}g[oa]t[oa]\\s+kaa?l(?:ke|ker)?${END}`), 'gotokal'],
  [re(`${START}a+ga?mi\\s?ka*l(?:ke|ker)?${END}`), 'agamikal'],
  [re(`${START}(?:klk|kalk)${END}`), 'kalke'],
  [re(`${START}(?:tmr|tmw|tmrow|2morrow)${END}`), 'tomorrow'],
  [re(`${START}(?:yday|yest|ystrdy|ystrday)${END}`), 'yesterday'],
];

// ---------- umm, okay, হুম ----------
const SOUND_RE = re(`${START}(?:u+h+m*|u+m+|hm{2,}|erm+|হুম+|উম+|উহ|আহ)${END}[,\\s]*`);
const SOFT = '(?:okay|ok|like|so|you\\s+know|আচ্ছা|এই\\s+যে|ইয়ে|তো)', MEANT = '(?:i\\s+mean|মানে)';
const soft = (more = '') => `(?:(?:${SOFT}${more})[\\s,]+)+`;
const SCALE = `${body(SCALE_WORDS.flatMap(([, ws]) => ws).filter((w) => w !== 'k'))}(?:ের|র|ে)?`;
const NUMBER = `(?:${body([...VALUE.keys()])}(?:${SCALE})?|${SCALE}|${body(HALF_WORDS.flatMap(([, ws]) => ws))})`;
const CURRENCY = body(Object.values(CURRENCY_WORDS).flat());
const DAY_START = '(?:every|each|last|next|this|the|on|at|day|before|after|গত|আগামী|প্রতি|এই)';
const DAY_END = `(?:days?|weeks?|months?|nights?|mornings?|evenings?|afternoons?|before|after|yesterday|tomorrow|today|${WEEKDAYS.flat().map(escapeRe).join('|')}|দিন|মাসের?|মাসে|সপ্তাহে?|রাতে?)`;
const PAUSE_RE = new RegExp(`${START}(?:${SOFT}|${MEANT})${END}`.normalize('NFC'), 'iu');
/** Built only when a pause was said: the number words make these slow to set up. */
const makePauses = (): RegExp[] => [
  // "seven thousand three okay hundred"; "four, I mean, five hundred" takes the four back
  re(`(?<=${START}${NUMBER}\\s+)${soft()}(?=(?:and\\s+)?${NUMBER}${END})`),
  re(`(?<=${SCALE}\\s+)${soft()}(?=\\d)`),
  re(`(?<=(?:\\d|${START}${NUMBER})\\s+)${soft(`|${MEANT}`)}(?=${SCALE}${END})`),
  re(`(?<=(?:\\d|${START}${NUMBER})\\s+)${soft()}(?=${CURRENCY}${END})`),
  re(`(?<=${START}${DAY_START}\\s+)${soft(`|${MEANT}`)}(?=${DAY_END}${END}|\\d)`),
  re(`(?<=\\d(?:st|nd|rd|th)?\\s+)${soft()}(?=(?:${body([...MONTH_WORDS])}|টায়|তারিখে?|am|pm|a\\.m|p\\.m)${END})`),
];
let pauses: RegExp[] | undefined;

/** "remind me to join the remind me to join the meeting": said again from the start. Two equal prices can be two purchases. */
const RESTART_RE = new RegExp(`${START}((?:[^\\s,;।]+\\s+){3,12}?)(?=\\1)\\1`, 'giu');
const PRICE_RE = new RegExp(`${CURRENCY}${END}|[৳$]`.normalize('NFC'), 'iu');
const TWICE_RE = re(`${START}(every|each|last|next|at|on|প্রতি|গত)\\s+(?=\\1${END})\\1`);

/** Mends the day words and drops the pauses that would cut a number or a day in two. */
export function tidyWords(s: string): string {
  let out = s.replace(MAYBE_DAY_RE, dayName).replace(SHORT_DAY_RE, fullDay);
  for (const [spelling, word] of SPELLINGS) out = out.replace(spelling, word);
  out = out.replace(SOUND_RE, (m, at: number) => (at > 0 && /^Umm? /.test(m) ? m : '')); // "call Umm Kulsum"
  if (PAUSE_RE.test(out)) for (const pause of (pauses ??= makePauses())) out = out.replace(pause, '');
  out = out.replace(TWICE_RE, '$1').replace(RESTART_RE, (m, part: string) => (PRICE_RE.test(part) ? m : part));
  return out.replace(/(?<![\d.,])(\d{1,3}) (?=000(?![\d.,:]))/g, '$1');
}
