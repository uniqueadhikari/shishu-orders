import type { User } from 'firebase/auth';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Download,
  Edit3,
  Loader2,
  Plus,
  Search,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { getUserFriendlyError } from '../firebase/errors';
import {
  CASHFLOW_PAYMENT_METHODS,
  EARNING_CATEGORIES,
  EXPENSE_CATEGORIES,
  computeCashFlowSummary,
  createCashFlowEntry,
  deleteCashFlowEntry,
  updateCashFlowEntry,
  validateCashFlowForm,
} from '../services/cashflow';
import type {
  CashFlowEntry,
  CashFlowFormValues,
  CashFlowPaymentMethod,
  CashFlowType,
  DateRangePreset,
  FabricItem,
  InventoryItem,
  Order,
  StoreSettings,
} from '../types/order';
import {
  type CashFlowCsvRow,
  cashFlowEntryToCsvRow,
  downloadCashFlowCsv,
} from '../utils/csv';
import {
  DATE_PRESET_LABELS,
  formatDateKeyLabel,
  getDateRangeBounds,
  isDateKeyInRange,
  toLocalDateKey,
} from '../utils/date';
import { PAYMENT_TYPE_LABELS, formatCurrency, parseAmountNumber } from '../utils/payment';
import { ReportsPage } from './ReportsPage';

interface CashFlowModalProps {
  open: boolean;
  initialType?: CashFlowType;
  editingEntry?: CashFlowEntry | null;
  fabrics: FabricItem[];
  settings: StoreSettings;
  user: User;
  onClose: () => void;
  onNotify?: (text: string) => void;
}

export function CashFlowEntryModal({
  open,
  initialType = 'expense',
  editingEntry = null,
  fabrics,
  settings,
  user,
  onClose,
  onNotify,
}: CashFlowModalProps) {
  const [formValues, setFormValues] = useState<CashFlowFormValues>({
    type: initialType,
    title: '',
    category: initialType === 'earning' ? EARNING_CATEGORIES[0] : EXPENSE_CATEGORIES[0],
    amount: '',
    entryDate: toLocalDateKey(),
    paymentMethod: 'Cash',
    linkedFabricId: '',
    notes: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (editingEntry) {
      setFormValues({
        type: editingEntry.type,
        title: editingEntry.title,
        category: editingEntry.category,
        amount: String(editingEntry.amount),
        entryDate: editingEntry.entryDate,
        paymentMethod: editingEntry.paymentMethod,
        linkedFabricId: editingEntry.linkedFabricId,
        notes: editingEntry.notes,
      });
    } else {
      setFormValues({
        type: initialType,
        title: '',
        category: initialType === 'earning' ? EARNING_CATEGORIES[0] : EXPENSE_CATEGORIES[0],
        amount: '',
        entryDate: toLocalDateKey(),
        paymentMethod: 'Cash',
        linkedFabricId: '',
        notes: '',
      });
    }
    setError(null);
  }, [open, editingEntry, initialType]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !saving) onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  if (!open) return null;

  const categories = formValues.type === 'earning' ? EARNING_CATEGORIES : EXPENSE_CATEGORIES;

  function handleTypeSwitch(nextType: CashFlowType) {
    const nextCats = nextType === 'earning' ? EARNING_CATEGORIES : EXPENSE_CATEGORIES;
    setFormValues((v) => ({
      ...v,
      type: nextType,
      category: nextCats.includes(v.category as never) ? v.category : nextCats[0],
      linkedFabricId: nextType === 'earning' ? '' : v.linkedFabricId,
    }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const validationErr = validateCashFlowForm(formValues);
    if (validationErr) {
      setError(validationErr);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      if (editingEntry) {
        await updateCashFlowEntry(editingEntry, formValues);
        onNotify?.(`Updated ${formValues.title.trim()}`);
      } else {
        await createCashFlowEntry(formValues, user, settings);
        onNotify?.(
          `Logged ${formValues.type === 'earning' ? 'earning' : 'expense'}: ${formValues.title.trim()}`
        );
      }
      onClose();
    } catch (err) {
      setError(getUserFriendlyError(err, 'Could not save entry.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full sm:max-w-lg bg-white border border-[#E6E2D8] rounded-t-2xl sm:rounded-2xl max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-xl"
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8C877E]">
              Daily Cash Flow
            </p>
            <h2 className="text-xl font-display font-semibold text-[#121211]">
              {editingEntry
                ? 'Edit Entry'
                : formValues.type === 'earning'
                  ? 'Log Earning'
                  : 'Log Expense'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-xl border border-[#E6E2D8] hover:bg-[#F7F5F0] flex items-center justify-center cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#F7F5F0] border border-[#E6E2D8]">
          <button
            type="button"
            onClick={() => handleTypeSwitch('expense')}
            className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              formValues.type === 'expense'
                ? 'bg-rose-700 text-white'
                : 'text-[#5C5852] hover:text-[#121211]'
            }`}
          >
            Expense (Money Out)
          </button>
          <button
            type="button"
            onClick={() => handleTypeSwitch('earning')}
            className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              formValues.type === 'earning'
                ? 'bg-emerald-800 text-white'
                : 'text-[#5C5852] hover:text-[#121211]'
            }`}
          >
            Earning (Money In)
          </button>
        </div>

        {error && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-800">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="cfAmount" className="block text-xs font-medium text-[#5C5852] mb-1.5">
              Amount ({settings.currency}) *
            </label>
            <input
              id="cfAmount"
              type="number"
              step="any"
              min={0.01}
              max={100000000}
              autoFocus
              required
              value={formValues.amount}
              onChange={(e) => setFormValues((v) => ({ ...v, amount: e.target.value }))}
              placeholder="e.g. 1200"
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm font-mono tabular-nums"
            />
          </div>

          <div>
            <label htmlFor="cfDate" className="block text-xs font-medium text-[#5C5852] mb-1.5">
              Date *
            </label>
            <input
              id="cfDate"
              type="date"
              required
              value={formValues.entryDate}
              onChange={(e) => setFormValues((v) => ({ ...v, entryDate: e.target.value }))}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
            />
          </div>
        </div>

        <div>
          <label htmlFor="cfTitle" className="block text-xs font-medium text-[#5C5852] mb-1.5">
            What was this for? *
          </label>
          <input
            id="cfTitle"
            type="text"
            maxLength={160}
            required
            value={formValues.title}
            onChange={(e) => setFormValues((v) => ({ ...v, title: e.target.value }))}
            placeholder={
              formValues.type === 'expense'
                ? 'e.g. Tailor stitching, Indrachowk green cotton, Pathao courier'
                : 'e.g. Walk-in studio sale, Custom alteration fee'
            }
            className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="cfCategory" className="block text-xs font-medium text-[#5C5852] mb-1.5">
              Category *
            </label>
            <select
              id="cfCategory"
              value={formValues.category}
              onChange={(e) => setFormValues((v) => ({ ...v, category: e.target.value }))}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] text-sm"
            >
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="cfMethod" className="block text-xs font-medium text-[#5C5852] mb-1.5">
              Payment Method
            </label>
            <select
              id="cfMethod"
              value={formValues.paymentMethod}
              onChange={(e) =>
                setFormValues((v) => ({
                  ...v,
                  paymentMethod: e.target.value as CashFlowPaymentMethod,
                }))
              }
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] text-sm"
            >
              {CASHFLOW_PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
        </div>

        {formValues.type === 'expense' &&
          formValues.category === 'Fabric & Materials' &&
          fabrics.length > 0 && (
            <div>
              <label htmlFor="cfFabric" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                Link to Fabric (optional)
              </label>
              <select
                id="cfFabric"
                value={formValues.linkedFabricId}
                onChange={(e) =>
                  setFormValues((v) => ({ ...v, linkedFabricId: e.target.value }))
                }
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] text-sm"
              >
                <option value="">Not linked</option>
                {fabrics.map((fab) => (
                  <option key={fab.id} value={fab.id}>
                    {fab.fabricName}
                    {fab.color ? ` · ${fab.color}` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

        <div>
          <label htmlFor="cfNotes" className="block text-xs font-medium text-[#5C5852] mb-1.5">
            Notes (optional)
          </label>
          <textarea
            id="cfNotes"
            rows={2}
            maxLength={500}
            value={formValues.notes}
            onChange={(e) => setFormValues((v) => ({ ...v, notes: e.target.value }))}
            placeholder="Receipt number, vendor, or remarks..."
            className="w-full px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm resize-y"
          />
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-[#DDD8CE] bg-white text-sm font-medium text-[#5C5852] hover:bg-[#F7F5F0] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] px-6 py-2 rounded-xl bg-[#121211] text-[#F7F5F0] text-sm font-medium hover:bg-[#272624] disabled:opacity-60 inline-flex items-center gap-2 cursor-pointer"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>
              {saving
                ? 'Saving...'
                : editingEntry
                  ? 'Save Changes'
                  : formValues.type === 'earning'
                    ? 'Save Earning'
                    : 'Save Expense'}
            </span>
          </button>
        </div>
      </form>
    </div>
  );
}

interface CashFlowPageProps {
  orders: Order[];
  inventory: InventoryItem[];
  fabrics: FabricItem[];
  cashFlowEntries: CashFlowEntry[];
  loading: boolean;
  settings: StoreSettings;
  user: User;
  onSelectOrder: (order: Order) => void;
  onNotify?: (text: string) => void;
}

const CASHFLOW_PRESETS: DateRangePreset[] = [
  'today',
  'yesterday',
  'this_week',
  'this_month',
  'last_month',
  'custom',
  'all',
];

type CashFlowSubTab = 'ledger' | 'analytics';
type LedgerTypeFilter = 'ALL' | 'expense' | 'earning';

export function CashFlowPage({
  orders,
  inventory,
  fabrics,
  cashFlowEntries,
  loading,
  settings,
  user,
  onSelectOrder,
  onNotify,
}: CashFlowPageProps) {
  const [subTab, setSubTab] = useState<CashFlowSubTab>('ledger');
  const [datePreset, setDatePreset] = useState<DateRangePreset>('this_month');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [selectedDayFilter, setSelectedDayFilter] = useState<string | null>(null);
  const [hoveredDayKey, setHoveredDayKey] = useState<string | null>(null);

  const [typeFilter, setTypeFilter] = useState<LedgerTypeFilter>('ALL');
  const [includeOrderPayments, setIncludeOrderPayments] = useState(true);
  const [search, setSearch] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [modalInitialType, setModalInitialType] = useState<CashFlowType>('expense');
  const [editingEntry, setEditingEntry] = useState<CashFlowEntry | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CashFlowEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);

  useEffect(() => {
    if (!deleteTarget) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !deleting) setDeleteTarget(null);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteTarget, deleting]);

  const { start, end } = useMemo(
    () => getDateRangeBounds(datePreset, customStart, customEnd),
    [datePreset, customStart, customEnd]
  );

  const summary = useMemo(
    () => computeCashFlowSummary(orders, cashFlowEntries, start, end),
    [orders, cashFlowEntries, start, end]
  );

  const todaySummary = useMemo(() => {
    const today = new Date();
    return computeCashFlowSummary(orders, cashFlowEntries, today, today);
  }, [orders, cashFlowEntries]);

  const chartDays = useMemo(
    () => [...summary.dailyBuckets].reverse().slice(-14),
    [summary.dailyBuckets]
  );
  const maxChartVal = Math.max(
    1,
    ...chartDays.flatMap((d) => [d.totalEarnings, d.expenses])
  );
  const activeChartDay =
    (hoveredDayKey ? chartDays.find((d) => d.dateKey === hoveredDayKey) : null) ||
    chartDays[chartDays.length - 1] ||
    null;

  const fabricsById = useMemo(
    () => new Map(fabrics.map((f) => [f.id, f])),
    [fabrics]
  );

  type UnifiedLedgerItem =
    | {
        kind: 'manual';
        id: string;
        dateKey: string;
        sortTime: number;
        type: CashFlowType;
        title: string;
        category: string;
        paymentMethod: string;
        amount: number;
        notes: string;
        entry: CashFlowEntry;
      }
    | {
        kind: 'order';
        id: string;
        dateKey: string;
        sortTime: number;
        type: 'earning';
        title: string;
        category: string;
        paymentMethod: string;
        amount: number;
        notes: string;
        order: Order;
      };

  const unifiedLedger = useMemo(() => {
    const items: UnifiedLedgerItem[] = [];
    const q = search.trim().toLowerCase();

    for (const entry of cashFlowEntries) {
      if (!isDateKeyInRange(entry.entryDate, start, end)) continue;
      if (selectedDayFilter && entry.entryDate !== selectedDayFilter) continue;
      if (typeFilter !== 'ALL' && entry.type !== typeFilter) continue;
      if (q) {
        const hit =
          entry.title.toLowerCase().includes(q) ||
          entry.category.toLowerCase().includes(q) ||
          entry.notes.toLowerCase().includes(q) ||
          entry.paymentMethod.toLowerCase().includes(q);
        if (!hit) continue;
      }
      items.push({
        kind: 'manual',
        id: entry.id,
        dateKey: entry.entryDate,
        sortTime: entry.createdAt.getTime(),
        type: entry.type,
        title: entry.title,
        category: entry.category,
        paymentMethod: entry.paymentMethod,
        amount: entry.amount,
        notes: entry.notes,
        entry,
      });
    }

    if (includeOrderPayments && typeFilter !== 'expense') {
      for (const order of orders) {
        if (order.status === 'CANCELLED' || order.status === 'RETURNED') continue;
        const paid = parseAmountNumber(order.paidAmount);
        if (paid <= 0) continue;
        const dateKey = toLocalDateKey(order.createdAt);
        if (!isDateKeyInRange(dateKey, start, end)) continue;
        if (selectedDayFilter && dateKey !== selectedDayFilter) continue;

        const title = `${order.orderNumber} · ${
          order.customerName || order.productName || 'Customer Order'
        }`;
        if (q) {
          const hit =
            title.toLowerCase().includes(q) ||
            order.productName.toLowerCase().includes(q);
          if (!hit) continue;
        }
        items.push({
          kind: 'order',
          id: `order-${order.id}`,
          dateKey,
          sortTime: order.createdAt.getTime(),
          type: 'earning',
          title,
          category: 'Order Payment',
          paymentMethod: order.paymentType
            ? PAYMENT_TYPE_LABELS[order.paymentType] || order.paymentType
            : 'Order',
          amount: paid,
          notes: order.productName,
          order,
        });
      }
    }

    items.sort((a, b) => {
      if (b.dateKey !== a.dateKey) return b.dateKey.localeCompare(a.dateKey);
      return b.sortTime - a.sortTime;
    });

    return items;
  }, [
    cashFlowEntries,
    orders,
    start,
    end,
    selectedDayFilter,
    typeFilter,
    includeOrderPayments,
    search,
  ]);

  function handleExportCsv() {
    const rows: CashFlowCsvRow[] = unifiedLedger.map((item) =>
      item.kind === 'manual'
        ? cashFlowEntryToCsvRow(item.entry)
        : {
            date: item.dateKey,
            source: 'Order',
            type: 'Earning',
            category: item.category,
            title: item.title,
            paymentMethod: item.paymentMethod,
            amount: item.amount,
            notes: item.notes,
          }
    );
    downloadCashFlowCsv(rows, `shishu-clo-cashflow-${datePreset}`);
    onNotify?.(`Exported ${rows.length} cash flow rows to CSV`);
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setPageError(null);
    try {
      const title = deleteTarget.title;
      await deleteCashFlowEntry(deleteTarget.id);
      setDeleteTarget(null);
      onNotify?.(`Removed "${title}"`);
    } catch (err) {
      setPageError(getUserFriendlyError(err, 'Could not delete cash flow entry.'));
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  const maxExpenseCat = Math.max(
    1,
    ...summary.expenseByCategory.map((c) => c.amount)
  );

  return (
    <div className="space-y-6">
      {/* Header + Segmented View Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#8C877E]">
            {subTab === 'ledger'
              ? `${DATE_PRESET_LABELS[datePreset]} · Automatic order payments + daily expenses`
              : 'Sales, status pipeline & stock valuation'}
          </p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-display font-semibold tracking-tight text-[#121211]">
            Cash Flow &amp; Reports
          </h1>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-white border border-[#E6E2D8] self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setSubTab('ledger')}
            className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
              subTab === 'ledger'
                ? 'bg-[#121211] text-[#F7F5F0]'
                : 'text-[#5C5852] hover:text-[#121211]'
            }`}
          >
            Daily Cash Flow
          </button>
          <button
            type="button"
            onClick={() => setSubTab('analytics')}
            className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors cursor-pointer ${
              subTab === 'analytics'
                ? 'bg-[#121211] text-[#F7F5F0]'
                : 'text-[#5C5852] hover:text-[#121211]'
            }`}
          >
            Sales &amp; Stock Reports
          </button>
        </div>
      </div>

      {subTab === 'analytics' ? (
        <ReportsPage
          orders={orders}
          inventory={inventory}
          fabrics={fabrics}
          cashFlowEntries={cashFlowEntries}
          settings={settings}
          onNotify={onNotify}
        />
      ) : (
        <>
          {/* Quick Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingEntry(null);
                  setModalInitialType('expense');
                  setModalOpen(true);
                }}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#121211] text-[#F7F5F0] hover:bg-[#272624] text-xs sm:text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Log Expense</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setEditingEntry(null);
                  setModalInitialType('earning');
                  setModalOpen(true);
                }}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] text-xs sm:text-sm font-medium text-[#121211] inline-flex items-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4 text-emerald-800" />
                <span>Log Earning</span>
              </button>
            </div>

            <button
              type="button"
              disabled={unifiedLedger.length === 0}
              onClick={handleExportCsv}
              className="min-h-[42px] px-4 py-2 rounded-xl border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] disabled:opacity-50 text-xs sm:text-sm font-medium text-[#121211] inline-flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Export Cash Flow CSV</span>
            </button>
          </div>

          {/* Date Range Filter */}
          <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {CASHFLOW_PRESETS.map((preset) => {
                const active = datePreset === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setDatePreset(preset);
                      setSelectedDayFilter(null);
                    }}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[#121211] text-[#F7F5F0]'
                        : 'bg-[#FAF9F5] text-[#5C5852] hover:bg-[#EFECE5] hover:text-[#121211]'
                    }`}
                  >
                    {DATE_PRESET_LABELS[preset]}
                  </button>
                );
              })}
            </div>

            {datePreset === 'custom' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#ECE9E2]">
                <div>
                  <label className="block text-xs font-medium text-[#5C5852] mb-1">
                    Start date
                  </label>
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => {
                      setCustomStart(e.target.value);
                      setSelectedDayFilter(null);
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5C5852] mb-1">
                    End date
                  </label>
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => {
                      setCustomEnd(e.target.value);
                      setSelectedDayFilter(null);
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] text-sm"
                  />
                </div>
              </div>
            )}
          </div>

          {pageError && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-800">
              {pageError}
            </div>
          )}

          {/* 4 Summary KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4 sm:p-5">
              <p className="text-xs font-medium text-[#5C5852]">Total Earnings</p>
              <p className="mt-2 text-lg sm:text-2xl font-semibold font-mono tabular-nums text-emerald-900 truncate">
                {formatCurrency(summary.totalEarnings, settings.currency)}
              </p>
              <p className="mt-1 text-[11px] text-[#8C877E] tabular-nums truncate">
                Orders {formatCurrency(summary.orderEarnings, settings.currency)} · Other{' '}
                {formatCurrency(summary.manualEarnings, settings.currency)}
              </p>
            </div>

            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4 sm:p-5">
              <p className="text-xs font-medium text-[#5C5852]">Total Expenses</p>
              <p className="mt-2 text-lg sm:text-2xl font-semibold font-mono tabular-nums text-rose-800 truncate">
                {formatCurrency(summary.totalExpenses, settings.currency)}
              </p>
              <p className="mt-1 text-[11px] text-[#8C877E] tabular-nums">
                {summary.expenseByCategory.length}{' '}
                {summary.expenseByCategory.length === 1 ? 'category' : 'categories'}
              </p>
            </div>

            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4 sm:p-5">
              <p className="text-xs font-medium text-[#5C5852]">Net Cash Flow</p>
              <p
                className={`mt-2 text-lg sm:text-2xl font-semibold font-mono tabular-nums truncate ${
                  summary.netCashFlow >= 0 ? 'text-emerald-900' : 'text-rose-800'
                }`}
              >
                {summary.netCashFlow < 0 ? '-' : ''}
                {formatCurrency(Math.abs(summary.netCashFlow), settings.currency)}
              </p>
              <p className="mt-1 text-[11px] text-[#8C877E]">
                {DATE_PRESET_LABELS[datePreset]}
              </p>
            </div>

            <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4 sm:p-5">
              <p className="text-xs font-medium text-[#5C5852]">Today&rsquo;s Net</p>
              <p
                className={`mt-2 text-lg sm:text-2xl font-semibold font-mono tabular-nums truncate ${
                  todaySummary.netCashFlow >= 0 ? 'text-[#121211]' : 'text-rose-800'
                }`}
              >
                {todaySummary.netCashFlow < 0 ? '-' : ''}
                {formatCurrency(Math.abs(todaySummary.netCashFlow), settings.currency)}
              </p>
              <p className="mt-1 text-[11px] text-[#8C877E] tabular-nums truncate">
                In {formatCurrency(todaySummary.totalEarnings, settings.currency)} · Out{' '}
                {formatCurrency(todaySummary.totalExpenses, settings.currency)}
              </p>
            </div>
          </div>

          {/* Daily Earnings vs Expenses Chart */}
          {chartDays.length > 0 && (
            <section className="bg-white border border-[#E6E2D8] rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[#121211]">
                    Daily Earnings vs Expenses
                  </h2>
                  <p className="text-xs text-[#8C877E]">
                    Dark bars show money in (orders + other earnings); coral bars show expenses
                  </p>
                </div>
                {activeChartDay && (
                  <div className="text-left sm:text-right">
                    <p className="text-xs font-medium text-[#5C5852]">
                      {formatDateKeyLabel(activeChartDay.dateKey)}
                    </p>
                    <p className="font-mono text-xs sm:text-sm font-semibold tabular-nums text-[#121211]">
                      In {formatCurrency(activeChartDay.totalEarnings, settings.currency)} · Out{' '}
                      <span className="text-rose-700">
                        {formatCurrency(activeChartDay.expenses, settings.currency)}
                      </span>
                    </p>
                  </div>
                )}
              </div>

              <div className="w-full overflow-x-auto no-scrollbar pt-2">
                <div className="min-w-[360px]">
                  <svg
                    viewBox={`0 0 ${Math.max(chartDays.length * 54, 340)} 150`}
                    className="w-full h-40 overflow-visible"
                    role="img"
                    aria-label="Daily earnings vs expenses chart"
                  >
                    <line
                      x1="0"
                      y1="120"
                      x2={Math.max(chartDays.length * 54, 340)}
                      y2="120"
                      stroke="#ECE9E2"
                      strokeWidth="1"
                    />
                    {chartDays.map((d, idx) => {
                      const totalWidth = Math.max(chartDays.length * 54, 340);
                      const slotWidth = totalWidth / chartDays.length;
                      const barWidth = Math.min(16, slotWidth * 0.32);
                      const center = idx * slotWidth + slotWidth / 2;
                      const earnH =
                        d.totalEarnings > 0
                          ? Math.max(5, Math.round((d.totalEarnings / maxChartVal) * 104))
                          : 0;
                      const expH =
                        d.expenses > 0
                          ? Math.max(5, Math.round((d.expenses / maxChartVal) * 104))
                          : 0;
                      const isHighlighted = activeChartDay?.dateKey === d.dateKey;
                      const parsed = new Date(`${d.dateKey}T00:00:00`);
                      const shortLbl = Number.isNaN(parsed.getTime())
                        ? d.dateKey.slice(5)
                        : parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

                      return (
                        <g
                          key={d.dateKey}
                          onMouseEnter={() => setHoveredDayKey(d.dateKey)}
                          onClick={() =>
                            setSelectedDayFilter((prev) =>
                              prev === d.dateKey ? null : d.dateKey
                            )
                          }
                          className="cursor-pointer"
                        >
                          <rect
                            x={center - barWidth - 1.5}
                            y={120 - earnH}
                            width={barWidth}
                            height={earnH}
                            rx="4"
                            fill={isHighlighted ? '#121211' : '#3F3D39'}
                          />
                          <rect
                            x={center + 1.5}
                            y={120 - expH}
                            width={barWidth}
                            height={expH}
                            rx="4"
                            fill={isHighlighted ? '#BE123C' : '#E11D48'}
                            opacity={isHighlighted ? 1 : 0.72}
                          />
                          <text
                            x={center}
                            y="138"
                            textAnchor="middle"
                            fontSize="10"
                            fill={isHighlighted ? '#121211' : '#8C877E'}
                            fontWeight={isHighlighted ? '600' : '400'}
                          >
                            {shortLbl}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              </div>
            </section>
          )}

          {/* Day-by-Day Cash Flow + Expense Categories */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Day-by-Day Summary */}
            <section className="bg-white border border-[#E6E2D8] rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[#121211]">Day-by-Day Cash Flow</h2>
                  <p className="text-xs text-[#8C877E]">Tap any day to filter entries below</p>
                </div>
                {selectedDayFilter && (
                  <button
                    type="button"
                    onClick={() => setSelectedDayFilter(null)}
                    className="text-xs font-medium text-[#121211] underline underline-offset-2 cursor-pointer"
                  >
                    Show all days
                  </button>
                )}
              </div>

              {summary.dailyBuckets.length === 0 ? (
                <p className="text-sm text-[#8C877E] py-6 text-center">
                  No earnings or expenses recorded in this date range.
                </p>
              ) : (
                <div className="divide-y divide-[#ECE9E2] max-h-80 overflow-y-auto pr-0.5">
                  {summary.dailyBuckets.map((day) => {
                    const selected = selectedDayFilter === day.dateKey;
                    return (
                      <button
                        key={day.dateKey}
                        type="button"
                        onClick={() =>
                          setSelectedDayFilter(selected ? null : day.dateKey)
                        }
                        className={`w-full text-left py-2.5 px-2.5 rounded-xl flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                          selected ? 'bg-[#F2EFE8]' : 'hover:bg-[#FAF9F5]'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#121211]">
                            {formatDateKeyLabel(day.dateKey)}
                          </p>
                          <p className="text-[11px] text-[#8C877E] tabular-nums truncate">
                            In {formatCurrency(day.totalEarnings, settings.currency)} · Out{' '}
                            {formatCurrency(day.expenses, settings.currency)}
                          </p>
                        </div>
                        <span
                          className={`font-mono text-xs sm:text-sm font-semibold tabular-nums shrink-0 ${
                            day.net >= 0 ? 'text-emerald-900' : 'text-rose-800'
                          }`}
                        >
                          {day.net >= 0 ? '+' : '-'}
                          {formatCurrency(Math.abs(day.net), settings.currency)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Expense Categories */}
            <section className="bg-white border border-[#E6E2D8] rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-[#121211]">Expenses by Category</h2>
                <span className="text-xs font-mono text-[#8C877E] tabular-nums">
                  {formatCurrency(summary.totalExpenses, settings.currency)}
                </span>
              </div>

              {summary.expenseByCategory.length === 0 ? (
                <p className="text-sm text-[#8C877E] py-6 text-center">
                  No expenses logged in this date range.
                </p>
              ) : (
                <div className="space-y-3">
                  {summary.expenseByCategory.map((cat) => {
                    const widthPct = Math.round((cat.amount / maxExpenseCat) * 100);
                    return (
                      <div key={cat.category} className="space-y-1">
                        <div className="flex items-center justify-between text-xs gap-2">
                          <span className="font-medium text-[#121211] truncate">
                            {cat.category}{' '}
                            <span className="text-[#8C877E]">({cat.count})</span>
                          </span>
                          <span className="font-mono font-semibold text-[#121211] tabular-nums shrink-0">
                            {formatCurrency(cat.amount, settings.currency)}
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[#EFECE5] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-rose-600/85"
                            style={{ width: `${Math.max(4, widthPct)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Unified Cash Flow Ledger */}
          <section className="bg-white border border-[#E6E2D8] rounded-2xl overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-[#ECE9E2] space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-[#5C5852]" />
                  <h2 className="text-base font-semibold text-[#121211]">
                    Cash Flow Ledger ({unifiedLedger.length})
                  </h2>
                  {selectedDayFilter && (
                    <span className="text-xs font-medium text-[#5C5852]">
                      · {formatDateKeyLabel(selectedDayFilter)}
                    </span>
                  )}
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-[#5C5852] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeOrderPayments}
                    onChange={(e) => setIncludeOrderPayments(e.target.checked)}
                    className="w-4 h-4 accent-[#121211] cursor-pointer"
                  />
                  <span>Include order payments automatically</span>
                </label>
              </div>

              <div className="flex flex-col sm:flex-row gap-3">
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { id: 'ALL', label: 'All' },
                      { id: 'expense', label: 'Expenses' },
                      { id: 'earning', label: 'Earnings' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setTypeFilter(tab.id)}
                      className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                        typeFilter === tab.id
                          ? 'bg-[#121211] text-[#F7F5F0] border-[#121211]'
                          : 'bg-[#FAF9F5] text-[#5C5852] border-[#E6E2D8] hover:text-[#121211]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#8C877E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search title, category, method, or order number..."
                    className="w-full min-h-[40px] pl-10 pr-4 py-1.5 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
                  />
                </div>
              </div>
            </div>

            {loading ? (
              <div className="p-5 space-y-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-12 rounded-xl bg-[#F7F5F0] animate-pulse" />
                ))}
              </div>
            ) : unifiedLedger.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <p className="text-base font-semibold text-[#121211]">No cash flow entries</p>
                <p className="mt-1 text-sm text-[#5C5852]">
                  Log daily expenses or extra earnings, or mark orders as paid to see your net flow.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#ECE9E2]">
                {unifiedLedger.map((item) => {
                  const isEarning = item.type === 'earning';
                  const linkedFabric =
                    item.kind === 'manual' && item.entry.linkedFabricId
                      ? fabricsById.get(item.entry.linkedFabricId)
                      : undefined;

                  return (
                    <div
                      key={item.id}
                      onClick={
                        item.kind === 'order' ? () => onSelectOrder(item.order) : undefined
                      }
                      className={`px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 ${
                        item.kind === 'order' ? 'hover:bg-[#FAF9F5] cursor-pointer' : ''
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                            isEarning
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-rose-50 border-rose-200 text-rose-700'
                          }`}
                        >
                          {isEarning ? (
                            <ArrowDownLeft className="w-4 h-4" />
                          ) : (
                            <ArrowUpRight className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#121211] truncate">
                            {item.title}
                          </p>
                          <p className="text-xs text-[#8C877E] truncate mt-0.5 tabular-nums">
                            {[
                              formatDateKeyLabel(item.dateKey),
                              item.category,
                              item.paymentMethod,
                              linkedFabric ? `Fabric: ${linkedFabric.fabricName}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <span
                          className={`font-mono text-sm font-semibold tabular-nums ${
                            isEarning ? 'text-emerald-800' : 'text-rose-700'
                          }`}
                        >
                          {isEarning ? '+' : '-'}
                          {formatCurrency(item.amount, settings.currency)}
                        </span>

                        {item.kind === 'manual' ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingEntry(item.entry);
                                setModalOpen(true);
                              }}
                              className="w-8 h-8 rounded-lg border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] text-[#5C5852] hover:text-[#121211] inline-flex items-center justify-center cursor-pointer"
                              aria-label={`Edit ${item.title}`}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(item.entry)}
                              className="w-8 h-8 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 inline-flex items-center justify-center cursor-pointer"
                              aria-label={`Delete ${item.title}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] font-medium text-[#8C877E] px-2">
                            Auto
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      <CashFlowEntryModal
        open={modalOpen}
        initialType={modalInitialType}
        editingEntry={editingEntry}
        fabrics={fabrics}
        settings={settings}
        user={user}
        onClose={() => {
          setModalOpen(false);
          setEditingEntry(null);
        }}
        onNotify={onNotify}
      />

      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-w-sm w-full bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4 shadow-xl">
            <h3 className="text-lg font-display font-semibold text-[#121211]">
              Delete this entry?
            </h3>
            <p className="text-sm text-[#5C5852] leading-relaxed">
              This removes{' '}
              <span className="font-medium text-[#121211]">{deleteTarget.title}</span> (
              {formatCurrency(deleteTarget.amount, settings.currency)}) from your cash flow ledger.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-[#DDD8CE] text-sm font-medium text-[#5C5852] hover:bg-[#F7F5F0] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-medium inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                {deleting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{deleting ? 'Removing...' : 'Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
