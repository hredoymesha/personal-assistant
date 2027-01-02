import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { toDateStr } from '../domain/dates';
import { newId } from '../domain/ids';
import { dueAfterTick, movedTo, repeatDayFor } from '../domain/recurrence';
import { currenciesInUse } from '../domain/currencyUse';
import { MAX_CUSTOM_CURRENCIES, isSupportedCurrency, normalizeCurrencyCode } from '../domain/money';
import { applyDebtPayment } from '../domain/debts';
import { createTrashRecord, purgeExpiredTrash } from '../domain/trash';
import { withoutTrashItem } from '../domain/trashList';
import { lostParentBlocker, withoutLostWallet } from '../domain/trashParents';
import { receiptNotice } from '../domain/receiptNotice';
import { withoutOrphanReceipts } from '../domain/receiptOwners';
import { keepClosedMonthGroups, keepMonthAmounts, keepMonthPayers, recurringMonth } from '../domain/cycleBillAmount';
import { isPaidByOther, mayBeNewPayer, newBillDebt, payerCovers, syncBillDebt, withBillRepayStatus } from '../domain/cycleBillDebt';
import { dailySheetRestoreMessage, restoreDailySheet } from '../domain/dailySheetTrash';
import { messGroupRestoreBlocker, restoreMessGroup } from '../domain/messTrash';
import {
  billsLinkedToDebt, cycleBillDeleteBlocker, cycleBillRestoreBlocker, cycleIncomeRestoreBlocker, cyclePaymentRestoreBlocker, moveCycleBillToTrash,
  moveCyclePaymentToTrash, otherPaymentInMonth, paidTwiceBlocker, restoreCycleBill, restoreCyclePayment,
} from '../domain/cycleBillTrash';
import { closedMonthBlocker } from '../domain/cycleClosedMonth';
import { closedMonthFrom, pauseBill, pauseStartMonth, resumeBill, skipBlocker, skipMonth, unskipMonth } from '../domain/cycleBillPause';
import { sampleData, withSampleData, withoutSampleData } from '../domain/sample';
import { cleanOrphanedTempFiles } from '../services/files';
import { cleanOrphanedRestoreStaging, type OnUndo } from '../services/restoreRollback';
import { eraseDeviceData } from '../services/eraseDevice';
import type {
  AppData, Debt, Expense, Goal, MessAllocation, MessExpense, MessGroup, MessMeal, MessMember,
  Settings, SyncedContact, Task, Wallet, WalletEntry, WalletTransfer, DailyExpenseEntry, DailyExpenseField, DailyExpenseSheet,
  ReceiptAttachment,
} from '../domain/types';
import { emptyData } from '../domain/types';
import type { CommandAction } from '../domain/parser/draft';
import { countOf } from '../domain/plural';
import { findSameNamedMember, nextFreeMemberName } from '../domain/mess';
import { asyncStorageStore } from '../storage/asyncStorageStore';
import { type LeftOutReceipts, MAX_RECEIPT_TOTAL_BYTES, Repository, TOO_LARGE_MESSAGE } from '../storage/repository';
import { retryStorageOperation, StorageCoordinator } from '../storage/coordinator';
import { validateAppData, validateDebt as checkDebt, validateExpense as checkExpense, validateGoal as checkGoal, validateTask, validateReceiptAttachment, validateWalletEntry } from '../domain/validation';
import {
  CycleGroup,
  CycleBill,
  CycleBillOverride,
  CycleMonthLockEvent,
  CyclePayment,
  CycleIncome,
  CycleMonth,
  groupOfBill,
  validateCycleGroup,
  validateCycleBill as checkCycleBill,
  validateCycleBillOverride,
  validateCycleMonthLockEvent,
  validateCyclePayment as checkCyclePayment,
  validateCycleIncome as checkCycleIncome,
} from '../domain/cycle';
import { guardedUpdate } from './guard';
import { applyUndo, createUndo } from './undo';
import { walletIsReferenced } from '../domain/wallets';
import { validateDailyExpenseEntry as checkDailyExpenseEntry, validateDailyExpenseField, validateDailyExpenseSheet as checkDailyExpenseSheet, type DailyExpenseValidationOptions } from '../domain/expenseSheet';

export type NewTask = Pick<Task, 'title' | 'notes' | 'dueDate' | 'dueTime' | 'priority' | 'category' | 'recurrence' | 'repeatDay'> & { originalText?: string | null };
export type NewExpense = Pick<Expense, 'amountMinor' | 'currency' | 'category' | 'note' | 'date'> & { originalText?: string | null; walletId?: string | null };
export type NewDailyExpenseField = Omit<DailyExpenseField, 'id'>;
export type NewDailyExpenseSheet = Omit<DailyExpenseSheet, 'id' | 'createdAt'>;
export type NewDailyExpenseEntry = Omit<DailyExpenseEntry, 'id'>;

/** How long a message stays, and so how long Undo is offered. */
export const TOAST_MS = 8000;
interface Toast { message: string; undo?: () => void }

interface Ctx {
  status: 'loading' | 'ready';
  loadError: string | null;
  unreadableCopyKept: boolean;
  saveError: string | null;
  /** Says which receipts are not shown because their files are missing or could not be read. */
  receiptNotice: string | null;
  dismissReceiptNotice: () => void;
  data: AppData;
  today: string;
  toast: Toast | null;
  dismissToast: () => void;
  /** Return an error message when the record fails domain validation (nothing is saved), else null. */
  addTask: (t: NewTask) => Promise<string | null>;
  updateTask: (id: string, patch: Partial<Task>) => Promise<string | null>;
  /** `finished` is the day a reminder was about; without it, the task's own due date. */
  toggleTask: (id: string, finished?: string | null) => void;
  deleteTask: (id: string) => void;
  addExpense: (e: NewExpense) => Promise<string | null>;
  /** Saves several new entries in one step, with one Undo for all of them. */
  addEntries: (entries: CommandAction[]) => Promise<string | null>;
  updateExpense: (id: string, patch: NewExpense) => Promise<string | null>;
  deleteExpense: (id: string) => void;
  addDailyExpenseField: (field: NewDailyExpenseField) => Promise<string | null>;
  updateDailyExpenseField: (id: string, patch: Partial<NewDailyExpenseField>) => Promise<string | null>;
  deleteDailyExpenseField: (id: string) => Promise<string | null>;
  addDailyExpenseSheet: (sheet: NewDailyExpenseSheet) => Promise<string | null>;
  updateDailyExpenseSheet: (id: string, patch: Partial<NewDailyExpenseSheet>) => Promise<string | null>;
  deleteDailyExpenseSheet: (id: string) => Promise<string | null>;
  addDailyExpenseEntry: (entry: NewDailyExpenseEntry) => Promise<string | null>;
  updateDailyExpenseEntry: (id: string, patch: Partial<NewDailyExpenseEntry>) => Promise<string | null>;
  deleteDailyExpenseEntry: (id: string) => Promise<string | null>;
  addWallet: (w: Pick<Wallet, 'name' | 'currency' | 'openingBalanceMinor'>) => Promise<string | null>;
  renameWallet: (id: string, name: string) => Promise<string | null>;
  deleteWallet: (id: string) => Promise<string | null>;
  addWalletEntry: (entry: Pick<WalletEntry, 'walletId' | 'direction' | 'amountMinor' | 'date' | 'note'>) => Promise<string | null>;
  updateWalletEntry: (id: string, patch: Pick<WalletEntry, 'direction' | 'amountMinor' | 'date' | 'note'>) => Promise<string | null>;
  deleteWalletEntry: (id: string) => void;
  addWalletTransfer: (transfer: Pick<WalletTransfer, 'fromWalletId' | 'toWalletId' | 'amountMinor' | 'date' | 'note'>) => Promise<string | null>;
  deleteWalletTransfer: (id: string) => void;
  addMessGroup: (group: Pick<MessGroup, 'name' | 'currency'>, selfName: string) => Promise<string | null>;
  deleteMessGroup: (id: string) => Promise<string | null>;
  addMessMember: (member: Pick<MessMember, 'groupId' | 'name' | 'contactId'>, options?: { asAnotherPerson?: boolean }) => Promise<string | null>;
  deleteMessMember: (id: string) => Promise<string | null>;
  addMessMeal: (meal: Pick<MessMeal, 'groupId' | 'memberId' | 'date' | 'halfMealUnits'>) => Promise<string | null>;
  deleteMessMeal: (id: string) => void;
  addMessExpense: (expense: Pick<MessExpense, 'groupId' | 'amountMinor' | 'date' | 'category' | 'note' | 'payerMemberId' | 'walletId' | 'allocationMode' | 'mealRangeStart' | 'mealRangeEnd' | 'allocations'>) => Promise<string | null>;
  deleteMessExpense: (id: string) => void;
  replaceSyncedContacts: (contacts: SyncedContact[]) => Promise<string | null>;
  clearSyncedContacts: () => Promise<string | null>;
  addGoal: (g: Pick<Goal, 'name' | 'targetMinor' | 'currency'>) => Promise<string | null>;
  contributeToGoal: (id: string, amountMinor: number) => Promise<string | null>;
  updateGoal: (id: string, patch: Pick<Goal, 'name' | 'targetMinor'>) => Promise<string | null>;
  deleteGoal: (id: string) => void;
  addDebt: (d: Pick<Debt, 'person' | 'direction' | 'amountMinor' | 'currency' | 'dueDate'>) => Promise<string | null>;
  payDebt: (id: string, amountMinor: number) => Promise<string | null>;
  deleteDebt: (id: string) => void;
  addCycleGroup: (name: string, userId?: string) => Promise<string | null>;
  updateCycleGroup: (id: string, patch: { name?: string; sortOrder?: number }) => Promise<string | null>;
  deleteCycleGroup: (id: string) => Promise<string | null>;
  reorderCycleGroups: (orderedIds: string[]) => Promise<string | null>;
  addCycleBill: (b: Omit<CycleBill, 'id' | 'createdAt' | 'completedInstallments'>, options?: { paidThisMonth?: boolean }) => Promise<string | null>;
  updateCycleBill: (id: string, patch: Partial<CycleBill>, fromMonth?: string, anotherPayer?: boolean) => Promise<string | null>;
  skipCycleBillMonth: (billId: string, monthKey: string) => Promise<string | null>;
  unskipCycleBillMonth: (billId: string, monthKey: string) => Promise<string | null>;
  pauseCycleBill: (billId: string, monthKey: string) => Promise<string | null>;
  resumeCycleBill: (billId: string, monthKey: string) => Promise<string | null>;
  setCycleBillOverride: (billId: string, monthKey: string, patch: Pick<CycleBillOverride, 'expectedAmountMinor' | 'groupId' | 'group'>) => Promise<string | null>;
  deleteCycleBillOverride: (billId: string, monthKey: string) => Promise<string | null>;
  deleteCycleBill: (id: string, deleteLinkedDebt?: boolean) => Promise<string | null>;
  addCyclePayment: (p: Omit<CyclePayment, 'id' | 'createdAt'>) => Promise<string | null>;
  undoCyclePayment: (paymentId: string) => Promise<string | null>;
  addCycleIncome: (inc: Omit<CycleIncome, 'id' | 'createdAt'>) => Promise<string | null>;
  deleteCycleIncome: (id: string) => Promise<string | null>;
  closeCycleMonth: (monthKey: string, notes?: string, reason?: string) => Promise<string | null>;
  reopenCycleMonth: (monthKey: string, reason?: string) => Promise<string | null>;
  setSettings: (s: Partial<Settings>) => void;
  /** Adds a typed currency under "Other". Resolves to the stored code, or an error message. */
  addCustomCurrency: (input: string) => Promise<{ ok: true; code: string } | { ok: false; error: string }>;
  removeCustomCurrency: (code: string) => Promise<string | null>;
  /** Re-validates the whole dataset; returns an error message (and changes nothing) if it is invalid. */
  /** `putBack`: the old data after a restore that failed, so without "Data imported". */
  replaceAll: (d: AppData, putBack?: boolean, onUndo?: OnUndo) => Promise<string | null>;
  loadSample: () => void;
  removeSample: () => void;
  deleteEverything: () => Promise<void>;
  restoreTrash: (id: string) => Promise<string | null>;
  purgeTrash: () => Promise<string | null>;
  deleteTrashItem: (id: string) => Promise<string | null>;
  emptyTrash: () => Promise<string | null>;
  retryLoad: () => void;
  /** Raw text of data that could not be read at startup (for manual recovery), or null. */
  getUnreadableCopy: () => Promise<string | null>;
  addReceipt: (receipt: Pick<ReceiptAttachment, 'recordType' | 'recordId' | 'fileName' | 'mimeType' | 'sizeBytes' | 'dataBase64'>, message?: string) => Promise<string | null>;
  deleteReceipt: (id: string) => Promise<string | null>;
}

const AppCtx = createContext<Ctx | null>(null);
export const useApp = () => {
  const c = useContext(AppCtx);
  if (!c) throw new Error('useApp must be used inside AppProvider');
  return c;
};

/**
 * A hidden tab keeps what it last showed and catches up when it is opened; redrawing every opened tab
 * at each save took seconds with much data. New settings (also after a restore or an erase) reach all tabs at once.
 */
export function RestWhileHidden({ hidden, children }: { hidden: boolean; children: React.ReactNode }) {
  const app = useApp();
  const [shown, setShown] = useState(app);
  if (shown !== app && (!hidden || shown.data.settings !== app.data.settings)) setShown(app);
  return <AppCtx.Provider value={shown}>{children}</AppCtx.Provider>;
}

const repo = new Repository(asyncStorageStore);
const storageCoordinator = new StorageCoordinator();

const CANNOT_SAVE = 'Could not save to this device.';
const SAVE_FAILED = `${CANNOT_SAVE} Your latest change may be lost.`;

function saveFailureMessage(error: unknown): string {
  if (error instanceof Error && error.message.startsWith('Changed in another tab.')) return error.message;
  if (error instanceof Error && error.message.startsWith('Cannot save over unreadable data.')) return error.message;
  if (error instanceof Error && error.message.startsWith(TOO_LARGE_MESSAGE)) return error.message;
  return SAVE_FAILED;
}

function shouldRetrySave(error: unknown): boolean {
  if (!(error instanceof Error)) return true;
  return !error.message.startsWith('Changed in another tab.')
    && !error.message.startsWith('Cannot save over unreadable data.')
    && !error.message.startsWith(TOO_LARGE_MESSAGE);
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<'loading' | 'ready'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [unreadableCopyKept, setUnreadableCopyKept] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [leftOut, setLeftOut] = useState<LeftOutReceipts | null>(null);
  const [data, setDataState] = useState<AppData>(emptyData());
  const [toast, setToast] = useState<Toast | null>(null);
  const dataRef = useRef(data);
  const persistedRawRef = useRef<string | null>(null);
  const writeChain = useRef<Promise<void>>(Promise.resolve());
  const [today, setToday] = useState(() => toDateStr(new Date()));
  useEffect(() => {
    // Keep "today" correct if the app stays open past midnight.
    const t = setInterval(() => setToday((cur) => { const now = toDateStr(new Date()); return now === cur ? cur : now; }), 30_000);
    return () => clearInterval(t);
  }, []);

  const applyLoaded = useCallback((loaded: Awaited<ReturnType<Repository['load']>>) => {
    const r = loaded.status === 'ok' ? { ...loaded, data: { ...loaded.data, trash: purgeExpiredTrash(loaded.data.trash) } } : loaded;
    // Receipts left behind by older versions are dropped here and, like expired Trash, saved away with the next change.
    const data = r.status === 'ok' ? withoutOrphanReceipts(r.data) : r.data;
    dataRef.current = data;
    persistedRawRef.current = r.raw;
    setDataState(data);
    setLoadError(r.status === 'error' ? r.error : null);
    setUnreadableCopyKept(r.status === 'error' && r.raw !== null);
    setLeftOut(r.status === 'ok' && r.leftOut ? r.leftOut : null);
    setStatus('ready');
  }, []);
  useEffect(() => {
    let alive = true;
    cleanOrphanedTempFiles();
    void cleanOrphanedRestoreStaging();
    void repo.load().then(async (r) => {
      if (!alive) return;
      applyLoaded(r);
      if (r.status !== 'error') {
        if (Platform.OS !== 'web') await repo.cleanupOrphanReceipts().catch(() => 0);
        // Tried again at the next start when it fails.
        await repo.cleanupLegacyRollbackCopies().catch(() => 0);
        // Last, so it doesn't slow the start, and only with data that opened: a leftover may be needed otherwise.
        await asyncStorageStore.cleanupOrphanBlobs().catch(() => 0);
      }
    });
    return () => { alive = false; };
  }, [applyLoaded]);

  const commit = useCallback((next: AppData): Promise<string | null> => {
    dataRef.current = next;
    setDataState(next);
    // Serialise writes so an older snapshot can never land after a newer one.
    const write = writeChain.current
      .then(() => retryStorageOperation(
        () => storageCoordinator.runExclusive(() => repo.save(next, persistedRawRef.current)),
        { shouldRetry: shouldRetrySave },
      ))
      .then((savedRaw) => { persistedRawRef.current = savedRaw; setSaveError(null); return null; })
      .catch((error: unknown) => {
        const message = saveFailureMessage(error);
        setSaveError(message);
        return message;
      });
    writeChain.current = write.then(() => undefined);
    return write;
  }, []);

  const mutate = useCallback(async (fn: (d: AppData) => AppData, toastMsg?: string, rollbackOnFailure = false, toastAfterSave = false, onUndo?: OnUndo): Promise<string | null> => {
    const before = dataRef.current;
    // Receipts go with the record they belong to once it is gone for good (not kept in Trash).
    const g = guardedUpdate(before, (d) => withoutOrphanReceipts(fn(d)));
    if (!g.ok) {
      const message = `Change rejected, nothing was saved: ${g.error}`;
      setToast({ message });
      return message;
    }
    const after = g.data;
    const saving = commit(after);
    const offerUndo = (message: string) => {
      const entry = createUndo(before, after);
      setToast({
        message,
        undo: () => {
          const restored = applyUndo(entry, dataRef.current);
          if (restored) {
            const saved = commit(restored);
            setToast(null);
            void onUndo?.(saved);
          } else setToast({ message: 'Cannot undo: your data changed since.' });
        },
      });
    };
    if (toastMsg && !toastAfterSave) offerUndo(toastMsg);
    else setToast(null); // an older Undo must not outlive a newer edit
    const error = await saving;
    if (!error && toastMsg && toastAfterSave && dataRef.current === after) offerUndo(toastMsg);
    if (error && rollbackOnFailure && dataRef.current === after) {
      dataRef.current = before;
      setDataState(before);
      setToast({ message: error });
    }
    return error;
  }, [commit]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(t);
  }, [toast]);

  const value = useMemo<Ctx>(() => {
    // Pre-save checks must accept the user's own currencies, as the full-data check does.
    const custom = () => dataRef.current.settings.customCurrencies ?? [];
    const validateExpense = (v: unknown) => checkExpense(v, custom());
    const validateGoal = (v: unknown) => checkGoal(v, custom());
    const validateDebt = (v: unknown) => checkDebt(v, custom());
    const validateCycleBill = (v: unknown) => checkCycleBill(v, custom());
    const validateCyclePayment = (v: unknown) => checkCyclePayment(v, custom());
    const validateCycleIncome = (v: unknown) => checkCycleIncome(v, custom());
    const validateDailyExpenseSheet = (v: unknown) => checkDailyExpenseSheet(v, custom());
    const validateDailyExpenseEntry = (v: unknown, options: DailyExpenseValidationOptions) => checkDailyExpenseEntry(v, { ...options, customCurrencies: custom() });
    const upd = <K extends 'tasks' | 'expenses' | 'goals' | 'debts'>(k: K, id: string, f: (x: AppData[K][number]) => AppData[K][number]) =>
      (d: AppData): AppData => ({ ...d, [k]: (d[k] as { id: string }[]).map((x) => (x.id === id ? f(x as AppData[K][number]) : x)) });
    /** Skip, pause and their opposites; a closed month in reach stops the change. */
    const changeBillMonths = async (
      billId: string, monthKey: string, onlyThisMonth: boolean,
      change: (bill: CycleBill, d: AppData) => { bill: CycleBill; message: string } | string,
    ): Promise<string | null> => {
      const d = dataRef.current;
      const bill = d.cycleBills?.find((b) => b.id === billId);
      if (!bill) return 'Bill not found';
      const closed = closedMonthFrom(d, bill, monthKey);
      const result = closed && (!onlyThisMonth || closed === monthKey)
        ? `${closed} is closed. Reopen it before changing ${bill.name}.`
        : change(bill, d);
      if (typeof result === 'string') { setToast({ message: result }); return result; }
      const withBill = (curr: AppData): AppData => ({
        ...curr,
        cycleBills: (curr.cycleBills ?? []).map((b) => (b.id === billId ? result.bill : b)),
      });
      const blocked = closedMonthBlocker(d, withBill(d), billId);
      if (blocked) { setToast({ message: blocked }); return blocked; }
      return mutate(withBill, result.message, true);
    };
    const withTrash = (d: AppData, itemType: Parameters<typeof createTrashRecord>[0], record: { id: string }, title: string, subtitle?: string): AppData => ({
      ...d,
      trash: [...d.trash, createTrashRecord(itemType, record, record.id, title, subtitle)],
    });
    const withTrashRecords = (d: AppData, records: { itemType: Parameters<typeof createTrashRecord>[0]; record: { id: string }; title: string; subtitle?: string }[]): AppData => {
      const deletedAt = new Date().toISOString();
      return {
        ...d,
        trash: [...d.trash, ...records.map((item) => createTrashRecord(item.itemType, item.record, item.record.id, item.title, item.subtitle, deletedAt))],
      };
    };
    const restoreTrashRecord = (d: AppData, item: AppData['trash'][number]): AppData => {
      const record = item.data;
      switch (item.itemType) {
        case 'task': return d.tasks.some((x) => x.id === item.originalId) ? d : { ...d, tasks: [...d.tasks, { ...(record as AppData['tasks'][number]), deletedAt: null }], trash: d.trash.filter((x) => x.id !== item.id) };
        case 'expense': return d.expenses.some((x) => x.id === item.originalId) ? d : { ...d, expenses: [...d.expenses, record as AppData['expenses'][number]], trash: d.trash.filter((x) => x.id !== item.id) };
        case 'goal': return d.goals.some((x) => x.id === item.originalId) ? d : { ...d, goals: [...d.goals, record as AppData['goals'][number]], trash: d.trash.filter((x) => x.id !== item.id) };
        case 'debt': return d.debts.some((x) => x.id === item.originalId) ? d : { ...d, debts: [...d.debts, record as AppData['debts'][number]], trash: d.trash.filter((x) => x.id !== item.id) };
        case 'wallet': {
          if (d.wallets.some((x) => x.id === item.originalId)) return d;
          // Back to where it was, so the wallet lists and pickers keep their order.
          const wallet = record as AppData['wallets'][number];
          const at = d.wallets.findIndex((x) => x.createdAt > wallet.createdAt);
          const wallets = at < 0 ? [...d.wallets, wallet] : [...d.wallets.slice(0, at), wallet, ...d.wallets.slice(at)];
          return { ...d, wallets, trash: d.trash.filter((x) => x.id !== item.id) };
        }
        case 'wallet_entry': return d.walletEntries.some((x) => x.id === item.originalId) ? d : { ...d, walletEntries: [...d.walletEntries, record as AppData['walletEntries'][number]], trash: d.trash.filter((x) => x.id !== item.id) };
        case 'wallet_transfer': return d.walletTransfers.some((x) => x.id === item.originalId) ? d : { ...d, walletTransfers: [...d.walletTransfers, record as AppData['walletTransfers'][number]], trash: d.trash.filter((x) => x.id !== item.id) };
        case 'mess_group': return restoreMessGroup(d, item);
        case 'mess_member': return d.messMembers.some((x) => x.id === item.originalId) ? d : { ...d, messMembers: [...d.messMembers, record as AppData['messMembers'][number]], trash: d.trash.filter((x) => x.id !== item.id) };
        case 'mess_meal': return d.messMeals.some((x) => x.id === item.originalId) ? d : { ...d, messMeals: [...d.messMeals, record as AppData['messMeals'][number]], trash: d.trash.filter((x) => x.id !== item.id) };
        case 'mess_expense': return d.messExpenses.some((x) => x.id === item.originalId) ? d : { ...d, messExpenses: [...d.messExpenses, record as AppData['messExpenses'][number]], trash: d.trash.filter((x) => x.id !== item.id) };
        case 'daily_expense_field': {
          if (d.dailyExpenseFields.some((x) => x.id === item.originalId)) return d;
          const field = record as AppData['dailyExpenseFields'][number];
          return {
            ...d,
            dailyExpenseFields: [...d.dailyExpenseFields, field],
            dailyExpenseSheets: d.dailyExpenseSheets.map((sheet) => (
              sheet.fieldIds.includes(field.id) ? sheet : { ...sheet, fieldIds: [...sheet.fieldIds, field.id] }
            )),
            trash: d.trash.filter((x) => x.id !== item.id),
          };
        }
        case 'daily_expense_sheet': return restoreDailySheet(d, item).data;
        case 'daily_expense': return d.dailyExpenseEntries.some((x) => x.id === item.originalId) ? d : { ...d, dailyExpenseEntries: [...d.dailyExpenseEntries, record as AppData['dailyExpenseEntries'][number]], trash: d.trash.filter((x) => x.id !== item.id) };
        case 'cycle_group': {
          if (d.cycleGroups?.some((x) => x.id === item.originalId)) return d;
          const payload = record as { group?: NonNullable<AppData['cycleGroups']>[number]; billIds?: string[] };
          const group = payload.group ?? record as NonNullable<AppData['cycleGroups']>[number];
          const billIds = payload.group ? payload.billIds ?? [] : [];
          return {
            ...d,
            cycleGroups: [...(d.cycleGroups ?? []), group],
            cycleBills: (d.cycleBills ?? []).map((bill) => (
              billIds.includes(bill.id) && !bill.groupId
                ? { ...bill, groupId: group.id, group: group.name }
                : bill
            )),
            trash: d.trash.filter((x) => x.id !== item.id),
          };
        }
        case 'cycle_bill': return restoreCycleBill(d, item);
        case 'cycle_income': return d.cycleIncomes?.some((x) => x.id === item.originalId) ? d : { ...d, cycleIncomes: [...(d.cycleIncomes ?? []), record as NonNullable<AppData['cycleIncomes']>[number]], trash: d.trash.filter((x) => x.id !== item.id) };
        case 'cycle_payment': return restoreCyclePayment(d, item);
      }
    };

    const newTask = (t: NewTask): Task => ({ ...t, repeatDay: repeatDayFor(t.dueDate, t.recurrence, t.repeatDay), originalText: t.originalText ?? null, id: newId('task'), done: false, deletedAt: null, sample: false, createdAt: new Date().toISOString() });
    const newExpense = (e: NewExpense): Expense => ({ ...e, walletId: e.walletId ?? null, originalText: e.originalText ?? null, id: newId('exp'), sample: false });

    return {
      status, loadError, unreadableCopyKept, saveError, data, today, toast,
      receiptNotice: leftOut && receiptNotice(data, leftOut, today),
      dismissToast: () => setToast(null),
      dismissReceiptNotice: () => setLeftOut(null),
      addTask: async (t) => {
        const rec = newTask(t);
        const v = validateTask(rec);
        if (!v.ok) return v.error;
        return mutate((d) => ({ ...d, tasks: [...d.tasks, rec] }), 'Task added', true);
      },
      updateTask: async (id, patch) => {
        const current = dataRef.current.tasks.find((t) => t.id === id);
        if (!current) return 'Task not found';
        const updated: Task = { ...current, ...patch };
        if (patch.repeatDay !== undefined || updated.dueDate !== current.dueDate || updated.recurrence !== current.recurrence) {
          updated.repeatDay = repeatDayFor(updated.dueDate, updated.recurrence, patch.repeatDay);
        }
        const v = validateTask(updated);
        if (!v.ok) return v.error;
        return mutate(upd('tasks', id, () => updated), undefined, true);
      },
      toggleTask: (id, finished) => {
        const t = dataRef.current.tasks.find((x) => x.id === id);
        if (!t) return;
        const next = !t.done ? dueAfterTick(t, new Date(), finished ?? undefined) : null;
        if (next) mutate(upd('tasks', id, (x) => ({ ...x, ...movedTo(x, next) })), `Repeats. Next due ${next}`);
        else mutate(upd('tasks', id, (x) => ({ ...x, done: !x.done })), t.done ? 'Marked not done' : 'Task completed');
      },
      deleteTask: (id) => mutate((d) => {
        const task = d.tasks.find((x) => x.id === id);
        return task ? withTrash({ ...d, tasks: d.tasks.filter((x) => x.id !== id) }, 'task', task, task.title, task.category) : d;
      }, 'Task moved to Trash'),
      addExpense: async (e) => {
        const rec = newExpense(e);
        const v = validateExpense(rec);
        if (!v.ok) return v.error;
        return mutate((d) => ({ ...d, expenses: [...d.expenses, rec] }), 'Expense saved', true);
      },
      addEntries: async (entries) => {
        const expenses = entries.flatMap((x) => (x.type === 'addExpense' ? [newExpense(x.value)] : []));
        const tasks = entries.flatMap((x) => (x.type === 'addTask' ? [newTask(x.value)] : []));
        for (const v of [...expenses.map((x) => validateExpense(x)), ...tasks.map((x) => validateTask(x))]) if (!v.ok) return v.error;
        const saved = !tasks.length ? countOf(expenses.length, 'expense') : !expenses.length ? countOf(tasks.length, 'task') : countOf(entries.length, 'item');
        return mutate((d) => ({ ...d, expenses: [...d.expenses, ...expenses], tasks: [...d.tasks, ...tasks] }), `${saved} saved`, true);
      },
      updateExpense: async (id, patch) => {
        const current = dataRef.current.expenses.find((x) => x.id === id);
        if (!current) return 'Expense not found';
        const updated: Expense = { ...current, ...patch, walletId: patch.walletId ?? null, originalText: current.originalText };
        const v = validateExpense(updated);
        if (!v.ok) return v.error;
        return mutate(upd('expenses', id, () => updated), 'Expense updated', true);
      },
      deleteExpense: (id) => mutate((d) => {
        const expense = d.expenses.find((x) => x.id === id);
        return expense ? withTrash({ ...d, expenses: d.expenses.filter((x) => x.id !== id) }, 'expense', expense, expense.category, expense.date) : d;
      }, 'Expense moved to Trash'),
      addReceipt: async (receipt, message = 'Receipt attached') => {
        const rec: ReceiptAttachment = { ...receipt, id: newId('receipt'), createdAt: new Date().toISOString() };
        const v = validateReceiptAttachment(rec);
        if (!v.ok) return v.error;
        const total = dataRef.current.receiptAttachments.reduce((sum, item) => sum + item.sizeBytes, repo.unreadBytes());
        if (total + rec.sizeBytes > MAX_RECEIPT_TOTAL_BYTES) {
          return `Receipts can use up to ${MAX_RECEIPT_TOTAL_BYTES / 1024 / 1024} MB in total, so backups can be restored. Remove an old one first.`;
        }
        return mutate((d) => ({ ...d, receiptAttachments: [...d.receiptAttachments, rec] }), message, true);
      },
      deleteReceipt: async (id) => mutate((d) => ({
        ...d,
        receiptAttachments: d.receiptAttachments.filter((receipt) => receipt.id !== id),
      }), 'Receipt removed', true),
      addDailyExpenseField: async (field) => {
        const rec: DailyExpenseField = { ...field, id: newId('daily_field') };
        const v = validateDailyExpenseField(rec);
        if (!v.ok) return v.error;
        if (dataRef.current.dailyExpenseFields.some((x) => x.name.toLowerCase() === rec.name.toLowerCase())) return 'A daily expense field with this name already exists';
        return mutate((d) => ({
          ...d,
          dailyExpenseFields: [...d.dailyExpenseFields, rec],
          dailyExpenseSheets: d.dailyExpenseSheets.map((sheet) => ({ ...sheet, fieldIds: sheet.fieldIds.includes(rec.id) ? sheet.fieldIds : [...sheet.fieldIds, rec.id] })),
        }), 'Daily expense field added', true);
      },
      updateDailyExpenseField: async (id, patch) => {
        const current = dataRef.current.dailyExpenseFields.find((x) => x.id === id);
        if (!current) return 'Daily expense field not found';
        const rec = { ...current, ...patch };
        const v = validateDailyExpenseField(rec);
        if (!v.ok) return v.error;
        return mutate((d) => ({ ...d, dailyExpenseFields: d.dailyExpenseFields.map((x) => x.id === id ? v.value : x) }), 'Daily expense field updated', true);
      },
      deleteDailyExpenseField: async (id) => mutate((d) => {
        const field = d.dailyExpenseFields.find((x) => x.id === id);
        if (!field) return d;
        return withTrash({
          ...d,
          dailyExpenseFields: d.dailyExpenseFields.filter((x) => x.id !== id),
          dailyExpenseSheets: d.dailyExpenseSheets.map((s) => ({ ...s, fieldIds: s.fieldIds.filter((fieldId) => fieldId !== id) })),
        }, 'daily_expense_field', field, field.name);
      }, 'Daily expense field moved to Trash', true),
      addDailyExpenseSheet: async (sheet) => {
        const rec: DailyExpenseSheet = { ...sheet, id: newId('daily_sheet'), createdAt: new Date().toISOString() };
        const v = validateDailyExpenseSheet(rec);
        if (!v.ok) return v.error;
        if (dataRef.current.dailyExpenseSheets.some((x) => x.name.toLowerCase() === rec.name.toLowerCase())) return 'A daily expense sheet with this name already exists';
        return mutate((d) => ({ ...d, dailyExpenseSheets: [...d.dailyExpenseSheets, rec] }), 'Daily expense sheet added', true);
      },
      updateDailyExpenseSheet: async (id, patch) => {
        const current = dataRef.current.dailyExpenseSheets.find((x) => x.id === id);
        if (!current) return 'Daily expense sheet not found';
        const rec = { ...current, ...patch };
        const v = validateDailyExpenseSheet(rec);
        if (!v.ok) return v.error;
        if (dataRef.current.dailyExpenseSheets.some((x) => x.id !== id && x.name.toLowerCase() === rec.name.toLowerCase())) return 'A daily expense sheet with this name already exists';
        return mutate((d) => ({ ...d, dailyExpenseSheets: d.dailyExpenseSheets.map((x) => x.id === id ? v.value : x) }), 'Daily expense sheet updated', true);
      },
      deleteDailyExpenseSheet: async (id) => mutate((d) => {
        const sheet = d.dailyExpenseSheets.find((x) => x.id === id);
        if (!sheet) return d;
        const entries = d.dailyExpenseEntries.filter((x) => x.sheetId === id);
        return withTrashRecords({
          ...d,
          dailyExpenseSheets: d.dailyExpenseSheets.filter((x) => x.id !== id),
          dailyExpenseEntries: d.dailyExpenseEntries.filter((x) => x.sheetId !== id),
        }, [
          { itemType: 'daily_expense_sheet', record: sheet, title: sheet.name },
          ...entries.map((entry) => ({ itemType: 'daily_expense' as const, record: entry, title: entry.category, subtitle: entry.date })),
        ]);
      }, 'Daily expense sheet moved to Trash', true),
      addDailyExpenseEntry: async (entry) => {
        const rec: DailyExpenseEntry = { ...entry, id: newId('daily_entry') };
        const v = validateDailyExpenseEntry(rec, { fields: dataRef.current.dailyExpenseFields, sheets: dataRef.current.dailyExpenseSheets });
        if (!v.ok) return v.error;
        if (!dataRef.current.dailyExpenseSheets.some((x) => x.id === rec.sheetId)) return 'Daily expense sheet not found';
        return mutate((d) => ({ ...d, dailyExpenseEntries: [...d.dailyExpenseEntries, rec] }), 'Daily expense saved', true);
      },
      updateDailyExpenseEntry: async (id, patch) => {
        const current = dataRef.current.dailyExpenseEntries.find((x) => x.id === id);
        if (!current) return 'Daily expense entry not found';
        const rec = { ...current, ...patch };
        const v = validateDailyExpenseEntry(rec, { fields: dataRef.current.dailyExpenseFields, sheets: dataRef.current.dailyExpenseSheets });
        if (!v.ok) return v.error;
        return mutate((d) => ({ ...d, dailyExpenseEntries: d.dailyExpenseEntries.map((x) => x.id === id ? v.value : x) }), 'Daily expense updated', true);
      },
      deleteDailyExpenseEntry: async (id) => mutate((d) => {
        const entry = d.dailyExpenseEntries.find((x) => x.id === id);
        return entry ? withTrash({ ...d, dailyExpenseEntries: d.dailyExpenseEntries.filter((x) => x.id !== id) }, 'daily_expense', entry, entry.category, entry.date) : d;
      }, 'Daily expense moved to Trash', true),
      addWallet: async (w) => {
        const rec: Wallet = { ...w, id: newId('wallet'), createdAt: new Date().toISOString() };
        return mutate((d) => ({ ...d, wallets: [...d.wallets, rec] }), 'Wallet added', true);
      },
      renameWallet: async (id, name) => mutate((d) => ({
        ...d,
        wallets: d.wallets.map((wallet) => wallet.id === id ? { ...wallet, name } : wallet),
      })),
      deleteWallet: async (id) => {
        if (walletIsReferenced(dataRef.current, id)) return "Delete this wallet's linked entries, expenses, transfers and mess expenses first.";
        return mutate((d) => {
          const wallet = d.wallets.find((x) => x.id === id);
          return wallet ? withTrash({ ...d, wallets: d.wallets.filter((x) => x.id !== id) }, 'wallet', wallet, wallet.name, wallet.currency) : d;
        }, 'Wallet moved to Trash', true);
      },
      addWalletEntry: async (entry) => {
        const rec: WalletEntry = { ...entry, id: newId('wallet_entry') };
        return mutate((d) => ({ ...d, walletEntries: [...d.walletEntries, rec] }), 'Wallet entry saved', true);
      },
      updateWalletEntry: async (id, patch) => {
        const current = dataRef.current.walletEntries.find((x) => x.id === id);
        if (!current) return 'Wallet entry not found';
        const updated: WalletEntry = { ...current, ...patch };
        const v = validateWalletEntry(updated);
        if (!v.ok) return v.error;
        return mutate((d) => ({ ...d, walletEntries: d.walletEntries.map((x) => (x.id === id ? updated : x)) }), 'Wallet entry updated', true);
      },
      deleteWalletEntry: (id) => mutate((d) => {
        const entry = d.walletEntries.find((x) => x.id === id);
        return entry ? withTrash({ ...d, walletEntries: d.walletEntries.filter((x) => x.id !== id) }, 'wallet_entry', entry, entry.note || 'Wallet entry', entry.date) : d;
      }, 'Wallet entry moved to Trash'),
      addWalletTransfer: async (transfer) => {
        const rec: WalletTransfer = { ...transfer, id: newId('wallet_transfer') };
        return mutate((d) => ({ ...d, walletTransfers: [...d.walletTransfers, rec] }), 'Transfer saved', true);
      },
      deleteWalletTransfer: (id) => mutate((d) => {
        const transfer = d.walletTransfers.find((x) => x.id === id);
        return transfer ? withTrash({ ...d, walletTransfers: d.walletTransfers.filter((x) => x.id !== id) }, 'wallet_transfer', transfer, transfer.note || 'Wallet transfer', transfer.date) : d;
      }, 'Transfer moved to Trash'),
      addMessGroup: async (group, selfName) => {
        const rec: MessGroup = { ...group, id: newId('mess'), createdAt: new Date().toISOString() };
        const self: MessMember = { id: newId('member'), groupId: rec.id, name: selfName, contactId: null, isSelf: true };
        return mutate((d) => ({ ...d, messGroups: [rec, ...d.messGroups], messMembers: [...d.messMembers, self] }), 'Mess group added', true);
      },
      deleteMessGroup: async (id) => {
        const d = dataRef.current;
        if (d.messMeals.some((meal) => meal.groupId === id) || d.messExpenses.some((expense) => expense.groupId === id)) {
          return "Remove this group's meal and expense records before deleting it.";
        }
        return mutate((current) => {
          const group = current.messGroups.find((x) => x.id === id);
          const members = current.messMembers.filter((x) => x.groupId === id);
          return group ? withTrashRecords({
            ...current,
            messGroups: current.messGroups.filter((x) => x.id !== id),
            messMembers: current.messMembers.filter((x) => x.groupId !== id),
          }, [
            { itemType: 'mess_group', record: group, title: group.name, subtitle: group.currency },
            ...members.map((member) => ({ itemType: 'mess_member' as const, record: member, title: member.name })),
          ]) : current;
        }, 'Mess group moved to Trash', true);
      },
      addMessMember: async (member, options) => {
        const current = dataRef.current.messMembers;
        const sameContact = member.contactId ? current.find((m) => m.groupId === member.groupId && m.contactId === member.contactId) : undefined;
        if (sameContact) return `This contact is already in the group as ${sameContact.name}.`;
        const same = findSameNamedMember(current, member.groupId, member.name);
        if (same && !options?.asAnotherPerson) return `${same.name} is already in this group.`;
        const name = same ? nextFreeMemberName(current, member.groupId, member.name) : member.name;
        const rec: MessMember = { ...member, name, id: newId('member'), isSelf: false };
        return mutate((d) => ({ ...d, messMembers: [...d.messMembers, rec] }), 'Member added', true);
      },
      deleteMessMember: async (id) => {
        const d = dataRef.current;
        if (d.messMembers.find((member) => member.id === id)?.isSelf) return 'The self member cannot be deleted.';
        if (d.messMeals.some((meal) => meal.memberId === id) || d.messExpenses.some((expense) =>
          expense.payerMemberId === id || expense.allocations.some((allocation: MessAllocation) => allocation.memberId === id))) {
          return 'This member has meal or expense history and cannot be deleted.';
        }
        return mutate((current) => {
          const member = current.messMembers.find((x) => x.id === id);
          return member ? withTrash({ ...current, messMembers: current.messMembers.filter((x) => x.id !== id) }, 'mess_member', member, member.name) : current;
        }, 'Member moved to Trash', true);
      },
      addMessMeal: async (meal) => {
        const rec: MessMeal = { ...meal, id: newId('meal') };
        return mutate((d) => ({ ...d, messMeals: [...d.messMeals, rec] }), 'Meal count saved', true);
      },
      deleteMessMeal: (id) => mutate((d) => {
        const meal = d.messMeals.find((x) => x.id === id);
        return meal ? withTrash({ ...d, messMeals: d.messMeals.filter((x) => x.id !== id) }, 'mess_meal', meal, 'Meal count', meal.date) : d;
      }, 'Meal count moved to Trash'),
      addMessExpense: async (expense) => {
        const rec: MessExpense = { ...expense, id: newId('mess_expense') };
        return mutate((d) => ({ ...d, messExpenses: [...d.messExpenses, rec] }), 'Mess expense saved', true);
      },
      deleteMessExpense: (id) => mutate((d) => {
        const expense = d.messExpenses.find((x) => x.id === id);
        return expense ? withTrash({ ...d, messExpenses: d.messExpenses.filter((x) => x.id !== id) }, 'mess_expense', expense, expense.category, expense.date) : d;
      }, 'Mess expense moved to Trash'),
      replaceSyncedContacts: async (contacts) => mutate((d) => ({ ...d, syncedContacts: contacts }), 'Contacts refreshed', true),
      clearSyncedContacts: () => mutate((d) => ({ ...d, syncedContacts: [] }), 'Cached contacts cleared'),
      addGoal: (g) => mutate((d) => ({ ...d, goals: [...d.goals, { ...g, id: newId('goal'), savedMinor: 0, sample: false }] }), 'Goal added'),
      contributeToGoal: (id, amt) => mutate(upd('goals', id, (g) => ({ ...g, savedMinor: g.savedMinor + amt })), 'Savings updated'),
      updateGoal: async (id, patch) => {
        const current = dataRef.current.goals.find((x) => x.id === id);
        if (!current) return 'Goal not found';
        const updated: Goal = { ...current, name: patch.name.trim(), targetMinor: patch.targetMinor };
        const v = validateGoal(updated);
        if (!v.ok) return v.error;
        return mutate(upd('goals', id, () => updated), 'Goal updated', true);
      },
      deleteGoal: (id) => mutate((d) => {
        const goal = d.goals.find((x) => x.id === id);
        return goal ? withTrash({ ...d, goals: d.goals.filter((x) => x.id !== id) }, 'goal', goal, goal.name, goal.currency) : d;
      }, 'Goal moved to Trash'),
      addDebt: async (x) => {
        const rec: Debt = { ...x, id: newId('debt'), paidMinor: 0, createdAt: new Date().toISOString(), sample: false };
        const v = validateDebt(rec);
        if (!v.ok) return v.error;
        return mutate((d) => ({ ...d, debts: [...d.debts, rec] }), 'Debt added', true);
      },
      payDebt: async (id, amountMinor) => {
        const payment = applyDebtPayment(dataRef.current.debts, id, amountMinor);
        if (!payment.ok) return payment.error;
        return mutate((d) => ({
          ...d,
          debts: payment.debts,
          cycleBills: withBillRepayStatus(d.cycleBills ?? [], payment.debts),
        }), 'Payment recorded', true);
      },
      deleteDebt: (id) => {
        const linked = billsLinkedToDebt(dataRef.current, id);
        if (linked.length) {
          setToast({ message: `This debt belongs to the Cycle bill "${linked[0].name}". Delete it from that bill in Cycle.` });
          return;
        }
        void mutate((d) => {
          const debt = d.debts.find((x) => x.id === id);
          return debt ? withTrash({ ...d, debts: d.debts.filter((x) => x.id !== id) }, 'debt', debt, debt.person, debt.currency) : d;
        }, 'Debt moved to Trash');
      },
      addCycleGroup: async (name, userId = 'default_user') => {
        const trimmed = name.trim();
        if (!trimmed) return 'Group name cannot be empty';
        const existing = dataRef.current.cycleGroups ?? [];
        if (existing.some((g) => g.name.toLowerCase() === trimmed.toLowerCase())) {
          return 'A group with this name already exists';
        }
        const rec: CycleGroup = {
          id: newId('cgrp'),
          userId,
          name: trimmed,
          sortOrder: Math.max(-1, ...existing.map((g) => g.sortOrder)) + 1,
          createdAt: new Date().toISOString(),
        };
        const v = validateCycleGroup(rec);
        if (!v.ok) return v.error;
        return mutate((curr) => ({
          ...curr,
          cycleGroups: [...(curr.cycleGroups ?? []), rec],
        }), 'Group created', true);
      },
      updateCycleGroup: async (id, patch) => {
        const target = (dataRef.current.cycleGroups ?? []).find((g) => g.id === id);
        if (!target) return 'Group not found';
        const name = patch.name?.trim();
        if (name === '') return 'Group name cannot be empty';
        if (name && dataRef.current.cycleGroups?.some((g) => g.id !== id && g.name.toLowerCase() === name.toLowerCase())) {
          return 'A group with this name already exists';
        }
        return mutate((curr) => ({
          ...curr,
          cycleGroups: (curr.cycleGroups ?? []).map((g) =>
            g.id === id ? { ...g, ...patch, name: name ?? g.name } : g
          ),
        }), 'Group updated', true);
      },
      deleteCycleGroup: async (id) => {
        return mutate((curr) => {
          const targetGroup = (curr.cycleGroups ?? []).find((g) => g.id === id);
          const linkedBillIds = (curr.cycleBills ?? [])
            .filter((b) => groupOfBill(b, curr.cycleGroups ?? [])?.id === id)
            .map((b) => b.id);
          const next = {
            ...curr,
            cycleGroups: (curr.cycleGroups ?? []).filter((g) => g.id !== id),
            // Ungroup linked bills without deleting the bills
            cycleBills: (curr.cycleBills ?? []).map((b) => {
              return linkedBillIds.includes(b.id) ? { ...b, groupId: null, group: null } : b;
            }),
          };
          if (!targetGroup) return curr;
          return {
            ...next,
            trash: [
              ...next.trash,
              createTrashRecord('cycle_group', { group: targetGroup, billIds: linkedBillIds }, targetGroup.id, targetGroup.name),
            ],
          };
        }, 'Group deleted', true);
      },
      reorderCycleGroups: async (orderedIds) => {
        return mutate((curr) => {
          const groupMap = new Map((curr.cycleGroups ?? []).map((g) => [g.id, g]));
          const reordered: CycleGroup[] = [];
          orderedIds.forEach((id, idx) => {
            const g = groupMap.get(id);
            if (g) {
              reordered.push({ ...g, sortOrder: idx });
              groupMap.delete(id);
            }
          });
          groupMap.forEach((g) => reordered.push({ ...g, sortOrder: reordered.length }));
          return {
            ...curr,
            cycleGroups: reordered,
          };
        }, 'Groups reordered', true);
      },
      addCycleBill: async (b, options) => {
        const now = new Date();
        const rec: CycleBill = {
          ...b,
          id: newId('bill'),
          paidBy: b.paidBy ?? 'self',
          completedInstallments: 0,
          createdAt: now.toISOString(),
        };
        // Nothing may change in a closed month, so the bill starts after it.
        const thisMonth = toDateStr(now).slice(0, 7);
        if (dataRef.current.cycleMonths?.some((m) => m.userId === rec.userId && m.monthKey === thisMonth && m.isClosed)) rec.skippedMonths = [thisMonth];
        const v = validateCycleBill(rec);
        if (!v.ok) return v.error;

        // Paid before it was added: record this month's payment so the bill does not start overdue.
        let firstPayment: CyclePayment | null = null;
        if (options?.paidThisMonth) {
          const monthKey = toDateStr(now).slice(0, 7);
          if (dataRef.current.cycleMonths?.some((m) => m.monthKey === monthKey && m.isClosed)) {
            return 'This month is closed. Reopen it to make changes.';
          }
          firstPayment = {
            id: newId('cpay'),
            userId: rec.userId,
            billId: rec.id,
            monthKey,
            amountMinor: rec.expectedAmountMinor,
            currency: rec.currency,
            paidAt: now.toISOString(),
            createdAt: now.toISOString(),
          };
          const paymentValidation = validateCyclePayment(firstPayment);
          if (!paymentValidation.ok) return paymentValidation.error;
          if (rec.installmentCount) rec.completedInstallments = 1;
        }

        let newDebt: Debt | null = null;
        if (rec.paidBy && rec.paidBy !== 'self') {
          if (rec.linkedDebtId) {
            const existingDebt = dataRef.current.debts.find((d) => d.id === rec.linkedDebtId);
            if (existingDebt && existingDebt.currency !== rec.currency) {
              return `The bill is in ${rec.currency} but its debt is in ${existingDebt.currency}. Use the same currency.`;
            }
          } else {
            newDebt = newBillDebt(rec);
            const debtValidation = validateDebt(newDebt);
            if (!debtValidation.ok) return debtValidation.error;
            rec.linkedDebtId = newDebt.id;
            rec.repayStatus = 'unpaid';
          }
        }

        const withBill = (d: AppData): AppData => ({
          ...d,
          cycleBills: [...(d.cycleBills ?? []), rec],
          cyclePayments: firstPayment ? [...(d.cyclePayments ?? []), firstPayment] : d.cyclePayments,
          debts: newDebt ? [...d.debts, newDebt] : d.debts,
        });
        return closedMonthBlocker(dataRef.current, withBill(dataRef.current), rec.id)
          ?? mutate(withBill, firstPayment ? 'Bill added and marked paid for this month' : 'Bill added', true);
      },
      updateCycleBill: async (id, patch, fromMonth, anotherPayer) => {
        const currentBill = dataRef.current.cycleBills?.find((b) => b.id === id);
        if (!currentBill) return 'Bill not found';
        const updated: CycleBill = { ...currentBill, ...patch };
        const v = validateCycleBill(updated);
        if (!v.ok) return v.error;

        const linkedDebtId = updated.linkedDebtId;
        if (linkedDebtId) {
          const debt = dataRef.current.debts.find((d) => d.id === linkedDebtId);
          if (debt && debt.currency !== updated.currency) {
            return `The bill is in ${updated.currency} but its debt is in ${debt.currency}. Use the same currency.`;
          }
        }

        const groups = dataRef.current.cycleGroups ?? [];
        const newGroup = groupOfBill(updated, groups)?.id !== groupOfBill(currentBill, groups)?.id;
        const newAmount = updated.expectedAmountMinor !== currentBill.expectedAmountMinor;
        const thisMonth = toDateStr(new Date()).slice(0, 7);
        const from = fromMonth ?? thisMonth;
        const newPayer = isPaidByOther(currentBill) !== isPaidByOther(updated)
          || Boolean(anotherPayer && mayBeNewPayer(currentBill, updated, from));
        const withBill = (d: AppData, bill: CycleBill): AppData => {
          const amounts = newAmount ? { ...d, cycleBillOverrides: keepMonthAmounts(d, currentBill, from) } : d;
          const kept = newPayer ? { ...amounts, cycleBillOverrides: keepMonthPayers(amounts, currentBill, bill, from) } : amounts;
          return {
            ...kept,
            cycleBills: (d.cycleBills ?? []).map((b) => (b.id === id ? bill : b)),
            cycleBillOverrides: newGroup ? keepClosedMonthGroups(kept, currentBill) : kept.cycleBillOverrides,
          };
        };
        const save = (bill: CycleBill, debts: Debt[], message: string) => (
          closedMonthBlocker(dataRef.current, withBill(dataRef.current, bill), id, true)
            ?? mutate((d) => ({ ...withBill(d, bill), debts }), message, true)
        );
        const touchesDebt = (['paidBy', 'payerName', 'expectedAmountMinor', 'repayDueDate'] as const).some((key) => key in patch);
        if (!touchesDebt) return save(updated, dataRef.current.debts, 'Bill updated');
        const until = from > thisMonth ? from : thisMonth;
        const covers = {
          before: payerCovers(dataRef.current, id, until),
          after: payerCovers(withBill(dataRef.current, updated), id, until),
          newPayer,
        };
        const sync = syncBillDebt(dataRef.current.debts, currentBill, updated, covers);
        if (!sync.ok) return sync.error;
        const changedDebt = sync.debts.find((debt) => !dataRef.current.debts.includes(debt));
        if (changedDebt) {
          const debtValidation = validateDebt(changedDebt);
          if (!debtValidation.ok) return debtValidation.error;
        }
        return save(sync.bill, sync.debts, sync.note ? `Bill updated. ${sync.note}` : 'Bill updated');
      },
      skipCycleBillMonth: (billId, monthKey) => changeBillMonths(billId, monthKey, true, (bill, d) => (
        skipBlocker(d, bill, monthKey) ?? { bill: skipMonth(bill, monthKey), message: `${bill.name} skipped for ${monthKey}` }
      )),
      unskipCycleBillMonth: (billId, monthKey) => changeBillMonths(billId, monthKey, true, (bill) => (
        { bill: unskipMonth(bill, monthKey), message: `${bill.name} is due again in ${monthKey}` }
      )),
      pauseCycleBill: (billId, monthKey) => {
        const bill = dataRef.current.cycleBills?.find((b) => b.id === billId);
        const from = bill ? pauseStartMonth(bill, dataRef.current.cyclePayments ?? [], monthKey) : monthKey;
        return changeBillMonths(billId, from, false, (b, d) => ({ bill: pauseBill(b, d.cyclePayments ?? [], from), message: `${b.name} paused from ${from}` }));
      },
      resumeCycleBill: (billId, monthKey) => changeBillMonths(billId, monthKey, false, (bill) => (
        { bill: resumeBill(bill, monthKey), message: `${bill.name} runs again from ${monthKey}` }
      )),
      setCycleBillOverride: async (billId, monthKey, patch) => {
        const bill = dataRef.current.cycleBills?.find((item) => item.id === billId);
        if (!bill) return 'Bill not found';
        if (dataRef.current.cycleMonths?.some((m) => m.userId === bill.userId && m.monthKey === monthKey && m.isClosed)) {
          return 'Month is closed. Reopen it before changing this month.';
        }
        if (patch.expectedAmountMinor !== undefined &&
          (!Number.isSafeInteger(patch.expectedAmountMinor) || patch.expectedAmountMinor <= 0)) {
          return 'Override amount must be a positive safe integer minor unit';
        }
        const existing = (dataRef.current.cycleBillOverrides ?? []).find(
          (item) => item.billId === billId && item.userId === bill.userId && item.monthKey === monthKey
        );
        const record: CycleBillOverride = {
          id: existing?.id ?? newId('bill_override'),
          userId: bill.userId,
          billId,
          monthKey,
          ...(existing ?? {}),
          ...patch,
          createdAt: existing?.createdAt ?? new Date().toISOString(),
        };
        const v = validateCycleBillOverride(record);
        if (!v.ok) return v.error;
        const withRecord = (curr: AppData): AppData => ({
          ...curr,
          cycleBillOverrides: [
            ...(curr.cycleBillOverrides ?? []).filter((item) => item.id !== record.id),
            record,
          ],
        });
        return closedMonthBlocker(dataRef.current, withRecord(dataRef.current), billId)
          ?? mutate(withRecord, 'Month-specific bill change saved', true);
      },
      deleteCycleBillOverride: async (billId, monthKey) => {
        const bill = dataRef.current.cycleBills?.find((item) => item.id === billId);
        if (!bill) return 'Bill not found';
        if (dataRef.current.cycleMonths?.some((m) => m.userId === bill.userId && m.monthKey === monthKey && m.isClosed)) {
          return 'Month is closed. Reopen it before restoring the recurring bill.';
        }
        const withoutRecord = (curr: AppData): AppData => ({
          ...curr,
          cycleBillOverrides: recurringMonth(curr.cycleBillOverrides ?? [], bill, monthKey),
        });
        return closedMonthBlocker(dataRef.current, withoutRecord(dataRef.current), billId)
          ?? mutate(withoutRecord, 'Recurring bill restored for this month', true);
      },
      deleteCycleBill: async (id, deleteLinkedDebt = false) => {
        const blocked = cycleBillDeleteBlocker(dataRef.current, id);
        if (blocked) { setToast({ message: blocked }); return blocked; }
        return mutate((d) => moveCycleBillToTrash(d, id, deleteLinkedDebt), 'Bill moved to Trash', true);
      },
      addCyclePayment: async (p) => {
        const d = dataRef.current;
        if (d.cycleMonths?.some((m) => m.monthKey === p.monthKey && m.isClosed)) {
          return 'This month is closed. Reopen it to make changes.';
        }
        const rec: CyclePayment = {
          ...p,
          id: newId('cpay'),
          createdAt: new Date().toISOString(),
        };
        const v = validateCyclePayment(rec);
        if (!v.ok) return v.error;
        const bill = d.cycleBills?.find((b) => b.id === rec.billId);
        const blocked = bill && paidTwiceBlocker(d, bill, rec);
        if (blocked) return blocked;
        const withPayment = (curr: AppData): AppData => {
          const bills = (curr.cycleBills ?? []).map((b) => {
            if (b.id === p.billId && b.installmentCount && !otherPaymentInMonth(curr, rec)) {
              return { ...b, completedInstallments: b.completedInstallments + 1 };
            }
            return b;
          });
          return {
            ...curr,
            cycleBills: bills,
            cyclePayments: [...(curr.cyclePayments ?? []), rec],
          };
        };
        return closedMonthBlocker(d, withPayment(d), rec.billId) ?? mutate(withPayment, 'Payment recorded', true);
      },
      undoCyclePayment: async (paymentId) => {
        const p = dataRef.current.cyclePayments?.find((x) => x.id === paymentId);
        if (!p) return 'Payment record not found';
        if (dataRef.current.cycleMonths?.some((m) => m.monthKey === p.monthKey && m.isClosed)) {
          return 'This month is closed. Reopen it to make changes.';
        }
        const blocked = closedMonthBlocker(dataRef.current, moveCyclePaymentToTrash(dataRef.current, paymentId), p.billId);
        if (blocked) { setToast({ message: blocked }); return blocked; }
        return mutate((curr) => moveCyclePaymentToTrash(curr, paymentId), 'Payment moved to Trash', true);
      },
      addCycleIncome: async (inc) => {
        const d = dataRef.current;
        if (d.cycleMonths?.some((m) => m.monthKey === inc.monthKey && m.isClosed)) {
          return 'This month is closed. Reopen it to make changes.';
        }
        const rec: CycleIncome = {
          ...inc,
          id: newId('cinc'),
          createdAt: new Date().toISOString(),
        };
        const v = validateCycleIncome(rec);
        if (!v.ok) return v.error;
        return mutate((curr) => ({
          ...curr,
          cycleIncomes: [...(curr.cycleIncomes ?? []), rec],
        }), 'Income added', true);
      },
      deleteCycleIncome: async (id) => {
        const inc = dataRef.current.cycleIncomes?.find((x) => x.id === id);
        if (inc && dataRef.current.cycleMonths?.some((m) => m.monthKey === inc.monthKey && m.isClosed)) {
          return 'This month is closed. Reopen it to make changes.';
        }
        return mutate((curr) => {
          const income = (curr.cycleIncomes ?? []).find((x) => x.id === id);
          return income ? withTrash({
            ...curr,
            cycleIncomes: (curr.cycleIncomes ?? []).filter((x) => x.id !== id),
          }, 'cycle_income', income, income.source, income.monthKey) : curr;
        }, 'Income moved to Trash', true);
      },
      closeCycleMonth: async (monthKey, notes, reason) => {
        const userId = 'default_user';
        const rec: CycleMonth = {
          id: newId('cmonth'),
          userId,
          monthKey,
          isClosed: true,
          closedAt: new Date().toISOString(),
          notes,
        };
        return mutate((curr) => {
          const current = (curr.cycleMonths ?? []).find((m) => m.userId === userId && m.monthKey === monthKey);
          if (current?.isClosed) throw new Error(`Month ${monthKey} is already locked`);
          const filtered = (curr.cycleMonths ?? []).filter((m) => !(m.userId === userId && m.monthKey === monthKey));
          const event: CycleMonthLockEvent = {
            id: newId('cycle_lock'),
            userId,
            monthKey,
            action: 'closed',
            actor: 'local_owner',
            reason: (reason ?? notes ?? '').trim() || undefined,
            createdAt: new Date().toISOString(),
          };
          const eventValidation = validateCycleMonthLockEvent(event);
          if (!eventValidation.ok) throw new Error(eventValidation.error);
          return {
            ...curr,
            cycleMonths: [...filtered, rec],
            cycleMonthLockEvents: [...(curr.cycleMonthLockEvents ?? []), event],
          };
        }, `Month ${monthKey} closed`, true);
      },
      reopenCycleMonth: async (monthKey, reason) => {
        const userId = 'default_user';
        return mutate((curr) => {
          const current = (curr.cycleMonths ?? []).find((m) => m.userId === userId && m.monthKey === monthKey);
          if (!current?.isClosed) throw new Error(`Month ${monthKey} is not locked`);
          const event: CycleMonthLockEvent = {
            id: newId('cycle_lock'),
            userId,
            monthKey,
            action: 'reopened',
            actor: 'local_owner',
            reason: reason?.trim() || undefined,
            createdAt: new Date().toISOString(),
          };
          const eventValidation = validateCycleMonthLockEvent(event);
          if (!eventValidation.ok) throw new Error(eventValidation.error);
          return {
            ...curr,
            cycleMonths: (curr.cycleMonths ?? []).filter((m) => !(m.userId === userId && m.monthKey === monthKey)),
            cycleMonthLockEvents: [...(curr.cycleMonthLockEvents ?? []), event],
          };
        }, `Month ${monthKey} reopened`, true);
      },
      setSettings: (s) => mutate((d) => ({ ...d, settings: { ...d.settings, ...s } })),
      addCustomCurrency: async (input) => {
        const code = normalizeCurrencyCode(input);
        if (!code) return { ok: false, error: 'Use 2 to 8 letters A-Z, e.g. KWD, NZD or BTC.' };
        const custom = dataRef.current.settings.customCurrencies ?? [];
        if (isSupportedCurrency(code) || custom.includes(code)) return { ok: true, code };
        if (custom.length >= MAX_CUSTOM_CURRENCIES) return { ok: false, error: `You can add up to ${MAX_CUSTOM_CURRENCIES} currencies. Remove an unused one in Settings first.` };
        const error = await mutate((d) => ({ ...d, settings: { ...d.settings, customCurrencies: [code, ...(d.settings.customCurrencies ?? [])] } }), undefined, true);
        return error ? { ok: false, error } : { ok: true, code };
      },
      removeCustomCurrency: async (code) => {
        if (dataRef.current.settings.currency === code) return `${code} is the default currency. Choose another default first.`;
        if (currenciesInUse(dataRef.current).has(code)) return `${code} is still used by saved records or items in Trash.`;
        return mutate((d) => ({ ...d, settings: { ...d.settings, customCurrencies: (d.settings.customCurrencies ?? []).filter((x) => x !== code) } }), undefined, true);
      },
      replaceAll: async (n, putBack = false, onUndo) => {
        const v = validateAppData(n);
        if (!v.ok) return v.error;
        const error = await mutate(() => v.value, putBack ? undefined : 'Data imported', true, true, onUndo);
        if (error !== SAVE_FAILED) return error;
        // Nothing is lost here: the old data stay, and Settings says so.
        setSaveError((shown) => shown && CANNOT_SAVE);
        setToast(null);
        return CANNOT_SAVE;
      },
      loadSample: () => mutate((d) => withSampleData(d, sampleData(today, d.settings.currency)), 'Sample data added'),
      removeSample: () => mutate((d) => withoutSampleData(d), 'Sample data removed'),
      restoreTrash: async (id) => {
        const current = dataRef.current;
        const found = current.trash.find((x) => x.id === id);
        if (!found) return 'Trash item not found';
        if (purgeExpiredTrash([found]).length === 0) return 'This item has expired and cannot be restored.';
        const item = withoutLostWallet(current, found);
        const lost = lostParentBlocker(current, item);
        if (lost) return lost;
        const payload = item.data as Record<string, unknown>;
        if (item.itemType === 'wallet_entry' && typeof payload.walletId === 'string' && !current.wallets.some((x) => x.id === payload.walletId)) {
          return 'Restore the wallet first; this entry belongs to it.';
        }
        if (item.itemType === 'wallet_transfer') {
          if (typeof payload.fromWalletId === 'string' && !current.wallets.some((x) => x.id === payload.fromWalletId)) {
            return 'Restore the source wallet first; this transfer belongs to it.';
          }
          if (typeof payload.toWalletId === 'string' && !current.wallets.some((x) => x.id === payload.toWalletId)) {
            return 'Restore the destination wallet first; this transfer belongs to it.';
          }
        }
        if (item.itemType === 'mess_group') {
          const blocked = messGroupRestoreBlocker(current, item);
          if (blocked) return blocked;
        }
        if (item.itemType === 'mess_member' && typeof payload.groupId === 'string' && !current.messGroups.some((x) => x.id === payload.groupId)) {
          return 'Restore the mess group first; this member belongs to it.';
        }
        if (['mess_meal', 'mess_expense'].includes(item.itemType) && typeof payload.groupId === 'string' && !current.messGroups.some((x) => x.id === payload.groupId)) {
          return 'Restore the group first; this mess record belongs to it.';
        }
        if (item.itemType === 'mess_meal' && typeof payload.memberId === 'string' && !current.messMembers.some((x) => x.id === payload.memberId)) {
          return 'Restore the member first; this meal belongs to them.';
        }
        if (item.itemType === 'mess_expense' && typeof payload.payerMemberId === 'string' && !current.messMembers.some((x) => x.id === payload.payerMemberId)) {
          return 'Restore the paying member first; this mess expense needs them.';
        }
        if (item.itemType === 'mess_expense' && Array.isArray(payload.allocations) && payload.allocations.some((share: MessAllocation) => !current.messMembers.some((x) => x.id === share.memberId))) {
          return 'Restore the member first; this mess expense has a share for them.';
        }
        if (['expense', 'mess_expense'].includes(item.itemType) && typeof payload.walletId === 'string' && !current.wallets.some((x) => x.id === payload.walletId)) {
          return 'Restore the wallet first; this expense was paid from it.';
        }
        if (item.itemType === 'daily_expense' && typeof payload.sheetId === 'string' && !current.dailyExpenseSheets.some((x) => x.id === payload.sheetId)) {
          return 'Restore the sheet first; this daily expense belongs to it.';
        }
        if (item.itemType === 'cycle_payment') {
          const blocked = cyclePaymentRestoreBlocker(current, item);
          if (blocked) return blocked;
        }
        if (item.itemType === 'cycle_bill') {
          const blocked = cycleBillRestoreBlocker(current, item);
          if (blocked) return blocked;
        }
        if (item.itemType === 'cycle_income') {
          const blocked = cycleIncomeRestoreBlocker(current, item);
          if (blocked) return blocked;
        }
        if (restoreTrashRecord(current, item) === current) return 'Already in use. Nothing was restored.';
        if (item.itemType === 'daily_expense_sheet') {
          return mutate((d) => restoreTrashRecord(d, item), dailySheetRestoreMessage(restoreDailySheet(current, item)), true);
        }
        return mutate((d) => restoreTrashRecord(d, item), 'Item restored from Trash', true);
      },
      purgeTrash: async () => mutate((d) => ({
        ...d,
        trash: purgeExpiredTrash(d.trash),
      }), 'Expired Trash removed', true),
      deleteTrashItem: async (id) => mutate((d) => ({
        ...d,
        trash: withoutTrashItem(d.trash, id),
      }), 'Trash item permanently deleted', true),
      emptyTrash: async () => mutate((d) => ({ ...d, trash: [] }), 'Trash emptied permanently', true),
      deleteEverything: async () => {
        await writeChain.current;
        await storageCoordinator.runExclusive(() => repo.clear());
        const fresh = emptyData();
        persistedRawRef.current = null;
        dataRef.current = fresh; setDataState(fresh); setToast(null); setLoadError(null); setLeftOut(null);
        // The main data is gone first, so a failure below never leaves it on screen.
        await storageCoordinator.runExclusive(() => eraseDeviceData());
      },
      getUnreadableCopy: () => repo.getCorrupt(),
      retryLoad: () => { setStatus('loading'); void repo.load().then(applyLoaded); },
    };
  }, [status, loadError, unreadableCopyKept, saveError, leftOut, data, today, toast, mutate, applyLoaded]);

  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}
