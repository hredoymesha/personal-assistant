import type { AmountOut } from './amount';
import { ASIDE_WORDS, LETTER, alt, rx } from './lexicon';
import type { CommandKind } from './parse';

const L = LETTER;
const re = (body: string) => new RegExp(body.normalize('NFC'), 'iu');

const RECEIVED = re(
  `${alt(['paid me', 'gave me', 'sent me', 'got paid', 'received', 'cashback', 'pelam', 'pailam', 'peyechi', 'paisi', 'পেলাম', 'পাইলাম', 'পেয়েছি', 'পাইছি'])}` +
  `|${alt(['amake', 'amare', 'আমাকে', 'আমারে'])}.*${alt(['dilo', 'dil', 'diyeche', 'diyechhe', 'dise', 'disey', 'diche', 'দিল', 'দিলো', 'দিয়েছে', 'দিছে'])}`,
);
const LOAN = rx(['paid back', 'loan', 'lent', 'borrowed', 'refund', 'refunded', 'dhar', 'ferot', 'ধার', 'ঋণ', 'লোন', 'কর্জ', 'ফেরত']);
const NOT_SPENT = re(
  `(?<![${L}])(?:did\\s+not|didn['\\s]?t|never|not)\\s+(?:spend|spent|pay|paid|buy|bought)(?![${L}])` +
  `|${alt(['kori nai', 'korinai', 'kori ni', 'korini', 'hoy nai', 'hoyni', 'hoy ni', 'kinini', 'kini nai', 'করি নাই', 'করিনাই', 'করি নি', 'করিনি', 'হয় নাই', 'হয়নি', 'হয় নি', 'কিনিনি', 'কিনি নাই'])}`,
);
const PLANNED = re(
  `(?<![${L}])(?:will|going\\s+to|gonna|want\\s+to|have\\s+to|need\\s+to|should|plan(?:ning)?\\s+to)\\s+(?:spend|pay|buy)(?![${L}])` +
  `|(?<![${L}])(?:খরচ\\s+(?:করব|করবো|হবে|করতে\\s+(?:হবে|চাই))|khoroch\\s+(?:korbo|hobe|korte\\s+(?:hobe|chai)))(?![${L}])|${alt(['kinbo', 'কিনব', 'কিনবো'])}`,
);
const ASKED = rx(['how much', 'koto', 'কত']);
const DROPPED = `(?:${['cancel that', 'cancel it', 'cancel this', 'never mind', 'nevermind', 'forget it', 'scratch that', 'bad dao', 'bad den', 'bad din', 'likho na', 'na thak', 'বাদ দাও', 'বাদ দেন', 'বাদ দিন', 'লিখো না', 'না থাক'].join('|')})\\s*,?$`;
const CANCELLED = re(`(?<![${L}])${DROPPED}`);
// "call the bank and cancel it" is a real task, so a reminder needs a pause or a "no" before it.
const CANCELLED_TASK = re(`(?:,\\s*|${alt(ASIDE_WORDS)}[\\s,]+)${DROPPED}`);

/** Why a sentence may not be the entry it looks like, or null when nothing speaks against it. */
export function kindDoubt(input: string, text: string, kind: CommandKind | null, amount: AmountOut): string | null {
  if (kind === 'task' || kind === 'reminder') return CANCELLED_TASK.test(text) ? `This sounds cancelled. Add the ${kind} anyway?` : null;
  if (kind === null) return amount.currency && RECEIVED.test(text) ? 'This looks like money you received. Save it as an expense?' : null;
  if (CANCELLED.test(text)) return 'This sounds cancelled. Save the expense anyway?';
  // "not 500, it was 550" is a correction; the amount question covers it.
  if (NOT_SPENT.test(text) && !/^(?:More than one|Two amounts) /.test(amount.question ?? '')) return 'This says the money was not spent. Save it as an expense?';
  if (RECEIVED.test(text)) return 'This looks like money you received. Save it as an expense?';
  if (LOAN.test(text)) return 'This looks like a loan or money given back. Save it as an expense?';
  if (PLANNED.test(text)) return 'This looks like a plan, not money already spent. Save it as an expense?';
  if (ASKED.test(text) || /[?？]\s*$/.test(input)) return 'This reads like a question. Save it as an expense?';
  return null;
}
