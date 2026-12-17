import type { CommandDraft } from './parse';
import { parseCommands, type SplitResult } from './split';

const MAX_AMOUNTS = 3;
const MAX_GUESSES = 9;
/** Speech services write "$500 taka" for "five hundred taka", "নানা ৬০০" for "না না, ৬০০", and "৪ :০০" for a time. */
const DOLLAR_BY_TAKA_RE = /\$\s*(?=\d[\d,.]*\s*(?:taka|tk)(?![a-z]))/gi;
const JOINED_NO_RE = /(?<=\S\s+)নানা(?=\s+[\d০-৯])/g;
const LOOSE_COLON_RE = /(?<=[\d০-৯])\s+:(?=[\d০-৯]{2})/g;

const tidy = (text: string) => text.normalize('NFC').replace(DOLLAR_BY_TAKA_RE, '').replace(JOINED_NO_RE, 'না না').replace(LOOSE_COLON_RE, ':').trim();

const toValue = (amount: string) => Number(amount.replace(/,/g, ''));
const amountsOf = (d: CommandDraft) => (d.amountText ? [d.amountText] : d.amountChoices.map((x) => x.amountText));
const settled = (d: CommandDraft) => !!d.kind && !d.questions.kind && !d.questions.amount && !d.questions.currency && !d.questions.time;

/** A later guess may fill in what the first left open, but not change or add an amount or a time. */
function fits(first: CommandDraft, later: CommandDraft): boolean {
  if (first.questions.time || first.time !== later.time || (first.kind && first.kind !== later.kind)) return false;
  return !later.amountText || amountsOf(first).some((x) => toValue(x) === toValue(later.amountText));
}

/** Joins the parts of a sentence spoken with pauses. Every other guess changes one part only. */
export function joinParts(parts: readonly (readonly string[])[]): string[] {
  const best = parts.map((guesses) => guesses[0]);
  const all = [best];
  const ranks = Math.max(0, ...parts.map((guesses) => guesses.length));
  for (let rank = 1; rank < ranks; rank++) {
    parts.forEach((guesses, i) => { if (guesses[rank]) all.push(best.map((x, j) => (j === i ? guesses[rank] : x))); });
  }
  return all.slice(0, MAX_GUESSES).map((words) => words.map((x) => x.trim()).join(' '));
}

/**
 * Speech services return several guesses, best first. The first one that leaves nothing open is used,
 * and when the guesses disagree on an amount the user picks it.
 */
export function readHeard(guesses: readonly string[], today: string, customCurrencies: readonly string[] = []): { text: string; result: SplitResult } {
  const read = guesses.map(tidy).filter(Boolean).map((text) => ({ text, result: parseCommands(text, today, customCurrencies) }));
  const usable = read.flatMap(({ text, result }) => (result.ok ? [{ text, drafts: result.drafts }] : []));
  const [first] = usable;
  if (!first) return read[0] ?? { text: '', result: parseCommands('', today, customCurrencies) };
  const alike = usable.filter((x) => x.drafts.length === first.drafts.length);
  const best = alike.find((x) => x.drafts.every((d, i) => settled(d) && fits(first.drafts[i], d))) ?? first;
  return { text: best.text, result: { ok: true, drafts: best.drafts.map((d, i) => askAmount(d, alike.map((x) => x.drafts[i]))) } };
}

function askAmount(d: CommandDraft, guesses: CommandDraft[]): CommandDraft {
  if (d.kind !== 'expense' || !d.amountText || !d.currency || d.questions.currency) return d;
  const amounts = [...new Map([d, ...guesses].flatMap(amountsOf).map((x) => [toValue(x), x])).values()].slice(0, MAX_AMOUNTS);
  if (amounts.length < 2) return d;
  return {
    ...d, amountText: '', amountChoices: amounts.map((amountText) => ({ amountText, currency: d.currency })),
    questions: { ...d.questions, amount: 'More than one amount was heard. Tap the right one.' },
  };
}
