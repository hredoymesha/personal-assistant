import { checkDraft } from '../src/domain/parser/draft';
import { fillDay } from '../src/domain/parser/parse';
import { parseCommands } from '../src/domain/parser/split';

const TODAY = '2026-12-20'; // a Sunday

function read(s: string, today = TODAY) {
  const r = parseCommands(s, today);
  if (!r.ok) throw new Error(`unexpected rejection: ${r.error}`);
  return r.drafts;
}
const brief = (s: string, today?: string) => read(s, today).map((d) => [d.kind, d.title, d.amountText, d.date].filter(Boolean).join(' | '));

describe('days written out in an expense', () => {
  it.each([
    ['lunch 500 taka 3 days ago', '2026-12-17'],
    ['spent 500 taka on lunch two days ago', '2026-12-18'],
    ['lunch 500 taka day before yesterday', '2026-12-18'],
    ['lunch 500 taka on 15 december', '2026-12-15'],
    ['lunch 500 taka december 15', '2026-12-15'],
    ['lunch 500 taka december 15, 2025', '2025-12-15'],
    ['lunch 500 taka on 15th of december', '2026-12-15'],
    ['lunch 500 taka on the 15th', '2026-12-15'],
    ['lunch 500 taka 15/12/2026', '2026-12-15'],
    ['lunch 500 taka 15-12-2026', '2026-12-15'],
    ['lunch 500 taka 15.12.2026', '2026-12-15'],
    ['lunch 500 taka 15/12/26', '2026-12-15'],
    ['lunch 500 taka 12/15/2026', '2026-12-15'],
    ['lunch 500 taka 2026/12/15', '2026-12-15'],
    ['lunch 500 taka 2026-12-15', '2026-12-15'],
    ['lunch 500 taka on 15/12', '2026-12-15'],
    ['lunch 500 taka 15 may', '2026-05-15'],
  ])('%s', (s, date) => expect(brief(s)).toEqual([`expense | Lunch | 500 | ${date}`]));

  it.each([
    ['৩ দিন আগে বাজার ৫০০ টাকা', '2026-12-17'],
    ['দুই দিন আগে বাজার ৫০০ টাকা', '2026-12-18'],
    ['গত পরশু বাজার ৫০০ টাকা', '2026-12-18'],
    ['১৫ ডিসেম্বর বাজার ৫০০ টাকা', '2026-12-15'],
    ['২৫শে নভেম্বর বাজার ৫০০ টাকা', '2026-11-25'],
    ['১৫ তারিখে বাজার ৫০০ টাকা', '2026-12-15'],
    ['২৫ তারিখে বাজার ৫০০ টাকা', '2026-11-25'],
    ['গত মাসের ১৫ তারিখে বাজার ৫০০ টাকা', '2026-11-15'],
    ['অক্টোবর মাসের ১৫ তারিখে বাজার ৫০০ টাকা', '2026-10-15'],
    ['অক্টোবরের ১৫ তারিখ বাজার ৫০০ টাকা', '2026-10-15'],
  ])('%s', (s, date) => expect(brief(s)).toEqual([`expense | বাজার | 500 | ${date}`]));

  it('goes back over the new year', () => {
    expect(brief('lunch 500 taka 31 december', '2027-01-02')).toEqual(['expense | Lunch | 500 | 2026-12-31']);
  });

  it('says how it read a date that can be read two ways', () => {
    expect(read('lunch 500 taka 05/12/2026')[0]).toMatchObject({ date: '2026-12-05', assumptions: expect.arrayContaining(['"05/12/2026" was read as 2026-12-05.']) });
    expect(read('lunch 500 taka on 5/12')[0]).toMatchObject({ date: '2026-12-05', assumptions: expect.arrayContaining(['"on 5/12" was read as 2026-12-05.']) });
  });

  it.each(['last week', 'last month', 'a few days ago', '2 weeks ago', 'গত সপ্তাহে', 'গত মাসে', 'কয়েক দিন আগে', '15/12', '31 february', '31/02/2026'])('asks for the day: %s', (when) => {
    const [d] = read(`lunch 500 taka ${when}`);
    expect(d).toMatchObject({ kind: 'expense', amountText: '500', date: null });
    expect(checkDraft(d, TODAY).issues.date).toContain('"');
  });

  it('does not save a price for a later day as spent', () => {
    expect(read('lunch 500 taka 25 december')[0]).toMatchObject({ kind: null, date: '2026-12-25' });
  });

  it.each([
    ['bill december 20 taka', 'Bill december', '20'],
    ['march 15 taka tea', 'March tea', '15'],
    ['december bill 500 taka', 'December bill', '500'],
    ['last month rent 5000 taka', 'Last month rent', '5000'],
    ["last month's rent paid 5000 taka", "Last month's rent", '5000'],
    ['1/2 kg beef 400 taka', '1/2 kg beef', '400'],
    ['lunch 24/7 500 taka', 'Lunch 24/7', '500'],
    ['এপ্রিল ৫ হাজার টাকা ভাড়া', 'এপ্রিল ভাড়া', '5000'],
  ])('is not a date: %s', (s, title, amount) => expect(brief(s)).toEqual([`expense | ${title} | ${amount} | ${TODAY}`]));

  it('keeps the day of every entry in a list', () => {
    expect(brief('bus 20 taka 3 days ago, lunch 150 taka today')).toEqual(['expense | Bus | 20 | 2026-12-17', `expense | Lunch | 150 | ${TODAY}`]);
    expect(brief('on 15 december bus 20 taka, lunch 150 taka')).toEqual(['expense | Bus | 20 | 2026-12-15', 'expense | Lunch | 150 | 2026-12-15']);
  });

  it.each(['kal bus 20 taka, lunch 150 taka, tea 10 taka debo', 'bus 20 taka, lunch 150 taka, tea 10 taka last week'])('asks the open day for the whole list: %s', (s) => {
    const list = read(s);
    expect(list).toHaveLength(3);
    expect(new Set(list.map((d) => d.questions.date)).size).toBe(1);
    expect(list.every((d) => d.date === null && checkDraft(d, TODAY).action === null)).toBe(true);
  });
});

describe('days written out in a task or reminder', () => {
  it.each([
    ['remind me to call mom on Dec 25 at 5 pm', '2026-12-25', '17:00'],
    ['remind me to call mom on 25 december', '2026-12-25', null],
    ['remind me on the 5th to call mom', '2027-01-05', null],
    ['remind me on 25/12/2026 to call mom', '2026-12-25', null],
    ['remind me in two days to call mom', '2026-12-22', null],
    ['remind me after 3 days to call mom', '2026-12-23', null],
    ['remind me in 2 weeks to call mom', '2027-01-03', null],
    ['add task call mom on 25 december', '2026-12-25', null],
  ])('%s', (s, date, time) => expect(read(s)[0]).toMatchObject({ title: 'Call mom', date, time }));

  it('reads the Bangla forms', () => {
    expect(brief('২৫ ডিসেম্বর মাকে ফোন করতে মনে করিয়ে দিও')).toEqual(['reminder | মাকে ফোন করতে | 2026-12-25']);
    expect(brief('আগামী মাসের ৫ তারিখে ভাড়া দিতে মনে করিয়ে দিও')).toEqual(['reminder | ভাড়া দিতে | 2027-01-05']);
  });

  it.each(['remind me 2 days before exam', 'পরীক্ষার ৩ দিন আগে মনে করিয়ে দিও'])('asks when the day depends on something else: %s', (s) => {
    expect(read(s)[0]).toMatchObject({ kind: 'reminder', date: null });
  });

  it('leaves numbers of a title alone', () => {
    expect(read('add task read chapter 3/4 of the book')[0]).toMatchObject({ title: 'Read chapter 3/4 of the book', date: null });
  });

  it('does not set a reminder for an hour that is over', () => {
    const [d] = read('remind me today at 8 am to call mom');
    expect(checkDraft(d, TODAY, [], '08:00')).toMatchObject({ action: null, issues: { time: 'A reminder cannot be in the past.' } });
    expect(checkDraft(d, TODAY, [], '07:59').action).not.toBeNull();
    expect(checkDraft({ ...d, kind: 'task' }, TODAY, [], '15:00').action).not.toBeNull();
    expect(checkDraft({ ...d, date: '2026-12-21' }, TODAY, [], '15:00').action).not.toBeNull();
  });
});

describe('time typed on the card', () => {
  const [d] = read('remind me tomorrow to call mom');
  it.each([['9 pm', '21:00'], ['9pm', '21:00'], ['9:30', '09:30'], ['4.15', '04:15'], ['৯:৩০', '09:30'], ['17:30', '17:30']])('%s', (time, saved) => {
    expect(checkDraft({ ...d, time }, TODAY).action).toMatchObject({ value: { dueTime: saved } });
  });
  it.each(['25:00', '9', 'abc', '13 pm', '0930'])('refuses %s', (time) => {
    expect(checkDraft({ ...d, time }, TODAY)).toMatchObject({ action: null, issues: { time: 'Use 24-hour time like 17:30.' } });
  });
  it('finds the next time the clock shows it', () => {
    const open = { ...d, date: null, time: '9 pm', questions: { date: 'When should I remind you?' } };
    expect(fillDay(open, TODAY, '20:00').date).toBe(TODAY);
    expect(fillDay(open, TODAY, '22:00').date).toBe('2026-12-21');
  });
});

describe('ways to write taka', () => {
  it.each(['lunch - 500 taka', 'lunch – 500 taka', '- 500 taka lunch', 'lunch 500/-', 'lunch 500/=', 'Tk 500/- for lunch', '৳500/- lunch', '500/- টাকা lunch', 'tk500 lunch', 'bdt500 lunch'])('%s', (s) => {
    expect(read(s)[0]).toMatchObject({ kind: 'expense', title: 'Lunch', amountText: '500', currency: 'BDT' });
  });
  it('reads them in a list', () => {
    expect(brief('bus 20/-, lunch 150/-')).toEqual([`expense | Bus | 20 | ${TODAY}`, `expense | Lunch | 150 | ${TODAY}`]);
    expect(brief('bus tk20, lunch tk150')).toEqual([`expense | Bus | 20 | ${TODAY}`, `expense | Lunch | 150 | ${TODAY}`]);
  });
  it('still refuses a negative amount', () => {
    expect(checkDraft(read('spent -50 taka on lunch')[0], TODAY).issues.amount).toBeDefined();
  });
  it('asks about money paid back', () => {
    expect(read('paid back karim 500 taka')[0]).toMatchObject({ kind: null, candidates: ['expense'] });
  });
});
