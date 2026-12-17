import { joinParts, readHeard } from '../src/domain/parser/heard';

const TODAY = '2026-12-16';

function heard(...guesses: string[]) {
  const { text, result } = readHeard(guesses, TODAY);
  if (!result.ok) throw new Error(`unexpected rejection: ${result.error}`);
  return { text, drafts: result.drafts, only: result.drafts[0] };
}

describe('spoken quick command', () => {
  it('uses the first guess that leaves nothing open', () => {
    const { text, only } = heard('what medicine for 350 taka today', 'what medicine for 350 Taco today', 'bought medicine for 350 taka today');
    expect(text).toBe('bought medicine for 350 taka today');
    expect(only).toMatchObject({ kind: 'expense', amountText: '350', currency: 'BDT' });
  });

  it('reads "$" next to taka as taka', () => {
    expect(heard('spent $2,500 taka on groceries', 'spent $2,500 takaan groceries').only).toMatchObject({ amountText: '2500', currency: 'BDT', amountChoices: [] });
  });

  it('still asks when only "$" was heard', () => {
    const { only } = heard('I spent $500 on lunch today', 'I spend $500 on lunch today');
    expect(only.amountChoices.map((x) => x.currency).sort()).toEqual(['BDT', 'USD']);
  });

  it('asks when the guesses disagree on the amount', () => {
    const { only } = heard('আজ ২০০৫০০ টাকা বাজার খরচ', 'আজ ২৫০০ টাকা বাজার খরচ', 'আজ ২০০৫০০ টাকা বাজার খরচা');
    expect(only.amountText).toBe('');
    expect(only.amountChoices).toEqual([{ amountText: '200500', currency: 'BDT' }, { amountText: '2500', currency: 'BDT' }]);
  });

  it.each([
    [['আজ চা খেয়ে ৭ টাকা খরচ', 'আজ চা খেয়ে সাত টাকা খরচ', 'আজ চা খেয়ে ষাট টাকা খরচ']],
    [['আজ চা খেয়ে ৬০ টাকা খরচ', 'আজ চা খেয়ে ৭ টাকা খরচ']],
  ])('never settles 7 against 60 alone: %s', (guesses) => {
    const { only } = heard(...guesses);
    expect(only.amountText).toBe('');
    expect(only.amountChoices.map((x) => x.amountText).sort()).toEqual(['60', '7']);
  });

  it('does not take an amount from a later guess when the first had none', () => {
    const { text, only } = heard('আজ খাবারে আরেক হাজার টাকা খরচ', 'আজ খাবারে আর এক হাজার টাকা খরচ');
    expect(text).toBe('আজ খাবারে আরেক হাজার টাকা খরচ');
    expect(only.amountText).toBe('');
  });

  it('keeps asking am or pm even when a later guess has it', () => {
    expect(heard('remind me to call mom tomorrow at 8:30', 'remind me to call mom tomorrow at 8:30 a.m.').only.timeChoices).toEqual(['08:30', '20:30']);
  });

  it('hears "নানা ৬০০" as a correction', () => {
    const { drafts } = heard('আজ খাবারে ৫০০ টাকা খরচ নানা ৬০০ টাকা');
    expect(drafts).toHaveLength(1);
    expect(drafts[0].amountChoices.map((x) => x.amountText).sort()).toEqual(['500', '600']);
    expect(heard('আজ নানাকে নিয়ে খাবারে ৬০০ টাকা খরচ').text).toContain('নানাকে');
  });

  it('reads a time written with a loose colon', () => {
    const { drafts } = heard('কাল সকাল দশটায় মিটিং আর বিকাল ৪ :০০ টায় ডাক্তার মনে করিয়ে দিও');
    expect(drafts.map((d) => d.time)).toEqual(['10:00', '16:00']);
  });

  it('knows the spelling রিক্সা', () => {
    expect(heard('আজ রিক্সা ৬০ টাকা খরচ').only.category).toBe('Transport');
    expect(heard('আজ রিক্সায় ৬০ টাকা খরচ').only.category).toBe('Transport');
  });

  it('skips a guess that is not a command', () => {
    expect(heard('hello mother', 'spent 40 taka on bus today').text).toBe('spent 40 taka on bus today');
  });

  it('compares every entry with its own guesses', () => {
    const { drafts } = heard('spent 15 taka on tea and 220 taka on lunch today', 'spent 50 taka on tea and 220 taka on lunch today');
    expect(drafts.map((d) => d.amountChoices.map((x) => x.amountText))).toEqual([['15', '50'], []]);
    expect(drafts[1].amountText).toBe('220');
  });

  it('keeps the first guess when no other is better', () => {
    expect(heard('remind me to call mom tomorrow at 5:00 p.m.', 'remind me to call mum tomorrow at 5:00 p.m.').text).toBe('remind me to call mom tomorrow at 5:00 p.m.');
    expect(heard('spent 40 taka on bus and 220 taka on lunch today', 'spent 40 taka on bus today').drafts).toHaveLength(2);
  });

  it('rejects speech it cannot use', () => {
    expect(readHeard(['hello how are you'], TODAY).result.ok).toBe(false);
    expect(readHeard([' ', ''], TODAY)).toMatchObject({ text: '', result: { ok: false } });
    expect(readHeard([], TODAY).result.ok).toBe(false);
  });
});

describe('a sentence spoken with pauses', () => {
  const heardInParts = (...parts: string[][]) => {
    const { result } = readHeard(joinParts(parts), TODAY);
    return result.ok ? result.drafts : [];
  };

  it('joins the best guesses first and changes one part at a time', () => {
    expect(joinParts([['a', 'b'], [' c', 'd', 'e']])).toEqual(['a c', 'b c', 'a d', 'a e']);
    expect(joinParts([['a', 'b']])).toEqual(['a', 'b']);
    expect(joinParts([])).toEqual(['']);
  });

  it('keeps the number of guesses small', () => {
    expect(joinParts(Array.from({ length: 6 }, () => ['a', 'b', 'c', 'd', 'e']))).toHaveLength(9);
  });

  it('reads the whole sentence', () => {
    const drafts = heardInParts(['আজ রিকশা ৬০ টাকা খরচ কাল রাত'], ['আটটায় মাকে ফোন করার কথা মনে করিয়ে দিও']);
    expect(drafts).toMatchObject([{ kind: 'expense', amountText: '60' }, { kind: 'reminder', time: '20:00' }]);
    expect(heardInParts(['আজ খাবারে দুই হাজার'], ['পাঁচশ টাকা খরচ'])[0].amountText).toBe('2500');
  });

  it('asks when a pause cut an amount in two', () => {
    const [draft] = heardInParts(['I spent 200'], ['50 taka on lunch today']);
    expect(draft.amountText).toBe('');
    expect(draft.questions.amount).toBeTruthy();
  });

  it('compares amounts inside one part', () => {
    const drafts = heardInParts(['spent 40 taka on bus and 200', 'spent 40 taka on bus and 220'], ['taka on lunch today']);
    expect(drafts[0].amountText).toBe('40');
    expect(drafts[1].amountChoices.map((x) => x.amountText)).toEqual(['200', '220']);
  });
});
