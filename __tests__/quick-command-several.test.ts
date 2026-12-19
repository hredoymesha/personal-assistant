import { checkDraft } from '../src/domain/parser/draft';
import { parseCommand } from '../src/domain/parser/parse';
import { parseCommands } from '../src/domain/parser/split';

const TODAY = '2026-12-16'; // a Wednesday

function read(s: string) {
  const r = parseCommands(s, TODAY);
  if (!r.ok) throw new Error(`unexpected rejection: ${r.error}`);
  return r.drafts;
}
const brief = (s: string) => read(s).map((d) => [d.kind, d.title, d.amountText && `${d.currency} ${d.amountText}`, d.date, d.time].filter(Boolean).join(' | '));

describe('several entries in one sentence', () => {
  it.each([
    ['spent 40 tk on bus and 220 tk on lunch today', ['expense | Bus | BDT 40 | 2026-12-16', 'expense | Lunch | BDT 220 | 2026-12-16']],
    ['গতকাল রিকশা ৬০ টাকা, নাস্তা ৮০ টাকা আর ওষুধ ৩৫০ টাকা খরচ', ['expense | রিকশা | BDT 60 | 2026-12-15', 'expense | নাস্তা | BDT 80 | 2026-12-15', 'expense | ওষুধ | BDT 350 | 2026-12-15']],
    ['aj dim 150 tk r alu 60 tk khoroch', ['expense | Dim | BDT 150 | 2026-12-16', 'expense | Alu | BDT 60 | 2026-12-16']],
    ['aj 500 tk bazar, gotokal 200 tk rickshaw khoroch', ['expense | Bazar | BDT 500 | 2026-12-16', 'expense | Rickshaw | BDT 200 | 2026-12-15']],
    ['mach 600, sobji 200, dim 150 taka khoroch aj', ['expense | Mach | BDT 600 | 2026-12-16', 'expense | Sobji | BDT 200 | 2026-12-16', 'expense | Dim | BDT 150 | 2026-12-16']],
    ['add a task to buy groceries and remind me to call the bank tomorrow at 11 am', ['task | Buy groceries', 'reminder | Call the bank | 2026-12-17 | 11:00']],
    ['আজ রিকশা ৬০ টাকা খরচ আর কাল রাত আটটায় মাকে ফোন করার কথা মনে করিয়ে দিও', ['expense | রিকশা | BDT 60 | 2026-12-16', 'reminder | মাকে ফোন করার | 2026-12-17 | 20:00']],
    ['আজ রিকশা ৬০ টাকা খরচ করেছি আর কালকে সকাল ৯টায় ডাক্তার মনে করিয়ে দিও', ['expense | রিকশা | BDT 60 | 2026-12-16', 'reminder | ডাক্তার | 2026-12-17 | 09:00']],
    ['remind me to buy milk and eggs tomorrow, aj bus 20 taka khoroch', ['reminder | Buy milk and eggs | 2026-12-17', 'expense | Bus | BDT 20 | 2026-12-16']],
    ['remind me to call mom tomorrow, আজ রহিম আর করিমকে নিয়ে খাবারে ৮০০ টাকা খরচ', ['reminder | Call mom | 2026-12-17', 'expense | রহিম আর করিমকে নিয়ে খাবারে | BDT 800 | 2026-12-16']],
    ['remind me to call Karim at 5 pm and Rahima at 6 pm tomorrow', ['reminder | Call Karim | 2026-12-17 | 17:00', 'reminder | Rahima | 2026-12-17 | 18:00']],
    ['remind me to buy milk tomorrow and call dad on friday', ['reminder | Buy milk | 2026-12-17', 'reminder | Call dad | 2026-12-18']],
    ['bus 20 taka\nlunch 150 taka\nspent today', ['expense | Bus | BDT 20 | 2026-12-16', 'expense | Lunch | BDT 150 | 2026-12-16']],
  ])('%s', (s, expected) => expect(brief(s)).toEqual(expected));

  it.each([
    ['spent 20 taka on bus 150 taka on lunch today', 2], ['spent 50 taka on tea today remind me to call mom tomorrow at 5 pm', 2],
    ['আজ রিকশা ৬০ টাকা খরচ কাল সকাল ৯টায় ডাক্তার মনে করিয়ে দিও', 2],
  ])('needs no comma, because voice typing writes none: %s', (s, n) => expect(read(s)).toHaveLength(n));

  it.each([
    'remind me to call mom and dad tomorrow', 'remind me to meet Rahim and Karim tomorrow at 4 pm', 'কাল রুটি আর দুধ কিনতে মনে করিয়ে দিও', 'spent 700 tk on rice and lentils today',
    'আজ রহিম আর করিমকে নিয়ে খাবারে ৮০০ টাকা খরচ', 'spent one hundred and fifty taka on bus today', 'rent 2 thousand and 500 taka spent today', 'spent 5 taka and 50 poisha on tea today',
    'remind me to pay 500 taka to Rahim and 300 taka to Karim tomorrow', 'Remind me to call mom at 8 p.m. tomorrow to discuss rent', 'add a task to call Rahim and Karim, buy milk, and pay rent',
  ])('stays one entry: %s', (s) => {
    const whole = parseCommand(s, TODAY);
    expect(read(s)).toEqual(whole.ok ? [whole.draft] : []);
  });

  it.each([
    'spent 500 on food, sorry 600', 'আজ মোট ৫০০ টাকা খরচ, রিকশা ২০০ টাকা আর খাবার ৩০০ টাকা', 'spent 500 taka on dinner and my share was 200 taka today',
    'spent 200 taka on tea and got 500 taka from Rahim today', 'did not spend 500 taka on bus and 200 taka on lunch today', 'remind me that I spent 500 taka on tea and 200 taka on bus',
    'remind me that the shop opens at 9 am and closes at 8 pm tomorrow', 'remind me every day at 8 am and 9 pm to drink water',
  ])('keeps asking when the parts are not separate: %s', (s) => {
    const drafts = read(s);
    expect(drafts).toHaveLength(1);
    expect(checkDraft(drafts[0], TODAY).action).toBeNull();
  });

  it.each([
    ['bus 20 taka, lunch 150 taka today', ['expense | Bus | BDT 20 | 2026-12-16', 'expense | Lunch | BDT 150 | 2026-12-16']],
    ['আজ রিকশা ৬০ টাকা, নাস্তা ৮০ টাকা', ['expense | রিকশা | BDT 60 | 2026-12-16', 'expense | নাস্তা | BDT 80 | 2026-12-16']],
    ['bus 20, lunch 150 taka', ['expense | Bus | BDT 20 | 2026-12-16', 'expense | Lunch | BDT 150 | 2026-12-16']],
  ])('reads a price list without "spent": %s', (s, expected) => expect(brief(s)).toEqual(expected));

  it.each([
    'Rahim 500 taka, Karim 300 taka today', 'rent 12000 taka, salary 30000 taka today', 'got 500 taka from Rahim, lunch 200 taka today', 'loan 500 taka, lunch 200 taka today',
    'tomorrow bus 20 taka, lunch 150 taka', 'call mom, bus 20 taka, lunch 150 taka', 'bus 5, seat 12', 'total 500 taka, bus 200 taka, lunch 300 taka',
  ])('asks what an unclear list is: %s', (s) => {
    const drafts = read(s);
    expect(drafts).toHaveLength(1);
    expect(drafts[0].kind).toBeNull();
  });

  it('splits a spoken list with number words', () => {
    expect(brief('বাসে চল্লিশ আর দুপুরে দুইশো টাকা খরচ')).toEqual(['expense | বাসে | BDT 40 | 2026-12-16', 'expense | দুপুরে | BDT 200 | 2026-12-16']);
  });

  it('asks which amount of one entry was meant after a correction', () => {
    const drafts = read('lunch 150 taka, sorry 160 taka');
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ kind: 'expense', title: 'Lunch', amountText: '' });
    expect(drafts[0].amountChoices.map((x) => x.amountText)).toEqual(['160', '150']);
  });

  it('splits an unclear list once the user says it is an expense', () => {
    const r = parseCommands('মাছ ৬০০ টাকা, সবজি ২০০ টাকা', TODAY, [], 'expense');
    expect(r.ok && r.drafts.map((d) => [d.title, d.amountText])).toEqual([['মাছ', '600'], ['সবজি', '200']]);
  });

  it('asks about the open part only', () => {
    const [tea, bus] = read('আজ চা ৭ টাকা আর বাস ২০ টাকা খরচ');
    expect(tea.amountChoices.map((x) => x.amountText)).toEqual(['7', '60']);
    expect(checkDraft(bus, TODAY).action).not.toBeNull();
    const [mom, dad] = read('remind me to call mom tomorrow at 9:30 and dad at 10:30 pm');
    expect(mom.timeChoices).toEqual(['09:30', '21:30']);
    expect(dad).toMatchObject({ date: '2026-12-17', time: '22:30' });
  });

  it('asks for the currency of a small bare number', () => {
    const [bus, lunch] = read('spent bus 10 and lunch 150 taka today');
    expect(bus).toMatchObject({ amountText: '10', currency: null, amountChoices: [{ amountText: '10', currency: 'BDT' }] });
    expect(lunch.currency).toBe('BDT');
  });

  it('does not carry the date of a reminder into an expense', () => {
    const [spent, call] = read('spent 500 taka on groceries and remind me to call mom tomorrow');
    expect([spent.date, call.date]).toEqual(['2026-12-16', '2026-12-17']);
  });

  it('keeps the whole sentence with every entry', () => {
    const s = 'spent 40 tk on bus and 220 tk on lunch today';
    expect(read(s).map((d) => d.original)).toEqual([s, s]);
  });
});
