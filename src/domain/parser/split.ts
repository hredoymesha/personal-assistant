import { normalizeDigits } from '../money';
import {
  ASIDE_WORDS, CURRENCY_WORDS, DATE_WORDS, ENGLISH_PERIOD_WORDS, ENTRY_JOINERS, EXPENSE_WORDS, FILLER_WORDS, LETTER, PERIOD_WORDS, REMINDER_WORDS, REPEAT_WORDS,
  SAME_MONEY_WORDS, SCALE_WORDS, SPAN_WORDS, STILL_TO_PAY_WORDS, TASK_WORDS, escapeRe, rx, rxAll,
} from './lexicon';
import { CURRENCY_QUESTION, plainTaka } from './amount';
import { WORD, numbersFromWords } from './numberWords';
import { tidyWords } from './tidyWords';
import { AHEAD_RE, DATE_QUESTION, PRICE_VERB_RE, isOtherMoney, parseCommand, readCommand, spentToday, type CommandDraft, type CommandKind, type ParseResult } from './parse';

export type SplitResult = { ok: true; drafts: CommandDraft[] } | Extract<ParseResult, { ok: false }>;

const L = LETTER;
const MAX_PARTS = 20;
const words = (ws: string[]) => ws.map(escapeRe).sort((a, b) => b.length - a.length).join('|');
const JOINER = `(?:${words(ENTRY_JOINERS)})`;
const CURRENCY = words(Object.values(CURRENCY_WORDS).flat());
const AMOUNT_ON = `(?:[৳$]\\s?\\d[\\d,.]*|\\d[\\d,.]*\\s*(?:${CURRENCY}))\\s+(?:on|for)\\s`;
/** Voice typing writes no commas, so a finished command also ends the part. */
const DONE = '(?:করেছি|করছি|করলাম|হয়েছে|হইছে|হলো|korechi|korchi|korsi|korlam|hoyeche|hoise|hoyese|holo)';
const COMMAND_END = `(?:খরচ|khoroch)(?:\\s+${DONE})?|(?:মনে\\s+করিয়ে|mone\\s+koriye)\\s+(?:দিও|দাও|দিন|dio|dao|din)`.normalize('NFC');
const ADD_TASK = `(?:add|create?|make)\\s+(?:(?:a|an|another|one|new|urgent|(?:high|low|medium)\\s+priority)\\s+)*(?:task|to[\\s-]?do)(?![${L}])`;
const CUT_RE = new RegExp(
  `\\s*(?:[;।\\n]|,(?!\\d)|(?<!\\d),|(?<=[\\p{L}\\p{M}]{3}|\\d|[ap]\\.?m)\\.(?=\\s+\\p{L})|(?<=\\s)[&+](?=\\s))+\\s*(?:${JOINER}\\s+)?|\\s+${JOINER}\\s+` +
  `|\\s+(?=${AMOUNT_ON}|remind\\s+me\\s|${ADD_TASK})|(?<=(?<![${L}])(?:${COMMAND_END}))\\s+(?!${DONE})`.normalize('NFC'), 'giu',
);
const SOFT_CUT_RE = new RegExp(`^\\s+${JOINER}\\s+$`, 'iu');
const AMOUNT_ON_RE = new RegExp(`^${AMOUNT_ON}`, 'iu');
/** "one hundred and fifty" and "2 thousand and 500" are one number. */
const SCALE_END_RE = new RegExp(`(?:(?<![${L}])|\\d|${WORD})(?:${words(SCALE_WORDS.flatMap(([, ws]) => ws))})(?:ের|র|ে)?$`.normalize('NFC'), 'iu');
const NUMBER_START_RE = new RegExp(`^(?:\\d|${WORD}(?![${L}]))`, 'iu');

const ASIDE_RE = rx(ASIDE_WORDS), SAME_MONEY_RE = rx(SAME_MONEY_WORDS), SPAN_RE = rx(SPAN_WORDS), REPEAT_RE = rx(REPEAT_WORDS);
const EXPENSE_RE = rx(EXPENSE_WORDS, true), REMINDER_RE = rx(REMINDER_WORDS, true);
const KIND_RE = rx([...EXPENSE_WORDS, ...REMINDER_WORDS, ...TASK_WORDS], true);
/** "finish the task" is a title, "add a task to" is a command. */
const NEW_TASK_RE = new RegExp(
  `^\\s*(?:(?:please|pls|also|and|then|new|a|another|one)\\s+)*(?:task|to[\\s-]?do)(?![${L}])|(?<![${L}])${ADD_TASK}|(?<![${L}])(?:টাস্ক|task|to[\\s-]?do)\\s+(?:যোগ|যুক্ত|jog|add|koro|করো)(?![${L}])`, 'iu',
);
const NOISE_RE = rxAll([...EXPENSE_WORDS, ...FILLER_WORDS, ...Object.values(DATE_WORDS).flat()]);
const PERIOD_RE = rxAll([PERIOD_WORDS, ENGLISH_PERIOD_WORDS].flatMap((x) => Object.values(x).flat()));
const VERBS_RE = rxAll([...REMINDER_WORDS, ...EXPENSE_WORDS], true);
const CURRENCY_RE = new RegExp(`(?<![${L}])(?:\\d*(?:${CURRENCY})|(?:${CURRENCY})\\d+)(?![${L}])|[৳$€£]`, 'iu');
/** "দুপুরে তিনশো" is still "3 শো" here. */
const LOOSE_AMOUNT_RE = new RegExp(`(?<![${L}.,])\\d[\\d,]*(?:\\.\\d+)?\\s*(?:(?:${words(SCALE_WORDS.flatMap(([, ws]) => ws))})(?:ের|র|ে)?\\s*)?(?:$|(?:on|for)(?![${L}]))`.normalize('NFC'), 'iu');
const STILL_TO_PAY_RE = rx(STILL_TO_PAY_WORDS);
/** "rice 400 taka and remind me to buy it", "বিল ৫০০ টাকা, কাল দিতে মনে করিয়ে দিও" */
const ABOUT_PRICE_RE = rx(['pay', 'give', 'return', 'send', 'deposit', 'buy', 'get', 'bring', 'it', 'them', 'this', 'that', 'dite', 'kinte', 'ante', 'shodh', 'pathate', 'দিতে', 'কিনতে', 'আনতে', 'শোধ', 'পাঠাতে', 'পরিশোধ', 'এটা', 'সেটা']);
const PAID_AMOUNT_RE = new RegExp(`(?<![${L}])(?:paid|spent|spend)\\s+\\d`, 'iu');

/** `hard`: punctuation or a finished command stands in front of it, not just "and". */
interface Part { start: number; end: number; text: string; own: CommandKind | null; leads: boolean; hard: boolean; amount: boolean; title: boolean; time: boolean; date: boolean }
interface Entry { parts: Part[]; kind: CommandKind; source: Part; draft: CommandDraft }

const isExpense = (p: { own: CommandKind | null }) => p.own === 'expense';

/**
 * "bus 20 taka and lunch 150 taka" is two entries, "mom and dad" is one. When in doubt the sentence stays whole.
 * `chosen` is the kind the user picked for a sentence that names none.
 */
export function parseCommands(input: string, today: string, customCurrencies: readonly string[] = [], chosen?: 'expense'): SplitResult {
  const whole = parseCommand(input, today, customCurrencies);
  if (!whole.ok) return whole;
  return { ok: true, drafts: split(input, today, customCurrencies, chosen) ?? [whole.draft] };
}

function split(input: string, today: string, customCurrencies: readonly string[], chosen?: 'expense'): CommandDraft[] | null {
  const text = tidyWords(plainTaka(normalizeDigits(input.normalize('NFC'))));
  const read = (s: string, kind: CommandKind, date: string | null = null, ahead = false) => {
    const r = readCommand(s, today, customCurrencies, { kind, date, ahead });
    return r.ok ? r.draft : null;
  };

  const cuts = [...text.matchAll(CUT_RE)].filter((m) => !(SCALE_END_RE.test(text.slice(0, m.index)) && NUMBER_START_RE.test(text.slice(m.index + m[0].length))));
  if (!cuts.length || cuts.length >= MAX_PARTS || ASIDE_RE.test(text)) return null;
  const parts: Part[] = [];
  let start = 0, hard = false;
  for (const m of [...cuts, { index: text.length, 0: '' }]) {
    const s = text.slice(start, m.index);
    if (/^ +$/.test(m[0]) && AMOUNT_ON_RE.test(text.slice(m.index + m[0].length)) && !/\d.*\s(?:on|for)\s/iu.test(s)) continue;
    if (s.trim()) {
      const part = describe(s, start, read);
      if (!part) return null;
      parts.push({ ...part, hard });
    }
    start = m.index + m[0].length;
    hard = !SOFT_CUT_RE.test(m[0]);
  }

  // "bus 20 taka and remind me to call mom": the price in front is money spent, unless the reminder is about paying it.
  const firstOwn = parts.findIndex((p) => p.own), paid = parts.slice(0, Math.max(firstOwn, 0));
  if (paid.length && !isExpense(parts[firstOwn]) && !ABOUT_PRICE_RE.test(text.slice(parts[firstOwn].start)) && paid.every((p) => isPrice(p, today, read))) {
    for (const p of paid) p.own = 'expense';
  }
  // "remind me to call mom tomorrow and lunch cost 200"
  if (firstOwn >= 0) for (const p of parts) if (PRICE_VERB_RE.test(p.text) && isPrice(p, today, read, true)) p.own = 'expense';

  // A price list like "bus 20 taka, lunch 150 taka" names no kind.
  const unnamed = !parts.some((p) => p.own);
  if (unnamed) {
    const first = parts.find((p) => p.amount);
    if (!first || isOtherMoney(text)) return null;
    if (!chosen && (!CURRENCY_RE.test(text) || parts.some((p) => p.title && !p.amount))) return null;
    first.own = 'expense';
  }
  const entries = group(parts, text);
  if (!entries || entries.length < 2) return null;
  const list: Entry[] = [], ahead = entries.every((e) => e.kind === 'expense') && AHEAD_RE.test(text);
  for (const e of entries) {
    const draft = read(span(text, e.parts), e.kind, null, ahead);
    if (!draft) return null;
    list.push({ ...e, draft });
  }
  const spent = list.filter((e) => e.kind === 'expense');
  if (spent.length > 1 && (SAME_MONEY_RE.test(text) || spent.some((e) => !e.draft.title))) return null;
  if (spent.some((e) => !e.parts.some((p) => p.amount))) return null;
  if (list.some((e) => e.kind !== 'expense' && !e.draft.title)) return null;
  if (unnamed && !chosen && !list.some((e) => e.draft.category)) return null;

  shareDates(list, (e, date) => read(span(text, e.parts), e.kind, date, ahead));
  shareCurrency(spent);
  // Not spent, received, planned: the question is about the whole sentence.
  if (list.some((e) => e.draft.questions.kind)) return null;
  if (unnamed && !chosen && list.some((e) => e.draft.date && e.draft.date > today)) return null;
  return list.map((e) => spentToday({ ...e.draft, kind: e.kind, candidates: [e.kind], original: input }, today));
}

/** "bus 20 taka" and "lunch 150 taka", not "mom 500 taka". */
function isPrice(p: Part, today: string, read: (s: string, kind: CommandKind) => CommandDraft | null, bare = false): boolean {
  const d = p.amount && !p.time && !p.own && !isOtherMoney(p.text) && !STILL_TO_PAY_RE.test(p.text) ? read(p.text, 'expense') : null;
  return !!d?.amountText && (!!d.currency || (bare && d.questions.currency === CURRENCY_QUESTION)) && !!d.title && !!d.category && !d.questions.kind && !(d.date && d.date > today);
}

const span = (text: string, parts: Part[]) => text.slice(parts[0].start, parts[parts.length - 1].end);

function describe(text: string, start: number, read: (s: string, kind: CommandKind) => CommandDraft | null): Omit<Part, 'hard'> | null {
  const spent = EXPENSE_RE.test(text), reminds = REMINDER_RE.test(text);
  if (spent && reminds) return null;
  const own = spent ? 'expense' : reminds ? 'reminder' : NEW_TASK_RE.test(text) ? 'task' : null;
  const kindWord = own ? text.match(KIND_RE) : null;
  const after = kindWord ? text.slice(kindWord.index! + kindWord[0].length) : '';
  const bare = numbersFromWords(text.replace(NOISE_RE, ' ')).text.trim(); // "lunch two hundred" ends in an amount too
  const asExpense = read(text, 'expense'), asTask = read(text.replace(VERBS_RE, ' '), 'task');
  if (!asExpense) return null;
  const loose = LOOSE_AMOUNT_RE.test(bare) || (spent && PAID_AMOUNT_RE.test(text)) || (PRICE_VERB_RE.test(text) && asExpense.questions.currency === CURRENCY_QUESTION);
  return {
    start, end: start + text.length, text, own,
    leads: !!after.trim() && !!read(after, 'task')?.title,
    amount: CURRENCY_RE.test(text) || (loose && (!!asExpense.amountText || asExpense.amountChoices.length > 0)),
    title: !!(spent ? asExpense : asTask)?.title.replace(PERIOD_RE, '').trim(),
    time: !!asTask?.time || !!asTask?.questions.time || !!asTask?.inMinutes,
    date: !!asTask?.date || !!asTask?.questions.date || (asTask?.recurrence ?? 'none') !== 'none',
  };
}

/** The part whose "spent" or "remind me" also covers part `i`, or null when that is not clear. */
function sourceOf(parts: Part[], i: number): Part | null {
  const p = parts[i];
  if (p.own) return p;
  const owners = parts.flatMap((x, k) => (x.own ? [k] : [])), from = owners.filter((k) => k < i).pop() ?? -1, to = owners.find((k) => k > i) ?? -1;
  const before = parts[from], next = parts[to];
  if (!before) return next && !(next.leads && (isExpense(next) ? p.amount : p.time && p.title)) ? next : null;
  if (!next || !(p.title || p.amount || p.time || p.date)) return before;
  // "buy milk and eggs tomorrow, bus 20 taka khoroch": the comma separates more than the "and".
  const apartBefore = parts.slice(from + 1, i + 1).some((x) => x.hard), apartAfter = parts.slice(i + 1, to + 1).some((x) => x.hard);
  if (apartBefore !== apartAfter && !next.leads) return apartBefore ? next : before;
  if (before.leads) return p.amount && !isExpense(before) && isExpense(next) && !next.leads ? null : before;
  if (next.leads) return before;
  if (p.amount) return isExpense(next) || !isExpense(before) ? next : before;
  return p.time && isExpense(next) && !isExpense(before) ? before : next;
}

function group(parts: Part[], text: string): Omit<Entry, 'draft'>[] | null {
  const entries: Omit<Entry, 'draft'>[] = [];
  const sources = parts.map((_p, i) => sourceOf(parts, i));
  if (sources.some((s) => !s)) return null;
  for (const [i, p] of parts.entries()) {
    const source = sources[i]!, kind = source.own!, last = entries[entries.length - 1];
    if (kind === 'expense' && p !== source && p.amount && isOtherMoney(p.text)) return null;
    if (last && !(last.kind === 'expense' ? startsExpense(last, p, parts.slice(i + 1), sources.slice(i), text) : startsTask(last, p, source, parts.some((x, k) => k >= i && sources[k] === source && x.title), text))) {
      last.parts.push(p);
      if (p.own) { last.kind = p.own; last.source = p; }
    } else entries.push({ parts: [p], kind, source });
  }
  return entries;
}

function startsExpense(last: Omit<Entry, 'draft'>, p: Part, later: Part[], sources: (Part | null)[], text: string): boolean {
  if (sources[0]!.own !== 'expense') return true;
  if (!last.parts.some((x) => x.amount)) return false;
  if (p.amount) return true;
  // "50 on tea and biscuits, 120 on bus" against "rice 50, oil and eggs 120"
  const amountFirst = /\d[^\d]*\s(?:on|for)\s/iu.test(span(text, last.parts));
  return !amountFirst && later.some((x, i) => x.amount && sources[i + 1]!.own === 'expense');
}

function startsTask(last: Omit<Entry, 'draft'>, p: Part, source: Part, titledLater: boolean, text: string): boolean {
  if (source.own === 'expense') return true;
  if (!last.parts.some((x) => x.title)) return false;
  if (p.own && titledLater && last.parts.some((x) => x.own)) return true;
  if (!p.title) return false;
  const has = (f: 'time' | 'date') => p[f] && last.parts.some((x) => x[f]);
  return (has('time') || has('date')) && !SPAN_RE.test(text) && (p.date || !REPEAT_RE.test(text));
}

/** "yesterday bus 20, lunch 150" and "Karim at 5 and Rahima at 6 tomorrow" name the day once. */
function shareDates(list: Entry[], reread: (e: Entry, date: string) => CommandDraft | null) {
  const together = (a: Entry, b: Entry) => (a.kind === 'expense' ? b.kind === 'expense' : b.kind !== 'expense' && a.source === b.source);
  for (const [i, e] of list.entries()) {
    if (e.draft.date || e.parts.some((p) => p.date)) continue;
    const before = list.slice(0, i).reverse().find((x) => together(x, e));
    let date = before?.draft.date ?? null;
    if (!before) {
      const after = list.slice(i + 1).filter((x) => together(x, e) && x.draft.date);
      const same = new Set(after.map((x) => x.draft.date)).size === 1;
      if (same && (e.kind === 'expense' || [e, after[0]].every((x) => x.parts.some((p) => p.time)))) date = after[0].draft.date;
    }
    const draft = date ? reread(e, date) : null;
    if (draft) e.draft = draft;
    else if (e.kind === 'expense') { // "kal bus 20, lunch 150": the open day is asked for both
      const asked = (before ? [before] : list.slice(i + 1).filter((x) => together(x, e))).map((x) => x.draft.questions.date).find((q) => q && q !== DATE_QUESTION);
      if (asked) e.draft = { ...e.draft, questions: { ...e.draft.questions, date: asked } };
    }
  }
}

/** "rice 600, oil 200, eggs 150 taka": the currency is said once. A small bare number is asked about. */
function shareCurrency(spent: Entry[]) {
  const named = new Set(spent.flatMap(({ draft: d }) => (d.currency && !d.questions.currency ? [d.currency] : [])));
  if (named.size !== 1) return;
  const [currency] = named;
  for (const { draft: d } of spent) {
    if (d.currency || !d.amountText) continue;
    if (Number(d.amountText) > 12) {
      d.currency = currency;
      d.amountChoices = [];
      delete d.questions.currency;
    } else d.amountChoices = [{ amountText: d.amountText, currency }];
  }
}
