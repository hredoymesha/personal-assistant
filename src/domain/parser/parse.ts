import { addDays, isValidDateStr } from '../dates';
import { normalizeDigits } from '../money';
import { extractAmount, type AmountChoice, type AmountOut } from './amount';
import { kindDoubt } from './doubt';
import {
  DATE_WORDS, EDGE_STOPWORDS, EXPENSE_CATEGORY_WORDS, EXPENSE_WORDS, FILLER_WORDS,
  LETTER, PERIOD_WORDS, REMINDER_WORDS, TASK_WORDS, WEEKDAYS, alt, rx, rxAll, type Period,
} from './lexicon';
import { take, takeAll, type Scan } from './scan';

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
  category: string | null;
  priority: 'low' | 'medium' | 'high';
  assumptions: string[];
  /** Why a field is unresolved (shown only while that field is still empty/invalid). */
  questions: Partial<Record<DraftField, string>>;
}

export type ParseResult = { ok: true; draft: CommandDraft } | { ok: false; error: string; original: string };

export const MAX_COMMAND_LENGTH = 500;
export const SUPPORTED_HELP = 'Try "I spent 120 taka on transport yesterday", "Remind me to pay the bill tomorrow" or "Add a task to buy groceries".';

const L = LETTER;

function normalizeInput(s: string): string {
  return normalizeDigits(s.normalize('NFC'))
    .replace(/[।!?;"“”‘’()]/g, ' ')
    // ".5" typed on a phone keypad means 0.5; "10.30" and "Rs.5" are left alone.
    .replace(/(^|\s|[৳$€£₹¥])\.(\d)/gu, '$10.$2')
    .replace(/\.(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------- time ----------
function periodHour(h: number, p: Period): number | null {
  switch (p) {
    case 'morning': return h >= 1 && h <= 11 ? h : null;
    case 'noon': return h === 12 ? 12 : h === 11 ? 11 : h >= 1 && h <= 3 ? h + 12 : null;
    case 'afternoon': return h >= 3 && h <= 6 ? h + 12 : null;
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
  `|(?<![${L}])(?:${PERIOD_BODY}\\s*)?(?:সাড়ে|পৌনে|সোয়া|sare|saare|poune|soya)\\s+${CLOCK}\\s*(?:টায়|টার|টা|tay|ta)(?![${L}])`.normalize('NFC') +
  `|(?<![${L}])(?:${PERIOD_BODY}\\s*)?${CLOCK}\\s*(?:টায়|টা|tay|ta)\\s+\\d{1,2}\\s*(?:মিনিটে|মিনিট|minute|min|te|e)(?![${L}])`.normalize('NFC') +
  `|(?<![${L}])${PERIOD_BODY}\\s+[\\p{L}\\p{M}]+(?:টায়|tay)(?![${L}])`.normalize('NFC'),
  'iu',
);
const MIDNIGHT_RE = new RegExp(`${alt(PERIOD_WORDS.night)}\\s*(?:12|baro|বারো)`, 'iu');
const periodOf = (w: string): Period =>
  (Object.entries(PERIOD_WORDS).find(([, ws]) => ws.some((x) => x.normalize('NFC').toLowerCase() === w.normalize('NFC').toLowerCase()))![0]) as Period;

function extractTime(st: Scan, isExpense: boolean): { time: string | null; question?: string } {
  const found: (string | { q: string })[] = [];
  const at = `(?:(?<![${L}])at\\s+)?`;
  const split = take(st, SPLIT_TIME_RE);
  if (split) found.push({ q: `"${split[0].trim()}" - write the time in digits, like 20:30 or 8:30 pm.` });
  for (const m of takeAll(st, new RegExp(`${at}(?<![${L}\\d:.])(\\d{1,2})(?:[:.]([0-5]\\d))?\\s*(am|pm)(?![${L}])`, 'giu'))) {
    const h = Number(m[1]), mm = Number(m[2] ?? 0);
    if (h < 1 || h > 12) found.push({ q: `"${m[0].trim()}" is not a valid 12-hour time.` });
    else found.push(hhmm((h % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0), mm));
  }
  for (const m of takeAll(st, new RegExp(`${at}(?<![\\d:.])([01]?\\d|2[0-3]):([0-5]\\d)(?![\\d:])`, 'giu'))) {
    found.push(hhmm(Number(m[1]), Number(m[2])));
  }
  // "at 10.30" is a time; "10.30" alone stays an amount.
  for (const m of takeAll(st, new RegExp(`(?<![${L}])at\\s+([01]?\\d|2[0-3])\\.([0-5]\\d)(?![\\d:.])`, 'giu'))) {
    found.push(hhmm(Number(m[1]), Number(m[2])));
  }
  const part = `(?:(${PERIOD_BODY})\\s*)${isExpense ? '' : '?'}`; // "2 ta shirt" in an expense is a count
  for (const m of takeAll(st, new RegExp(`${part}(?<![\\d:.,])(\\d{1,2})(?:[:.]([0-5]\\d))?\\s*(?:টায়|টার|টা|tay|tae|ta)(?![${L}])`, 'giu'))) {
    const h = Number(m[2]), mm = Number(m[3] ?? 0);
    if (!m[1]) { found.push({ q: `"${m[0].trim()}" needs a time of day, such as সকাল / বিকাল / রাত or am/pm, so I don't guess.` }); continue; }
    const hh = periodHour(h, periodOf(m[1]));
    found.push(hh === null ? { q: `"${m[0].trim()}" doesn't look like a valid time for that part of the day.` } : hhmm(hh, mm));
  }
  const bare = takeAll(st, new RegExp(`(?<![${L}])at\\s+(\\d{1,2})([:.]\\d{1,2})?(?![${L}\\d:])`, 'giu'));
  for (const m of bare) {
    // Valid "at 10:30" / "at 10.30" were taken above, so minutes left here mean the time is impossible.
    found.push({ q: m[2] ? `"${m[0].trim()}" is not a real time. Use 24-hour time like 17:00, or add am or pm.` : `"${m[0].trim()}" is ambiguous. Add am or pm, or use 24-hour time like 17:00.` });
  }
  if (!found.length) return { time: null };
  const q = found.find((f): f is { q: string } => typeof f !== 'string');
  if (q) return { time: null, question: q.q };
  const times = [...new Set(found as string[])];
  return times.length === 1 ? { time: times[0] } : { time: null, question: 'More than one time was mentioned. Pick one.' };
}

// ---------- dates ----------
interface DateOut { date: string | null; bareKal: boolean; question?: string; assumption?: string }

function extractDate(st: Scan, today: string, isExpense: boolean): DateOut {
  const dates = new Set<string>();
  const notes: string[] = [];
  let bareKal = false, unclear: string | null = null;
  const add = (d: string) => dates.add(d);

  for (const m of takeAll(st, new RegExp(`(?<![\\d-])(\\d{4})-(\\d{2})-(\\d{2})(?![\\d-])`, 'gu'))) {
    const s = `${m[1]}-${m[2]}-${m[3]}`;
    if (isValidDateStr(s)) add(s); else unclear = `"${s}" is not a real calendar date.`;
  }
  for (const m of takeAll(st, new RegExp(`(?:(?<![${L}])in\\s+(\\d{1,3})\\s+days?(?![${L}])|(?<![${L}\\d])(\\d{1,3})\\s*(?:দিন|din)\\s*(?:পরে|পর|pore|por)(?![${L}]))`, 'giu'))) {
    add(addDays(today, Number(m[1] ?? m[2])));
  }
  if (take(st, rx(DATE_WORDS.dayAfterTomorrow))) add(addDays(today, 2));
  if (take(st, rx(DATE_WORDS.yesterday))) add(addDays(today, -1));
  if (take(st, rx(DATE_WORDS.tomorrow))) add(addDays(today, 1));
  if (take(st, rx(DATE_WORDS.today))) add(today);

  const [y, mo, d] = today.split('-').map(Number);
  const todayWd = new Date(y, mo - 1, d).getDay();
  WEEKDAYS.forEach((names, wd) => {
    const re = new RegExp(`(?:(?<![${L}])(${isExpense ? 'last|goto|গত|' : ''}on|next|this|coming)\\s+)?${alt(names, true)}[${L}]*`, 'iu');
    const m = take(st, re);
    if (m && isExpense && !/^(next|coming)/i.test(m[0])) {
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
  if (take(st, rx(DATE_WORDS.porshu))) unclear = '"পরশু/porshu" can mean the day after tomorrow or the day before yesterday - pick the date.';
  if (take(st, rx(DATE_WORDS.bareKal))) bareKal = true;

  if (unclear) return { date: null, bareKal: false, question: unclear };
  if (dates.size + (bareKal ? 1 : 0) > 1) return { date: null, bareKal: false, question: 'More than one date was mentioned. Pick one.' };
  if (dates.size === 1) return { date: [...dates][0], bareKal: false, assumption: notes[0] };
  return { date: null, bareKal };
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

function categoryFrom(title: string): { category: string | null; question?: string } {
  const hits = Object.entries(EXPENSE_CATEGORY_WORDS).filter(([, ws]) => rx(ws, true).test(title)).map(([c]) => c);
  if (hits.length === 1) return { category: hits[0] };
  if (hits.length > 1) return { category: null, question: `"${title}" could be ${hits.join(' or ')} - pick a category.` };
  return { category: null, question: 'Which category is this? I only fill it in when it is clear.' };
}

// ---------- main ----------
/**
 * Parse one pasted/typed command. Pure and local: `today` is the device's LOCAL calendar date
 * (YYYY-MM-DD) and all relative dates are computed from it. Anything missing or ambiguous is left
 * empty with a question. Amounts, currencies, dates and categories are never guessed.
 */
export function parseCommand(input: string, today: string, customCurrencies: readonly string[] = []): ParseResult {
  if (!isValidDateStr(today)) return { ok: false, error: 'Internal error: invalid current date.', original: input };
  if (!input.trim()) return { ok: false, error: 'Type or paste a command first.', original: input };
  if (input.length > MAX_COMMAND_LENGTH) return { ok: false, error: `That is too long (max ${MAX_COMMAND_LENGTH} characters).`, original: input };

  const text = normalizeInput(input);
  const isRem = rx(REMINDER_WORDS, true).test(text);
  const isExp = rx(EXPENSE_WORDS, true).test(text);
  const isTask = rx(TASK_WORDS, true).test(text);

  let kind: CommandKind | null = null;
  let candidates: CommandKind[] = [];
  const questions: CommandDraft['questions'] = {};
  if (isRem) candidates.push('reminder');
  else if (isTask) candidates.push('task');
  if (isExp) candidates.push('expense');

  if (!candidates.length) {
    if (!/\d/.test(text)) return { ok: false, error: `I didn't recognise that as an expense, task or reminder. ${SUPPORTED_HELP}`, original: input };
    candidates = ['expense', 'task'];
    questions.kind = 'No word like "spent", "task" or "remind" was found, so I don\'t guess. What should I create?';
  } else if (candidates.length === 1) kind = candidates[0];
  else questions.kind = 'This mentions both an expense and a task/reminder. What should I create?';

  const st: Scan = { rest: text };
  const timeOut = extractTime(st, kind === 'expense');
  const dateOut = extractDate(st, today, kind === 'expense');
  const wantsAmount = kind === 'expense' || kind === null;
  const amt: AmountOut = wantsAmount ? extractAmount(st, customCurrencies) : { amountText: '', currency: null, choices: [] };

  takeAll(st, rxAll(REMINDER_WORDS, true));
  takeAll(st, rxAll(EXPENSE_WORDS, true));
  takeAll(st, rxAll(TASK_WORDS, true));
  takeAll(st, rxAll(FILLER_WORDS));
  const title = titleFrom(st.rest);

  const assumptions: string[] = [];
  let date = dateOut.date;
  if (dateOut.assumption) assumptions.push(dateOut.assumption);
  if (dateOut.bareKal) {
    if (kind === 'task' || kind === 'reminder') {
      date = addDays(today, 1);
      assumptions.push('"কাল / kal" means both yesterday and tomorrow in Bangla. I read it as tomorrow because tasks and reminders are for the future - change it if you meant otherwise.');
    } else questions.date = '"কাল / kal" can mean yesterday or tomorrow - pick the date.';
  }
  if (dateOut.question) questions.date = dateOut.question;
  if (timeOut.question) questions.time = timeOut.question;
  if (kind !== 'expense' && date === today && (timeOut.time === '00:00' || MIDNIGHT_RE.test(text))) {
    date = null;
    questions.date = 'Midnight belongs to the next day. Pick the date.';
  }
  if (amt.question) { questions[amt.currency === null && amt.amountText ? 'currency' : 'amount'] = amt.question; }
  const cat = kind === 'expense' || kind === null ? categoryFrom(title) : { category: null as string | null };
  if (cat.question) questions.category = cat.question;
  const doubt = isRem && isExp ? null : kindDoubt(input, text, kind, amt);
  if (doubt) {
    candidates = [kind ?? 'expense'];
    kind = null;
    questions.kind = doubt;
  }
  if (!title) questions.title = kind === 'expense' ? undefined : 'What is the task or reminder about?';
  if (!date && !questions.date) questions.date = kind === 'reminder' ? 'When should I remind you?' : kind === 'task' ? undefined : 'What date? I only fill it in when it is stated.';

  return {
    ok: true,
    draft: {
      original: input, kind, candidates, title,
      amountText: amt.amountText, amountChoices: amt.choices, currency: amt.currency, date, time: timeOut.time,
      category: cat.category, priority: 'medium', assumptions, questions,
    },
  };
}
