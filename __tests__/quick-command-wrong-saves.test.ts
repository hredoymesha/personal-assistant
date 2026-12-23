import { checkDraft } from '../src/domain/parser/draft';
import { fillDay } from '../src/domain/parser/parse';
import { parseCommands } from '../src/domain/parser/split';

const TODAY = '2026-12-23'; // a Wednesday

function read(s: string) {
  const r = parseCommands(s, TODAY);
  if (!r.ok) throw new Error(`unexpected rejection: ${r.error}`);
  return r.drafts.map((d) => fillDay(d, TODAY, '12:00'));
}
const brief = (s: string) => read(s).map((d) => [d.kind, d.title, d.amountText, d.date, d.time].filter(Boolean).join(' | '));
const canSave = (s: string) => read(s).every((d) => checkDraft(d, TODAY, [], '12:00').action !== null);

describe('the day of an expense', () => {
  it.each([
    ['গতকালকে বাজার ৫০০ টাকা', '2026-12-22'],
    ['বাজার ৫০০ টাকা গতকালকের', '2026-12-22'],
    ['গতকাইল বাজার ৫০০ টাকা', '2026-12-22'],
    ['গতকল বাজার ৫০০ টাকা', '2026-12-22'],
    ['কাইল বাজার ৫০০ টাকা', '2026-12-22'],
    ['পরশুদিন বাজার ৫০০ টাকা', '2026-12-21'],
    ['গতরাতে বাজার ৫০০ টাকা', '2026-12-22'],
    ['গত শুক্রবার বাজার ৫০০ টাকা', '2026-12-18'],
    ['গেল শুক্রবার বাজার ৫০০ টাকা', '2026-12-18'],
  ])('%s', (s, date) => expect(brief(s)).toEqual([`expense | বাজার | 500 | ${date}`]));

  it.each([
    ['lunch 500 taka yesteday', '2026-12-22'],
    ['lunch 500 taka yestarday', '2026-12-22'],
    ['lunch 500 taka yday', '2026-12-22'],
    ['lunch 500 taka gotokalke', '2026-12-22'],
    ['lunch 500 taka gtokal', '2026-12-22'],
    ['lunch 500 taka kalk', '2026-12-22'],
    ['lunch 500 taka the day umm before yesterday', '2026-12-21'],
    ['lunch 500 taka on firday', '2026-12-18'],
    ['lunch 500 taka on fri', '2026-12-18'],
    ['lunch 500 taka yesterday no wait make it the day before', '2026-12-21'],
  ])('%s', (s, date) => expect(brief(s)).toEqual([`expense | Lunch | 500 | ${date}`]));

  it.each(['তরশু বাজার ৫০০ টাকা', 'সেদিন বাজার ৫০০ টাকা', 'lunch 500 taka the other day', 'lunch 500 taka last weekend', 'lunch 500 taka last wensday'])(
    '%s: asks for the day', (s) => {
      expect(read(s)[0].date).toBeNull();
      expect(canSave(s)).toBe(false);
    });

  it('asks which Monday when nothing says it was spent', () => {
    const [d] = read('log 500 for lunch on monday');
    expect(d.date).toBeNull();
    expect(d.questions.date).toMatch(/last one or the next one/);
  });
});

describe('the day of a reminder or a task', () => {
  it.each([
    ['remind me to call mom tommorow at 5 pm', 'reminder | Call mom | 2026-12-24 | 17:00'],
    ['remind me to call mom on wensday at 3 pm', 'reminder | Call mom | 2026-12-30 | 15:00'],
    ['add a task to call mom the day uh after tomorrow', 'task | Call mom | 2026-12-25'],
    ['remind me to call mom tomorrow at 9:30 am no wait make it the day after', 'reminder | Call mom | 2026-12-25 | 09:30'],
    ['remind me to call mom tomorrow at 5 pm no wait make it 6 pm', 'reminder | Call mom | 2026-12-24 | 18:00'],
    ['remind me to join the remind me to join the meeting tomorrow', 'reminder | Join the meeting | 2026-12-24'],
    ['remind me in 2 hours to call mom no make it 3 hours', 'reminder | Call mom | 2026-12-23 | 15:00'],
    ['add a task to call 2 people tomorrow no make it 3', 'task | Call 2 people no make it 3 | 2026-12-24'],
    ['আগামীকালকে মাকে ফোন করতে মনে করিয়ে দিও', 'reminder | মাকে ফোন করতে | 2026-12-24'],
  ])('%s', (s, entry) => expect(brief(s)).toEqual([entry]));

  it.each(['remind me to call mom next monday no wait make it the day after', 'remind me to call mom every day at 9 am no wait make it the day after'])(
    '%s: asks', (s) => expect(canSave(s)).toBe(false));

  it('keeps "on wensdays" and "every fri" weekly', () => {
    const [d] = read('remind me on wensdays at 5 pm to call mom');
    expect([d.title, d.date, d.recurrence]).toEqual(['Call mom', '2026-12-30', 'weekly']);
    expect(read('remind me every fri at 5 pm to call mom')[0]).toMatchObject({ title: 'Call mom', date: '2026-12-25', time: '17:00', recurrence: 'weekly' });
    expect(canSave('remind me every sat and sun to run')).toBe(false);
  });

  it('takes the nearest 28th and 20th when no kind is named', () => {
    expect(read('collect the parcel on the 28th')[0].date).toBe('2026-12-28');
    expect(read('got biryani for on 20 december')[0].date).toBe('2026-12-20');
  });
});

describe('a pause or a slip inside an amount', () => {
  it.each([
    ['seven thousand three okay hundred taka for rent', 'Rent', '7300'],
    ['four I mean thousand taka for rent', 'Rent', '4000'],
    ['one thousand uh two hundred taka for rent', 'Rent', '1200'],
    ['eight hundred hundred twenty taka for rent', 'Rent', '820'],
    ['one hundred hundred taka for rent', 'Rent', '100'],
    ['one hundred thousand taka for rent', 'Rent', '100000'],
    ['hundred thousand taka for rent', 'Rent', '100000'],
    ['spent 5 000 taka on rent', 'Rent', '5000'],
    ['সাড়ে আচ্ছা চারশো টাকা বাজার', 'বাজার', '450'],
    ['একশো হুম পঁচাত্তর টাকা বাজার', 'বাজার', '175'],
  ])('%s', (s, title, amount) => expect(brief(s)).toEqual([`expense | ${title} | ${amount} | ${TODAY}`]));

  it.each(['one thousand blah two hundred taka lunch', 'চার হাজার একশো একশো পঞ্চাশ টাকা বাজার', 'lunch five I mean six hundred taka', 'spent a couple of hundred taka on lunch'])(
    '%s: asks', (s) => expect(canSave(s)).toBe(false));
});

describe('money that was not spent', () => {
  it.each(['রহিম আমার কাছে ৫০০ টাকা পায়', 'Rahim owes me 500 taka', 'আমার নানায় ৫০০ টাকা দিছে', 'my client paid 500 taka', 'ঈদ বোনাস ৫০০০ টাকা', 'the price of rice went up to 80 taka', 'চালের দাম এখন ৮০ টাকা'])(
    '%s: asks if it is an expense', (s) => {
      expect(read(s)[0].kind).toBeNull();
      expect(read(s)[0].questions.kind).toMatch(/Save it as an expense\?$/);
    });

  it('asks before a question becomes a task', () => {
    expect(read('কাল আমার কয়টা কাজ আছে')[0].questions.kind).toMatch(/reads like a question/);
    expect(brief('add a task to count how many chairs we need')).toEqual(['task | Count how many chairs we need']);
  });
});

describe('words that only look alike', () => {
  it.each([
    ['spent 300 taka on tomato', 'expense | Tomato | 300 | 2026-12-23'],
    ['spent 300 taka on a sundry item', 'expense | Sundry item | 300 | 2026-12-23'],
    ['স্কুলের কাছে নাস্তা ৫০ টাকা খরচ', 'expense | স্কুলের কাছে নাস্তা | 50 | 2026-12-23'],
    ['বুয়ার বোনাস ৫০০ টাকা দিলাম', 'expense | বুয়ার বোনাস দিলাম | 500 | 2026-12-23'],
    ['remind me tomorrow to say okay so that you know the plan', 'reminder | Say okay so that you know the plan | 2026-12-24'],
    ['add a task to buy 2 like dad has', 'task | Buy 2 like dad has'],
    ['rahimer kache bus vara 50 taka pay korlam', 'expense | Rahimer kache bus vara pay | 50 | 2026-12-23'],
    ['bought rice, price is 80 taka', 'expense | Rice price | 80 | 2026-12-23'],
    ['task ask mom how many plates we need tomorrow', 'task | Ask mom how many plates we need | 2026-12-24'],
    ['remind me to call Umm Kulsum tomorrow', 'reminder | Call Umm Kulsum | 2026-12-24'],
    ['remind me to call the Um Ali clinic tomorrow', 'reminder | Call the Um Ali clinic | 2026-12-24'],
  ])('%s', (s, entry) => expect(brief(s)).toEqual([entry]));

  it('keeps two equal purchases apart', () => {
    expect(canSave('bus 20 taka bus 20 taka')).toBe(false);
  });
});
