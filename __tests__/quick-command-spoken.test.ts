import { checkDraft } from '../src/domain/parser/draft';
import { parseCommand } from '../src/domain/parser/parse';

const TODAY = '2026-12-16'; // a Wednesday

function parse(s: string) {
  const r = parseCommand(s, TODAY);
  if (!r.ok) throw new Error(`unexpected rejection: ${r.error}`);
  return r.draft;
}
const offered = (s: string) => parse(s).amountChoices.map((c) => `${c.currency} ${c.amountText}`);

describe('part of the day next to a clock time', () => {
  it.each([
    ['remind me to call at 8:00 p.m. today', '20:00'],
    ['remind me to call at 8 P.M. tomorrow', '20:00'],
    ['remind me to call tomorrow at 8:30 a.m.', '08:30'],
    ['remind me to call tonight at 8:00', '20:00'],
    ['remind me to call at 6 tonight', '18:00'],
    ['remind me to call tomorrow at 7:30 in the evening', '19:30'],
    ['remind me to call at 8:00 tomorrow evening', '20:00'],
    ['remind me to call tomorrow at 2 in the afternoon', '14:00'],
    ['remind me to call tomorrow at 12 noon', '12:00'],
    ["remind me to call at 8 o'clock tonight", '20:00'],
    ['আজ রাত ৮:০০ টায় ওষুধ খাওয়ার কথা মনে করিয়ে দিও', '20:00'],
    ['আজ রাতে ৮টায় ওষুধ খাওয়ার কথা মনে করিয়ে দিও', '20:00'],
    ['আগামীকাল দুপুর ১:৩০ মিটিং মনে করিয়ে দিও', '13:30'],
    ['আগামীকাল সকাল ৮:০০ টায় মিটিং মনে করিয়ে দিও', '08:00'],
    ['agamikal raat 9:30 meeting mone koriye dio', '21:30'],
    ['remind me to call tomorrow at 20:00', '20:00'],
  ])('%s -> %s', (s, time) => expect(parse(s)).toMatchObject({ kind: 'reminder', time }));

  it('takes the words out of the title', () => {
    expect(parse('আজ রাত ৮:০০ টায় ওষুধ খাওয়ার কথা মনে করিয়ে দিও').title).toBe('ওষুধ খাওয়ার');
    expect(parse('remind me to call Rina at 8:00 p.m. today').title).toBe('Call Rina');
  });

  it.each(['remind me tomorrow at 8:00 to buy night cream', "remind me to call tomorrow at 8 o'clock", 'remind me to call at 13:00 tonight'])('asks when it is not clear: %s', (s) => {
    expect(parse(s).time).toBeNull();
    expect(parse(s).questions.time).toBeDefined();
  });

  it.each(['remind me tonight at 2:00 to call', 'আগামীকাল রাত ১২টায় ফোন করার কথা মনে করিয়ে দিও'])('asks for the date after midnight: %s', (s) => {
    expect(parse(s).date).toBeNull();
    expect(parse(s).questions.date).toMatch(/next day/);
  });

  it.each([
    ['remind me to call tomorrow at eight pm', '20:00'], ['remind me to call tomorrow at seven thirty p.m.', '19:30'],
    ['remind me to call at eight tonight', '20:00'], ["remind me to call at eight o'clock tonight", '20:00'],
    ['remind me to call tomorrow at eight oh five pm', '20:05'], ['remind me to call tomorrow at eight ten am', '08:10'], ['remind me to call tomorrow at eleven fifty-five pm', '23:55'],
    ['remind me to call tomorrow at noon', '12:00'],
    ['agamikal sokal dosh tay call mone koriye dio', '10:00'], ['agamikal raat at tay call mone koriye dio', '20:00'],
  ])('reads the hour in words: %s', (s, time) => expect(parse(s)).toMatchObject({ title: 'Call', time }));

  it.each([
    ['আগামীকাল রাত আটটায় ফোন করার কথা মনে করিয়ে দিও', '20:00'], ['আগামীকাল রাতে আট টায় ফোন করার কথা মনে করিয়ে দিও', '20:00'],
    ['আগামীকাল রাত আটটার সময় ফোন করার কথা মনে করিয়ে দিও', '20:00'], ['আগামীকাল দুপুর একটায় ফোন করার কথা মনে করিয়ে দিও', '13:00'],
    ['আগামীকাল ভোর পাঁচটায় ফোন করার কথা মনে করিয়ে দিও', '05:00'], ['আগামীকাল রাত সাড়ে আটটায় ফোন করার কথা মনে করিয়ে দিও', '20:30'],
  ])('reads the Bangla hour in words: %s', (s, time) => expect(parse(s)).toMatchObject({ title: 'ফোন করার', time }));

  it.each([
    ['remind me to call tomorrow at 9:30', ['09:30', '21:30']], ['remind me to call tomorrow at 12:15', ['00:15', '12:15']], ['remind me to call tomorrow at 9', ['09:00', '21:00']],
    ['আগামীকাল ৯:৩০ মিটিং মনে করিয়ে দিও', ['09:30', '21:30']], ['আগামীকাল আটটায় মিটিং মনে করিয়ে দিও', ['08:00', '20:00']],
    ['আগামীকাল রাত আটটা মিটিং মনে করিয়ে দিও', ['20:00']],
  ])('offers the time instead of guessing: %s', (s, timeChoices) => expect(parse(s)).toMatchObject({ time: null, timeChoices }));

  it.each([
    ['আগামীকাল রাত সাড়ে আটটায় মিটিং মনে করিয়ে দিও', '20:30'], ['আগামীকাল বিকাল পৌনে ৫টায় মিটিং মনে করিয়ে দিও', '16:45'],
  ])('reads half and quarter hours: %s', (s, time) => expect(parse(s)).toMatchObject({ title: 'মিটিং', time }));

  it('does not ask about a 24-hour time', () => {
    expect(parse('remind me to call tomorrow at 09:30')).toMatchObject({ time: '09:30', timeChoices: [] });
    expect(parse('remind me to call tomorrow at 21:30')).toMatchObject({ time: '21:30', timeChoices: [] });
    expect(parse('tomorrow morning remind me to call at 9:30').time).toBe('09:30');
  });

  it.each([
    'remind me to call tomorrow at eight seventeen pm', 'আগামীকাল রাত আটটা ফোন করার কথা মনে করিয়ে দিও', 'আগামীকাল বিকাল চারটে ফোন করার কথা মনে করিয়ে দিও',
  ])('asks for digits instead of dropping the time: %s', (s) => {
    expect(parse(s).time).toBeNull();
    expect(parse(s).questions.time).toMatch(/digits/);
  });

  it('does not set a time from other number words', () => {
    expect(parse('আগামীকাল রাতে দুইটা বই কেনার কথা মনে করিয়ে দিও').questions.time).toBeUndefined();
    expect(parse('remind me to meet at five star hotel tomorrow at 8 pm')).toMatchObject({ title: 'Meet at five star hotel', time: '20:00' });
    expect(parse('remind me to call tomorrow at eight').questions.time).toMatch(/ambiguous/);
  });

  it('keeps "20 at night" as money in an expense', () => {
    expect(parse('spent 20 taka at night on tea today').amountText).toBe('20');
    expect(parse('spent 20 at night on tea today').amountText).toBe('20');
  });
});

describe('category words inside longer words', () => {
  it.each([
    ['বাসা ভাড়া', 'Bills'], ['বাসার ভাড়া', 'Bills'], ['বাড়ি ভাড়া', 'Bills'], ['basa vara', 'Bills'],
    ['বাস ভাড়া', 'Transport'], ['বাসে', 'Transport'], ['রিকশাভাড়া', 'Transport'], ['ওষুধপত্র', 'Health'], ['বইয়ের', 'Education'],
    ['বাসার জিনিস', null], ['জামাই', null], ['বিলাস', null],
  ])('%s -> %s', (word, category) => expect(parse(`আজ ${word} ৫০০ টাকা খরচ`).category).toBe(category));
});

describe('a "$" that may have been taka', () => {
  it('waits until one is picked', () => {
    const d = parse('spent $500 on lunch today');
    expect(offered('spent $500 on lunch today')).toEqual(['BDT 500', 'USD 500']);
    expect(checkDraft(d, TODAY).action).toBeNull();
    const picked = { ...d, currency: 'BDT', questions: { ...d.questions, currency: undefined } };
    expect(checkDraft(picked, TODAY).action).toMatchObject({ value: { amountMinor: 50000, currency: 'BDT' } });
  });
  it('offers both for every "$" amount', () => {
    expect(offered('spent $500 no sorry 600 taka on lunch today')).toEqual(['BDT 600', 'BDT 500', 'USD 500']);
  });
  it.each(['spent 50 dollars on lunch today', 'spent 50 usd on lunch today', 'spent $50 usd on lunch today'])('does not ask when dollars are named: %s', (s) => {
    expect(checkDraft(parse(s), TODAY).action).toMatchObject({ value: { currency: 'USD' } });
  });
  it('drops what is left of a misheard "taka"', () => {
    expect(parse('spent $500 to go on lunch today').title).toBe('Lunch');
    expect(parse('bought 5 tacos 300 taka today').title).toBe('5 tacos');
  });
  it('offers taka when no currency was written', () => {
    expect(offered('spent 300 on lunch today')).toEqual(['BDT 300']);
    expect(checkDraft(parse('spent 300 on lunch today'), TODAY).action).toBeNull();
  });
  it('reads the amount in front of a comma', () => {
    expect(parse('paid ৳500, lunch today')).toMatchObject({ amountText: '500', currency: 'BDT' });
  });
});

describe('amounts in words', () => {
  it.each([
    ['পাঁচশ', '500'], ['বারোশো', '1200'], ['বার হাজার', '12000'], ['দেড়শো', '150'], ['আড়াই হাজার', '2500'], ['সাড়ে তিনশো', '350'],
    ['সাড়ে তিন হাজার', '3500'], ['দুই হাজার পাঁচশ', '2500'], ['একশো বিশ', '120'], ['ষাট', '60'], ['পঁচিশ', '25'], ['ঊনপঞ্চাশ', '49'], ['উনপঞ্চাশ', '49'],
    ['এক লাখ বিশ হাজার পাঁচশ', '120500'], ['২ হাজার পাঁচশ', '2500'],
  ])('%s -> %s', (words, amount) => expect(parse(`আজ খাবারে ${words} টাকা খরচ`)).toMatchObject({ amountText: amount, currency: 'BDT', title: 'খাবারে' }));

  it.each([
    ['fifty', '50'], ['fifty-five', '55'], ['one hundred and twenty', '120'], ['two thousand five hundred', '2500'], ['twelve hundred', '1200'],
    ['a hundred', '100'], ['one hundred twenty thousand', '120000'], ['two lakh', '200000'], ['arai hajar', '2500'], ['pachsho', '500'], ['dui hajar', '2000'],
  ])('%s -> %s', (words, amount) => expect(parse(`spent ${words} taka on lunch today`)).toMatchObject({ amountText: amount, currency: 'BDT', title: 'Lunch' }));

  it.each([
    ['bought lunch at ৳500 today', '500'], ['bought two ৳50 pens today', '50'], ['bought ten ৳5 pens today', '5'], ['spent fifty ৳ on tea today', '50'],
  ])('reads the sign with its own number: %s', (s, amount) => expect(parse(s)).toMatchObject({ amountText: amount, currency: 'BDT' }));

  it('asks when the sign stands between two numbers', () => {
    expect(offered('bought 10 ৳5 pens today')).toEqual(['BDT 10', 'BDT 5']);
    expect(parse('bought ten ৳ 5 pens today').amountText).toBe('');
  });

  it.each([['bought shirt at fifty taka today', '50'], ['bought shirt at two hundred taka today', '200'], ['bought shirt at a hundred taka today', '100']])(
    'does not take "at" for আট: %s', (s, amount) => expect(parse(s)).toMatchObject({ amountText: amount, title: 'Shirt' }),
  );

  it('joins taka and poisha', () => {
    expect(parse('spent five taka 50 poisha today').amountText).toBe('5.50');
    expect(parse('spent 5 taka and 50 poisha on tea today')).toMatchObject({ amountText: '5.50', title: 'Tea' });
    expect(parse('spent 2 hundred taka 50 poisha today').amountText).toBe('200.50');
  });

  it.each([
    ['spent two or three hundred taka today', ['BDT 200', 'BDT 300']],
    ['আজ তিন চারশো টাকা খরচ', ['BDT 300', 'BDT 400']],
    ['আজ সাড়ে ৩০০ টাকা খরচ', ['BDT 350', 'BDT 300']],
    ['আজ দুই হাজার ৫০০ টাকা খরচ', ['BDT 2500']],
    ['bought two shirts five hundred taka each today', ['BDT 1000', 'BDT 500']],
    ['aj shat taka khoroch', ['BDT 60', 'BDT 7']],
    ['আজ ৭ টাকা খরচ', ['BDT 7', 'BDT 60']],
  ])('lets the user pick: %s', (s, choices) => {
    expect(offered(s)).toEqual(choices);
    expect(checkDraft(parse(s), TODAY).action).toBeNull();
  });

  it.each(['spent one fifty taka today', 'spent two and a half thousand taka today', 'spent half a hundred taka today', 'আমার পাশ-সাতশো টাকা খরচ', 'আজ তেরোশো ফইঞ্চাশ টেখার খরচ'])('does not guess: %s', (s) => {
    expect(parse(s)).toMatchObject({ amountText: '', amountChoices: [] });
  });

  it.each([
    'spent one point five thousand taka today', 'spent five point 5 taka today', 'আজ পাঁচ দশমিক পাঁচ টাকা খরচ', 'spent minus fifty taka today',
    'spent minus 50 taka today', 'আজ মাইনাস পঞ্চাশ টাকা খরচ',
  ])('never saves half of it: %s', (s) => expect(parse(s).amountText).toBe(''));

  it('reads a decimal point said between digits', () => {
    expect(parse('spent 1 point 5 thousand taka today').amountText).toBe('1500');
    expect(parse('আজ ৫ দশমিক ৫ টাকা খরচ').amountText).toBe('5.5');
  });

  it('leaves ordinary words alone', () => {
    expect(parse('spent 300 taka at Seven Eleven today')).toMatchObject({ amountText: '300', title: 'Seven Eleven' });
    expect(parse('spent at tk 500 lunch today').amountText).toBe('500');
    expect(parse('আমার বিশ বছরের ছেলে ২০০ টাকা খরচ')).toMatchObject({ amountText: '200', title: 'আমার বিশ বছরের ছেলে' });
    expect(parse('Add a task to buy two hundred bricks').title).toBe('Buy two hundred bricks');
  });

  it('takes the amount after "no" and keeps the first one to tap', () => {
    expect(parse('spent fifty, no sixty taka on tea today')).toMatchObject({ amountText: '60', amountChoices: [{ amountText: '60', currency: 'BDT' }, { amountText: '50', currency: 'BDT' }] });
  });

  it('reads a price as an expense, but asks about a bill still to pay', () => {
    expect(parse('বিদ্যুৎ বিল বারোশো টাকা দিলাম')).toMatchObject({ kind: 'expense', amountText: '1200', currency: 'BDT' });
    expect(parse('বিদ্যুৎ বিল বারোশো টাকা দিতে হবে')).toMatchObject({ kind: null, amountText: '1200', currency: 'BDT' });
    expect(parseCommand('I have one brother', TODAY).ok).toBe(false);
  });

  it('does not take a price that is received or for a later day as spent', () => {
    expect(parse('salary 30000 taka pelam').kind).toBeNull();
    expect(parse('tomorrow rent 5000 taka')).toMatchObject({ kind: null, date: '2026-12-17' });
  });

  it.each([
    ['two hundred fifty taka rickshaw', '250'],
    ['দুইশো পঞ্চাশ টাকা ওষুধ', '250'],
    ['two thousand three hundred fifty taka rent', '2350'],
    ['আজ তিন চারশো টাকা খরচ', ''],
    ['mobile recharge hundred taka', '100'],
    ['হাজার টাকা শপিং', '1000'],
  ])('reads a spoken number as one: %s', (s, amount) => expect(parse(s).amountText).toBe(amount));

  it.each([
    ['ডিম কিনলাম একশো বিশ টাকা', 'Food'], ['চা বিস্কুট ৪০ টাকা', 'Food'], ['ফটোকপি ত্রিশ টাকা', 'Education'], ['উবার দুইশো বিশ টাকা', 'Transport'],
    ['Eid dress three thousand taka', 'Shopping'], ['মোবাইলে একশো টাকা রিচার্জ', 'Bills'], ['আজকে দুপুরে খাইলাম পাঁচশো টাকা', 'Food'], ['ঘরের চাল মেরামত ৫০০০ টাকা', null],
  ])('finds the category of everyday things: %s', (s, category) => expect(parse(s).category).toBe(category));

  it('knows spoken reminder and shopping words', () => {
    expect(parse('কাল বিকাল পাঁচটায় আম্মুকে ফোন দিতে মনে করায় দিও')).toMatchObject({ kind: 'reminder', time: '17:00', date: '2026-12-17' });
    expect(parse('আজকে বাজারে কিনলাম ৩৫০ টাকার মাছ')).toMatchObject({ kind: 'expense', amountText: '350' });
  });
});
