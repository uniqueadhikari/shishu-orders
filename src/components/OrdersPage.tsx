import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Filter,
  Plus,
  Search,
  Shirt,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { getUserFriendlyError } from '../firebase/errors';
import {
  getOrderEffectivePart,
  getOrderEffectiveSizeAge,
  getOrderLineItems,
  markOrderPaidAndComplete,
  updateOrderStatus,
} from '../services/orders';
import type {
  DateRangePreset,
  Order,
  OrderFilters,
  OrderStatus,
  PaymentType,
  StoreSettings,
} from '../types/order';
import { downloadOrdersCsv } from '../utils/csv';
import {
  DATE_PRESET_LABELS,
  formatDueDateLabel,
  formatShortDate,
  getDateRangeBounds,
  getDueDateUrgency,
  isActiveStitchingStatus,
} from '../utils/date';
import {
  ORDER_STATUSES,
  PAYMENT_TYPE_OPTIONS,
  STUDIO_PARTS,
  formatAmountDisplay,
  formatCurrency,
  getEffectivePartLabel,
  getEffectiveSizeAge,
  parseAmountNumber,
  sortSizeLabels,
} from '../utils/payment';
import { OrderPhoto } from './OrderPhoto';
import { ColorDot } from './PieceSpecFields';
import { StatusBadge } from './StatusBadge';

interface OrdersPageProps {
  orders: Order[];
  loading: boolean;
  settings: StoreSettings;
  initialStatusFilter?: OrderStatus | 'ALL';
  initialQueueOnly?: boolean;
  onNewOrder: () => void;
  onSelectOrder: (order: Order) => void;
  onNotify?: (text: string) => void;
}

const PAGE_SIZE = 20;

const INITIAL_FILTERS: OrderFilters = {
  search: '',
  status: 'ALL',
  paymentType: 'ALL',
  datePreset: 'all',
  customStart: '',
  customEnd: '',
  part: 'ALL',
  patchwork: 'ALL',
  size: 'ALL',
  color: 'ALL',
  queueOnly: false,
};

export function OrdersPage({
  orders,
  loading,
  settings,
  initialStatusFilter = 'ALL',
  initialQueueOnly = false,
  onNewOrder,
  onSelectOrder,
  onNotify,
}: OrdersPageProps) {
  const [filters, setFilters] = useState<OrderFilters>(() => ({
    ...INITIAL_FILTERS,
    status: initialStatusFilter,
    queueOnly: initialQueueOnly,
  }));
  const [searchInput, setSearchInput] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [page, setPage] = useState(1);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [copiedOrderNum, setCopiedOrderNum] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  useEffect(() => {
    setFilters((prev) => ({
      ...prev,
      status: initialStatusFilter,
      queueOnly: initialQueueOnly,
    }));
    setPage(1);
  }, [initialStatusFilter, initialQueueOnly]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((prev) => ({ ...prev, search: searchInput.trim().toLowerCase() }));
      setPage(1);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: orders.length };
    for (const st of ORDER_STATUSES) counts[st] = 0;
    for (const o of orders) {
      counts[o.status] = (counts[o.status] || 0) + 1;
    }
    return counts;
  }, [orders]);

  const queueStats = useMemo(() => {
    let activeCount = 0;
    let overdueCount = 0;
    let dueTodayCount = 0;
    for (const o of orders) {
      if (!isActiveStitchingStatus(o.status)) continue;
      activeCount += 1;
      const urgency = getDueDateUrgency(o.dueDate, o.status);
      if (urgency === 'overdue') overdueCount += 1;
      else if (urgency === 'today') dueTodayCount += 1;
    }
    return { activeCount, overdueCount, dueTodayCount };
  }, [orders]);

  const {
    availableParts,
    availablePatchworks,
    availableSizes,
    availableColors,
    unassignedPartCount,
  } = useMemo(() => {
    const partCounts = new Map<string, { label: string; count: number }>();
    const pwCounts = new Map<string, { label: string; count: number }>();
    const sizeCounts = new Map<string, { label: string; count: number }>();
    const colorCounts = new Map<string, { label: string; count: number }>();
    let noPartCount = 0;

    for (const o of orders) {
      const lineItems = getOrderLineItems(o);
      const orderParts = new Set<string>();
      const orderPws = new Set<string>();
      const orderSizes = new Set<string>();
      const orderColors = new Set<string>();

      const orderPart = getOrderEffectivePart(o);
      const orderSize = getEffectiveSizeAge(o.size, o.ageGroup);
      if (orderPart) orderParts.add(orderPart);
      if (o.patchwork.trim()) orderPws.add(o.patchwork.trim());
      if (orderSize) orderSizes.add(orderSize);
      if (o.color.trim()) orderColors.add(o.color.trim());

      for (const li of lineItems) {
        const liPart = getEffectivePartLabel(li.part, li.category);
        const liSize = getEffectiveSizeAge(li.size, li.ageGroup);
        if (liPart) orderParts.add(liPart);
        if (li.patchwork?.trim()) orderPws.add(li.patchwork.trim());
        if (liSize) orderSizes.add(liSize);
        if (li.color.trim()) orderColors.add(li.color.trim());
      }

      if (orderParts.size === 0) noPartCount += 1;

      const seenPartKeys = new Set<string>();
      for (const val of orderParts) {
        const key = val.toLowerCase();
        if (seenPartKeys.has(key)) continue;
        seenPartKeys.add(key);
        const prev = partCounts.get(key);
        partCounts.set(key, { label: prev?.label ?? val, count: (prev?.count ?? 0) + 1 });
      }

      const seenPwKeys = new Set<string>();
      for (const val of orderPws) {
        const key = val.toLowerCase();
        if (seenPwKeys.has(key)) continue;
        seenPwKeys.add(key);
        const prev = pwCounts.get(key);
        pwCounts.set(key, { label: prev?.label ?? val, count: (prev?.count ?? 0) + 1 });
      }

      const seenSizeKeys = new Set<string>();
      for (const val of orderSizes) {
        const key = val.toLowerCase();
        if (seenSizeKeys.has(key)) continue;
        seenSizeKeys.add(key);
        const prev = sizeCounts.get(key);
        sizeCounts.set(key, { label: prev?.label ?? val, count: (prev?.count ?? 0) + 1 });
      }

      const seenColorKeys = new Set<string>();
      for (const val of orderColors) {
        const key = val.toLowerCase();
        if (seenColorKeys.has(key)) continue;
        seenColorKeys.add(key);
        const prev = colorCounts.get(key);
        colorCounts.set(key, { label: prev?.label ?? val, count: (prev?.count ?? 0) + 1 });
      }
    }

    const sortedParts = Array.from(partCounts.values()).sort((a, b) => {
      const ia = STUDIO_PARTS.findIndex((p) => p.toLowerCase() === a.label.toLowerCase());
      const ib = STUDIO_PARTS.findIndex((p) => p.toLowerCase() === b.label.toLowerCase());
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.label.localeCompare(b.label);
    });
    const sortedPatchworks = Array.from(pwCounts.values()).sort((a, b) =>
      a.label.localeCompare(b.label)
    );
    const sortedSizes = sortSizeLabels(Array.from(sizeCounts.values()).map((x) => x.label)).map(
      (label) => sizeCounts.get(label.toLowerCase())!
    );
    const sortedColors = Array.from(colorCounts.values()).sort((a, b) =>
      a.label.localeCompare(b.label)
    );

    return {
      availableParts: sortedParts,
      availablePatchworks: sortedPatchworks,
      availableSizes: sortedSizes,
      availableColors: sortedColors,
      unassignedPartCount: noPartCount,
    };
  }, [orders]);

  useEffect(() => {
    if (
      filters.part !== 'ALL' &&
      filters.part !== '__UNASSIGNED__' &&
      !availableParts.some((c) => c.label.toLowerCase() === filters.part.toLowerCase())
    ) {
      setFilters((f) => ({ ...f, part: 'ALL' }));
    }
    if (
      filters.patchwork !== 'ALL' &&
      !availablePatchworks.some((p) => p.label.toLowerCase() === filters.patchwork.toLowerCase())
    ) {
      setFilters((f) => ({ ...f, patchwork: 'ALL' }));
    }
    if (
      filters.size !== 'ALL' &&
      !availableSizes.some((s) => s.label.toLowerCase() === filters.size.toLowerCase())
    ) {
      setFilters((f) => ({ ...f, size: 'ALL' }));
    }
    if (
      filters.color !== 'ALL' &&
      !availableColors.some((c) => c.label.toLowerCase() === filters.color.toLowerCase())
    ) {
      setFilters((f) => ({ ...f, color: 'ALL' }));
    }
  }, [
    filters.part,
    filters.patchwork,
    filters.size,
    filters.color,
    availableParts,
    availablePatchworks,
    availableSizes,
    availableColors,
  ]);

  const filteredOrders = useMemo(() => {
    const { start, end } = getDateRangeBounds(
      filters.datePreset,
      filters.customStart,
      filters.customEnd
    );

    const partTarget = filters.part.toLowerCase();
    const pwTarget = filters.patchwork.toLowerCase();
    const sizeTarget = filters.size.toLowerCase();
    const colorTarget = filters.color.toLowerCase();

    const matched = orders.filter((order) => {
      if (filters.queueOnly && !isActiveStitchingStatus(order.status)) return false;
      if (filters.status !== 'ALL' && order.status !== filters.status) return false;
      if (filters.paymentType !== 'ALL' && order.paymentType !== filters.paymentType) return false;

      const lineItems = getOrderLineItems(order);

      if (filters.part === '__UNASSIGNED__') {
        const hasPart =
          Boolean(getOrderEffectivePart(order)) ||
          lineItems.some((li) => Boolean(getEffectivePartLabel(li.part, li.category)));
        if (hasPart) return false;
      } else if (filters.part !== 'ALL') {
        const partMatch =
          getOrderEffectivePart(order).toLowerCase() === partTarget ||
          lineItems.some(
            (li) => getEffectivePartLabel(li.part, li.category).toLowerCase() === partTarget
          );
        if (!partMatch) return false;
      }

      if (filters.patchwork !== 'ALL') {
        const pwMatch =
          order.patchwork.trim().toLowerCase() === pwTarget ||
          lineItems.some((li) => (li.patchwork ?? '').trim().toLowerCase() === pwTarget);
        if (!pwMatch) return false;
      }

      if (filters.size !== 'ALL') {
        const orderSize = getEffectiveSizeAge(order.size, order.ageGroup).toLowerCase();
        const sizeMatch =
          orderSize === sizeTarget ||
          lineItems.some(
            (li) => getEffectiveSizeAge(li.size, li.ageGroup).toLowerCase() === sizeTarget
          );
        if (!sizeMatch) return false;
      }

      if (filters.color !== 'ALL') {
        const colorMatch =
          order.color.trim().toLowerCase() === colorTarget ||
          lineItems.some((li) => li.color.trim().toLowerCase() === colorTarget);
        if (!colorMatch) return false;
      }

      if (start && order.createdAt < start) return false;
      if (end && order.createdAt > end) return false;

      if (filters.search) {
        const q = filters.search;
        const lineHit = lineItems.some(
          (li) =>
            li.productName.toLowerCase().includes(q) ||
            getEffectivePartLabel(li.part, li.category).toLowerCase().includes(q) ||
            (li.patchwork ?? '').toLowerCase().includes(q) ||
            getEffectiveSizeAge(li.size, li.ageGroup).toLowerCase().includes(q) ||
            li.color.toLowerCase().includes(q)
        );
        const hit =
          lineHit ||
          order.orderNumber.toLowerCase().includes(q) ||
          order.customerName.toLowerCase().includes(q) ||
          order.phone.toLowerCase().includes(q) ||
          order.socialContact.toLowerCase().includes(q) ||
          order.productName.toLowerCase().includes(q) ||
          getOrderEffectivePart(order).toLowerCase().includes(q) ||
          order.patchwork.toLowerCase().includes(q) ||
          getOrderEffectiveSizeAge(order).toLowerCase().includes(q) ||
          order.color.toLowerCase().includes(q) ||
          order.dueDate.toLowerCase().includes(q);
        if (!hit) return false;
      }

      return true;
    });

    if (!filters.queueOnly) return matched;

    const urgencyRank: Record<'overdue' | 'today' | 'upcoming' | 'none', number> = {
      overdue: 0,
      today: 1,
      upcoming: 2,
      none: 3,
    };

    return [...matched].sort((a, b) => {
      const ua = getDueDateUrgency(a.dueDate, a.status);
      const ub = getDueDateUrgency(b.dueDate, b.status);
      if (urgencyRank[ua] !== urgencyRank[ub]) {
        return urgencyRank[ua] - urgencyRank[ub];
      }
      if (ua !== 'none' && ub !== 'none' && a.dueDate !== b.dueDate) {
        return a.dueDate.localeCompare(b.dueDate);
      }
      return b.createdAt.getTime() - a.createdAt.getTime();
    });
  }, [orders, filters]);

  const filteredTotals = useMemo(() => {
    let total = 0;
    let paid = 0;
    let remaining = 0;
    for (const o of filteredOrders) {
      if (o.status === 'CANCELLED' || o.status === 'RETURNED') continue;
      total += parseAmountNumber(o.totalAmount);
      paid += parseAmountNumber(o.paidAmount);
      remaining += parseAmountNumber(o.remainingAmount);
    }
    return { total, paid, remaining };
  }, [filteredOrders]);

  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedOrders = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredOrders.slice(start, start + PAGE_SIZE);
  }, [filteredOrders, safePage]);

  const extraFilterCount = useMemo(() => {
    let count = 0;
    if (filters.paymentType !== 'ALL') count++;
    if (filters.datePreset === 'custom' && (filters.customStart || filters.customEnd)) count++;
    return count;
  }, [filters]);

  const hasAnyActiveFilter = Boolean(
    filters.queueOnly ||
      filters.status !== 'ALL' ||
      filters.paymentType !== 'ALL' ||
      filters.datePreset !== 'all' ||
      filters.part !== 'ALL' ||
      filters.patchwork !== 'ALL' ||
      filters.size !== 'ALL' ||
      filters.color !== 'ALL' ||
      searchInput.trim()
  );

  function resetAllFilters() {
    setSearchInput('');
    setFilters(INITIAL_FILTERS);
    setPage(1);
  }

  async function handleQuickStatus(orderNumber: string, orderId: string, nextStatus: OrderStatus) {
    setStatusError(null);
    setUpdatingId(orderId);
    try {
      const result = await updateOrderStatus(orderId, nextStatus);
      const qtyHint =
        typeof result.updatedStockQuantity === 'number'
          ? ` (${result.updatedStockQuantity} left)`
          : '';
      const pieceHint = result.stockPieceLabel ? `${result.stockPieceLabel} ` : '';
      const multiCount =
        (result.stockUpdatesCount ?? 0) > 1 ? `${result.stockUpdatesCount} stock pieces ` : '';
      const stockSuffix =
        result.stockAction === 'restored'
          ? ` · ${multiCount || pieceHint + 'stock '}restored${qtyHint}`
          : result.stockAction === 'deducted'
            ? ` · ${multiCount || pieceHint + 'stock '}deducted${qtyHint}`
            : '';
      onNotify?.(`${orderNumber} updated to ${nextStatus}${stockSuffix}`);
    } catch (err) {
      setStatusError(getUserFriendlyError(err, 'Could not update status.'));
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleQuickMarkPaid(e: React.MouseEvent, order: Order) {
    e.stopPropagation();
    setStatusError(null);
    setUpdatingId(order.id);
    try {
      const result = await markOrderPaidAndComplete(order.id);
      const qtyHint =
        typeof result.updatedStockQuantity === 'number'
          ? ` (${result.updatedStockQuantity} left)`
          : '';
      const pieceHint = result.stockPieceLabel ? `${result.stockPieceLabel} ` : '';
      const multiCount =
        (result.stockUpdatesCount ?? 0) > 1 ? `${result.stockUpdatesCount} stock pieces ` : '';
      const stockSuffix =
        result.stockAction === 'deducted'
          ? ` · ${multiCount || pieceHint + 'stock '}deducted${qtyHint}`
          : '';
      onNotify?.(`${order.orderNumber} marked paid & completed${stockSuffix}`);
    } catch (err) {
      setStatusError(getUserFriendlyError(err, 'Could not settle payment.'));
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleCopyOrderNumber(e: React.MouseEvent, orderNumber: string) {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(orderNumber);
      setCopiedOrderNum(orderNumber);
      onNotify?.(`Copied ${orderNumber}`);
      window.setTimeout(() => setCopiedOrderNum(null), 1500);
    } catch {
      // ignore clipboard errors if blocked
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#8C877E] tabular-nums">
            {filteredOrders.length} of {orders.length} orders
          </p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-display font-semibold tracking-tight text-[#121211]">
            Orders
          </h1>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            disabled={filteredOrders.length === 0}
            onClick={() => {
              downloadOrdersCsv(filteredOrders, 'shishu-clo-orders');
              onNotify?.(`Exported ${filteredOrders.length} orders to CSV`);
            }}
            className="min-h-[42px] px-4 py-2 rounded-xl border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] disabled:opacity-50 text-xs sm:text-sm font-medium text-[#121211] inline-flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={onNewOrder}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#121211] text-[#F7F5F0] hover:bg-[#272624] text-xs sm:text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New Order</span>
          </button>
        </div>
      </div>

      {/* View Mode (All Orders vs Stitching Queue) & Quick Status Tabs */}
      {orders.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl border border-[#DDD8CE] bg-white p-1">
              <button
                type="button"
                onClick={() => {
                  setFilters((f) => ({ ...f, queueOnly: false }));
                  setPage(1);
                }}
                className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  !filters.queueOnly
                    ? 'bg-[#121211] text-[#F7F5F0]'
                    : 'text-[#5C5852] hover:text-[#121211]'
                }`}
              >
                All Orders ({orders.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setFilters((f) => ({ ...f, queueOnly: true, status: 'ALL' }));
                  setPage(1);
                }}
                className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  filters.queueOnly
                    ? 'bg-[#121211] text-[#F7F5F0]'
                    : 'text-[#5C5852] hover:text-[#121211]'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Stitching Queue ({queueStats.activeCount})</span>
              </button>
            </div>

            {(queueStats.overdueCount > 0 || queueStats.dueTodayCount > 0) && (
              <p className="text-xs font-medium tabular-nums">
                {queueStats.overdueCount > 0 && (
                  <span className="text-rose-700 font-semibold">
                    {queueStats.overdueCount} overdue
                  </span>
                )}
                {queueStats.overdueCount > 0 && queueStats.dueTodayCount > 0 && (
                  <span className="text-[#8C877E]"> · </span>
                )}
                {queueStats.dueTodayCount > 0 && (
                  <span className="text-amber-800 font-semibold">
                    {queueStats.dueTodayCount} due today
                  </span>
                )}
              </p>
            )}
          </div>

          <div
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1"
            role="tablist"
            aria-label="Filter orders by status"
          >
            {(['ALL', ...ORDER_STATUSES] as const)
              .filter((st) => !filters.queueOnly || st === 'ALL' || isActiveStitchingStatus(st))
              .map((st) => {
                const active = filters.status === st;
                const count =
                  st === 'ALL' && filters.queueOnly ? queueStats.activeCount : statusCounts[st] ?? 0;
                return (
                  <button
                    key={st}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setFilters((f) => ({ ...f, status: st }));
                      setPage(1);
                    }}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#121211] text-[#F7F5F0] border-[#121211]'
                        : 'bg-white text-[#5C5852] border-[#E6E2D8] hover:border-[#C9C3B6] hover:text-[#121211]'
                    }`}
                  >
                    <span>{st === 'ALL' ? (filters.queueOnly ? 'All Active' : 'All') : st}</span>
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        active ? 'text-stone-300' : 'text-[#8C877E]'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
          </div>
        </div>
      )}

      {/* Search & Always-Visible Part / Patchwork / Color / Size-Age / Date Filters */}
      <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#8C877E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search order #, customer, phone, piece, part, patchwork, size/age, or color..."
              className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
            />
          </div>

          <div className="flex items-center gap-2">
            {(orders.some((o) => o.paymentType) || filters.datePreset === 'custom') && (
              <button
                type="button"
                onClick={() => setShowFilters((v) => !v)}
                className={`min-h-[44px] px-4 py-2 rounded-xl border text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                  showFilters || extraFilterCount > 0
                    ? 'bg-[#121211] text-[#F7F5F0] border-[#121211]'
                    : 'bg-white text-[#121211] border-[#DDD8CE] hover:bg-[#F7F5F0]'
                }`}
              >
                <Filter className="w-4 h-4" />
                <span>More{extraFilterCount > 0 ? ` (${extraFilterCount})` : ''}</span>
              </button>
            )}

            {hasAnyActiveFilter && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] text-sm font-medium text-[#5C5852] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>

        {/* Always-Visible Part, Patchwork, Color, Size/Age, and Date Filters */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          <div>
            <label
              htmlFor="ordersPartFilter"
              className="block text-[11px] font-medium text-[#5C5852] mb-1"
            >
              Part
            </label>
            <select
              id="ordersPartFilter"
              value={filters.part}
              onChange={(e) => {
                setFilters((f) => ({ ...f, part: e.target.value }));
                setPage(1);
              }}
              className={`w-full min-h-[42px] px-3 py-2 rounded-xl border text-sm transition-colors ${
                filters.part !== 'ALL'
                  ? 'border-[#121211] bg-[#F2EFE8] font-medium text-[#121211]'
                  : 'border-[#DDD8CE] bg-[#FAF9F5] text-[#121211]'
              }`}
            >
              <option value="ALL">All parts</option>
              {availableParts.map((item) => (
                <option key={item.label} value={item.label}>
                  {item.label} ({item.count})
                </option>
              ))}
              {unassignedPartCount > 0 && (
                <option value="__UNASSIGNED__">Unassigned ({unassignedPartCount})</option>
              )}
            </select>
          </div>

          <div>
            <label
              htmlFor="ordersPatchworkFilter"
              className="block text-[11px] font-medium text-[#5C5852] mb-1"
            >
              Patchwork
            </label>
            <select
              id="ordersPatchworkFilter"
              value={filters.patchwork}
              onChange={(e) => {
                setFilters((f) => ({ ...f, patchwork: e.target.value }));
                setPage(1);
              }}
              className={`w-full min-h-[42px] px-3 py-2 rounded-xl border text-sm transition-colors ${
                filters.patchwork !== 'ALL'
                  ? 'border-[#121211] bg-[#F2EFE8] font-medium text-[#121211]'
                  : 'border-[#DDD8CE] bg-[#FAF9F5] text-[#121211]'
              }`}
            >
              <option value="ALL">All patchwork</option>
              {availablePatchworks.map((item) => (
                <option key={item.label} value={item.label}>
                  {item.label} ({item.count})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="ordersColorFilter"
              className="block text-[11px] font-medium text-[#5C5852] mb-1"
            >
              Color
            </label>
            <select
              id="ordersColorFilter"
              value={filters.color}
              onChange={(e) => {
                setFilters((f) => ({ ...f, color: e.target.value }));
                setPage(1);
              }}
              className={`w-full min-h-[42px] px-3 py-2 rounded-xl border text-sm transition-colors ${
                filters.color !== 'ALL'
                  ? 'border-[#121211] bg-[#F2EFE8] font-medium text-[#121211]'
                  : 'border-[#DDD8CE] bg-[#FAF9F5] text-[#121211]'
              }`}
            >
              <option value="ALL">All colors</option>
              {availableColors.map((item) => (
                <option key={item.label} value={item.label}>
                  {item.label} ({item.count})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="ordersSizeFilter"
              className="block text-[11px] font-medium text-[#5C5852] mb-1"
            >
              Size / Age
            </label>
            <select
              id="ordersSizeFilter"
              value={filters.size}
              onChange={(e) => {
                setFilters((f) => ({ ...f, size: e.target.value }));
                setPage(1);
              }}
              className={`w-full min-h-[42px] px-3 py-2 rounded-xl border text-sm transition-colors ${
                filters.size !== 'ALL'
                  ? 'border-[#121211] bg-[#F2EFE8] font-medium text-[#121211]'
                  : 'border-[#DDD8CE] bg-[#FAF9F5] text-[#121211]'
              }`}
            >
              <option value="ALL">All sizes</option>
              {availableSizes.map((item) => (
                <option key={item.label} value={item.label}>
                  {item.label} ({item.count})
                </option>
              ))}
            </select>
          </div>

          <div className="col-span-2 sm:col-span-1">
            <label
              htmlFor="ordersDateFilter"
              className="block text-[11px] font-medium text-[#5C5852] mb-1"
            >
              Date
            </label>
            <select
              id="ordersDateFilter"
              value={filters.datePreset}
              onChange={(e) => {
                const nextPreset = e.target.value as DateRangePreset;
                setFilters((f) => ({ ...f, datePreset: nextPreset }));
                if (nextPreset === 'custom') setShowFilters(true);
                setPage(1);
              }}
              className={`w-full min-h-[42px] px-3 py-2 rounded-xl border text-sm transition-colors ${
                filters.datePreset !== 'all'
                  ? 'border-[#121211] bg-[#F2EFE8] font-medium text-[#121211]'
                  : 'border-[#DDD8CE] bg-[#FAF9F5] text-[#121211]'
              }`}
            >
              {(Object.keys(DATE_PRESET_LABELS) as DateRangePreset[]).map((preset) => (
                <option key={preset} value={preset}>
                  {DATE_PRESET_LABELS[preset]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {(filters.datePreset === 'custom' || (showFilters && orders.some((o) => o.paymentType))) && (
          <div className="pt-3 border-t border-[#ECE9E2] grid grid-cols-1 sm:grid-cols-3 gap-3">
            {filters.datePreset === 'custom' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#5C5852] mb-1">From date</label>
                  <input
                    type="date"
                    value={filters.customStart}
                    onChange={(e) => {
                      setFilters((f) => ({ ...f, customStart: e.target.value }));
                      setPage(1);
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5C5852] mb-1">To date</label>
                  <input
                    type="date"
                    value={filters.customEnd}
                    onChange={(e) => {
                      setFilters((f) => ({ ...f, customEnd: e.target.value }));
                      setPage(1);
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] text-sm"
                  />
                </div>
              </>
            )}

            {showFilters && orders.some((o) => o.paymentType) && (
              <div>
                <label className="block text-xs font-medium text-[#5C5852] mb-1">
                  Legacy payment type
                </label>
                <select
                  value={filters.paymentType}
                  onChange={(e) => {
                    setFilters((f) => ({
                      ...f,
                      paymentType: e.target.value as PaymentType | 'ALL',
                    }));
                    setPage(1);
                  }}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] text-sm"
                >
                  <option value="ALL">All payment types</option>
                  {PAYMENT_TYPE_OPTIONS.map((pt) => (
                    <option key={pt.value} value={pt.value}>
                      {pt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        {hasAnyActiveFilter && filteredOrders.length > 0 && (
          <div className="pt-2.5 border-t border-[#ECE9E2] flex flex-wrap items-center justify-between gap-2 text-xs text-[#5C5852] tabular-nums">
            <span>
              Showing <strong className="text-[#121211]">{filteredOrders.length}</strong>{' '}
              {filteredOrders.length === 1 ? 'order' : 'orders'}
            </span>
            <span className="font-mono">
              Total{' '}
              <strong className="text-[#121211]">
                {formatCurrency(filteredTotals.total, settings.currency)}
              </strong>{' '}
              · Paid{' '}
              <strong className="text-emerald-800">
                {formatCurrency(filteredTotals.paid, settings.currency)}
              </strong>{' '}
              · Due{' '}
              <strong className="text-amber-900">
                {formatCurrency(filteredTotals.remaining, settings.currency)}
              </strong>
            </span>
          </div>
        )}
      </div>

      {statusError && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-800">
          {statusError}
        </div>
      )}

      {/* Content */}
      {loading ? (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-14 rounded-xl bg-[#F7F5F0] animate-pulse" />
          ))}
        </div>
      ) : orders.length === 0 ? (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl px-6 py-16 text-center">
          <div className="mx-auto w-12 h-12 rounded-full bg-[#F7F5F0] border border-[#E6E2D8] flex items-center justify-center text-[#5C5852]">
            <Shirt className="w-5 h-5" />
          </div>
          <h2 className="mt-4 text-lg font-display font-semibold text-[#121211]">No orders yet</h2>
          <p className="mt-1 text-sm text-[#5C5852]">
            Start recording Shishu.clo orders to track sales, payments, and deliveries.
          </p>
          <button
            type="button"
            onClick={onNewOrder}
            className="mt-5 min-h-[46px] px-6 py-2.5 rounded-xl bg-[#121211] text-[#F7F5F0] text-sm font-medium hover:bg-[#272624] transition-colors inline-flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Create your first order</span>
          </button>
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl px-6 py-14 text-center">
          <h2 className="text-base font-semibold text-[#121211]">No matching orders</h2>
          <p className="mt-1 text-sm text-[#5C5852]">
            Try clearing or adjusting your category, patchwork, color, size, or date filter.
          </p>
          <button
            type="button"
            onClick={resetAllFilters}
            className="mt-4 min-h-[42px] px-5 py-2 rounded-xl border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] text-sm font-medium text-[#121211] cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden lg:block bg-white border border-[#E6E2D8] rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#ECE9E2] bg-[#FAF9F5] text-[11px] uppercase tracking-[0.08em] font-semibold text-[#5C5852]">
                    <th className="py-3.5 px-4">Order #</th>
                    <th className="py-3.5 px-4">Customer</th>
                    <th className="py-3.5 px-4">Piece &amp; Details</th>
                    <th className="py-3.5 px-4">Color</th>
                    <th className="py-3.5 px-4">Size / Age</th>
                    <th className="py-3.5 px-4 text-right">Total</th>
                    <th className="py-3.5 px-4 text-right">Paid</th>
                    <th className="py-3.5 px-4 text-right">Remaining</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4">Date &amp; Ready By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECE9E2] text-sm">
                  {paginatedOrders.map((order) => {
                    const lineItems = getOrderLineItems(order);
                    const totalQty =
                      lineItems.length > 0
                        ? lineItems.reduce((sum, li) => sum + li.quantity, 0)
                        : order.orderQuantity;
                    const hasDue =
                      order.status !== 'CANCELLED' &&
                      order.status !== 'RETURNED' &&
                      parseAmountNumber(order.remainingAmount) > 0;
                    const hasLinkedStock = lineItems.some((li) => Boolean(li.inventoryItemId));
                    const effPart = getOrderEffectivePart(order);
                    const sizeDisplay = getOrderEffectiveSizeAge(order) || '—';
                    const dueUrgency = getDueDateUrgency(order.dueDate, order.status);
                    const dueLabel = formatDueDateLabel(order.dueDate);
                    const pieceSubline = [
                      effPart,
                      order.patchwork,
                      hasLinkedStock ? (order.stockDeducted ? 'Stock synced' : 'Stock restored') : '',
                    ]
                      .filter(Boolean)
                      .join(' · ');

                    return (
                      <tr
                        key={order.id}
                        onClick={() => onSelectOrder(order)}
                        className="hover:bg-[#FAF9F5] transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-[#121211] whitespace-nowrap tabular-nums">
                          <div className="inline-flex items-center gap-1.5">
                            <span>{order.orderNumber}</span>
                            <button
                              type="button"
                              onClick={(e) => handleCopyOrderNumber(e, order.orderNumber)}
                              className="p-1 rounded text-[#8C877E] hover:text-[#121211] transition-colors cursor-pointer"
                              aria-label={`Copy ${order.orderNumber}`}
                            >
                              {copiedOrderNum === order.orderNumber ? (
                                <Check className="w-3 h-3 text-emerald-700" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                        </td>
                        <td className="py-3 px-4 max-w-[170px]">
                          <span className="block font-medium text-[#121211] truncate">
                            {order.customerName || '—'}
                          </span>
                          {(order.phone || order.socialContact) && (
                            <span className="block text-[11px] font-mono text-[#8C877E] truncate tabular-nums">
                              {order.phone || order.socialContact}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5 max-w-[250px]">
                            <div className="w-9 h-9 rounded-lg overflow-hidden border border-[#E6E2D8] bg-[#F7F5F0] shrink-0 flex items-center justify-center">
                              <OrderPhoto
                                src={order.photos[0]}
                                alt={order.productName || order.orderNumber}
                                className="w-full h-full object-cover"
                                iconClassName="w-3.5 h-3.5 text-[#8C877E]"
                              />
                            </div>
                            <div className="min-w-0">
                              <span className="block truncate font-medium text-[#121211]">
                                {order.productName || effPart || '—'}
                                {totalQty > 1 ? ` · ${totalQty} pcs` : ''}
                              </span>
                              {pieceSubline && (
                                <span className="block text-[11px] text-[#8C877E] truncate">
                                  {pieceSubline}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-[#5C5852] whitespace-nowrap max-w-[120px]">
                          {order.color ? (
                            <span className="inline-flex items-center gap-1.5 max-w-full">
                              <ColorDot color={order.color} className="w-2.5 h-2.5" />
                              <span className="truncate">{order.color}</span>
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium text-[#121211] whitespace-nowrap max-w-[130px] truncate">
                          {sizeDisplay}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-[#121211] whitespace-nowrap tabular-nums">
                          {formatAmountDisplay(order.totalAmount, settings.currency)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-emerald-800 whitespace-nowrap tabular-nums">
                          {formatAmountDisplay(order.paidAmount, settings.currency)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-amber-900 whitespace-nowrap tabular-nums">
                          {formatAmountDisplay(order.remainingAmount, settings.currency)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <StatusBadge
                              status={order.status}
                              compact
                              disabled={updatingId === order.id}
                              onChange={(next) =>
                                handleQuickStatus(order.orderNumber, order.id, next)
                              }
                            />
                            {hasDue && (
                              <button
                                type="button"
                                disabled={updatingId === order.id}
                                onClick={(e) => handleQuickMarkPaid(e, order)}
                                title="Mark COD paid & complete order"
                                className="min-h-[28px] px-2 py-1 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-[11px] font-semibold text-emerald-900 inline-flex items-center gap-1 transition-colors cursor-pointer"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Mark Paid</span>
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-[#8C877E] whitespace-nowrap">
                          <span className="block">{formatShortDate(order.createdAt)}</span>
                          {dueLabel && (
                            <span
                              className={`block text-[11px] font-medium tabular-nums ${
                                dueUrgency === 'overdue'
                                  ? 'text-rose-700 font-semibold'
                                  : dueUrgency === 'today'
                                    ? 'text-amber-800 font-semibold'
                                    : 'text-[#5C5852]'
                              }`}
                            >
                              {dueUrgency === 'overdue'
                                ? `Overdue · ${dueLabel}`
                                : dueUrgency === 'today'
                                  ? 'Due Today'
                                  : `Due ${dueLabel}`}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile & Tablet Order Cards */}
          <div className="lg:hidden space-y-3">
            {paginatedOrders.map((order) => {
              const lineItems = getOrderLineItems(order);
              const totalQty =
                lineItems.length > 0
                  ? lineItems.reduce((sum, li) => sum + li.quantity, 0)
                  : order.orderQuantity;
              const hasDue =
                order.status !== 'CANCELLED' &&
                order.status !== 'RETURNED' &&
                parseAmountNumber(order.remainingAmount) > 0;
              const hasLinkedStock = lineItems.some((li) => Boolean(li.inventoryItemId));
              const effPart = getOrderEffectivePart(order);
              const sizeText = getOrderEffectiveSizeAge(order);
              const dueUrgency = getDueDateUrgency(order.dueDate, order.status);
              const dueLabel = formatDueDateLabel(order.dueDate);

              const specs = [
                effPart,
                order.patchwork,
                sizeText,
                order.color,
                order.socialContact,
              ]
                .filter(Boolean)
                .join(' · ');

              return (
                <div
                  key={order.id}
                  onClick={() => onSelectOrder(order)}
                  className="bg-white border border-[#E6E2D8] rounded-2xl p-4 space-y-3 active:bg-[#FAF9F5] transition-colors cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-semibold text-[#121211] tabular-nums">
                          {order.orderNumber}
                        </span>
                        <span className="text-xs text-[#8C877E]" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-xs text-[#8C877E]">
                          {formatShortDate(order.createdAt)}
                        </span>
                        {dueLabel && (
                          <>
                            <span className="text-xs text-[#8C877E]" aria-hidden="true">
                              ·
                            </span>
                            <span
                              className={`text-xs font-medium tabular-nums ${
                                dueUrgency === 'overdue'
                                  ? 'text-rose-700 font-semibold'
                                  : dueUrgency === 'today'
                                    ? 'text-amber-800 font-semibold'
                                    : 'text-[#5C5852]'
                              }`}
                            >
                              {dueUrgency === 'overdue'
                                ? `Overdue · ${dueLabel}`
                                : dueUrgency === 'today'
                                  ? 'Due Today'
                                  : `Due ${dueLabel}`}
                            </span>
                          </>
                        )}
                      </div>
                      <h3 className="text-sm font-semibold text-[#121211] mt-0.5">
                        {order.customerName || 'Unnamed customer'}
                      </h3>
                    </div>

                    <StatusBadge
                      status={order.status}
                      compact
                      disabled={updatingId === order.id}
                      onChange={(next) => handleQuickStatus(order.orderNumber, order.id, next)}
                    />
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="w-14 h-14 rounded-xl overflow-hidden border border-[#E6E2D8] bg-[#F7F5F0] shrink-0 flex items-center justify-center">
                      <OrderPhoto
                        src={order.photos[0]}
                        alt={order.productName || order.orderNumber}
                        className="w-full h-full object-cover"
                        iconClassName="w-4 h-4 text-[#8C877E]"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-[#121211] truncate">
                        {order.productName || effPart || 'Untitled piece'}
                        {totalQty > 1 ? ` · ${totalQty} pcs` : ''}
                      </p>
                      {specs && (
                        <p className="text-xs text-[#5C5852] truncate mt-0.5">{specs}</p>
                      )}
                      {(order.phone || hasLinkedStock) && (
                        <p className="text-xs text-[#8C877E] mt-0.5 truncate">
                          {order.phone && (
                            <span className="font-mono tabular-nums">{order.phone}</span>
                          )}
                          {order.phone && hasLinkedStock && ' · '}
                          {hasLinkedStock && (
                            <span>{order.stockDeducted ? 'Stock synced' : 'Stock restored'}</span>
                          )}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-[#ECE9E2] grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <p className="text-[#8C877E]">Total</p>
                      <p className="font-mono font-semibold text-[#121211] tabular-nums mt-0.5 truncate">
                        {formatAmountDisplay(order.totalAmount, settings.currency)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#8C877E]">Paid</p>
                      <p className="font-mono font-semibold text-emerald-800 tabular-nums mt-0.5 truncate">
                        {formatAmountDisplay(order.paidAmount, settings.currency)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-[#8C877E]">Remaining</p>
                      <p className="font-mono font-semibold text-amber-900 tabular-nums mt-0.5 truncate">
                        {formatAmountDisplay(order.remainingAmount, settings.currency)}
                      </p>
                    </div>
                  </div>

                  {hasDue && (
                    <button
                      type="button"
                      disabled={updatingId === order.id}
                      onClick={(e) => handleQuickMarkPaid(e, order)}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-900 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Mark Paid & Complete</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2">
              <p className="text-xs text-[#5C5852] tabular-nums">
                Page {safePage} of {totalPages}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="min-h-[40px] min-w-[40px] px-3 rounded-xl border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] disabled:opacity-40 flex items-center justify-center cursor-pointer"
                  aria-label="Previous page"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="min-h-[40px] min-w-[40px] px-3 rounded-xl border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] disabled:opacity-40 flex items-center justify-center cursor-pointer"
                  aria-label="Next page"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

