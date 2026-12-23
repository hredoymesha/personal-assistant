import { checkDraft } from '../src/domain/parser/draft';
import { readParts } from '../src/domain/parser/heard';
import { fillCurrency, fillDay, type CommandDraft } from '../src/domain/parser/parse';
import { parseCommands } from '../src/domain/parser/split';

const TODAY = '2026-12-23'; // a Wednesday

const fill = (drafts: CommandDraft[], currency = 'BDT') => fillCurrency(drafts, currency).map((d) => fillDay(d, TODAY, '12:00'));
function read(s: string, currency?: string) {
  const r = parseCommands(s, TODAY);
  if (!r.ok) throw new Error(`unexpected rejection: ${r.error}`);
  return fill(r.drafts, currency);
}
const canSave = (drafts: CommandDraft[]) => drafts.every((d) => checkDraft(d, TODAY, [], '12:00').action !== null);
const brief = (s: string) => read(s).map((d) => [d.kind, d.title, d.amountText, d.currency, d.date, d.time, d.category].filter(Boolean).join(' | '));
const offered = (d: CommandDraft) => d.amountChoices.map((x) => `${x.currency} ${x.amountText}`);

describe('a price said without its currency', () => {
  it.each(['spent 500 on lunch', 'আজ লাঞ্চে ৫০০ খরচ', '৫০০ খরচ লাঞ্চে আজ', 'medicine took 310', 'note 200 for dinner'])('takes the default from Settings: %s', (s) => {
    expect(read(s)[0].currency).toBe('BDT');
    expect(read(s, 'EUR')[0].currency).toBe('EUR');
    expect(canSave(read(s))).toBe(true);
  });

  it('keeps the currency that was said', () => {
    expect(read('spent 5 dollars on tea', 'BDT')[0].currency).toBe('USD');
    expect(read('spent 300 on lunch and 5 dollars on tea', 'BDT').map((d) => d.currency)).toEqual(['USD', 'USD']);
    expect(read('spent 500 taka on lunch', 'USD')[0].currency).toBe('BDT');
  });

  it.each(['spent 500 rupees on lunch', 'spent 500 on lunch in euros', 'লাঞ্চে ৫০ রিয়াল খরচ', 'spent 50 bucks on lunch'])('asks when it does not know the one that was said: %s', (s) => {
    expect(read(s)[0].currency).toBeNull();
    expect(canSave(read(s))).toBe(false);
  });

  it('sees a currency of your own', () => {
    const r = parseCommands('spent 500 on lunch in kwd', TODAY, ['KWD']);
    expect(r.ok && fillCurrency(r.drafts, 'BDT', ['KWD'])[0].currency).toBeNull();
  });

  it('still asks about "$"', () => {
    expect(canSave(read('paid $50 for lunch'))).toBe(false);
    expect(offered(read('paid $50 for lunch')[0])).toEqual(['BDT 50', 'USD 50']);
  });

  it.each(['bought 5 pens', 'bought 20 eggs today', 'paid rent for 2026', 'paid bill no 4521'])('asks when the number may not be the price: %s', (s) => {
    const [d] = read(s, 'EUR');
    expect(d.currency).toBeNull();
    expect(d.questions.currency).toMatch(/the price/);
    expect(offered(d)[0]).toMatch(/^EUR/);
  });

  it.each(['lunch 200', 'রিকশা ভাড়া ৬০'])('still asks what it is without a spending word: %s', (s) => expect(read(s)[0].kind).toBeNull());
  it('still asks when no amount was said', () => expect(read('spent on lunch today')[0].questions.amount).toBeDefined());
});

describe('a corrected amount', () => {
  it.each([
    ['রিকশায় ৫০০ না না ৬০০ টাকা', '600', '500'],
    ['রিকশায় ৫০০ সরি ৬০০ টাকা', '600', '500'],
    ['spent 500 taka on food, sorry 600', '600', '500'],
    ['spent 500 taka, oh wait it was 450, on food today', '450', '500'],
    ['spent 500 actually 600 on food', '600', '500'],
  ])('takes the last one and keeps the first to tap: %s', (s, last, first) => {
    const [d] = read(s);
    expect([d.amountText, ...offered(d)]).toEqual([last, `BDT ${last}`, `BDT ${first}`]);
    expect(canSave([d])).toBe(true);
  });

  it.each([
    'paid 500 for room no 600', 'bill 500 taka no 5 taka', 'spent 200 to 300 taka on food today',
    'আজ বাজারে ৫০০ টাকা রিকশায় ৬০ না না ৭০ টাকা', 'paid 500 for bus, no lunch 300 taka', 'রিকশায় দুইশ মানে চল্লিশ টাকা', 'spent two thousand i mean five hundred taka on food',
  ])('asks when it is not clearly a correction: %s', (s) => expect(canSave(read(s))).toBe(false));
});

describe('"কাল" and "পরশু"', () => {
  it.each([
    ['কাল বাজারে ৫০০ টাকা খরচ', '2026-12-22'], ['kal lunch 200 taka', '2026-12-22'], ['পরশু বাজার ৫০০ টাকা', '2026-12-21'],
    ['পরশু ওষুধ খেতে মনে করিয়ে দিও', '2026-12-25'], ['কাল ওষুধ খেতে মনে করিয়ে দিও', '2026-12-24'], ['পরশু বাজার করার কাজ যোগ করো', '2026-12-25'],
  ])('%s: %s, and the card says so', (s, date) => {
    expect(read(s)[0].date).toBe(date);
    expect(read(s)[0].assumptions.join(' ')).toMatch(/কাল|পরশু/);
  });

  it.each(['কাল ৫০০ টাকার বাজার করব', 'কাল বিদ্যুৎ বিল ৫০০ টাকা দিতে হবে', 'পরশু ৫০০ টাকা খরচ হবে', 'কাল বাস ২০ টাকা, নাস্তা ১৫০ টাকা দেব', 'পরশু বাস ২০ টাকা, নাস্তা ১৫০ টাকা দেব'])(
    'asks for the day of a plan: %s', (s) => {
      expect(read(s).every((d) => d.date === null)).toBe(true);
      expect(canSave(read(s))).toBe(false);
    });

  it('gives each entry its own side of today', () => {
    expect(read('কাল ৫০০ টাকার বাজার করলাম আর কাল রহিমকে ফোন করব মনে করিয়ে দিও').map((d) => d.date)).toEqual(['2026-12-22', '2026-12-24']);
  });
});

describe('সোয়া, সাড়ে and পৌনে with a part of the day', () => {
  it.each([
    ['কাল সকাল সাড়ে দশটায় মিটিং মনে করিয়ে দিও', '10:30'], ['কাল দুপুর পৌনে একটায় মিটিং মনে করিয়ে দিও', '12:45'],
    ['কাল বিকাল সোয়া চারটায় মিটিং মনে করিয়ে দিও', '16:15'], ['কাল দুপুর সাড়ে বারোটায় মিটিং মনে করিয়ে দিও', '12:30'],
  ])('%s: %s', (s, time) => expect(brief(s)).toEqual([`reminder | মিটিং | 2026-12-24 | ${time}`]));

  it.each(['সাড়ে আটটায় ওষুধ মনে করিয়ে দিও', 'আগামীকাল রাত সাড়ে বারোটায় ওষুধ মনে করিয়ে দিও', 'আজ রাত সাড়ে তিনটা আপেল কিনতে মনে করিয়ে দিও', 'কাল সকাল সাড়ে আটটা বা নয়টায় মিটিং মনে করিয়ে দিও', 'কাল রাত সাড়ে আটটায় না সাড়ে নয়টায় মিটিং মনে করিয়ে দিও'])('asks: %s', (s) => {
    expect(read(s)[0].time).toBeNull();
    expect(read(s)[0].questions.time).toBeDefined();
  });

  it('does not lose the price next to it', () => {
    expect(canSave(read('একটা টাস্ক দাও মিস্ত্রিকে ফোন দেওয়া কাল সকাল সাড়ে দশটায় এবং রিকশায় ৬৮০ টাকা গেল'))).toBe(false);
  });
});

describe('more words that say money was spent', () => {
  it.each([
    ['medicine took 310', 'expense | Medicine | 310 | BDT | 2026-12-23 | Health'],
    ['lunch cost me 920', 'expense | Lunch | 920 | BDT | 2026-12-23 | Food'],
    ['ওষুধে ৩৫০ গেছে', 'expense | ওষুধে | 350 | BDT | 2026-12-23 | Health'],
    ['আজ চায়ে ৬০ টাকা লাগলো', 'expense | চায়ে | 60 | BDT | 2026-12-23 | Food'],
  ])('%s', (s, entry) => expect(brief(s)).toEqual([entry]));

  it.each(['রহিমকে ৫০০ দিলাম', 'log 500 words for the book', 'note 20 guests for dinner'])('asks without a clear price or category: %s', (s) => expect(read(s)[0].kind).toBeNull());
});

describe('money spent next to a reminder or a task', () => {
  it.each([
    ['remind me to call mom tomorrow at 10:30 am and rent took 20 taka kal', ['reminder | Call mom | 2026-12-24 | 10:30', 'expense | Rent | 20 | BDT | 2026-12-22 | Bills']],
    ['টাস্ক যোগ করো মাকে ফোন করা কাল তারপর রিকশায় ৬৫০ গেছে', ['task | মাকে ফোন করা | 2026-12-24', 'expense | রিকশায় | 650 | BDT | 2026-12-23 | Transport']],
    ['পরশু চায়ে ৩৫ লাগলো এবং কাল দুপুর সাড়ে বারোটায় মাকে ফোন করতে মনে করিয়ে দিও', ['expense | চায়ে | 35 | BDT | 2026-12-21 | Food', 'reminder | মাকে ফোন করতে | 2026-12-24 | 12:30']],
    ['to do book the tickets then the electricity bill came to 620', ['task | Book the tickets', 'expense | Electricity bill | 620 | BDT | 2026-12-23 | Bills']],
  ])('is an expense of its own: %s', (s, entries) => expect(brief(s)).toEqual(entries));

  it.each(['remind me to call mom tomorrow and the meeting took 2 hours', 'remind me to pay rent tomorrow, 5000 taka'])('is not made up: %s', (s) => {
    expect(read(s).some((d) => d.kind === 'expense')).toBe(false);
  });
});

describe('"to do" in front of a task', () => {
  it.each([
    ['to do water the plants tomorrow', 'task | Water the plants | 2026-12-24'],
    ['টু ডু দুধ কেনা', 'task | দুধ কেনা'],
    ['টু ডু লিস্টে রাখো বিদ্যুৎ বিল দেওয়া কাল', 'task | বিদ্যুৎ বিল দেওয়া | 2026-12-24'],
  ])('%s', (s, entry) => expect(brief(s)).toEqual([entry]));

  it.each(['to do with the car 500', 'I have to do shopping 500 taka', 'to do book the tickets, 620'])('not always: %s', (s) => expect(canSave(read(s))).toBe(false));
});

describe('categories', () => {
  it.each([
    ['ফল ২০০ টাকা', 'Food'], ['চা ২০ টাকা', 'Food'], ['চাল ৫ কেজি ৪০০ টাকা', 'Food'], ['স্কুলের বেতন ৪৫০ টাকা', 'Education'],
    ['stationery 50 taka', null], ['চার জন ৪০০ টাকা', null], ['এর ফলে ৫০০ টাকা খরচ হলো', null], ['ঘরের চাল ৫০০ টাকা', null], ['চাচাকে ৫০০ টাকা দিলাম', null],
  ])('%s: %s', (s, category) => expect(read(s)[0].category).toBe(category));

  it('a salary is still not an expense', () => expect(read('বেতন ৫০০০ টাকা')[0].kind).toBeNull());
});

describe('an amount the phone was not sure about', () => {
  const heard = (parts: string[][], currency?: string) => {
    const { result } = readParts(parts, TODAY);
    if (!result.ok) throw new Error(result.error);
    return fill(result.drafts, currency);
  };

  it.each([
    ['two guesses', [['spent 500 on lunch today', 'spent 900 on lunch today']], ['BDT 500', 'BDT 900']],
    ['17 or 70', [['spent 17 on snacks today']], ['BDT 17', 'BDT 70']],
    ['a pause in the amount', [['spent 200'], ['on lunch today']], ['BDT 200']],
  ])('asks also when no currency was said: %s', (_, parts, choices) => {
    const drafts = heard(parts);
    expect(offered(drafts[0])).toEqual(choices);
    expect(canSave(drafts)).toBe(false);
  });

  it('offers it in the default currency', () => expect(offered(heard([['spent 500 on lunch today', 'spent 900 on lunch today']], 'EUR')[0])).toEqual(['EUR 500', 'EUR 900']));
  it('takes a correction after a pause', () => expect(heard([['রিকশায় ৫০০ টাকা'], ['না না ৬০০ টাকা']])[0].amountText).toBe('600'));
});
