import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSaveLock, DOUBLE_TAP_MS } from '../src/ui/useSaveLock';

const source = (file: string) => readFileSync(join(__dirname, '..', 'src', file), 'utf8');

describe('One save for a double tap', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const slowSave = (stored: string[], ms: number) => () => new Promise<void>((resolve) => {
    setTimeout(() => { stored.push('entry'); resolve(); }, ms);
  });

  it('drops a second tap in the same instant', async () => {
    const stored: string[] = [];
    const run = createSaveLock(() => {});
    void run(slowSave(stored, 50));
    void run(slowSave(stored, 50));
    await jest.advanceTimersByTimeAsync(2000);
    expect(stored).toHaveLength(1);
  });

  it('drops a tap during a save that takes long', async () => {
    const stored: string[] = [];
    const run = createSaveLock(() => {});
    void run(slowSave(stored, 9000));
    await jest.advanceTimersByTimeAsync(8000);
    void run(slowSave(stored, 9000));
    await jest.advanceTimersByTimeAsync(20000);
    expect(stored).toHaveLength(1);
  });

  it('drops the second tap that finds the form saved and empty', async () => {
    const run = createSaveLock(() => {});
    let amount = '111';
    const errors: string[] = [];
    const save = async () => { if (!amount) errors.push('Invalid amount'); else amount = ''; };
    await run(save);
    await jest.advanceTimersByTimeAsync(200);
    await run(save);
    expect(errors).toEqual([]);
  });

  it('saves two equal entries made one after the other', async () => {
    const stored: string[] = [];
    const run = createSaveLock(() => {});
    void run(slowSave(stored, 50));
    await jest.advanceTimersByTimeAsync(50 + DOUBLE_TAP_MS);
    void run(slowSave(stored, 50));
    await jest.advanceTimersByTimeAsync(50);
    expect(stored).toHaveLength(2);
  });

  it('can save again after a save that failed', async () => {
    const run = createSaveLock(() => {});
    await expect(run(async () => { throw new Error('disk full'); })).rejects.toThrow('disk full');
    await jest.advanceTimersByTimeAsync(DOUBLE_TAP_MS);
    const save = jest.fn(async () => {});
    await run(save);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('tells the button when a save starts and ends, once', async () => {
    const seen: boolean[] = [];
    const run = createSaveLock((saving) => seen.push(saving));
    void run(slowSave([], 50));
    void run(slowSave([], 50));
    await jest.advanceTimersByTimeAsync(50);
    expect(seen).toEqual([true, false]);
  });

  it.each([
    ['ui/Wallets.tsx', ['createWallet', 'saveEntry', 'saveTransfer', 'saveEntryEdit']],
    ['ui/Mess.tsx', ['createGroup', 'saveMember', 'createMeal', 'createExpense']],
    ['ui/DailyExpenseSheet.tsx', ['createSheet', 'saveSheetName', 'addField', 'importPreview']],
    ['ui/DailyEntryForm.tsx', ['saveEntry']],
    ['app/cycle.tsx', ['saveOverride', 'handleCreateBill', 'handleRecordPayment', 'handleAddIncome', 'addGroup', 'saveGroupName']],
    ['app/money.tsx', ['saveEdit']],
  ])('%s saves only through the lock', (file, saves) => {
    const text = source(file);
    for (const save of saves) {
      expect(text).toContain(`async function ${save}(`);
      const calls = text.split(new RegExp(`(?<!function )\\b${save}\\b`)).slice(0, -1);
      expect(calls.length).toBeGreaterThan(0);
      for (const before of calls) expect(before).toMatch(/\brun\w*\((\(\) => )?$/);
    }
  });
});
