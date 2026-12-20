import { checkDraft } from '../src/domain/parser/draft';
import { asPlanned, fillDay } from '../src/domain/parser/parse';
import { parseCommands } from '../src/domain/parser/split';

const TODAY = '2026-12-20'; // a Sunday

function read(s: string, now = '15:00') {
  const r = parseCommands(s, TODAY);
  if (!r.ok) throw new Error(`unexpected rejection: ${r.error}`);
  return r.drafts.map((d) => fillDay(d, TODAY, now));
}
const brief = (s: string, now?: string) => read(s, now).map((d) => [
  d.kind, d.title, d.amountText, d.date, d.time, d.recurrence === 'none' ? '' : d.recurrence, d.priority === 'medium' ? '' : d.priority,
].filter(Boolean).join(' | '));
const saved = (s: string) => read(s).map((d) => checkDraft(d, TODAY, [], '15:00').action);

describe('plans that repeat', () => {
  it.each([
    ['remind me every day at 9 am to take medicine', 'reminder | Take medicine | 2026-12-21 | 09:00 | daily'],
    ['remind me to take medicine every day at 9 pm', 'reminder | Take medicine | 2026-12-20 | 21:00 | daily'],
    ['remind me daily at 9 pm to take medicine', 'reminder | Take medicine | 2026-12-20 | 21:00 | daily'],
    ['remind me to take medicine every day', 'reminder | Take medicine | 2026-12-20 | daily'],
    ['remind me every night at 10 to lock the door', 'reminder | Lock the door | 2026-12-20 | 22:00 | daily'],
    ['প্রতিদিন রাত ১০টায় ওষুধ খেতে মনে করিয়ে দিও', 'reminder | ওষুধ খেতে | 2026-12-20 | 22:00 | daily'],
    ['রোজ সকাল ৮টায় হাঁটতে মনে করিয়ে দিও', 'reminder | হাঁটতে | 2026-12-21 | 08:00 | daily'],
    ['protidin sokal 9 tay oshudh khete mone koriye dio', 'reminder | Oshudh khete | 2026-12-21 | 09:00 | daily'],
    ['remind me every day from tomorrow at 7 am to walk', 'reminder | Walk | 2026-12-21 | 07:00 | daily'],
    ['কাল থেকে প্রতিদিন সকাল ৭টায় হাঁটতে মনে করিয়ে দিও', 'reminder | হাঁটতে | 2026-12-21 | 07:00 | daily'],
    ['add task water plants every day', 'task | Water plants | 2026-12-20 | daily'],
    ['remind me every friday at 1 pm to call mom', 'reminder | Call mom | 2026-12-25 | 13:00 | weekly'],
    ['remind me on fridays at 5 pm to submit report', 'reminder | Submit report | 2026-12-25 | 17:00 | weekly'],
    ['প্রতি শুক্রবার দুপুর ১টায় মাকে ফোন করতে মনে করিয়ে দিও', 'reminder | মাকে ফোন করতে | 2026-12-25 | 13:00 | weekly'],
    ['remind me to pay rent on the 5th of every month', 'reminder | Pay rent | 2027-01-05 | monthly'],
    ['প্রতি মাসের ৫ তারিখে বাসা ভাড়া দিতে মনে করিয়ে দিও', 'reminder | বাসা ভাড়া দিতে | 2027-01-05 | monthly'],
  ])('%s', (s, expected) => expect(brief(s)).toEqual([expected]));

  it('saves the repeat with the task', () => {
    expect(saved('remind me every friday at 1 pm to call mom')).toMatchObject([{ type: 'addTask', value: { recurrence: 'weekly', dueDate: '2026-12-25', dueTime: '13:00' } }]);
  });

  it.each(['add task water plants every week', 'remind me every month to pay rent', 'প্রতি সপ্তাহে ঘর পরিষ্কার করতে মনে করিয়ে দিও'])('asks for the first day: %s', (s) => {
    const [d] = read(s);
    expect(d.date).toBeNull();
    expect(checkDraft(d, TODAY).issues.date).toBeTruthy();
  });

  it.each(['remind me every day until friday to take medicine', 'remind me every day except friday to walk', 'remind me every monday and every wednesday to go to gym', 'শুক্রবার ছাড়া প্রতিদিন হাঁটতে মনে করিয়ে দিও'])('asks when one task cannot repeat like that: %s', (s) => {
    expect(read(s)).toMatchObject([{ recurrence: 'none', date: null }]);
  });

  it.each(['add task write the daily report', 'add task buy monthly bus pass', 'remind me about the weekly meeting tomorrow', 'add task bi-weekly, report', 'remind me every 2 days to water plants'])('keeps the words of a title: %s', (s) => {
    expect(read(s)).toMatchObject([{ recurrence: 'none', title: expect.stringMatching(/daily|monthly|weekly|2 days/i) }]);
  });

  it('keeps two plans apart', () => {
    expect(brief('remind me to take medicine every day at 9 am and call mom tomorrow at 5 pm')).toEqual(['reminder | Take medicine | 2026-12-21 | 09:00 | daily', 'reminder | Call mom | 2026-12-21 | 17:00']);
    expect(brief('remind me to walk every friday and swim every saturday')).toEqual(['reminder | Walk | 2026-12-25 | weekly', 'reminder | Swim | 2026-12-26 | weekly']);
  });

  it('leaves an expense alone', () => {
    expect(brief('spent 50 taka on bus every day')).toEqual(['expense | Bus every day | 50 | 2026-12-20']);
  });
});

describe('a time from now', () => {
  it.each([
    ['remind me in 2 hours to call mom', 'reminder | Call mom | 2026-12-20 | 17:00'],
    ['remind me to call mom in 30 min', 'reminder | Call mom | 2026-12-20 | 15:30'],
    ['remind me in an hour to call mom', 'reminder | Call mom | 2026-12-20 | 16:00'],
    ['remind me in half an hour to call mom', 'reminder | Call mom | 2026-12-20 | 15:30'],
    ['remind me in one and a half hours to call mom', 'reminder | Call mom | 2026-12-20 | 16:30'],
    ['remind me in 1 hour 30 minutes to call mom', 'reminder | Call mom | 2026-12-20 | 16:30'],
    ['৩০ মিনিট পরে মাকে ফোন করতে মনে করিয়ে দিও', 'reminder | মাকে ফোন করতে | 2026-12-20 | 15:30'],
    ['দুই ঘণ্টা পর মাকে ফোন করতে মনে করিয়ে দিও', 'reminder | মাকে ফোন করতে | 2026-12-20 | 17:00'],
    ['আধা ঘণ্টা পর ওষুধ খেতে মনে করিয়ে দিও', 'reminder | ওষুধ খেতে | 2026-12-20 | 15:30'],
    ['দেড় ঘণ্টা পর ওষুধ খেতে মনে করিয়ে দিও', 'reminder | ওষুধ খেতে | 2026-12-20 | 16:30'],
    ['সাড়ে তিন ঘণ্টা পর ওষুধ খেতে মনে করিয়ে দিও', 'reminder | ওষুধ খেতে | 2026-12-20 | 18:30'],
    ['1 ghonta por ma ke call korte mone koriye dio', 'reminder | Ma ke call korte | 2026-12-20 | 16:00'],
  ])('%s', (s, expected) => expect(brief(s)).toEqual([expected]));

  it('goes past midnight', () => {
    expect(brief('remind me in 2 hours to call mom', '23:30')).toEqual(['reminder | Call mom | 2026-12-21 | 01:30']);
    expect(brief('remind me in 1 hour to call mom', '23:00')).toEqual(['reminder | Call mom | 2026-12-21 | 00:00']);
  });

  it.each(['remind me in 2 hours at 5 pm to call mom', 'remind me tomorrow in 2 hours to call mom'])('asks when two times are said: %s', (s) => {
    expect(checkDraft(read(s)[0], TODAY).issues.time).toBe('More than one time was mentioned. Pick one.');
  });

  it.each(['remind me tomorrow at 9 pm to watch the first 10 minutes of the film', 'remind me ৩০ মিনিট পর পর পানি খেতে'])('is not read from %s', (s) => {
    expect(read(s)[0].title).toMatch(/10 minutes|30 মিনিট/);
  });

  it('is read once the kind is picked on the card', () => {
    const [d] = read('meeting in 2 hours');
    expect(d.kind).toBeNull();
    expect(fillDay(asPlanned(d, 'reminder', TODAY)!, TODAY, '15:00')).toMatchObject({ kind: 'reminder', title: 'Meeting', date: TODAY, time: '17:00' });
    expect(asPlanned(read('rent 500')[0], 'task', TODAY)).toBeNull();
  });
});

describe('priority', () => {
  it.each([
    ['add task call bank urgent', 'task | Call bank | high'],
    ['add urgent task call bank', 'task | Call bank | high'],
    ['urgent: add task call bank', 'task | Call bank | high'],
    ["add task call bank, it's urgent", 'task | Call bank | high'],
    ['add task high priority call bank tomorrow', 'task | Call bank | 2026-12-21 | high'],
    ['add task call bank with low priority', 'task | Call bank | low'],
    ['জরুরি কাজ ব্যাংকে ফোন করা', 'task | ব্যাংকে ফোন করা | high'],
    ['remind me to call bank tomorrow at 5 pm urgent', 'reminder | Call bank | 2026-12-21 | 17:00 | high'],
    ['add task visit urgent care hospital', 'task | Visit urgent care hospital'],
    ['add task mark the mail as urgent', 'task | Mark the mail as urgent'],
    ['add task make list of top priority', 'task | Make list of top priority'],
    ['add task call mom, not urgent', 'task | Call mom not urgent'],
    ['add task urgent', 'task | Urgent'],
  ])('%s', (s, expected) => expect(brief(s)).toEqual([expected]));
});

describe('money spent and a reminder in one sentence', () => {
  it.each([
    ['bus 20 taka and remind me to call mom tomorrow', ['expense | Bus | 20 | 2026-12-20', 'reminder | Call mom | 2026-12-21']],
    ['বাস ২০ টাকা আর কাল মাকে ফোন করতে মনে করিয়ে দিও', ['expense | বাস | 20 | 2026-12-20', 'reminder | মাকে ফোন করতে | 2026-12-21']],
    ['lunch 150 taka, bus 20 taka and remind me to call mom tomorrow', ['expense | Lunch | 150 | 2026-12-20', 'expense | Bus | 20 | 2026-12-20', 'reminder | Call mom | 2026-12-21']],
    ['lunch 150 taka yesterday and remind me to call mom tomorrow', ['expense | Lunch | 150 | 2026-12-19', 'reminder | Call mom | 2026-12-21']],
    ['lunch 150 taka and remind me in 2 hours to call mom', ['expense | Lunch | 150 | 2026-12-20', 'reminder | Call mom | 2026-12-20 | 17:00']],
    ['bus 20 taka and add urgent task call bank', ['expense | Bus | 20 | 2026-12-20', 'task | Call bank | high']],
  ])('%s', (s, expected) => expect(brief(s)).toEqual(expected));

  it.each([
    'বিল ৫০০ টাকা, কাল দিতে মনে করিয়ে দিও', 'bill 500 taka, remind me to pay tomorrow', 'rice 400 taka and remind me to buy it tomorrow',
    'electricity bill 1200 taka remind me tomorrow', 'mom 500 taka and remind me to call her tomorrow', 'lunch 150 taka tomorrow and remind me to call mom',
  ])('does not count money that is not spent yet: %s', (s) => {
    expect(read(s)).toMatchObject([{ kind: 'reminder', title: expect.stringMatching(/\d/) }]);
  });
});
