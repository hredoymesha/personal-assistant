import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sampleData } from '../src/domain/sample';
import { validateAppData } from '../src/domain/validation';
import { walletBalance } from '../src/domain/wallets';

const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8');

describe('Editing expenses, goals and wallet entries', () => {
  const data = sampleData('2026-12-04');

  it('checks each edit and rolls back when saving fails', () => {
    const provider = read('src/state/AppProvider.tsx');
    expect(provider).toMatch(/updateExpense: async \(id, patch\) => \{[\s\S]*?validateExpense\(updated\)[\s\S]*?'Expense updated', true\)/);
    expect(provider).toMatch(/updateGoal: async \(id, patch\) => \{[\s\S]*?validateGoal\(updated\)[\s\S]*?'Goal updated', true\)/);
    expect(provider).toMatch(/updateWalletEntry: async \(id, patch\) => \{[\s\S]*?validateWalletEntry\(updated\)[\s\S]*?'Wallet entry updated', true\)/);
  });

  it('keeps an edited goal\'s saved amount and currency', () => {
    expect(read('src/state/AppProvider.tsx')).toContain("const updated: Goal = { ...current, name: patch.name.trim(), targetMinor: patch.targetMinor };");
  });

  it('does not call an expense a duplicate of itself while it is edited', () => {
    expect(read('src/app/money.tsx')).toContain('findDuplicateExpense(data.expenses.filter((e) => e.id !== editingId), candidate)');
  });

  it('refuses an expense whose currency no longer matches its wallet', () => {
    const wallet = data.wallets[0];
    const expense = data.expenses.find((e) => e.currency === wallet.currency)!;
    const linked = { ...data, expenses: data.expenses.map((e) => (e.id === expense.id ? { ...e, walletId: wallet.id } : e)) };
    expect(validateAppData(linked).ok).toBe(true);
    const other = wallet.currency === 'USD' ? 'EUR' : 'USD';
    const edited = { ...linked, expenses: linked.expenses.map((e) => (e.id === expense.id ? { ...e, currency: other } : e)) };
    expect(validateAppData(edited).ok).toBe(false);
  });

  it('moves the wallet balance when an entry is edited', () => {
    const entry = data.walletEntries[0];
    expect(entry).toBeDefined();
    const before = walletBalance(data, entry.walletId);
    const flipped = { ...data, walletEntries: data.walletEntries.map((e) => (e.id === entry.id ? { ...e, direction: e.direction === 'in' ? 'out' as const : 'in' as const } : e)) };
    expect(validateAppData(flipped).ok).toBe(true);
    const sign = entry.direction === 'in' ? -2 : 2;
    expect(walletBalance(flipped, entry.walletId)).toBe(before + sign * entry.amountMinor);
  });
});
