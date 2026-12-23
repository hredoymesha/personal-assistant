import { readHeard } from '../src/domain/parser/heard';
import { fillDay } from '../src/domain/parser/parse';
import { parseCommands } from '../src/domain/parser/split';

const TODAY = '2026-12-16'; // a Wednesday

function read(s: string) {
  const r = parseCommands(s, TODAY);
  if (!r.ok) throw new Error(`unexpected rejection: ${r.error}`);
  return r.drafts;
}
const brief = (s: string) => read(s).map((d) => [d.kind, d.amountText && `${d.currency} ${d.amountText}`, d.date, d.time, d.category].filter(Boolean).join(' | '));

function heard(s: string) {
  const { text, result } = readHeard([s], TODAY);
  if (!result.ok) throw new Error(`unexpected rejection: ${result.error}`);
  return { text, drafts: result.drafts };
}

describe('everyday sentences', () => {
  it.each([
    ['remind me tonight at eleven to lock the door', 'reminder | 2026-12-16 | 23:00'],
    ["don't let me forget to pay rent tomorrow", 'reminder | 2026-12-17'],
    ['spent 200 taka on breakfast this morning', 'expense | BDT 200 | 2026-12-16 | Food'],
    ['spent 300 taka on dinner last night', 'expense | BDT 300 | 2026-12-15 | Food'],
    ['cake 500 taka', 'expense | BDT 500 | 2026-12-16 | Food'],
    ['bought a laptop for 60000 taka', 'expense | BDT 60000 | 2026-12-16 | Shopping'],
    ['haircut 150 taka', 'expense | BDT 150 | 2026-12-16 | Other'],
    ['রিকশাত পঞ্চাশ টেকা দিছি', 'expense | BDT 50 | 2026-12-16 | Transport'],
  ])('%s', (s, want) => expect(brief(s)).toEqual([want]));

  it('reads "to do" written apart', () => {
    expect(read('add to do call the plumber')[0]).toMatchObject({ kind: 'task', title: 'Call the plumber' });
  });

  it('does not save money sent by someone else as an expense', () => {
    expect(read('আব্বু পনেরোশো টাকা পাঠাইছে')[0]).toMatchObject({ kind: null, amountText: '1500' });
  });

  it('does not save a bill still to be paid as spent', () => {
    expect(read('বিদ্যুৎ বিল পাঁচশো টাকা দিতে হবে')[0].kind).toBeNull();
  });

  it('asks about a কাজ that has a price', () => {
    expect(read('কাজ ৫০০ টাকা')[0].kind).toBeNull();
  });

  it('does not call চাল food, it may be a roof', () => {
    expect(read('ঘরের চাল কিনলাম ৫০০ টাকা')[0].category).toBeNull();
  });

  it.each([['এর ফলে ৫০০ টাকা খরচ হলো', null], ['পানির বিল ৫০০ টাকা খরচ', 'Bills'], ['চার নম্বর বাসে ২০ টাকা খরচ', 'Transport']])('does not take a category from a look-alike word: %s', (s, category) => {
    expect(read(s)[0].category).toBe(category);
  });

  it('reads a curly apostrophe', () => {
    expect(read('don’t let me forget to pay rent tomorrow')[0]).toMatchObject({ kind: 'reminder', title: 'Pay rent' });
  });

  it('does not keep an amount that was taken back', () => {
    expect(read('taxi five hundred, no wait, four fifty taka')[0]).toMatchObject({ amountText: '', amountChoices: [] });
    expect(read('taxi 500, no wait, 450 taka')[0].amountChoices.map((x) => x.amountText)).toEqual(['450', '500']);
    expect(read('spent 500 taka on lunch, no receipt')[0]).toMatchObject({ amountText: '500', currency: 'BDT' });
  });

  it.each(['চাল কিনলাম ০০৫০ টাকা', 'spent 050 taka on bus'])('asks when an amount starts with 0: %s', (s) => {
    expect(read(s)[0]).toMatchObject({ amountText: '', amountChoices: [] });
  });

  it('still asks for a time said only in words', () => {
    expect(read('remind me to water the plants at eleven')[0].questions.time).toBeDefined();
  });
});

describe('amounts in words before আর', () => {
  it.each([
    ['দুপুরে তিনশো আর রাতে সাড়ে চারশো টাকা খরচ', ['expense | BDT 300 | 2026-12-16', 'expense | BDT 450 | 2026-12-16']],
    ['ওষুধে পাঁচশো আর বাজারে এক হাজার টাকা খরচ', ['expense | BDT 500 | 2026-12-16 | Health', 'expense | BDT 1000 | 2026-12-16 | Food']],
    ['বাসে তিনশো আর রিকশায় পঞ্চাশ টাকা খরচ', ['expense | BDT 300 | 2026-12-16 | Transport', 'expense | BDT 50 | 2026-12-16 | Transport']],
  ])('%s', (s, want) => expect(brief(s)).toEqual(want));
});

describe('more words the service mishears', () => {
  it('reads "$75 to go" as taka', () => {
    const { text, drafts } = heard('$75 to go for lunch');
    expect(text).toBe('75 taka for lunch');
    expect(drafts[0]).toMatchObject({ kind: 'expense', amountText: '75', currency: 'BDT' });
  });

  it.each(['ডাস্ট যোগ করো দুধ কিনতে হবে', 'তাস জোক কর সোমবার স্কুলের বেতন দেওয়া', 'জাস্ট যোগ কর কাল গাড়ি ধোয়া'])('hears টাস্ক যোগ করো in %s', (s) => {
    expect(heard(s).drafts[0].kind).toBe('task');
  });

  it('leaves তাস alone elsewhere', () => {
    expect(readHeard(['তাস খেলতে হবে'], TODAY).text).toBe('তাস খেলতে হবে');
  });

  it('reads শোয়া before a number as সোয়া, and the dash as a space', () => {
    expect(heard('বাজারে শোয়া-৩০০ টাকা গেছে').text).toBe('বাজারে সোয়া-৩০০ টাকা গেছে');
    expect(read('বাজারে সোয়া-৩০০ টাকা গেছে')[0].amountChoices.map((c) => c.amountText)).toEqual(['325', '300']);
  });

  it('leaves শোয়া alone when no number follows', () => {
    expect(readHeard(['শোয়া ঘুমানো'], TODAY).text).toBe('শোয়া ঘুমানো');
  });
});

describe('the day the card fills in', () => {
  const one = (s: string) => read(s)[0];

  it.each([['20:00', '2026-12-16', 'today'], ['22:30', '2026-12-17', 'tomorrow'], ['22:00', '2026-12-17', 'tomorrow']])('a reminder at 22:00 said at %s is for %s', (now, date, word) => {
    const d = fillDay(one('রাত দশটায় আব্বুকে ফোন করার কথা মনে করিয়ে দিও'), TODAY, now);
    expect(d).toMatchObject({ kind: 'reminder', date, time: '22:00' });
    expect(d.questions.date).toBeUndefined();
    expect(d.assumptions.join(' ')).toContain(word);
  });

  it('leaves a reminder without a time, and one with an unclear day, to the user', () => {
    expect(fillDay(one('remind me to call mom'), TODAY, '09:00').date).toBeNull();
    expect(fillDay(one('kal 9 pm e mone koriye dio meeting'), TODAY, '09:00').date).toBe('2026-12-17');
    expect(fillDay(one('remind me to sleep at midnight'), TODAY, '09:00').date).toBe('2026-12-17'); // the next midnight
  });

  it('uses today once Expense is picked for a card that asked what to create', () => {
    const asked = one('আব্বু পনেরোশো টাকা পাঠাইছে');
    expect(asked.date).toBeNull();
    const d = fillDay({ ...asked, kind: 'expense', questions: { ...asked.questions, kind: undefined } }, TODAY, '09:00');
    expect(d.date).toBe(TODAY);
    expect(d.questions.date).toBeUndefined();
  });

  it('uses the next 22:00 once Reminder is picked', () => {
    const asked = one('আব্বু পনেরোশো টাকা পাঠাইছে');
    const d = fillDay({ ...asked, kind: 'reminder', time: '22:00', questions: { ...asked.questions, kind: undefined } }, TODAY, '23:00');
    expect(d.date).toBe('2026-12-17');
  });

  it('does not touch a task', () => {
    expect(fillDay(one('add a task to clean the fan'), TODAY, '09:00').date).toBeNull();
  });
});

describe('a correction between two amounts', () => {
  const one = (s: string) => read(s)[0];

  it('takes the later one, keeps the first one to tap, and still sees the price as an expense', () => {
    expect(one('রিকশায় ৫০০ না না ৬০০ টাকা')).toMatchObject({ kind: 'expense', category: 'Transport', amountText: '600' });
    expect(one('রিকশায় ৫০০ না না ৬০০ টাকা').amountChoices.map((x) => x.amountText)).toEqual(['600', '500']);
  });

  it('still asks what a plain list of two prices is', () => {
    expect(one('Rahim 500 taka, Karim 300 taka today').kind).toBeNull();
  });
});
