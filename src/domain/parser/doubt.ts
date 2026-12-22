import type { AmountOut } from './amount';
import { ASIDE_WORDS, LETTER, alt, rx } from './lexicon';
import type { CommandKind } from './parse';

const L = LETTER;
const re = (body: string) => new RegExp(body.normalize('NFC'), 'iu');

const RECEIVED = re(
  `${alt(['paid me', 'gave me', 'sent me', 'got paid', 'received', 'cashback', 'pelam', 'pailam', 'peyechi', 'paisi', 'পেলাম', 'পাইলাম', 'পেয়েছি', 'পাইছি'])}` +
  `|${alt(['amake', 'amare', 'আমাকে', 'আমারে'])}.*${alt(['dilo', 'dil', 'diyeche', 'diyechhe', 'dise', 'disey', 'diche', 'দিল', 'দিলো', 'দিয়েছে', 'দিছে'])}`,
);
const OWED = re(
  `${alt(['owe', 'owes', 'owed', 'pawna', 'পাওনা', 'দেনা'])}|${alt(['কাছে', 'kache', 'kase'])}.*${alt(['পাই', 'পায়', 'পাব', 'পাবো', 'পাবে', 'pai', 'pabo', 'pabe'])}` +
  `|${alt(['kache', 'kase'])}.*(?<![${L}])pay(?!\\s+k[ao]r|[${L}])`, // "50 taka pay korlam" is paid
);
/** "my client paid 380 taka", "আমার নানায় দুইশো টাকা দিছে" */
const PAID_BY_OTHERS = re(
  `${alt(['client', 'customer', 'boss', 'office', 'company'])}\\s+paid(?![${L}])` +
  `|${alt(['দিছে', 'দিসে', 'দিচ্ছে', 'দিয়েছে', 'dise', 'diche', 'dicche', 'diyeche'])}`,
);
const GIFT = rx(['bonus', 'salami', 'বোনাস', 'সালামি']), GAVE = rx(['gave', 'paid', 'dilam', 'disi', 'dichi', 'diyechi', 'দিলাম', 'দিছি', 'দিসি', 'দিয়েছি']);
/** "the price of rice went up to 80 taka", "চালের দাম এখন ৮০ টাকা" */
const PRICE_NEWS = re(`${alt(['price', 'prices', 'দাম', 'dam', 'daam'])}.*${alt(['went', 'gone', 'is', 'now', 'এখন', 'বেড়ে', 'বেড়েছে', 'কমে', 'কমেছে', 'ekhon', 'bereche', 'komeche'])}`);
const BOUGHT = rx(['bought', 'kinlam', 'kinechi', 'kinchi', 'kinsi', 'কিনলাম', 'কিনেছি', 'কিনছি', 'কিনসি']);
const LOAN = rx(['paid back', 'loan', 'lent', 'borrowed', 'refund', 'refunded', 'dhar', 'ferot', 'ধার', 'ঋণ', 'লোন', 'কর্জ', 'ফেরত']);
const NOT_SPENT = re(
  `(?<![${L}])(?:did\\s+not|didn['\\s]?t|never|not)\\s+(?:spend|spent|pay|paid|buy|bought)(?![${L}])` +
  `|${alt(['kori nai', 'korinai', 'kori ni', 'korini', 'hoy nai', 'hoyni', 'hoy ni', 'kinini', 'kini nai', 'করি নাই', 'করিনাই', 'করি নি', 'করিনি', 'হয় নাই', 'হয়নি', 'হয় নি', 'কিনিনি', 'কিনি নাই'])}`,
);
const PLANNED = re(
  `(?<![${L}])(?:will|going\\s+to|gonna|want\\s+to|have\\s+to|need\\s+to|should|plan(?:ning)?\\s+to)\\s+(?:spend|pay|buy)(?![${L}])` +
  `|(?<![${L}])(?:খরচ\\s+(?:করব|করবো|হবে|করতে\\s+(?:হবে|চাই))|khoroch\\s+(?:korbo|hobe|korte\\s+(?:hobe|chai)))(?![${L}])|${alt(['kinbo', 'কিনব', 'কিনবো'])}`,
);
const ASKED = rx(['how much', 'koto', 'কত']), ASKED_TASKS = rx(['how many', 'koyta', 'কয়টা', 'কয়টি', 'কি কি', 'কী কী']);
const DROPPED = `(?:${['cancel that', 'cancel it', 'cancel this', 'never mind', 'nevermind', 'forget it', 'scratch that', 'bad dao', 'bad den', 'bad din', 'likho na', 'na thak', 'বাদ দাও', 'বাদ দেন', 'বাদ দিন', 'লিখো না', 'না থাক'].join('|')})\\s*,?$`;
const CANCELLED = re(`(?<![${L}])${DROPPED}`);
// "call the bank and cancel it" is a real task, so a reminder needs a pause or a "no" before it.
const CANCELLED_TASK = re(`(?:,\\s*|${alt(ASIDE_WORDS)}[\\s,]+)${DROPPED}`);

/** "task ask mom how many plates we need" names a task itself. */
const ADDS = re(`${alt(['add', 'create', 'make', 'new', 'jog', 'notun', 'যোগ', 'যুক্ত', 'নতুন'])}|^\\s*(?:task|to-?do)\\s+(?!how\\s+many|koyta|ki\\s+ki)`);

/** Why a sentence may not be the entry it looks like, or null when nothing speaks against it. */
export function kindDoubt(input: string, text: string, kind: CommandKind | null, amount: AmountOut): string | null {
  if (kind === 'task' && ASKED_TASKS.test(text) && !ADDS.test(text)) return 'This reads like a question. Add the task anyway?';
  if (kind === 'task' || kind === 'reminder') return CANCELLED_TASK.test(text) ? `This sounds cancelled. Add the ${kind} anyway?` : null;
  if (kind === null) return amount.currency && RECEIVED.test(text) ? 'This looks like money you received. Save it as an expense?' : null;
  if (CANCELLED.test(text)) return 'This sounds cancelled. Save the expense anyway?';
  // "not 500, it was 550" is a correction; the amount question covers it.
  if (NOT_SPENT.test(text) && !/^(?:More than one|Two amounts) /.test(amount.question ?? '')) return 'This says the money was not spent. Save it as an expense?';
  if (RECEIVED.test(text)) return 'This looks like money you received. Save it as an expense?';
  if (OWED.test(text)) return 'This looks like money owed. Save it as an expense?';
  if (PAID_BY_OTHERS.test(text) || (GIFT.test(text) && !GAVE.test(text))) return 'This looks like money someone else paid. Save it as an expense?';
  if (PRICE_NEWS.test(text) && !BOUGHT.test(text)) return 'This looks like a price, not money spent. Save it as an expense?';
  if (LOAN.test(text)) return 'This looks like a loan or money given back. Save it as an expense?';
  if (PLANNED.test(text)) return 'This looks like a plan, not money already spent. Save it as an expense?';
  if (ASKED.test(text) || /[?？]\s*$/.test(input)) return 'This reads like a question. Save it as an expense?';
  return null;
}
