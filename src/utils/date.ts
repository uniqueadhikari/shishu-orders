import type { DateRangePreset, OrderStatus } from '../types/order';

export function startOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function endOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
}

export function isTodayDate(date: Date): boolean {
  const now = new Date();
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

export function formatShortDate(date: Date): string {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatDateTime(date: Date): string {
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function getDateRangeBounds(
  preset: DateRangePreset,
  customStart?: string,
  customEnd?: string
): { start: Date | null; end: Date | null } {
  const now = new Date();
  switch (preset) {
    case 'all':
      return { start: null, end: null };
    case 'today':
      return { start: startOfDay(now), end: endOfDay(now) };
    case 'yesterday': {
      const y = new Date(now);
      y.setDate(now.getDate() - 1);
      return { start: startOfDay(y), end: endOfDay(y) };
    }
    case 'this_week': {
      const start = startOfDay(now);
      const day = start.getDay(); // 0=Sun
      const diff = day === 0 ? 6 : day - 1; // Monday start
      start.setDate(start.getDate() - diff);
      return { start, end: endOfDay(now) };
    }
    case 'this_month': {
      const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      return { start, end: endOfDay(now) };
    }
    case 'last_month': {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
      const end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
      return { start, end };
    }
    case 'custom': {
      const parsedStart = customStart ? startOfDay(new Date(`${customStart}T00:00:00`)) : null;
      const parsedEnd = customEnd ? endOfDay(new Date(`${customEnd}T00:00:00`)) : null;
      const validStart = parsedStart && !Number.isNaN(parsedStart.getTime()) ? parsedStart : null;
      const validEnd = parsedEnd && !Number.isNaN(parsedEnd.getTime()) ? parsedEnd : null;
      if (validStart && validEnd && validStart > validEnd) {
        return {
          start: startOfDay(validEnd),
          end: endOfDay(validStart),
        };
      }
      return {
        start: validStart,
        end: validEnd,
      };
    }
    default:
      return { start: null, end: null };
  }
}

export const DATE_PRESET_LABELS: Record<DateRangePreset, string> = {
  all: 'All time',
  today: 'Today',
  yesterday: 'Yesterday',
  this_week: 'This week',
  this_month: 'This month',
  last_month: 'Last month',
  custom: 'Custom range',
};

export function toLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateKeyLabel(key: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return key;
  const now = new Date();
  const todayKey = toLocalDateKey(now);
  if (key === todayKey) return 'Today';
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (key === toLocalDateKey(yest)) return 'Yesterday';
  const parsed = new Date(`${key}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return key;
  return formatShortDate(parsed);
}

export function isDateKeyInRange(
  key: string,
  start: Date | null,
  end: Date | null
): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  if (!start && !end) return true;
  const startKey = start ? toLocalDateKey(start) : null;
  const endKey = end ? toLocalDateKey(end) : null;
  if (startKey && key < startKey) return false;
  if (endKey && key > endKey) return false;
  return true;
}

export type DueDateUrgency = 'overdue' | 'today' | 'upcoming' | 'none';

export function isValidDateKey(value: string | undefined | null): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '').trim());
}

export function addDaysToTodayKey(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return toLocalDateKey(d);
}

export function isActiveStitchingStatus(status?: OrderStatus): boolean {
  return (
    status === 'NEW' ||
    status === 'CONFIRMED' ||
    status === 'PROCESSING' ||
    status === 'READY'
  );
}

export function getDueDateUrgency(
  dueDate: string | undefined | null,
  status?: OrderStatus
): DueDateUrgency {
  const key = String(dueDate ?? '').trim();
  if (!isValidDateKey(key)) return 'none';
  if (status && !isActiveStitchingStatus(status)) return 'none';
  const todayKey = toLocalDateKey(new Date());
  if (key < todayKey) return 'overdue';
  if (key === todayKey) return 'today';
  return 'upcoming';
}

export function formatDueDateLabel(dueDate: string | undefined | null): string {
  const key = String(dueDate ?? '').trim();
  if (!isValidDateKey(key)) return '';
  const now = new Date();
  const todayKey = toLocalDateKey(now);
  if (key === todayKey) return 'Today';
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (key === toLocalDateKey(tomorrow)) return 'Tomorrow';
  const parsed = new Date(`${key}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return key;
  if (parsed.getFullYear() === now.getFullYear()) {
    return parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  return formatShortDate(parsed);
}

