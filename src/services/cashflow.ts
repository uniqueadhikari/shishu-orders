import type { User } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { OWNER_EMAIL, db } from '../firebase/config';
import { OperationType, handleFirestoreError } from '../firebase/errors';
import type {
  CashFlowEntry,
  CashFlowFormValues,
  CashFlowPaymentMethod,
  CashFlowType,
  Order,
  StoreSettings,
} from '../types/order';
import { isDateKeyInRange, toLocalDateKey } from '../utils/date';
import { parseAmountNumber } from '../utils/payment';
import { buildTeamEmails } from './orders';

export const EXPENSE_CATEGORIES = [
  'Fabric & Materials',
  'Tailoring & Stitching',
  'Delivery & Courier',
  'Packaging & Trims',
  'Rent & Bills',
  'Marketing',
  'Other',
] as const;

export const EARNING_CATEGORIES = [
  'Direct Walk-in Sale',
  'Alteration / Custom',
  'Refund / Adjustment',
  'Other Income',
] as const;

export const CASHFLOW_PAYMENT_METHODS: CashFlowPaymentMethod[] = [
  'Cash',
  'eSewa / QR',
  'Bank',
  'Other',
];

function toDateSafe(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  return new Date();
}

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function mapDocToCashFlowEntry(id: string, data: Record<string, unknown>): CashFlowEntry {
  const type: CashFlowType = data.type === 'earning' ? 'earning' : 'expense';
  const rawMethod = String(data.paymentMethod ?? 'Cash');
  const paymentMethod: CashFlowPaymentMethod = CASHFLOW_PAYMENT_METHODS.includes(
    rawMethod as CashFlowPaymentMethod
  )
    ? (rawMethod as CashFlowPaymentMethod)
    : 'Cash';

  return {
    id,
    type,
    title: String(data.title ?? ''),
    category: String(data.category ?? 'Other'),
    amount: Math.max(0, roundMoney(Number(data.amount ?? 0))),
    entryDate: /^\d{4}-\d{2}-\d{2}$/.test(String(data.entryDate ?? ''))
      ? String(data.entryDate)
      : toLocalDateKey(toDateSafe(data.createdAt)),
    paymentMethod,
    linkedFabricId: String(data.linkedFabricId ?? ''),
    notes: String(data.notes ?? ''),
    createdAt: toDateSafe(data.createdAt),
    updatedAt: toDateSafe(data.updatedAt),
    createdByUid: String(data.createdByUid ?? ''),
    teamEmails: Array.isArray(data.teamEmails) ? data.teamEmails.map(String) : [OWNER_EMAIL],
  };
}

export function validateCashFlowForm(values: CashFlowFormValues): string | null {
  const title = values.title.trim();
  if (!title) return 'Please enter a short description or title.';
  if (title.length > 160) return 'Title must be 160 characters or fewer.';

  const category = values.category.trim();
  if (!category) return 'Please select a category.';
  if (category.length > 60) return 'Category must be 60 characters or fewer.';

  const amount = Number(values.amount.trim());
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000) {
    return 'Amount must be greater than 0.';
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.entryDate.trim())) {
    return 'Please select a valid date.';
  }

  if (!CASHFLOW_PAYMENT_METHODS.includes(values.paymentMethod)) {
    return 'Please select a valid payment method.';
  }

  if (values.notes.length > 500) return 'Notes must be 500 characters or fewer.';
  return null;
}

export function subscribeToCashFlow(
  userEmail: string,
  onData: (entries: CashFlowEntry[]) => void,
  onError: (error: unknown) => void
): () => void {
  const normalized = userEmail.trim().toLowerCase();
  const isOwner = normalized === OWNER_EMAIL;

  const q = isOwner
    ? query(collection(db, 'cashflow'), orderBy('entryDate', 'desc'))
    : query(collection(db, 'cashflow'), where('teamEmails', 'array-contains', normalized));

  return onSnapshot(
    q,
    (snapshot) => {
      const entries = snapshot.docs.map((docSnap) =>
        mapDocToCashFlowEntry(docSnap.id, docSnap.data() as Record<string, unknown>)
      );
      entries.sort((a, b) => {
        if (b.entryDate !== a.entryDate) return b.entryDate.localeCompare(a.entryDate);
        return b.createdAt.getTime() - a.createdAt.getTime();
      });
      onData(entries);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'cashflow');
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export async function createCashFlowEntry(
  values: CashFlowFormValues,
  user: User,
  settings: StoreSettings
): Promise<CashFlowEntry> {
  const validationError = validateCashFlowForm(values);
  if (validationError) {
    throw new Error(validationError);
  }

  const newRef = doc(collection(db, 'cashflow'));
  const entryId = newRef.id;
  const teamEmails = buildTeamEmails(settings, user.email);
  const amount = roundMoney(Number(values.amount.trim()));
  const entryDate = values.entryDate.trim();

  try {
    await setDoc(newRef, {
      id: entryId,
      type: values.type,
      title: values.title.trim(),
      category: values.category.trim(),
      amount,
      entryDate,
      paymentMethod: values.paymentMethod,
      linkedFabricId: values.linkedFabricId.trim(),
      notes: values.notes.trim(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdByUid: user.uid,
      teamEmails,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `cashflow/${entryId}`);
  }

  const now = new Date();
  return {
    id: entryId,
    type: values.type,
    title: values.title.trim(),
    category: values.category.trim(),
    amount,
    entryDate,
    paymentMethod: values.paymentMethod,
    linkedFabricId: values.linkedFabricId.trim(),
    notes: values.notes.trim(),
    createdAt: now,
    updatedAt: now,
    createdByUid: user.uid,
    teamEmails,
  };
}

export async function updateCashFlowEntry(
  existingEntry: CashFlowEntry,
  values: CashFlowFormValues
): Promise<void> {
  const validationError = validateCashFlowForm(values);
  if (validationError) {
    throw new Error(validationError);
  }

  const amount = roundMoney(Number(values.amount.trim()));
  const entryRef = doc(db, 'cashflow', existingEntry.id);

  try {
    await updateDoc(entryRef, {
      type: values.type,
      title: values.title.trim(),
      category: values.category.trim(),
      amount,
      entryDate: values.entryDate.trim(),
      paymentMethod: values.paymentMethod,
      linkedFabricId: values.linkedFabricId.trim(),
      notes: values.notes.trim(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `cashflow/${existingEntry.id}`);
  }
}

export async function deleteCashFlowEntry(entryId: string): Promise<void> {
  const entryRef = doc(db, 'cashflow', entryId);
  try {
    await deleteDoc(entryRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `cashflow/${entryId}`);
  }
}

export interface DailyCashFlowBucket {
  dateKey: string;
  orderEarnings: number;
  manualEarnings: number;
  totalEarnings: number;
  expenses: number;
  net: number;
  orderCount: number;
  entryCount: number;
}

export interface CashFlowSummary {
  orderEarnings: number;
  manualEarnings: number;
  totalEarnings: number;
  totalExpenses: number;
  netCashFlow: number;
  dailyBuckets: DailyCashFlowBucket[];
  expenseByCategory: Array<{ category: string; amount: number; count: number }>;
  earningByCategory: Array<{ category: string; amount: number; count: number }>;
}

export function computeCashFlowSummary(
  orders: Order[],
  cashFlowEntries: CashFlowEntry[],
  start: Date | null,
  end: Date | null
): CashFlowSummary {
  const bucketMap = new Map<string, DailyCashFlowBucket>();
  const ensureBucket = (dateKey: string): DailyCashFlowBucket => {
    let b = bucketMap.get(dateKey);
    if (!b) {
      b = {
        dateKey,
        orderEarnings: 0,
        manualEarnings: 0,
        totalEarnings: 0,
        expenses: 0,
        net: 0,
        orderCount: 0,
        entryCount: 0,
      };
      bucketMap.set(dateKey, b);
    }
    return b;
  };

  let orderEarnings = 0;
  let manualEarnings = 0;
  let totalExpenses = 0;

  const expenseCategoryMap = new Map<string, { amount: number; count: number }>();
  const earningCategoryMap = new Map<string, { amount: number; count: number }>();

  for (const order of orders) {
    if (order.status === 'CANCELLED' || order.status === 'RETURNED') continue;
    const dateKey = toLocalDateKey(order.createdAt);
    if (!isDateKeyInRange(dateKey, start, end)) continue;

    const paid = Math.max(0, parseAmountNumber(order.paidAmount));
    if (paid <= 0) continue;

    orderEarnings += paid;
    const bucket = ensureBucket(dateKey);
    bucket.orderEarnings = roundMoney(bucket.orderEarnings + paid);
    bucket.orderCount += 1;

    const existingCat = earningCategoryMap.get('Customer Orders') ?? { amount: 0, count: 0 };
    existingCat.amount = roundMoney(existingCat.amount + paid);
    existingCat.count += 1;
    earningCategoryMap.set('Customer Orders', existingCat);
  }

  for (const entry of cashFlowEntries) {
    if (!isDateKeyInRange(entry.entryDate, start, end)) continue;
    const bucket = ensureBucket(entry.entryDate);
    bucket.entryCount += 1;

    if (entry.type === 'earning') {
      manualEarnings += entry.amount;
      bucket.manualEarnings = roundMoney(bucket.manualEarnings + entry.amount);
      const existingCat = earningCategoryMap.get(entry.category) ?? { amount: 0, count: 0 };
      existingCat.amount = roundMoney(existingCat.amount + entry.amount);
      existingCat.count += 1;
      earningCategoryMap.set(entry.category, existingCat);
    } else {
      totalExpenses += entry.amount;
      bucket.expenses = roundMoney(bucket.expenses + entry.amount);
      const existingCat = expenseCategoryMap.get(entry.category) ?? { amount: 0, count: 0 };
      existingCat.amount = roundMoney(existingCat.amount + entry.amount);
      existingCat.count += 1;
      expenseCategoryMap.set(entry.category, existingCat);
    }
  }

  const dailyBuckets = Array.from(bucketMap.values())
    .map((b) => {
      const totalEarnings = roundMoney(b.orderEarnings + b.manualEarnings);
      return {
        ...b,
        totalEarnings,
        net: roundMoney(totalEarnings - b.expenses),
      };
    })
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey));

  const roundedOrderEarnings = roundMoney(orderEarnings);
  const roundedManualEarnings = roundMoney(manualEarnings);
  const totalEarnings = roundMoney(roundedOrderEarnings + roundedManualEarnings);
  const roundedExpenses = roundMoney(totalExpenses);

  return {
    orderEarnings: roundedOrderEarnings,
    manualEarnings: roundedManualEarnings,
    totalEarnings,
    totalExpenses: roundedExpenses,
    netCashFlow: roundMoney(totalEarnings - roundedExpenses),
    dailyBuckets,
    expenseByCategory: Array.from(expenseCategoryMap.entries())
      .map(([category, info]) => ({ category, ...info }))
      .sort((a, b) => b.amount - a.amount),
    earningByCategory: Array.from(earningCategoryMap.entries())
      .map(([category, info]) => ({ category, ...info }))
      .sort((a, b) => b.amount - a.amount),
  };
}
