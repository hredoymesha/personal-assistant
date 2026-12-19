import { joinParts, readHeard, readParts } from '../src/domain/parser/heard';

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
    const { text, only } = heard('আজ খাবারে অনেক টাকা খরচ', 'আজ খাবারে এক হাজার টাকা খরচ');
    expect(text).toBe('আজ খাবারে অনেক টাকা খরচ');
    expect(only.amountText).toBe('');
    // "another thousand" is still a thousand
    expect(heard('আজ খাবারে আরেক হাজার টাকা খরচ').only.amountText).toBe('1000');
  });

  it('keeps asking am or pm even when a later guess has it', () => {
    expect(heard('remind me to call mom tomorrow at 8:30', 'remind me to call mom tomorrow at 8:30 a.m.').only.timeChoices).toEqual(['08:30', '20:30']);
  });

  it('hears "নানা ৬০০" as a correction', () => {
    const { drafts } = heard('আজ খাবারে ৫০০ টাকা খরচ নানা ৬০০ টাকা');
    expect(drafts).toHaveLength(1);
    expect(drafts[0].amountChoices.map((x) => x.amountText)).toEqual(['600', '500']);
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

describe('an amount cut by a pause', () => {
  const paused = (...parts: string[]) => {
    const { result } = readParts(parts.map((x) => [x]), TODAY);
    return result.ok ? result.drafts : [];
  };
  const choices = (...parts: string[]) => paused(...parts).map((d) => [d.amountText, ...d.amountChoices.map((x) => x.amountText)]);

  it('offers the sum first when the halves can form one number', () => {
    expect(choices('I spent 200', '20 taka on lunch today')).toEqual([['', '220', '200', '20']]);
    expect(choices('আজ খাবারে ২০০০', '৫০০ টাকা খরচ')).toEqual([['', '2500', '2000', '500']]);
    expect(choices('spent 40 taka on bus and 200', '20 taka on lunch today')).toEqual([['40'], ['', '220', '200', '20']]);
  });

  it('offers the sum when only a later guess has the second half', () => {
    const { result } = readParts([['I spent 200'], ['taka on lunch today', '20 taka on lunch today']], TODAY);
    expect(result.ok && result.drafts[0].amountChoices.map((x) => x.amountText)).toEqual(['220', '200', '20']);
  });

  it('joins "5" and "00"', () => {
    expect(choices('I spent 5', '00 taka on lunch today')).toEqual([['500']]);
    expect(choices('আজ খাবারে ৫', '০০ টাকা খরচ')).toEqual([['500']]);
  });

  it('does not add up two separate amounts', () => {
    expect(choices('I spent 500', '600 taka on lunch today')).toEqual([['', '500', '600']]);
    expect(choices('I spent 100', '120 taka on lunch today')).toEqual([['', '100', '120']]);
  });

  it('asks when the rest of the amount may be lost', () => {
    const [bus, lunch] = paused('spent 40 taka on bus and 200', 'taka on lunch today');
    expect(bus.amountText).toBe('40');
    expect(lunch).toMatchObject({ amountText: '', amountChoices: [{ amountText: '200', currency: 'BDT' }] });
    expect(lunch.questions.amount).toContain('paused');
    expect(choices('আজ খাবারে দুই হাজার', 'টাকা খরচ')).toEqual([['', '2000']]);
  });

  it('leaves pauses elsewhere alone', () => {
    expect(choices('I spent', '220 taka on lunch today')).toEqual([['220']]);
    expect(choices('spent 40 taka on bus today', 'and 50 taka on tea')).toEqual([['40'], ['50']]);
    expect(choices('আজ বাজারে দেড়', 'হাজার টাকা খরচ')).toEqual([['1500']]);
    expect(paused('remind me to call mom tomorrow at 8', 'pm')[0]).toMatchObject({ kind: 'reminder', time: '20:00' });
  });
});

describe('a time lost at a pause', () => {
  const last = (...parts: string[]) => {
    const { result } = readParts(parts.map((x) => [x]), TODAY);
    return result.ok ? result.drafts[result.drafts.length - 1] : null;
  };

  it('asks for it instead of saving a reminder without a time', () => {
    for (const parts of [
      ['আজ রিকশা ষাট টাকা খরচ কাল রাত', 'মাকে ফোন করার কথা মনে করিয়ে দিও'],
      ['কাল সকাল দশটায় মিটিং আর বিকাল ৪', 'ডাক্তার মনে করিয়ে দিও'],
      ['remind me tomorrow evening', 'to call mom'],
    ]) {
      const d = last(...parts);
      expect(d).toMatchObject({ kind: 'reminder', time: null });
      expect(d?.questions.time).toContain('paused');
    }
  });

  it('stays quiet when the time was heard', () => {
    expect(last('কাল রাত', 'আটটায় মাকে ফোন করার কথা মনে করিয়ে দিও')).toMatchObject({ time: '20:00', questions: {} });
    expect(last('কাল রাত আটটায়', 'মাকে ফোন করার কথা মনে করিয়ে দিও')).toMatchObject({ time: '20:00', questions: {} });
    expect(last('remind me tomorrow at 8 in the evening', 'to call mom')).toMatchObject({ time: '20:00', questions: {} });
  });
});

describe('words the service mishears', () => {
  it('reads আসি টাকা as 80', () => {
    expect(heard('আজ রিকশায় আসি টাকা খরচ').only.amountText).toBe('80');
    expect(readHeard(['আমি কাল আসি'], TODAY).result.ok).toBe(false);
  });

  it('reads ঊন চল্লিশ as 39', () => {
    expect(heard('আজ চা ঊন চল্লিশ টাকা খরচ').only.amountText).toBe('39');
    expect(heard('আজ চা ঊনো পঞ্চাশ টাকা খরচ').only.amountText).toBe('49');
    expect(heard('আজ চা উন ষাট টাকা খরচ').only.amountText).toBe('59');
    expect(heard('আজ চা চল্লিশ টাকা খরচ').only.amountText).toBe('40');
  });

  it('hears নানা as a correction before number words, but not as grandfather', () => {
    expect(heard('আজ খাবারে ৫০০ টাকা খরচ নানা ছয়শ টাকা').only.amountChoices.map((x) => x.amountText)).toEqual(['600', '500']);
    expect(heard('খরচ হয়েছে ৪০০ নানা, ৫০০ টাকা').only.amountChoices.map((x) => x.amountText)).toEqual(['500', '400']);
    expect(heard('আজ আমার নানা এক হাজার টাকা খরচ করেছে').only.amountText).toBe('1000');
  });

  it('reads "taco" after a number as taka', () => {
    expect(heard('spent 70 taco on rickshaw today').only).toMatchObject({ amountText: '70', currency: 'BDT', title: 'Rickshaw' });
  });

  it('asks whether 17 was 70, but not for Bangla', () => {
    const { only } = heard('spent 17 taka on tea today');
    expect(only.amountChoices.map((x) => x.amountText)).toEqual(['17', '70']);
    expect(only.amountText).toBe('');
    expect(heard('আজ চা ১৭ টাকা খরচ').only.amountText).toBe('17');
    expect(heard('spent 12 taka on tea today').only.amountText).toBe('12');
  });

  it('prefers a guess with a verb to one read from the price alone', () => {
    expect(heard('what medicine 350 taka', 'bought medicine 350 taka').only).toMatchObject({ kind: 'expense', title: 'Medicine', amountText: '350' });
  });
});
