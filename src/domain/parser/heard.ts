import { DEFAULT_CURRENCY } from '../money';
import { CURRENCY_QUESTION } from './amount';
import { ENGLISH_PERIOD_WORDS, LETTER, PERIOD_WORDS, SCALE_WORDS, alt } from './lexicon';
import { WORD } from './numberWords';
import { PRICE_NOTE, type CommandDraft } from './parse';
import { parseCommands, type SplitResult } from './split';

interface Heard { text: string; result: SplitResult }

const MAX_AMOUNTS = 3;
const MAX_GUESSES = 9;
/** Speech services write "$500 taka" for "five hundred taka", "নানা ৬০০" for "না না, ৬০০", and "৪ :০০" for a time. */
const DOLLAR_BY_TAKA_RE = /\$\s*(?=\d[\d,.]*\s*(?:taka|tk)(?![a-z]))/gi;
const JOINED_NO_RE = new RegExp(`(?<=(?:[\\d০-৯]|টাকা).*\\s)নানা,?(?=\\s+(?:[\\d০-৯]|${WORD}))`, 'gu');
const LOOSE_COLON_RE = /(?<=[\d০-৯])\s+:(?=[\d০-৯]{2})/g;
/** "seventy taka" can come back as "17 taco". */
const HEARD_TAKA_RE = /(?<=\d\s*)(?:tacos?|talk of|talker|tucker|takka)(?![a-z])/gi;
const TEEN_RE = /(?<![\d.,])1[3-9](?![\d.,])/;

/** "$75 to go": the service turned taka into a dollar sign and two words. */
const DOLLAR_GARBLED_TAKA_RE = /\$\s*(\d[\d,.]*)\s+(?:to go|parker|a gallon|attack)(?![a-z])/gi;
/** "সোয়া ৩০০" can come back as "শোয়া-৩০০". */
const HEARD_QUARTER_RE = new RegExp('শোয়া(?=[\\s-]*[\\d০-৯])'.normalize('NFC'), 'gu');
/** "টাস্ক যোগ করো" comes back as "ডাস্ট যোগ করো", "তাস জোক কর". */
const HEARD_TASK_RE = /^(?:ডাস্ট|জাস্ট|তাস|টাস|ডাস্ক)\s+(?:যোগ|জোক|জগ)\s+(?=কর)/u;
const tidy = (text: string) => text.normalize('NFC').replace(DOLLAR_GARBLED_TAKA_RE, '$1 taka').replace(DOLLAR_BY_TAKA_RE, '').replace(HEARD_TAKA_RE, 'taka').replace(JOINED_NO_RE, 'না না').replace(LOOSE_COLON_RE, ':').replace(HEARD_TASK_RE, 'টাস্ক যোগ ').replace(HEARD_QUARTER_RE, 'সোয়া'.normalize('NFC')).trim();

const toValue = (amount: string) => Number(amount.replace(/,/g, ''));
const amountsOf = (d: CommandDraft) => (d.amountText ? [d.amountText] : d.amountChoices.map((x) => x.amountText));
/** The currency an amount is offered in again. One that was not said is filled in later. */
const currencyOf = (d: CommandDraft) => (d.questions.currency === CURRENCY_QUESTION ? DEFAULT_CURRENCY : d.questions.currency ? null : d.currency);
const askAgain = (d: CommandDraft, amounts: string[], question: string): CommandDraft => ({
  ...d, amountText: '', amountChoices: amounts.map((amountText) => ({ amountText, currency: currencyOf(d) })),
  questions: { ...d.questions, amount: question, currency: undefined },
});
const settled = (d: CommandDraft) => !!d.kind && !d.questions.kind && !d.questions.amount && !d.questions.currency && !d.questions.time;

/** A later guess may fill in what the first left open, but not change or add an amount or a time. */
function fits(first: CommandDraft, later: CommandDraft): boolean {
  if (first.questions.time || first.time !== later.time || (first.kind && first.kind !== later.kind)) return false;
  return !later.amountText || amountsOf(first).some((x) => toValue(x) === toValue(later.amountText));
}

/** A pause in "five hundred" can come out as "5" and "00". */
const joinWords = (words: readonly string[]) => words.map((x) => x.trim()).join(' ').replace(/(?<=[\d০-৯]) (?=(?:00|০০)[0০]?(?![\d০-৯]))/g, '');

/** Joins the parts of a sentence spoken with pauses. Every other guess changes one part only. */
export function joinParts(parts: readonly (readonly string[])[]): string[] {
  const best = parts.map((guesses) => guesses[0]);
  const all = [best];
  const ranks = Math.max(0, ...parts.map((guesses) => guesses.length));
  for (let rank = 1; rank < ranks; rank++) {
    parts.forEach((guesses, i) => { if (guesses[rank]) all.push(best.map((x, j) => (j === i ? guesses[rank] : x))); });
  }
  return all.slice(0, MAX_GUESSES).map(joinWords);
}

/**
 * Speech services return several guesses, best first. The first one that leaves nothing open is used,
 * and when the guesses disagree on an amount the user picks it.
 */
export function readHeard(guesses: readonly string[], today: string, customCurrencies: readonly string[] = []): Heard {
  const read = guesses.map(tidy).filter(Boolean).map((text) => ({ text, result: parseCommands(text, today, customCurrencies) }));
  const usable = read.flatMap(({ text, result }) => (result.ok ? [{ text, drafts: result.drafts }] : []));
  const [first] = usable;
  if (!first) return read[0] ?? { text: '', result: parseCommands('', today, customCurrencies) };
  const alike = usable.filter((x) => x.drafts.length === first.drafts.length);
  const sure = alike.filter((x) => x.drafts.every((d, i) => settled(d) && fits(first.drafts[i], d)));
  // "what medicine for 350 taka" next to "bought medicine for 350 taka": the guess with the verb is better
  const best = sure.find((x) => x.drafts.every((d) => !d.assumptions.includes(PRICE_NOTE))) ?? sure[0] ?? first;
  return { text: best.text, result: { ok: true, drafts: best.drafts.map((d, i) => askTeen(askAmount(d, alike.map((x) => x.drafts[i])), best.text)) } };
}

/** English speech often hears seventy as 17. Bangla number words sound nothing alike. */
function askTeen(d: CommandDraft, text: string): CommandDraft {
  if (d.kind !== 'expense' || !d.amountText || !currencyOf(d) || !/^1[3-9]$/.test(d.amountText) || !TEEN_RE.test(text) || /[ঀ-৿]/.test(text)) return d;
  const tens = String((Number(d.amountText) - 10) * 10);
  return askAgain(d, [d.amountText, tens], `Speech can mix up ${d.amountText} and ${tens}. Tap the right one.`);
}

const ENDS_IN_NUMBER_RE = new RegExp(`(?:[\\d০-৯]|(?<![${LETTER}])${WORD}|${alt(SCALE_WORDS.flatMap(([, ws]) => ws))})\\s*$`, 'iu');
const NEXT_NUMBER_RE = /^[\d০-৯]+(?![\d০-৯,.])/;
const ENDS_IN_DAY_PART_RE = new RegExp(`(${alt([PERIOD_WORDS, ENGLISH_PERIOD_WORDS].flatMap((x) => Object.values(x).flat()))})(?:\\s+(?:[\\d০-৯:]+|${WORD}))?\\s*$`, 'iu');
const latin = (s: string) => s.replace(/[০-৯]/g, (x) => String(x.charCodeAt(0) - 0x9e6));

/** The service can lose a word at a pause, so an amount or a time that was cut by one is asked about. */
export function readParts(parts: readonly (readonly string[])[], today: string, customCurrencies: readonly string[] = []): Heard {
  const heard = readHeard(joinParts(parts), today, customCurrencies);
  if (!heard.result.ok) return heard;
  const said = parts.map(([best]) => tidy(best));
  let { drafts } = heard.result;
  for (let i = 1; i < said.length; i++) {
    const before = joinWords(said.slice(0, i));
    const dayPart = ENDS_IN_DAY_PART_RE.exec(before)?.[1].toLowerCase();
    if (dayPart) drafts = drafts.map((d) => askTime(d, dayPart));
    if (!ENDS_IN_NUMBER_RE.test(before)) continue;
    const r = parseCommands(`${before} টাকা`, today, customCurrencies);
    const cut = [r.ok ? r.drafts[r.drafts.length - 1].amountText : '', latin(/[\d০-৯,.]+$/.exec(before)?.[0] ?? '')].filter(Boolean).map(toValue);
    const next = parts[i].flatMap((x) => latin(NEXT_NUMBER_RE.exec(tidy(x))?.[0] ?? '') || []);
    drafts = drafts.map((d) => askCut(d, cut, next));
  }
  return { ...heard, result: { ok: true, drafts } };
}

/** A day part that is still in the title was not read as a time. */
function askTime(d: CommandDraft, dayPart: string): CommandDraft {
  if ((d.kind !== 'task' && d.kind !== 'reminder') || d.questions.time || !d.title.toLowerCase().split(/\s+/).includes(dayPart)) return d;
  return { ...d, time: null, questions: { ...d.questions, time: `You paused after "${dayPart}". Enter the time.` } };
}

function askCut(d: CommandDraft, cut: number[], next: string[]): CommandDraft {
  if (d.kind === 'task' || d.kind === 'reminder') return d;
  if (d.amountText) {
    if (!cut.includes(toValue(d.amountText)) || !currencyOf(d)) return d;
    return askAgain(d, [d.amountText], 'You paused inside the amount. Tap it if it is right, or type the full amount.');
  }
  // "200 ... 20 taka" is most likely 220, "500 ... 600 taka" is not a sum.
  const has = (n: number) => d.amountChoices.find((x) => toValue(x.amountText) === n);
  for (const start of cut) {
    const first = has(start);
    const rest = next.find((n) => has(Number(n)) && start % 10 ** n.length === 0);
    if (!first || !rest) continue;
    return { ...d, amountChoices: [{ ...first, amountText: String(start + Number(rest)) }, ...d.amountChoices].slice(0, MAX_AMOUNTS) };
  }
  return d;
}

function askAmount(d: CommandDraft, guesses: CommandDraft[]): CommandDraft {
  if (d.kind !== 'expense' || !d.amountText || !currencyOf(d)) return d;
  const amounts = [...new Map([d, ...guesses].flatMap(amountsOf).map((x) => [toValue(x), x])).values()].slice(0, MAX_AMOUNTS);
  if (amounts.length < 2) return d;
  return askAgain(d, amounts, 'More than one amount was heard. Tap the right one.');
}
