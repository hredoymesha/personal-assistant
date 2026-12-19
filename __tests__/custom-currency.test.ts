import { expensesToCsv, parseExpenseCsv } from '../src/domain/csv';
import { currenciesInUse } from '../src/domain/currencyUse';
import { previewDailyExpenseCsv } from '../src/domain/expenseSheet';
import {
  MAX_CUSTOM_CURRENCIES, formatMoney, isKnownCurrency, normalizeCurrencyCode, parseMoney, toDecimalString, totalsByCurrency,
} from '../src/domain/money';
import { checkDraft } from '../src/domain/parser/draft';
import { parseCommand } from '../src/domain/parser/parse';
import { sampleData } from '../src/domain/sample';
import { netDebt } from '../src/domain/summaries';
import { createTrashRecord } from '../src/domain/trash';
import type { AppData, Expense } from '../src/domain/types';
import { validateAppData, validateExpense, validateSettings } from '../src/domain/validation';
import { makeBackupPlaintext } from '../src/storage/backup';
import { parseData } from '../src/storage/repository';

const TODAY = '2026-12-04';

function inCurrency(code: string, register = true): AppData {
  const data = sampleData(TODAY, code);
  if (register) data.settings.customCurrencies = [code];
  return data;
}

const expense = (over: Partial<Expense> = {}): Expense => ({
  id: 'e1', amountMinor: 12345, currency: 'KWD', category: 'Food', note: '', date: TODAY,
  walletId: null, originalText: null, sample: false, ...over,
});

describe('Custom currency codes', () => {
  it('are trimmed, upper-cased and limited to 2-8 letters', () => {
    expect(normalizeCurrencyCode(' kwd ')).toBe('KWD');
    expect(normalizeCurrencyCode('Btc')).toBe('BTC');
    expect(normalizeCurrencyCode('points')).toBe('POINTS');
    expect(normalizeCurrencyCode('usd')).toBe('USD');
    for (const bad of ['', '   ', 'K', 'ABCDEFGHI', '$$', '12', 'K W D', 'US$', 'টাকা', 'k-w']) {
      expect(normalizeCurrencyCode(bad)).toBeNull();
    }
  });

  it('are known only once added, while built-in codes always are', () => {
    expect(isKnownCurrency('KWD')).toBe(false);
    expect(isKnownCurrency('KWD', ['KWD'])).toBe(true);
    expect(isKnownCurrency('kwd', ['kwd'])).toBe(false);
    expect(isKnownCurrency('BDT', [])).toBe(true);
  });

  it('format and parse with 2 decimals and the code as prefix', () => {
    expect(formatMoney(123456, 'KWD')).toBe('KWD 1,234.56');
    expect(formatMoney(-5, 'BTC')).toBe('-BTC 0.05');
    expect(toDecimalString(123456, 'KWD')).toBe('1234.56');
    expect(parseMoney('1,234.56', 'KWD')).toBe(123456);
    expect(parseMoney('1.234', 'KWD')).toBeNull();
  });

  it('are totalled separately from other currencies', () => {
    const totals = totalsByCurrency([
      { amountMinor: 100, currency: 'KWD' }, { amountMinor: 250, currency: 'KWD' }, { amountMinor: 999, currency: 'BDT' },
    ]);
    expect(totals).toEqual({ KWD: 350, BDT: 999 });
    const data = inCurrency('NZD');
    const nzd = netDebt(data, 'NZD');
    expect(nzd.owedToMe + nzd.iOwe).toBeGreaterThan(0);
    expect(netDebt(data, 'BDT')).toEqual({ owedToMe: 0, iOwe: 0 });
  });
});

describe('Settings with custom currencies', () => {
  const base = { theme: 'system', language: 'en' };

  it('accept a default currency that was added', () => {
    expect(validateSettings({ ...base, currency: 'KWD', customCurrencies: ['KWD', 'BTC'] }).ok).toBe(true);
    expect(validateSettings({ ...base, currency: 'BDT', customCurrencies: [] }).ok).toBe(true);
    expect(validateSettings({ ...base, currency: 'KWD' }).ok).toBe(false);
    expect(validateSettings({ ...base, currency: 'KWD', customCurrencies: ['BTC'] }).ok).toBe(false);
  });

  it('reject malformed lists', () => {
    const tooMany = Array.from({ length: MAX_CUSTOM_CURRENCIES + 1 }, (_, i) => `ZZ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`);
    for (const customCurrencies of [['kwd'], ['KWD', 'KWD'], ['USD'], ['K1'], 'KWD', [42], ['constructor'], tooMany]) {
      expect(validateSettings({ ...base, currency: 'BDT', customCurrencies }).ok).toBe(false);
    }
  });
});

describe('Records in a custom currency', () => {
  it('validate in every collection once the currency is added', () => {
    const data = inCurrency('KWD');
    const money = [
      ...data.expenses, ...data.goals, ...data.debts, ...data.wallets, ...data.messGroups,
      ...data.dailyExpenseSheets, ...data.dailyExpenseEntries,
      ...(data.cycleBills ?? []), ...(data.cyclePayments ?? []), ...(data.cycleIncomes ?? []),
    ];
    expect(money.length).toBeGreaterThan(10);
    expect(money.every((item) => item.currency === 'KWD')).toBe(true);
    const result = validateAppData(data);
    if (!result.ok) throw new Error(result.error);
    expect(result.value.settings.customCurrencies).toEqual(['KWD']);
  });

  it('are refused when the currency was never added', () => {
    expect(validateAppData(inCurrency('KWD', false)).ok).toBe(false);
    expect(validateExpense(expense()).ok).toBe(false);
    expect(validateExpense(expense(), ['KWD']).ok).toBe(true);
  });

  it('keep old data without the new setting valid', () => {
    const data = sampleData(TODAY);
    expect('customCurrencies' in data.settings).toBe(false);
    expect(validateAppData(data).ok).toBe(true);
  });

  it('survive a backup round trip, as on a second device', () => {
    const data = inCurrency('BTC');
    const restored = parseData(makeBackupPlaintext(data));
    if (!restored.ok) throw new Error(restored.error);
    expect(restored.data.settings).toMatchObject({ currency: 'BTC', customCurrencies: ['BTC'] });
    expect(restored.data.expenses.map((e) => [e.amountMinor, e.currency])).toEqual(data.expenses.map((e) => [e.amountMinor, e.currency]));
  });

  it('are counted as in use, including items in Trash', () => {
    const data = sampleData(TODAY);
    data.settings.customCurrencies = ['KWD'];
    expect(currenciesInUse(data).has('KWD')).toBe(false);
    data.trash = [createTrashRecord('expense', expense(), 'e1', 'Food', 'KWD')];
    expect(currenciesInUse(data).has('KWD')).toBe(true);
    expect(validateAppData(data).ok).toBe(true);
    data.settings.customCurrencies = [];
    data.trash = [];
    data.expenses = [...data.expenses, expense()];
    expect(currenciesInUse(data).has('KWD')).toBe(true);
    expect(validateAppData(data).ok).toBe(false);
  });
});

describe('CSV with a custom currency', () => {
  it('exports and imports expenses back unchanged', () => {
    const rows = parseExpenseCsv(expensesToCsv([expense(), expense({ id: 'e2', amountMinor: 50, currency: 'BDT' })]), 'BDT', ['KWD']);
    expect(rows.map((r) => r.error)).toEqual([undefined, undefined]);
    expect(rows.map((r) => [r.expense?.amountMinor, r.expense?.currency])).toEqual([[12345, 'KWD'], [50, 'BDT']]);
    expect(validateExpense({ ...rows[0].expense!, id: 'x', sample: false, originalText: null }, ['KWD']).ok).toBe(true);
  });

  it('refuses a currency that was not added, and uses a custom default', () => {
    const csv = 'date,amount,currency\n2026-12-01,5,kwd\n2026-12-01,7,';
    const [unknown, fallback] = parseExpenseCsv(csv, 'BTC', ['BTC']);
    expect(unknown.error).toMatch(/Unknown currency "KWD"/);
    expect(fallback.expense).toMatchObject({ amountMinor: 700, currency: 'BTC' });
    expect(parseExpenseCsv(csv, 'BTC', ['BTC', 'KWD'])[0].expense?.currency).toBe('KWD');
  });

  it('works the same in a daily expense sheet', () => {
    const csv = 'date,amount,currency,category\n2026-12-01,2.50,nzd,Lunch';
    expect(previewDailyExpenseCsv(csv, 'BDT')[0].error).toMatch(/Unknown currency/);
    expect(previewDailyExpenseCsv(csv, 'BDT', [], [], ['NZD'])[0].entry).toMatchObject({ amountMinor: 250, currency: 'NZD' });
  });
});

describe('Typed commands with a custom currency', () => {
  const currencyOf = (text: string, custom: string[]) => {
    const result = parseCommand(text, TODAY, custom);
    return result.ok ? [result.draft.amountText, result.draft.currency] : null;
  };

  it('read an added code written before or after the amount', () => {
    expect(currencyOf('lunch 5.25 kwd today', ['KWD'])).toEqual(['5.25', 'KWD']);
    expect(currencyOf('spent KWD 12 on taxi today', ['KWD'])).toEqual(['12', 'KWD']);
    expect(currencyOf('lunch 250 taka today', ['KWD'])).toEqual(['250', 'BDT']);
  });

  it('never guess a code that was not added', () => {
    expect(currencyOf('lunch 5 kwd today', [])).toEqual(['5', null]);
  });

  it('ask when a built-in and a custom amount are both written', () => {
    const result = parseCommand('lunch 5 kwd and 250 taka today', TODAY, ['KWD']);
    expect(result.ok && result.draft.questions.amount).toMatch(/Two amounts were found/);
  });

  it('pass the draft check only when the currency is added', () => {
    const parsed = parseCommand('lunch 5 kwd today', TODAY, ['KWD']);
    if (!parsed.ok) throw new Error(parsed.error);
    const draft = { ...parsed.draft, kind: 'expense' as const, category: 'Food' };
    expect(checkDraft(draft, TODAY, ['KWD']).action).toMatchObject({ type: 'addExpense', value: { amountMinor: 500, currency: 'KWD' } });
    expect(checkDraft(draft, TODAY).issues.currency).toBe('That currency is not supported.');
  });
});
