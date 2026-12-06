import type {
  DeliveryArea,
  OrderStatus,
  PaymentCalculation,
  PaymentType,
  Platform,
  StoreSettings,
} from '../types/order';

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Extracts a numeric value from either a number or a free-text amount string
 * (e.g. "2500", "Rs. 2,500", "1500 cash") for KPI sums and charts.
 */
export function parseAmountNumber(value: string | number | null | undefined): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : 0;
  }
  if (typeof value !== 'string') return 0;
  const cleaned = value.replace(/,/g, '').trim();
  if (!cleaned) return 0;
  const match = cleaned.match(/-?\d+(\.\d+)?/);
  if (!match) return 0;
  const num = Number(match[0]);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

/**
 * Formats either numeric amounts or free-text amounts cleanly for display.
 * - Blank / null / undefined -> "—"
 * - Pure numeric text (e.g. "2500") or number -> "Rs. 2,500"
 * - Custom text (e.g. "1500 cash", "Paid") -> returned verbatim
 */
export function formatAmountDisplay(
  value: string | number | null | undefined,
  currency = 'Rs.'
): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? formatCurrency(value, currency) : '—';
  }
  const trimmed = value.trim();
  if (!trimmed) return '—';
  if (/^\d[\d,]*(\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed.replace(/,/g, ''));
    if (Number.isFinite(num)) {
      return formatCurrency(num, currency);
    }
  }
  return trimmed;
}

export function hasAmountValue(value: string | number | null | undefined): boolean {
  if (typeof value === 'number') return Number.isFinite(value) && value !== 0;
  if (typeof value === 'string') return value.trim().length > 0;
  return false;
}

/**
 * Legacy Shishu.clo payment calculation rules (retained for backwards compatibility).
 */
export function calculateOrderPayment(
  rawProductAmount: number,
  rawDeliveryCharge: number,
  paymentType: Exclude<PaymentType, ''>
): PaymentCalculation {
  if (!Number.isFinite(rawProductAmount) || rawProductAmount < 0) {
    throw new Error('Please enter a valid product amount.');
  }
  if (!Number.isFinite(rawDeliveryCharge) || rawDeliveryCharge < 0) {
    throw new Error('Please select a valid delivery option.');
  }

  const productAmount = roundMoney(rawProductAmount);
  const deliveryCharge = roundMoney(rawDeliveryCharge);
  const totalAmount = roundMoney(productAmount + deliveryCharge);

  let paidAmount = 0;
  let remainingAmount = 0;

  switch (paymentType) {
    case 'FULL_PAID':
      paidAmount = totalAmount;
      remainingAmount = 0;
      break;
    case 'HALF_WITH_DELIVERY':
      paidAmount = roundMoney(productAmount / 2 + deliveryCharge);
      remainingAmount = roundMoney(totalAmount - paidAmount);
      break;
    case 'HALF_WITHOUT_DELIVERY':
      paidAmount = roundMoney(productAmount / 2);
      remainingAmount = roundMoney(totalAmount - paidAmount);
      break;
    case 'FULL_COD':
      paidAmount = 0;
      remainingAmount = totalAmount;
      break;
    case 'DELIVERY_ONLY':
      paidAmount = deliveryCharge;
      remainingAmount = productAmount;
      break;
    default:
      throw new Error('Please select a valid payment type.');
  }

  if (
    paidAmount < 0 ||
    remainingAmount < 0 ||
    Math.abs(paidAmount + remainingAmount - totalAmount) > 0.02
  ) {
    throw new Error('Payment calculation check failed. Please verify amounts.');
  }

  return {
    productAmount,
    deliveryCharge,
    totalAmount,
    paidAmount,
    remainingAmount,
  };
}

export function formatCurrency(amount: number, currency = 'Rs.'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const hasFraction = Math.abs(safe - Math.round(safe)) > 0.001;
  const formatted = safe.toLocaleString('en-IN', {
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  });
  return `${currency} ${formatted}`;
}

export const PLATFORMS: Exclude<Platform, ''>[] = ['Instagram', 'TikTok', 'WhatsApp'];

export const PAYMENT_TYPE_OPTIONS: {
  value: Exclude<PaymentType, ''>;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    value: 'FULL_PAID',
    label: 'Full paid',
    shortLabel: 'Full Paid',
    description: '100% of product + delivery paid upfront',
  },
  {
    value: 'HALF_WITH_DELIVERY',
    label: 'Half + delivery charge',
    shortLabel: 'Half + Delivery',
    description: '50% product + full delivery paid now',
  },
  {
    value: 'HALF_WITHOUT_DELIVERY',
    label: 'Half without delivery charge',
    shortLabel: 'Half Only',
    description: '50% product paid now; delivery + rest on COD',
  },
  {
    value: 'FULL_COD',
    label: 'Full COD',
    shortLabel: 'Full COD',
    description: 'Cash on delivery for full total',
  },
  {
    value: 'DELIVERY_ONLY',
    label: 'Delivery charge only paid',
    shortLabel: 'Delivery Paid',
    description: 'Delivery paid upfront; product price on COD',
  },
];

export const PAYMENT_TYPE_LABELS: Record<string, string> = {
  '': 'Manual entry',
  FULL_PAID: 'Full paid',
  HALF_WITH_DELIVERY: 'Half + delivery charge',
  HALF_WITHOUT_DELIVERY: 'Half without delivery charge',
  FULL_COD: 'Full COD',
  DELIVERY_ONLY: 'Delivery charge only paid',
};

export const ORDER_STATUSES: OrderStatus[] = [
  'NEW',
  'CONFIRMED',
  'PROCESSING',
  'READY',
  'SHIPPED',
  'COMPLETED',
  'CANCELLED',
  'RETURNED',
];

export const ORDER_STATUS_META: Record<
  OrderStatus,
  {
    label: string;
    badgeClass: string;
    dotClass: string;
    barColor: string;
  }
> = {
  NEW: {
    label: 'NEW',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    dotClass: 'bg-indigo-600',
    barColor: '#4F46E5',
  },
  CONFIRMED: {
    label: 'CONFIRMED',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    dotClass: 'bg-sky-600',
    barColor: '#0284C7',
  },
  PROCESSING: {
    label: 'PROCESSING',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    dotClass: 'bg-amber-600',
    barColor: '#D97706',
  },
  READY: {
    label: 'READY',
    badgeClass: 'bg-purple-50 text-purple-800 border-purple-200',
    dotClass: 'bg-purple-600',
    barColor: '#7C3AED',
  },
  SHIPPED: {
    label: 'SHIPPED',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
    dotClass: 'bg-teal-600',
    barColor: '#0D9488',
  },
  COMPLETED: {
    label: 'COMPLETED',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    dotClass: 'bg-emerald-600',
    barColor: '#059669',
  },
  CANCELLED: {
    label: 'CANCELLED',
    badgeClass: 'bg-stone-100 text-stone-700 border-stone-300',
    dotClass: 'bg-stone-500',
    barColor: '#78716C',
  },
  RETURNED: {
    label: 'RETURNED',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
    dotClass: 'bg-rose-600',
    barColor: '#E11D48',
  },
};

export function getDeliveryOptionsFromSettings(settings: StoreSettings): {
  area: Exclude<DeliveryArea, ''>;
  charge: number;
  label: string;
}[] {
  return [
    {
      area: 'Inside Valley',
      charge: settings.insideValleyRate,
      label: `${settings.currency} ${settings.insideValleyRate} — Inside Valley`,
    },
    {
      area: 'Outside Valley',
      charge: settings.outsideValleyRate,
      label: `${settings.currency} ${settings.outsideValleyRate} — Outside Valley`,
    },
    {
      area: 'Other',
      charge: settings.otherRate,
      label: `${settings.currency} ${settings.otherRate} — Other`,
    },
  ];
}

export const STUDIO_PARTS = [
  'Cholo Bhoto Set',
  'Bhoto',
  'Suruwal',
  'Cholo',
  'Daura Suruwal',
  'Gunyu Cholo',
  'Kurta Set',
  'Other',
];

export const PIECE_CATEGORIES = [...STUDIO_PARTS];

export const PATCHWORK_PRESETS = [
  'Floral Patchwork',
  'Dhaka Border',
  'Mirror Work',
  'Lace Trim',
  'Plain',
];

export const STUDIO_COLORS = [
  'Dark Green',
  'Light Green',
  'Dark Blue',
  'Blue',
  'Maroon',
  'Pink',
  'Cream',
  'Grey',
];

export const STUDIO_COLOR_SWATCHES: Record<string, string> = {
  'dark green': '#1B4332',
  'light green': '#84A98C',
  'dark blue': '#1D3557',
  blue: '#3B82F6',
  maroon: '#6D1D2C',
  pink: '#EC8FB0',
  cream: '#F4EBD9',
  grey: '#8B8E93',
  gray: '#8B8E93',
};

export function getColorSwatchHex(colorName: string | undefined | null): string | null {
  const key = String(colorName ?? '')
    .trim()
    .toLowerCase();
  return STUDIO_COLOR_SWATCHES[key] ?? null;
}

export const QUICK_SIZE_AGE_OPTIONS = [
  'Newborn',
  '0-3M',
  '3-6M',
  '6-12M',
  '1 Year',
  '1.5 Year',
  '2 Year',
  '3 Year',
  '4 Year',
  '5 Year',
  '6 Year',
  '7 Year',
  '8 Year',
  '9 Year',
  '10 Year',
  'XS',
  'S',
  'M',
  'L',
  'XL',
  'Free Size',
];

export const QUICK_SIZES = [...QUICK_SIZE_AGE_OPTIONS];

export const QUICK_AGE_GROUPS = [...QUICK_SIZE_AGE_OPTIONS];

export function getEffectiveSizeAge(size?: string, ageGroup?: string): string {
  const s = String(size ?? '').trim();
  if (s) return s;
  return String(ageGroup ?? '').trim();
}

export function formatCombinedSizeAge(size?: string, ageGroup?: string): string {
  const s = String(size ?? '').trim();
  const a = String(ageGroup ?? '').trim();
  if (s && a && s.toLowerCase() !== a.toLowerCase() && !s.toLowerCase().includes(a.toLowerCase())) {
    return `${s} (${a})`;
  }
  return s || a;
}

export function getEffectivePartLabel(part?: string, category?: string): string {
  const p = String(part ?? '').trim();
  if (p) return p;
  return String(category ?? '').trim();
}

/**
 * Merges preset studio choices (preserving order) with any extra learned custom
 * labels without case-insensitive duplicates.
 */
export function mergePresetAndLearnedOptions(
  presets: readonly string[],
  learned: readonly string[],
  sortExtras = true
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  for (const p of presets) {
    const trimmed = p.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }

  const extras: string[] = [];
  for (const l of learned) {
    const trimmed = l.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    extras.push(trimmed);
  }

  if (sortExtras) {
    extras.sort((a, b) => a.localeCompare(b));
  }

  return [...result, ...extras];
}

export function looksLikeAgeLabel(value: string | undefined | null): boolean {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return false;
  if (/^(newborn|new\s*born|nb|infant|toddler|kids\s*free)$/i.test(trimmed)) return true;
  if (
    /\b\d+(?:\.\d+)?(?:\s*[-–/]\s*\d+(?:\.\d+)?)?\s*(m|mo|mos|month|months|y|yr|yrs|year|years)\b/i.test(
      trimmed
    )
  ) {
    return true;
  }
  if (
    /^(0-3|3-6|6-9|6-12|9-12|12-18|18-24|1-2|2-3|3-4|4-5|5-6|6-7|7-8|8-9|9-10)$/.test(trimmed)
  ) {
    return true;
  }
  return false;
}

export function getEffectiveAgeGroup(ageGroup?: string, size?: string): string {
  const explicit = String(ageGroup ?? '').trim();
  if (explicit) return explicit;
  const sizeVal = String(size ?? '').trim();
  if (looksLikeAgeLabel(sizeVal)) return sizeVal;
  return '';
}

function getAgeSortWeight(label: string): number {
  const norm = label.trim().toLowerCase();
  if (norm === 'newborn' || norm === 'new born' || norm === 'nb') return 0;
  if (norm === 'infant') return 1;
  if (norm === 'toddler') return 15;
  const monthMatch = norm.match(
    /^(\d+(?:\.\d+)?)(?:\s*[-–/]\s*\d+(?:\.\d+)?)?\s*(m|mo|mos|month|months)?$/
  );
  if (monthMatch && (monthMatch[2] || /^(0-3|3-6|6-9|6-12|9-12|12-18|18-24)$/.test(norm))) {
    return 2 + Number(monthMatch[1]) * 0.5;
  }
  const yearMatch = norm.match(
    /^(\d+(?:\.\d+)?)(?:\s*[-–/]\s*\d+(?:\.\d+)?)?\s*(y|yr|yrs|year|years)$/
  );
  if (yearMatch) {
    return 20 + Number(yearMatch[1]) * 10;
  }
  if (/^(1-2|2-3|3-4|4-5|5-6|6-7|7-8|8-9|9-10)$/.test(norm)) {
    return 20 + Number(norm.split('-')[0]) * 10;
  }
  if (norm === 'kids free') return 900;
  return 1000;
}

export function sortAgeLabels(values: string[]): string[] {
  return [...values].sort((a, b) => {
    const wa = getAgeSortWeight(a);
    const wb = getAgeSortWeight(b);
    if (wa !== wb) return wa - wb;
    return a.localeCompare(b);
  });
}

const SIZE_ORDER = new Map<string, number>([
  ['xxs', 1],
  ['xs', 2],
  ['s', 3],
  ['small', 3],
  ['m', 4],
  ['medium', 4],
  ['l', 5],
  ['large', 5],
  ['xl', 6],
  ['xxl', 7],
  ['2xl', 7],
  ['xxxl', 8],
  ['3xl', 8],
  ['free size', 50],
  ['free', 50],
]);

function getSizeSortWeight(label: string): number {
  const norm = label.trim().toLowerCase();
  const ageWeight = getAgeSortWeight(norm);
  if (ageWeight < 1000) return ageWeight;

  // Bare decimal/integer values (e.g. "1.5", "2.5") sort right alongside year sizes if <= 15
  if (/^\d+(?:\.\d+)?$/.test(norm)) {
    const n = Number(norm);
    if (Number.isFinite(n)) {
      return n <= 15 ? 20 + n * 10 + 0.01 : 400 + n;
    }
  }

  const letterOrder = SIZE_ORDER.get(norm);
  if (letterOrder !== undefined) return 700 + letterOrder;

  return 1000;
}

export function sortSizeLabels(values: string[]): string[] {
  return [...values].sort((a, b) => {
    const wa = getSizeSortWeight(a);
    const wb = getSizeSortWeight(b);
    if (wa !== wb) return wa - wb;
    return a.localeCompare(b);
  });
}

export const DEFAULT_STORE_SETTINGS: StoreSettings = {
  brandName: 'Shishu.clo',
  currency: 'Rs.',
  insideValleyRate: 120,
  outsideValleyRate: 150,
  otherRate: 200,
  partnerEmails: [],
  updatedAt: null,
  updatedByUid: '',
};
