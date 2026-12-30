import { addDays, compareStr, monthTitle } from './dates';
import {
  normalizeDigits,
  percent,
  sumCurrencyAmounts,
  sumMinor,
  toCurrencyAmount,
  toDecimalString,
  totalsByCurrency,
  type CurrencyAmount,
  type Minor,
  type SupportedCurrency,
} from './money';
import type { AppData, Expense, Goal, MessExpense, Task } from './types';

export const activeTasks = (tasks: Task[]) => tasks.filter((t) => !t.deletedAt);

export function isOverdueTask(task: Task, today: string): boolean {
  return !task.done && !task.sample && !task.deletedAt && task.dueDate !== null && task.dueDate < today;
}

const byDueTime = (a: Task, b: Task) => compareStr(a.dueDate! + (a.dueTime ?? ''), b.dueDate! + (b.dueTime ?? ''));

export function tasksDueOn(tasks: Task[], today: string): Task[] {
  return activeTasks(tasks).filter((t) => !t.done && t.dueDate !== null && t.dueDate <= today).sort(byDueTime);
}

export function upcomingTasks(tasks: Task[], today: string, days = 7): Task[] {
  const end = addDays(today, days);
  return activeTasks(tasks)
    .filter((t) => !t.done && t.dueDate !== null && t.dueDate > today && t.dueDate <= end)
    .sort(byDueTime);
}

export const TASK_FILTERS = ['All', 'Overdue', 'Today', 'Upcoming', 'Done'] as const;
export type TaskFilter = (typeof TASK_FILTERS)[number];

const byDueDate = (a: Task, b: Task) => compareStr(a.dueDate ?? '9999', b.dueDate ?? '9999');

/** Every task is in All and in one other list; one without a date waits at the end of Upcoming. */
export function filterTasks(tasks: Task[], filter: TaskFilter, today: string): Task[] {
  const active = activeTasks(tasks);
  switch (filter) {
    case 'All': return active.sort((a, b) => Number(a.done) - Number(b.done) || byDueDate(a, b));
    case 'Overdue': return tasksDueOn(tasks, today).filter((t) => isOverdueTask(t, today)).reverse();
    case 'Today': return tasksDueOn(tasks, today).filter((t) => !isOverdueTask(t, today));
    case 'Upcoming': return active.filter((t) => !t.done && (t.dueDate === null || t.dueDate > today))
      .sort((a, b) => byDueDate(a, b) || compareStr(a.dueTime ?? '', b.dueTime ?? ''));
    case 'Done': return active.filter((t) => t.done).sort((a, b) => compareStr(b.dueDate ?? '', a.dueDate ?? ''));
  }
}

// newId() puts Date.now() in base 36 (8 characters) right after the prefix. Sample and older ids give ''.
const addedAt = (id: string) => /_([0-9a-z]{8})[0-9a-z]+$/.exec(id)?.[1] ?? '';

/** Latest date first; on the same day the one added last comes first, also after an Undo or a Trash restore. */
export function newestFirst<T extends { date: string; id: string }>(items: T[]): T[] {
  return [...items].reverse().sort((a, b) => compareStr(b.date, a.date) || compareStr(addedAt(b.id), addedAt(a.id)));
}

/** Wallet activity in the same order as Expenses, so something just added is never cut off by the limit. */
export function latestActivity<T extends { date: string; recordId: string }>(items: T[], limit: number): T[] {
  return [...items].reverse().sort((a, b) => compareStr(b.date, a.date) || compareStr(addedAt(b.recordId), addedAt(a.recordId))).slice(0, limit);
}

// A transfer shows in both of its wallets but is one record.
export const countRecords = (items: { recordId: string }[]): number => new Set(items.map((item) => item.recordId)).size;

/** Oldest first, so a goal restored from Trash goes back to its place. */
export function goalsOldestFirst(goals: Goal[]): Goal[] {
  return [...goals].sort((a, b) => compareStr(addedAt(a.id), addedAt(b.id)));
}

export function recentExpenses(expenses: Expense[], n = 5): Expense[] {
  return newestFirst(expenses).slice(0, n);
}

/** `messName` is set on a mess expense. */
export type TrackedExpense = Expense & { messName?: string };
export type ExpenseGroup = { key: string; items: TrackedExpense[]; totals: [string, Minor][] };
export type ExpenseYear = ExpenseGroup & { months: ExpenseGroup[] };

const groupBy = (sorted: TrackedExpense[], length: number): ExpenseGroup[] => {
  const groups = new Map<string, TrackedExpense[]>();
  for (const e of sorted) {
    const key = e.date.slice(0, length);
    const items = groups.get(key);
    if (items) items.push(e); else groups.set(key, [e]);
  }
  return [...groups].map(([key, items]) => ({ key, items, totals: Object.entries(totalsByCurrency(items)) }));
};

/** Years and their months in the order of the list; months without an expense are left out. */
export function expenseYears(sorted: TrackedExpense[]): ExpenseYear[] {
  return groupBy(sorted, 4).map((year) => ({ ...year, months: groupBy(year.items, 7) }));
}

// Kept per record, so typing in the search box does not build the text of every expense again.
const searchTexts = new WeakMap<Expense, string>();
export const forSearch = (text: string) => normalizeDigits(text.normalize('NFC')).replace(/(\d),(?=\d)/g, '$1').toLowerCase();

function searchText(e: TrackedExpense): string {
  let text = searchTexts.get(e);
  if (text === undefined) {
    text = forSearch(`${e.category} ${noteWithMess(e)} ${e.date} ${monthTitle(e.date)} ${toDecimalString(e.amountMinor, e.currency)} ${e.currency}`);
    searchTexts.set(e, text);
  }
  return text;
}

export const searchWords = (query: string) => forSearch(query).split(/\s+/).filter(Boolean);

/** Every word has to be in the category, note, date or amount. */
export function searchExpenses(expenses: TrackedExpense[], query: string): TrackedExpense[] {
  const words = searchWords(query);
  return words.length ? expenses.filter((e) => words.every((word) => searchText(e).includes(word))) : expenses;
}

/** Regular expenses plus mess expenses paid from one of the user's wallets. */
export function trackedExpensesForTotals(data: Pick<AppData, 'expenses' | 'messExpenses' | 'messGroups'>): TrackedExpense[] {
  const ownMessExpenses = data.messExpenses.filter((expense) => expense.walletId !== null).map((expense): TrackedExpense => {
    const group = data.messGroups.find((item) => item.id === expense.groupId);
    if (!group) throw new Error(`Mess expense ${expense.id} refers to a missing group`);
    return {
      id: expense.id,
      amountMinor: expense.amountMinor,
      currency: group.currency,
      category: expense.category,
      note: expense.note,
      date: expense.date,
      walletId: expense.walletId,
      originalText: null,
      sample: false,
      messName: group.name,
    };
  });
  return [...data.expenses, ...ownMessExpenses];
}

/** "Rice (Mirpur mess)", or just the mess for one without a note. */
export function noteWithMess(e: TrackedExpense): string {
  if (e.messName === undefined) return e.note;
  return e.note.trim() ? `${e.note} (${e.messName})` : e.messName;
}

/** Totals for the month containing `today` ("YYYY-MM"), per currency. */
export function monthTotals(expenses: Expense[], today: string): Record<string, Minor> {
  const ym = today.slice(0, 7);
  return totalsByCurrency(expenses.filter((e) => e.date.startsWith(ym)));
}

export function categoryTotals(expenses: Expense[], currency: string): { category: string; total: Minor }[] {
  const m = new Map<string, Minor>();
  for (const e of expenses) {
    if (e.currency === currency) m.set(e.category, sumMinor([m.get(e.category) ?? 0, e.amountMinor]));
  }
  return [...m].map(([category, total]) => ({ category, total })).sort((a, b) => b.total - a.total);
}

/** Total for one category in one currency. */
export function categoryCurrencyTotal<C extends SupportedCurrency>(
  expenses: Expense[],
  category: string,
  currency: C,
): CurrencyAmount<C> {
  const matching = expenses
    .filter((e) => e.category === category && e.currency === currency)
    .map((e) => toCurrencyAmount(e.amountMinor, currency));
  return sumCurrencyAmounts(matching, currency);
}

export const goalProgress = (g: Goal) => percent(g.savedMinor, g.targetMinor);

export function netDebt(data: AppData, currency: string): { owedToMe: Minor; iOwe: Minor } {
  let owedToMe = 0, iOwe = 0;
  for (const d of data.debts) {
    if (d.currency !== currency) continue;
    const open = d.amountMinor - d.paidMinor;
    if (d.direction === 'owed_to_me') owedToMe = sumMinor([owedToMe, open]);
    else iOwe = sumMinor([iOwe, open]);
  }
  return { owedToMe, iOwe };
}

function assertValidCategory(category: unknown, label: string): string {
  if (typeof category !== 'string' || !category.trim()) {
    throw new Error(`${label} is required and cannot be empty.`);
  }
  const trimmed = category.trim();
  if (trimmed.length > 40) {
    throw new Error(`${label} cannot exceed 40 characters.`);
  }
  return trimmed;
}

/** Moves expenses from one category to another. Returns a new array. */
export function replaceExpenseCategory(
  expenses: Expense[],
  sourceCategory: string,
  targetCategory: string,
): Expense[] {
  const source = assertValidCategory(sourceCategory, 'Source category');
  const target = assertValidCategory(targetCategory, 'Target category');
  if (source === target) return [...expenses];
  return expenses.map((item) => (item.category === source ? { ...item, category: target } : item));
}

/** Same as replaceExpenseCategory, for mess expenses. */
export function replaceMessExpenseCategory(
  expenses: MessExpense[],
  sourceCategory: string,
  targetCategory: string,
): MessExpense[] {
  const source = assertValidCategory(sourceCategory, 'Source category');
  const target = assertValidCategory(targetCategory, 'Target category');
  if (source === target) return [...expenses];
  return expenses.map((item) => (item.category === source ? { ...item, category: target } : item));
}
