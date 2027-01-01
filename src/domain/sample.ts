import { base64Decode } from '../crypto/bytes';
import { readCycleBillTrashPayload } from './cycleBillTrash';
import { addDays, dayOf, withDay } from './dates';
import { allocateByMeals } from './mess';
import { SAMPLE_RECEIPT_JPEGS } from './sampleReceipts';
import { createTrashRecord } from './trash';
import type { AppData, CycleBill, CycleBillOverride, CycleIncome, CyclePayment, DailyExpenseEntry, DailyExpenseField, DailyExpenseSheet, Expense, MessExpense, MessGroup, MessMeal, MessMember, ReceiptAttachment, SyncedContact, Task, TrashRecord, Wallet, WalletEntry, WalletTransfer } from './types';
import { emptyData } from './types';

/** Clearly-labelled demo data (every record has sample: true). Not the user's real data. */
export function sampleData(today: string, currency = 'BDT'): AppData {
  const d = emptyData();
  d.settings.currency = currency;
  const currentMonthKey = today.slice(0, 7);
  const [year, month] = currentMonthKey.split('-').map(Number);
  const previousMonthKey = month === 1
    ? `${year - 1}-12`
    : `${year}-${String(month - 1).padStart(2, '0')}`;
  const lastMonthDay = (day: number) => `${previousMonthKey}-${String(day).padStart(2, '0')}`;
  // Spending is dated on or before the load day and anything due on or after it; near the
  // month's end bills share its last day.
  const later = (days: number) => withDay(today, dayOf(today) + days);
  const base = { notes: '', dueTime: null, recurrence: 'none' as const, deletedAt: null, originalText: null, sample: true, createdAt: today };
  d.tasks = [
    { ...base, id: 'sample_t1', title: 'Sample: Pay electricity bill', dueDate: today, priority: 'high', category: 'Home', done: false },
    { ...base, id: 'sample_t2', title: 'Sample: Call family', dueDate: addDays(today, 2), priority: 'medium', category: 'Personal', done: false },
    { ...base, id: 'sample_t3', title: 'Sample: Weekly review', dueDate: addDays(today, 5), priority: 'low', category: 'Work', done: false, recurrence: 'weekly' },
    { ...base, id: 'sample_t4', title: 'Sample: Submit project update', dueDate: addDays(today, 1), dueTime: '17:00', priority: 'high', category: 'Work', done: false },
    { ...base, id: 'sample_t5', title: 'Sample: Buy medicine', dueDate: addDays(today, 1), priority: 'medium', category: 'Health', done: true },
    { ...base, id: 'sample_t6', title: 'Sample: Plan weekend meal', dueDate: addDays(today, 3), priority: 'low', category: 'Home', done: false },
    { ...base, id: 'sample_t7', title: 'Sample: Doctor appointment', notes: 'Sample: take the last test report', dueDate: addDays(today, 2), dueTime: '10:30', priority: 'high', category: 'Health', done: false },
    { ...base, id: 'sample_t8', title: 'Sample: Morning walk', dueDate: today, priority: 'low', category: 'Personal', done: false, recurrence: 'daily' },
    { ...base, id: 'sample_t9', title: 'Sample: Pay internet bill', dueDate: addDays(today, 4), priority: 'medium', category: 'Home', done: false, recurrence: 'monthly', repeatDay: dayOf(addDays(today, 4)) },
    { ...base, id: 'sample_t10', title: 'Sample: Revise chapter 5', notes: 'Sample: exam next week', dueDate: addDays(today, 3), priority: 'medium', category: 'Study', done: false },
    { ...base, id: 'sample_t11', title: 'Sample: Read a book', dueDate: null, priority: 'low', category: 'Other', done: false },
    { ...base, id: 'sample_t12', title: 'Sample: Renew passport', dueDate: addDays(today, 7), priority: 'medium', category: 'Other', done: false, originalText: 'Sample: remind me to renew passport next week' },
  ];
  d.expenses = [
    { id: 'sample_e1', amountMinor: 25000, currency, category: 'Food', note: 'Sample: groceries', date: today, walletId: null, originalText: null, sample: true },
    { id: 'sample_e2', amountMinor: 8000, currency, category: 'Transport', note: 'Sample: rickshaw', date: addDays(today, -1), walletId: null, originalText: null, sample: true },
    { id: 'sample_e3', amountMinor: 12000, currency, category: 'Bills', note: 'Sample: mobile recharge', date: addDays(today, -2), walletId: null, originalText: null, sample: true },
    { id: 'sample_e4', amountMinor: 18000, currency, category: 'Food', note: 'Sample: lunch with team', date: addDays(today, -3), walletId: null, originalText: null, sample: true },
    { id: 'sample_e5', amountMinor: 45000, currency, category: 'Shopping', note: 'Sample: household items', date: addDays(today, -4), walletId: null, originalText: null, sample: true },
    { id: 'sample_e6', amountMinor: 6000, currency, category: 'Transport', note: 'Sample: bus fare', date: addDays(today, -5), walletId: null, originalText: null, sample: true },
    { id: 'sample_e7', amountMinor: 9000, currency, category: 'Health', note: 'Sample: medicine', date: addDays(today, -1), walletId: 'sample_wallet_cash', originalText: null, sample: true },
    { id: 'sample_e8', amountMinor: 35000, currency, category: 'Education', note: 'Sample: textbook', date: addDays(today, -6), walletId: 'sample_wallet_card', originalText: null, sample: true },
    { id: 'sample_e9', amountMinor: 50000, currency, category: 'Family', note: 'Sample: gift for mother', date: addDays(today, -2), walletId: 'sample_wallet_mobile', originalText: null, sample: true },
    { id: 'sample_e10', amountMinor: 30000, currency, category: 'Other', note: 'Sample: phone repair', date: addDays(today, -3), walletId: null, originalText: 'Sample: spent 300 on phone repair', sample: true },
  ];
  d.goals = [
    { id: 'sample_g1', name: 'Sample: Emergency fund', targetMinor: 10000000, savedMinor: 2500000, currency, sample: true },
    { id: 'sample_g2', name: 'Sample: New phone', targetMinor: 4500000, savedMinor: 2700000, currency, sample: true },
    { id: 'sample_g3', name: 'Sample: Course fee', targetMinor: 1800000, savedMinor: 600000, currency, sample: true },
    { id: 'sample_g4', name: 'Sample: Eid shopping', targetMinor: 1500000, savedMinor: 1500000, currency, sample: true },
  ];
  d.debts = [
    { id: 'sample_d1', person: 'Sample: Friend', direction: 'owed_to_me', amountMinor: 500000, paidMinor: 100000, currency, dueDate: null, createdAt: `${today}T00:00:00.000Z`, sample: true },
    { id: 'sample_d2', person: 'Sample: Karim', direction: 'i_owe', amountMinor: 82000, paidMinor: 0, currency, dueDate: null, createdAt: `${today}T00:00:00.000Z`, sample: true },
    { id: 'sample_d3', person: 'Sample: Nadia', direction: 'owed_to_me', amountMinor: 150000, paidMinor: 75000, currency, dueDate: addDays(today, 7), createdAt: `${today}T01:00:00.000Z`, sample: true },
    { id: 'sample_d4', person: 'Sample: Office advance', direction: 'i_owe', amountMinor: 120000, paidMinor: 30000, currency, dueDate: addDays(today, 10), createdAt: `${today}T02:00:00.000Z`, sample: true },
    { id: 'sample_d5', person: 'Sample: Rafi', direction: 'owed_to_me', amountMinor: 200000, paidMinor: 200000, currency, dueDate: null, createdAt: `${today}T03:00:00.000Z`, sample: true },
  ];
  d.cycleGroups = [
    { id: 'sample_cgrp1', userId: 'default_user', name: 'Sample: Utilities', sortOrder: 0, sample: true, createdAt: today },
    { id: 'sample_cgrp2', userId: 'default_user', name: 'Sample: Home', sortOrder: 1, sample: true, createdAt: today },
    { id: 'sample_cgrp3', userId: 'default_user', name: 'Sample: Services', sortOrder: 2, sample: true, createdAt: today },
  ];
  const bill = (id: string, name: string, groupId: string, amountMinor: number, dueDay: string, payee: string, rest: Partial<CycleBill> = {}): CycleBill => ({
    id, userId: 'default_user', name, groupId, expectedAmountMinor: amountMinor, currency, dueDay: dayOf(dueDay), payee,
    isVariable: false, isPaused: false, autopay: false, completedInstallments: 0, paidBy: 'self', sample: true, createdAt: lastMonthDay(1), ...rest,
  });
  d.cycleBills = [
    bill('sample_cbill1', 'Sample: Electricity Bill', 'sample_cgrp1', 150000, later(2), 'Sample: Power Grid'),
    bill('sample_cbill2', 'Sample: Internet Fiber', 'sample_cgrp1', 82000, later(4), 'Sample: Fiber ISP', {
      paidBy: 'person', payerName: 'Sample: Karim', linkedDebtId: 'sample_d2', repayStatus: 'unpaid', createdAt: today,
    }),
    bill('sample_cbill3', 'Sample: Apartment rent', 'sample_cgrp2', 1200000, later(1), 'Sample: Landlord'),
    bill('sample_cbill4', 'Sample: Streaming service', 'sample_cgrp3', 65000, later(6), 'Sample: Streaming', { autopay: true }),
    bill('sample_cbill5', 'Sample: Cooking gas', 'sample_cgrp2', 80000, later(3), 'Sample: Gas company', { isVariable: true }),
    bill('sample_cbill6', 'Sample: Laptop installment', 'sample_cgrp3', 250000, later(5), 'Sample: Electronics shop', { installmentCount: 6, completedInstallments: 1 }),
    bill('sample_cbill7', 'Sample: Gym membership', 'sample_cgrp3', 150000, later(7), 'Sample: City Gym', { isPaused: true, pausedFrom: currentMonthKey }),
    bill('sample_cbill8', 'Sample: Newspaper', 'sample_cgrp2', 30000, later(8), 'Sample: News agent', { skippedMonths: [currentMonthKey] }),
  ];
  const payment = (id: string, billId: string, monthKey: string, amountMinor: number, paidAt: string): CyclePayment => ({
    id, userId: 'default_user', billId, monthKey, amountMinor, currency, paidAt, sample: true, createdAt: paidAt,
  });
  // Last month every bill that ran was paid in full; the old electricity price and the gas reading are kept for it below.
  const lastMonthPaid = `${lastMonthDay(5)}T10:00:00.000Z`;
  d.cyclePayments = [
    payment('sample_cpay1', 'sample_cbill1', currentMonthKey, 50000, `${today}T10:00:00.000Z`), // ৳500 of ৳1,600 this month
    payment('sample_cpay2', 'sample_cbill3', currentMonthKey, 1200000, `${today}T11:00:00.000Z`),
    payment('sample_cpay_last1', 'sample_cbill1', previousMonthKey, 140000, lastMonthPaid),
    payment('sample_cpay_last3', 'sample_cbill3', previousMonthKey, 1200000, lastMonthPaid),
    payment('sample_cpay_last4', 'sample_cbill4', previousMonthKey, 65000, lastMonthPaid),
    payment('sample_cpay_last5', 'sample_cbill5', previousMonthKey, 72000, lastMonthPaid),
    payment('sample_cpay_last6', 'sample_cbill6', previousMonthKey, 250000, lastMonthPaid),
    payment('sample_cpay_last7', 'sample_cbill7', previousMonthKey, 150000, lastMonthPaid),
    payment('sample_cpay_last8', 'sample_cbill8', previousMonthKey, 30000, lastMonthPaid),
  ];
  const income = (id: string, source: string, amountMinor: number, monthKey: string, receivedAt: string): CycleIncome => ({
    id, userId: 'default_user', source, amountMinor, currency, monthKey, receivedAt, isReceived: true, sample: true, createdAt: `${today}T08:00:00.000Z`,
  });
  d.cycleIncomes = [
    income('sample_cinc1', 'Sample: Monthly Salary', 500000, currentMonthKey, today),
    income('sample_cinc2', 'Sample: Freelance work', 180000, currentMonthKey, addDays(today, -Math.min(4, dayOf(today) - 1))),
    income('sample_cinc_last1', 'Sample: Monthly Salary', 500000, previousMonthKey, lastMonthDay(1)),
  ];
  const override = (id: string, billId: string, monthKey: string, amountMinor: number, groupId: string, group: string): CycleBillOverride => ({
    id, billId, userId: 'default_user', monthKey, expectedAmountMinor: amountMinor, groupId, group, sample: true, createdAt: `${today}T07:00:00.000Z`,
  });
  d.cycleBillOverrides = [
    override('sample_coverride1', 'sample_cbill1', currentMonthKey, 160000, 'sample_cgrp1', 'Sample: Utilities'),
    override('sample_coverride_last1', 'sample_cbill1', previousMonthKey, 140000, 'sample_cgrp1', 'Sample: Utilities'),
    override('sample_coverride_last5', 'sample_cbill5', previousMonthKey, 72000, 'sample_cgrp2', 'Sample: Home'),
  ];
  // No closed month: closing one would lock the user's own bills for that month too.

  const cashWallet: Wallet = {
    id: 'sample_wallet_cash',
    name: 'Sample: Cash Wallet',
    currency,
    openingBalanceMinor: 100000,
    createdAt: `${today}T05:00:00.000Z`,
    sample: true,
  };
  const bankWallet: Wallet = {
    id: 'sample_wallet_bank',
    name: 'Sample: Bank Account',
    currency,
    openingBalanceMinor: 750000,
    createdAt: `${today}T05:00:00.000Z`,
    sample: true,
  };
  const cardWallet: Wallet = {
    id: 'sample_wallet_card',
    name: 'Sample: Card',
    currency,
    openingBalanceMinor: 300000,
    createdAt: `${today}T05:00:00.000Z`,
    sample: true,
  };
  const mobileWallet: Wallet = {
    id: 'sample_wallet_mobile',
    name: 'Sample: Mobile Wallet',
    currency,
    openingBalanceMinor: 180000,
    createdAt: `${today}T05:30:00.000Z`,
    sample: true,
  };
  d.wallets = [cashWallet, bankWallet, cardWallet, mobileWallet];
  const walletEntries: WalletEntry[] = [
    { id: 'sample_wentry1', walletId: cashWallet.id, direction: 'in', amountMinor: 50000, date: today, note: 'Sample: cash added', sample: true },
    { id: 'sample_wentry2', walletId: cashWallet.id, direction: 'out', amountMinor: 12000, date: addDays(today, -1), note: 'Sample: lunch expense', sample: true },
    { id: 'sample_wentry3', walletId: bankWallet.id, direction: 'in', amountMinor: 500000, date: today, note: 'Sample: salary received', sample: true },
    { id: 'sample_wentry4', walletId: cardWallet.id, direction: 'out', amountMinor: 25000, date: addDays(today, -2), note: 'Sample: online purchase', sample: true },
    { id: 'sample_wentry5', walletId: bankWallet.id, direction: 'out', amountMinor: 90000, date: addDays(today, -3), note: 'Sample: utility payment', sample: true },
    { id: 'sample_wentry6', walletId: mobileWallet.id, direction: 'in', amountMinor: 250000, date: addDays(today, -2), note: 'Sample: mobile wallet top up', sample: true },
    { id: 'sample_wentry7', walletId: mobileWallet.id, direction: 'out', amountMinor: 45000, date: addDays(today, -1), note: 'Sample: mobile wallet payment', sample: true },
  ];
  d.walletEntries = walletEntries;
  d.walletTransfers = [{
    id: 'sample_wtransfer1',
    fromWalletId: bankWallet.id,
    toWalletId: cashWallet.id,
    amountMinor: 30000,
    date: today,
    note: 'Sample: weekly cash withdrawal',
    sample: true,
  } satisfies WalletTransfer, {
    id: 'sample_wtransfer2',
    fromWalletId: bankWallet.id,
    toWalletId: cardWallet.id,
    amountMinor: 100000,
    date: addDays(today, -2),
    note: 'Sample: card top up',
    sample: true,
  } satisfies WalletTransfer, {
    id: 'sample_wtransfer3',
    fromWalletId: bankWallet.id,
    toWalletId: mobileWallet.id,
    amountMinor: 75000,
    date: addDays(today, -1),
    note: 'Sample: mobile wallet top up',
    sample: true,
  } satisfies WalletTransfer];

  const messGroup: MessGroup = {
    id: 'sample_mess_group',
    name: 'Sample: Shared Flat',
    currency,
    createdAt: `${today}T04:00:00.000Z`,
    sample: true,
  };
  const messMembers: MessMember[] = [
    { id: 'sample_member_self', groupId: messGroup.id, name: 'Sample: You', contactId: 'sample_contact1', isSelf: true, sample: true },
    { id: 'sample_member_rahim', groupId: messGroup.id, name: 'Sample: Rahim', contactId: 'sample_contact2', isSelf: false, sample: true },
    { id: 'sample_member_nadia', groupId: messGroup.id, name: 'Sample: Nadia', contactId: null, isSelf: false, sample: true },
  ];
  d.messGroups = [messGroup];
  d.messMembers = messMembers;
  const messMeals: MessMeal[] = [
    { id: 'sample_meal1', groupId: messGroup.id, memberId: messMembers[0].id, date: today, halfMealUnits: 2, sample: true },
    { id: 'sample_meal2', groupId: messGroup.id, memberId: messMembers[1].id, date: today, halfMealUnits: 1, sample: true },
    { id: 'sample_meal3', groupId: messGroup.id, memberId: messMembers[2].id, date: today, halfMealUnits: 2, sample: true },
    { id: 'sample_meal4', groupId: messGroup.id, memberId: messMembers[0].id, date: addDays(today, -1), halfMealUnits: 1, sample: true },
    { id: 'sample_meal5', groupId: messGroup.id, memberId: messMembers[1].id, date: addDays(today, -1), halfMealUnits: 2, sample: true },
    { id: 'sample_meal6', groupId: messGroup.id, memberId: messMembers[2].id, date: addDays(today, -1), halfMealUnits: 2, sample: true },
  ];
  d.messMeals = messMeals;
  const messExpense: MessExpense = {
    id: 'sample_mess_expense1',
    groupId: messGroup.id,
    amountMinor: 12000,
    date: today,
    category: 'Food',
    note: 'Sample: weekly groceries',
    payerMemberId: messMembers[0].id,
    walletId: cashWallet.id,
    allocationMode: 'custom',
    mealRangeStart: null,
    mealRangeEnd: null,
    allocations: [
      { memberId: messMembers[0].id, amountMinor: 5000 },
      { memberId: messMembers[1].id, amountMinor: 3500 },
      { memberId: messMembers[2].id, amountMinor: 3500 },
    ],
    sample: true,
  };
  d.messExpenses = [messExpense];
  d.messExpenses.push({
    id: 'sample_mess_expense2',
    groupId: messGroup.id,
    amountMinor: 8500,
    date: addDays(today, -2),
    category: 'Utilities',
    note: 'Sample: shared cleaning supplies',
    payerMemberId: messMembers[1].id,
    walletId: null,
    allocationMode: 'equal',
    mealRangeStart: null,
    mealRangeEnd: null,
    allocations: [
      { memberId: messMembers[0].id, amountMinor: 2833 },
      { memberId: messMembers[1].id, amountMinor: 2834 },
      { memberId: messMembers[2].id, amountMinor: 2833 },
    ],
    sample: true,
  });
  const mealRangeStart = addDays(today, -1);
  const mealUnits = new Map<string, number>();
  for (const meal of messMeals) if (meal.date >= mealRangeStart) mealUnits.set(meal.memberId, (mealUnits.get(meal.memberId) ?? 0) + meal.halfMealUnits);
  d.messExpenses.push({
    id: 'sample_mess_expense3',
    groupId: messGroup.id,
    amountMinor: 9000,
    date: today,
    category: 'Food',
    note: 'Sample: fish and vegetables, shared by meals',
    payerMemberId: messMembers[2].id,
    walletId: null,
    allocationMode: 'meals',
    mealRangeStart,
    mealRangeEnd: today,
    allocations: allocateByMeals(9000, [...mealUnits].map(([memberId, halfMealUnits]) => ({ memberId, halfMealUnits }))),
    sample: true,
  });
  const dailyFields: DailyExpenseField[] = [
    { id: 'sample_daily_field_transport', name: 'Transport type', type: 'text', options: [], required: false, sample: true },
    { id: 'sample_daily_field_paid_by', name: 'Paid by', type: 'choice', options: ['Cash', 'Bank', 'Card'], required: false, sample: true },
    { id: 'sample_daily_field_km', name: 'Distance (km)', type: 'number', options: [], required: false, sample: true },
    { id: 'sample_daily_field_purpose', name: 'Purpose', type: 'text', options: [], required: false, sample: true },
  ];
  const dailySheet: DailyExpenseSheet = {
    id: 'sample_daily_sheet',
    name: 'Sample: Daily Travel & Meals',
    currency,
    fieldIds: dailyFields.map((field) => field.id),
    createdAt: `${today}T02:00:00.000Z`,
    sample: true,
  };
  const dailyEntries: DailyExpenseEntry[] = [
    {
      id: 'sample_daily_entry1',
      sheetId: dailySheet.id,
      date: today,
      amountMinor: 20000,
      currency,
      category: 'Home to Sankar',
      note: 'Sample: morning trip',
      customValues: { [dailyFields[0].id]: 'Rickshaw', [dailyFields[1].id]: 'Cash', [dailyFields[2].id]: '4', [dailyFields[3].id]: 'Office' },
      sample: true,
    },
    {
      id: 'sample_daily_entry2',
      sheetId: dailySheet.id,
      date: today,
      amountMinor: 25000,
      currency,
      category: 'Lunch',
      note: 'Sample: lunch',
      customValues: { [dailyFields[0].id]: 'Walk', [dailyFields[1].id]: 'Card', [dailyFields[2].id]: '0.5', [dailyFields[3].id]: 'Lunch' },
      sample: true,
    },
    {
      id: 'sample_daily_entry3',
      sheetId: dailySheet.id,
      date: addDays(today, -1),
      amountMinor: 8000,
      currency,
      category: 'Internal rickshaw',
      note: 'Sample: previous day trip',
      customValues: { [dailyFields[0].id]: 'Rickshaw', [dailyFields[1].id]: 'Cash', [dailyFields[2].id]: '2', [dailyFields[3].id]: 'Office' },
      sample: true,
    },
    {
      id: 'sample_daily_entry4',
      sheetId: dailySheet.id,
      date: addDays(today, -2),
      amountMinor: 32000,
      currency,
      category: 'Groceries',
      note: 'Sample: fruit and snacks',
      customValues: { [dailyFields[0].id]: 'Walk', [dailyFields[1].id]: 'Cash', [dailyFields[2].id]: '1', [dailyFields[3].id]: 'Market' },
      sample: true,
    },
    {
      id: 'sample_daily_entry5',
      sheetId: dailySheet.id,
      date: addDays(today, -3),
      amountMinor: 15000,
      currency,
      category: 'Medicine',
      note: 'Sample: pharmacy',
      customValues: { [dailyFields[0].id]: 'CNG', [dailyFields[1].id]: 'Bank', [dailyFields[2].id]: '6', [dailyFields[3].id]: 'Pharmacy' },
      sample: true,
    },
    {
      id: 'sample_daily_entry6',
      sheetId: dailySheet.id,
      date: addDays(today, -4),
      amountMinor: 18000,
      currency,
      category: 'Coffee',
      note: 'Sample: afternoon coffee',
      customValues: { [dailyFields[0].id]: 'Walk', [dailyFields[1].id]: 'Cash', [dailyFields[2].id]: '0.5', [dailyFields[3].id]: 'Break' },
      sample: true,
    },
    {
      id: 'sample_daily_entry7',
      sheetId: dailySheet.id,
      date: addDays(today, -5),
      amountMinor: 42000,
      currency,
      category: 'Household',
      note: 'Sample: cleaning supplies',
      customValues: { [dailyFields[0].id]: 'CNG', [dailyFields[1].id]: 'Bank', [dailyFields[2].id]: '5', [dailyFields[3].id]: 'Shopping' },
      sample: true,
    },
    {
      id: 'sample_daily_entry8',
      sheetId: dailySheet.id,
      date: addDays(today, -6),
      amountMinor: 22000,
      currency,
      category: 'Breakfast',
      note: 'Sample: breakfast on the way to work',
      customValues: { [dailyFields[0].id]: 'Rickshaw', [dailyFields[1].id]: 'Cash', [dailyFields[2].id]: '2', [dailyFields[3].id]: 'Office' },
      sample: true,
    },
  ];
  d.dailyExpenseFields = dailyFields;
  d.dailyExpenseSheets = [dailySheet];
  d.dailyExpenseEntries = dailyEntries;
  const contacts: SyncedContact[] = [
    { id: 'sample_contact1', fullName: 'Sample: You', phones: ['+8801700000001'], emails: ['you@example.test'], photoUri: null, syncedAt: `${today}T03:00:00.000Z`, sample: true },
    { id: 'sample_contact2', fullName: 'Sample: Rahim', phones: ['+8801700000002'], emails: ['rahim@example.test'], photoUri: null, syncedAt: `${today}T03:00:00.000Z`, sample: true },
    { id: 'sample_contact3', fullName: 'Sample: Nadia', phones: ['+8801700000003'], emails: ['nadia@example.test'], photoUri: null, syncedAt: `${today}T03:00:00.000Z`, sample: true },
    { id: 'sample_contact4', fullName: 'Sample: Karim', phones: ['+8801700000004'], emails: ['karim@example.test'], photoUri: null, syncedAt: `${today}T03:00:00.000Z`, sample: true },
  ];
  d.syncedContacts = contacts;
  const receipt = (id: string, recordType: ReceiptAttachment['recordType'], recordId: string, fileName: string, dataBase64: string): ReceiptAttachment => ({
    id, recordType, recordId, fileName, mimeType: 'image/jpeg', sizeBytes: base64Decode(dataBase64)!.length, dataBase64, createdAt: `${today}T09:00:00.000Z`,
  });
  d.receiptAttachments = [
    receipt('sample_receipt_grocery', 'expense', 'sample_e1', 'sample-grocery-receipt.jpg', SAMPLE_RECEIPT_JPEGS.grocery),
    receipt('sample_receipt_pharmacy', 'daily_expense', 'sample_daily_entry5', 'sample-pharmacy-receipt.jpg', SAMPLE_RECEIPT_JPEGS.pharmacy),
    receipt('sample_receipt_electricity', 'cycle_payment', 'sample_cpay1', 'sample-electricity-payment.jpg', SAMPLE_RECEIPT_JPEGS.electricity),
    receipt('sample_receipt_loan', 'debt', 'sample_d1', 'sample-loan-note.jpg', SAMPLE_RECEIPT_JPEGS.loan),
    receipt('sample_receipt_bank', 'wallet', 'sample_wallet_bank', 'sample-account-opening.jpg', SAMPLE_RECEIPT_JPEGS.bank),
    receipt('sample_receipt_deposit', 'wallet_entry', 'sample_wentry3', 'sample-deposit-slip.jpg', SAMPLE_RECEIPT_JPEGS.deposit),
    receipt('sample_receipt_transfer', 'wallet_transfer', 'sample_wtransfer1', 'sample-transfer.jpg', SAMPLE_RECEIPT_JPEGS.transfer),
    receipt('sample_receipt_mess', 'mess_expense', 'sample_mess_expense1', 'sample-mess-groceries.jpg', SAMPLE_RECEIPT_JPEGS.mess),
    receipt('sample_receipt_rent', 'cycle_bill', 'sample_cbill3', 'sample-rent-agreement.jpg', SAMPLE_RECEIPT_JPEGS.rent),
    receipt('sample_receipt_salary', 'cycle_income', 'sample_cinc1', 'sample-salary-slip.jpg', SAMPLE_RECEIPT_JPEGS.salary),
  ];
  // Something to restore from Trash. Ids are fixed so loading twice does not add them twice.
  const deletedAt = `${addDays(today, -1)}T06:00:00.000Z`;
  const oldTask: Task = { ...base, id: 'sample_t_deleted', title: 'Sample: Old shopping list', dueDate: today, priority: 'low', category: 'Home', done: false };
  const oldExpense: Expense = { id: 'sample_e_deleted', amountMinor: 4000, currency, category: 'Food', note: 'Sample: coffee, entered twice', date: addDays(today, -1), walletId: null, originalText: null, sample: true };
  d.trash = [
    { ...createTrashRecord('task', oldTask, oldTask.id, oldTask.title, oldTask.category, deletedAt), id: 'sample_trash_task' },
    { ...createTrashRecord('expense', oldExpense, oldExpense.id, oldExpense.category, oldExpense.date, deletedAt), id: 'sample_trash_expense' },
  ];
  return d;
}

type Listed = { id: string; sample?: boolean };

const SAMPLE_LISTS = [
  'tasks', 'expenses', 'goals', 'debts', 'wallets', 'walletEntries', 'walletTransfers', 'syncedContacts',
  'messGroups', 'messMembers', 'messMeals', 'messExpenses', 'dailyExpenseFields', 'dailyExpenseSheets',
  'dailyExpenseEntries', 'cycleGroups', 'cycleBills', 'cycleBillOverrides', 'cycleMonthLockEvents',
  'cycleIncomes', 'cyclePayments', 'cycleMonths',
] as const satisfies readonly (keyof AppData)[];

type SampleList = (typeof SAMPLE_LISTS)[number];
const listOf = (d: AppData, key: SampleList) => (d[key] ?? []) as Listed[];
const setList = (d: AppData, key: SampleList, list: Listed[]) => { (d as unknown as Record<SampleList, Listed[]>)[key] = list; };

// Home shows nothing of contacts, and the other two stay behind when their sheet or bills are deleted.
const NOT_COUNTED: readonly SampleList[] = ['syncedContacts', 'dailyExpenseFields', 'cycleMonthLockEvents'];

/** False for a new user, and again once everything is deleted. */
export const hasRecords = (d: AppData) => SAMPLE_LISTS.some((key) => !NOT_COUNTED.includes(key) && listOf(d, key).length > 0);

export const hasSampleData = (d: AppData) => SAMPLE_LISTS.some((key) => listOf(d, key).some((x) => x.sample));

export const isSampleReceiptId = (id: string) => id.startsWith('sample_');

/** The record a Trash item holds; a deleted bill is kept together with its payments. */
function trashedRecord(item: TrashRecord): Listed | null {
  const data = item.itemType === 'cycle_bill' ? readCycleBillTrashPayload(item.data).bill : item.data;
  return data && typeof data === 'object' ? data as Listed : null;
}

function freeId(id: string, taken: (id: string) => boolean): string {
  if (!taken(id)) return id;
  let n = 2;
  while (taken(`${id}_${n}`)) n++;
  return `${id}_${n}`;
}

/**
 * The sample with a new id for each record whose own id is still used in Trash, and every link to it changed
 * too. With the old id the deleted record could not be restored. Its photo stays with it in the same way.
 */
function besideTrash(d: AppData, s: AppData): AppData {
  const inUse = new Set(SAMPLE_LISTS.flatMap((key) => listOf(d, key).map((x) => x.id)));
  const trash = JSON.stringify(d.trash);
  const ids = new Map<string, string>();
  for (const { id } of SAMPLE_LISTS.flatMap((key) => listOf(s, key))) {
    if (!inUse.has(id)) ids.set(id, freeId(id, (x) => trash.includes(`"${x}"`)));
  }
  for (const { id, recordId } of s.receiptAttachments) {
    const owner = ids.get(recordId) ?? recordId;
    ids.set(id, freeId(id, (x) => d.receiptAttachments.some((r) => r.id === x && r.recordId !== owner)));
  }
  const change = (value: unknown): unknown => {
    if (typeof value === 'string') return ids.get(value) ?? value;
    if (Array.isArray(value)) return value.map(change);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [ids.get(k) ?? k, change(v)]));
  };
  return change(s) as AppData;
}

/** Adds the sample records. One the user kept from an earlier sample keeps its place, so ids stay unique. */
export function withSampleData(d: AppData, sample: AppData): AppData {
  const s = besideTrash(d, sample);
  const next: AppData = { ...d };
  for (const key of SAMPLE_LISTS) {
    const ids = new Set(listOf(d, key).map((x) => x.id));
    setList(next, key, [...listOf(d, key), ...listOf(s, key).filter((x) => !ids.has(x.id))]);
  }
  const present = new Set([...d.trash.map((item) => item.originalId), ...SAMPLE_LISTS.flatMap((key) => listOf(d, key).map((x) => x.id))]);
  next.trash = [...d.trash, ...s.trash.filter((item) => !present.has(item.originalId))];
  const receiptIds = new Set(s.receiptAttachments.map((r) => r.id));
  next.receiptAttachments = [...d.receiptAttachments.filter((r) => !receiptIds.has(r.id)), ...s.receiptAttachments];
  return next;
}

/**
 * Takes the sample out. A sample record that the user's own data points at (a payment on a
 * sample bill, an entry in the sample sheet, a receipt) stays and becomes the user's, along with
 * whatever it points at in turn; every other sample record goes, including ones in Trash.
 */
export function withoutSampleData(d: AppData): AppData {
  const sample = new Map<string, unknown>();
  const sources: unknown[] = [];
  for (const key of SAMPLE_LISTS) {
    for (const x of listOf(d, key)) {
      if (x.sample) sample.set(x.id, x);
      else sources.push(x);
    }
  }
  for (const item of d.trash) {
    if (trashedRecord(item)?.sample) sample.set(item.originalId, item.data);
    else sources.push(item.data);
  }
  sources.push(...d.receiptAttachments.filter((r) => !isSampleReceiptId(r.id)));

  // Some records go with the one they belong to even though nothing points at them: a mess is only
  // valid with its own "me" member, and a price change on a sample bill keeps the old price for
  // earlier months in records the user's edit made (the sample's own have sample_ ids).
  const belongs = new Map<string, string[]>();
  const add = (owner: string, id: string) => belongs.set(owner, [...(belongs.get(owner) ?? []), id]);
  for (const m of d.messMembers) if (m.isSelf && m.sample) add(m.groupId, m.id);
  for (const o of d.cycleBillOverrides ?? []) if (o.sample && !o.id.startsWith('sample_')) add(o.billId, o.id);

  // Links are plain id strings, so any string equal to a sample id is a link to it. Ids are at
  // most 64 characters, which skips the receipt photos.
  const kept = new Set<string>();
  const queue = [...sources];
  const visit = (value: unknown): void => {
    if (typeof value === 'string') {
      if (value.length > 64 || !sample.has(value) || kept.has(value)) return;
      kept.add(value);
      queue.push(sample.get(value));
      belongs.get(value)?.forEach(visit);
    } else if (Array.isArray(value)) {
      value.forEach(visit);
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) { visit(k); visit(v); }
    }
  };
  while (queue.length) visit(queue.pop());

  const next: AppData = { ...d };
  for (const key of SAMPLE_LISTS) {
    setList(next, key, listOf(d, key).filter((x) => !x.sample || kept.has(x.id)).map((x) => (x.sample ? { ...x, sample: false } : x)));
  }
  next.trash = d.trash.flatMap((item) => {
    const record = trashedRecord(item);
    if (!record?.sample) return [item];
    if (!kept.has(item.originalId)) return [];
    const data = item.itemType === 'cycle_bill'
      ? { ...readCycleBillTrashPayload(item.data), bill: { ...record, sample: false } }
      : { ...record, sample: false };
    return [{ ...item, data }];
  });
  next.receiptAttachments = d.receiptAttachments.filter((r) => !isSampleReceiptId(r.id));
  return next;
}
