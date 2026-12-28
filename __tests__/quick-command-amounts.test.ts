import { checkDraft } from '../src/domain/parser/draft';
import { parseCommand } from '../src/domain/parser/parse';

const TODAY = '2026-12-16'; // a Wednesday

function parse(s: string, custom: string[] = []) {
  const r = parseCommand(s, TODAY, custom);
  if (!r.ok) throw new Error(`unexpected rejection: ${r.error}`);
  return r.draft;
}
const offered = (s: string) => parse(s).amountChoices.map((c) => c.amountText);

describe('amounts with hundred, thousand and lakh', () => {
  it.each([
    ['আজ ওষুধ ২ হাজার ৫০০ টাকা খরচ', '2500'],
    ['আজ বাজারে ২ হাজার টাকা খরচ', '2000'],
    ['আজ ৫শ টাকা খরচ', '500'],
    ['আজ সাড়ে ৩ হাজার টাকা খরচ', '3500'],
    ['আজ পৌনে ২ লাখ টাকা খরচ', '175000'],
    ['আজ ১ লাখ ২০ হাজার ৫০০ টাকা খরচ', '120500'],
    ['আজ ১,২০,০০০ টাকা খরচ', '120000'],
    ['aj 2 hajar 500 taka khoroch', '2500'],
    ['aj 5 sho taka khoroch', '500'],
    ['spent 2 thousand taka on food today', '2000'],
    ['paid 1.2 lakh taka for rent today', '120000'],
    ['spent 2.5k taka today', '2500'],
    ['spent 5 taka 50 poisha on tea today', '5.50'],
  ])('%s -> %s', (s, amount) => expect(parse(s)).toMatchObject({ kind: 'expense', amountText: amount, currency: 'BDT' }));

  it('keeps the words out of the description', () => {
    expect(parse('আজ ওষুধ ২ হাজার ৫০০ টাকা খরচ').title).toBe('ওষুধ');
  });

  it.each(['spent two thousand 500 taka today', 'আজ দুইশ ৫০ টাকা খরচ', 'আজ সাড়ে ৩ টাকা খরচ', 'spent 5 hundred 2 thousand taka today'])('asks when part of it is in words: %s', (s) => {
    const d = parse(s);
    expect(d.amountText).toBe('');
    expect(d.questions.amount).toMatch(/in words/);
  });

  it.each(['spent 2 hajr taka today', 'আজ ২ হাজর টাকা খরচ', 'spent half of 500 taka today', 'spent 10% of 500 taka today'])('does not offer the bare number: %s', (s) => {
    expect(parse(s)).toMatchObject({ amountText: '', currency: 'BDT', amountChoices: [] });
    expect(parse(s).questions.amount).toBeDefined();
  });

  it('reads a large amount next to a month name', () => {
    expect(parse('paid rent 12000 december').amountText).toBe('12000');
    expect(parse('spent 500 taka 10 december').amountText).toBe('500');
  });

  it('leaves the words alone in a task or reminder', () => {
    expect(parse('Add a task to buy 2 thousand bricks').title).toBe('Buy 2 thousand bricks');
    expect(parse('Remind me to pay 2 hajar taka tomorrow').title).toBe('Pay 2 hajar taka');
  });
});

describe('more than one possible amount', () => {
  it('takes the corrected one and still offers the first', () => {
    expect(parse('spent 500 tk on food today, sorry 600').amountText).toBe('600');
    expect(offered('spent 500 tk on food today, sorry 600')).toEqual(['600', '500']);
  });

  it.each([
    ['আজ বাজারে ৫০০ টাকা খরচ, না ৬০০', ['600', '500']],
    ['spent 200 to 300 taka on food today', ['200', '300']],
    ['aj 2-3 hajar taka khoroch', ['2000', '3000']],
    ['aj bus 20 ar lunch 150 taka khoroch', ['20', '150']],
    ['mach 600, sobji 200, dim 150 taka khoroch aj', ['600', '200', '150']],
    ['paid 500 rent, 20 taka bus today', ['500', '20']],
    ['spent 1 200 taka today', ['1200', '1', '200']],
    ['bought 2 shirts 800 taka each today', ['1600', '800']],
    ['আজ ২টা শার্ট ৮০০ টাকা করে কিনলাম, খরচ', ['1600', '800']],
    ['আজ সারে ৩ হাজার টাকা খরচ', ['3000', '3500']],
  ])('%s offers %j', (s, choices) => {
    const d = parse(s);
    expect(offered(s)).toEqual(choices);
    expect(d.amountText).toBe('');
    expect(checkDraft(d, TODAY).action).toBeNull();
  });

  it('keeps the currency, so one choice completes the draft', () => {
    const d = parse('spent 500 tk on food today, sorry 600');
    const done = { ...d, ...d.amountChoices[0], questions: { ...d.questions, amount: undefined } };
    expect(checkDraft(done, TODAY).action).toMatchObject({ type: 'addExpense', value: { amountMinor: 60000, currency: 'BDT', note: 'Food' } });
  });

  it('does not share a currency between different ones', () => {
    const d = parse('spent 5 kwd and 250 taka on lunch today', ['KWD']);
    expect(d.currency).toBeNull();
    expect(d.amountChoices).toEqual(expect.arrayContaining([{ amountText: '5', currency: 'KWD' }, { amountText: '250', currency: 'BDT' }]));
  });

  it.each([
    'bought 2 shirts 800 taka today', 'Bought 2 kg rice for 800 taka today', 'bought 20 eggs 800 taka today', 'আজ ৫টা ডিম ৮০০ টাকা খরচ',
    'spent 800 taka for 3 people today', 'spent 800 taka at room 12 today', 'called 01712345678 and spent 800 taka today',
  ])('a quantity is not a second amount: %s', (s) => expect(parse(s)).toMatchObject({ amountText: '800', currency: 'BDT', amountChoices: [] }));
});

describe('sentences that are not an expense', () => {
  it.each([
    ['Rahim paid me 500 taka today', /received/],
    ['রহিম আমাকে ৫০০ টাকা দিল', /received/],
    ['আজ ৫০০ টাকা ধার দিলাম, খরচ', /loan/],
    ['aj 500 taka khoroch kori nai', /not spent/],
    ['did not spend 500 taka today', /not spent/],
    ['I will spend 500 taka tomorrow', /plan/],
    ['আগামীকাল ৫০০ টাকা খরচ হবে', /plan/],
    ['spent 500 tk on food today, cancel that', /cancelled/],
    ['আজ ৫০০ টাকা খরচ, বাদ দাও', /cancelled/],
    ['why did I spend 500 taka today?', /question/],
  ])('%s', (s, why) => {
    const d = parse(s);
    expect([d.kind, d.candidates]).toEqual([null, ['expense']]);
    expect(d.questions.kind).toMatch(why);
    expect(checkDraft(d, TODAY).action).toBeNull();
  });

  it('can still be added as an expense', () => {
    const d = parse('spent 500 tk on food today, cancel that');
    expect(checkDraft({ ...d, kind: 'expense' }, TODAY).action).not.toBeNull();
  });

  it('checks a reminder that was called off, but not one about cancelling', () => {
    expect(parse('remind me to call Rina tomorrow, actually forget it')).toMatchObject({ kind: null, candidates: ['reminder'] });
    expect(parse('Remind me tomorrow to call the bank and cancel it').kind).toBe('reminder');
  });

  it.each(['আজ আমাকে ৫০০ টাকা খরচ করতে হলো', 'do not forget, spent 50 taka on tea today', 'I want to add an expense of 250 taka for lunch today'])('still an expense: %s', (s) => {
    expect(parse(s).kind).toBe('expense');
  });
});

describe('dates and times that were read wrongly', () => {
  it('a weekday in an expense is the last one', () => {
    const d = parse('spent 300 taka on Monday');
    expect(d.date).toBe('2026-12-14');
    expect(d.assumptions[0]).toContain('2026-12-14');
    expect(parse('spent 300 taka on wednesday').questions.date).toMatch(/today or a week ago/);
    expect(parse('remind me to call mom on monday').date).toBe('2026-12-21');
  });

  it.each(['remind me to call tomorrow at half past 8 pm', 'remind me to leave tomorrow at quarter to 9 am', 'kal sondha 7 ta 15 te dawat mone koriye dio'])('asks for the time: %s', (s) => {
    const d = parse(s);
    expect(d.time).toBeNull();
    expect(d.questions.time).toMatch(/in digits/);
  });

  it('half past in Bangla with a part of the day is a time', () => {
    expect(parse('কাল সকাল সাড়ে ৮টায় অফিস মনে করিয়ে দিও')).toMatchObject({ title: 'অফিস', time: '08:30' });
  });

  it('midnight tonight needs a date', () => {
    expect(parse('আজ রাত ১২টায় ওষুধ খাওয়ার কথা মনে করিয়ে দিও')).toMatchObject({ date: null, time: '00:00' });
    expect(parse('remind me to call mom tomorrow at 12 am').date).toBe('2026-12-17');
  });

  it.each([
    'আজ রাতে ১২০ জনের খাবার রান্না করতে মনে করিয়ে দিও', 'আজ রাতে ১২০ টাকা রিকশা ভাড়া দিতে মনে করিয়ে দিও', 'আজ রাতে ১২,০০০ টাকা জমা দিতে মনে করিয়ে দিও',
    'আজ রাতে ১২ জনের খাবার বানাতে মনে করিয়ে দিও', 'আজ রাতে ১২ কেজি চাল কিনতে মনে করিয়ে দিও', 'আজ রাতে ১২টি ডিম কিনতে মনে করিয়ে দিও', 'আজ রাতে ১২ হাজার টাকা দিতে মনে করিয়ে দিও',
    'আজ রাতে ১২.৫০ টাকা দিতে মনে করিয়ে দিও', 'আজ রাতে বারো জনের খাবার বানাতে মনে করিয়ে দিও', 'আজ রাতে বারোমাসি আম কিনতে মনে করিয়ে দিও', 'aj raat 1200 taka dite mone koriye dio', 'aj raate 12 jon er khabar banate mone koriye dio',
  ])('a number that is no hour keeps today: %s', (s) => {
    expect(parse(s)).toMatchObject({ date: TODAY, time: null, questions: {} });
  });

  it.each([
    'আজ রাত ১২ টায় ওষুধ খেতে মনে করিয়ে দিও', 'আজ রাত ১২:৩০ এ ওষুধ খেতে মনে করিয়ে দিও', 'আজ রাত ১২টা ৩০ মিনিটে ওষুধ খেতে মনে করিয়ে দিও', 'আজ রাত ১২ মাকে ফোন করতে মনে করিয়ে দিও',
    'আজ রাত ১২টার দিকে জনিকে ফোন করতে মনে করিয়ে দিও', 'আজ রাত ১২ জনিকে ফোন করতে মনে করিয়ে দিও', 'আজ রাত বারোটায় ওষুধ খেতে মনে করিয়ে দিও', 'আজ রাত বারোটা বাজে ফোন করতে মনে করিয়ে দিও', 'আজ রাত বারোটায় টাকা দিতে মনে করিয়ে দিও', 'আজ রাত ১২টায় ১২ জনকে ফোন করতে মনে করিয়ে দিও',
    'aj raat 12 tay ma ke phone korte mone koriye dio', 'aj raat baro tay phone korte mone koriye dio',
  ])('twelve at night still asks for the date: %s', (s) => {
    const d = parse(s);
    expect(d.date).toBeNull();
    expect(d.questions.date).toMatch(/^Midnight belongs to the next day/);
  });

  it('an unclear time does not block an expense, which has no time', () => {
    expect(checkDraft(parse('spent 60 taka on lunch today at 5'), TODAY).action).not.toBeNull();
  });
});
