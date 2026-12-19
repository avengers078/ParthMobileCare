const IST_TIMEZONE = 'Asia/Kolkata';
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export type DateInput =
  | Date
  | string
  | { toDate?: () => Date; seconds?: number }
  | null
  | undefined;

function toValidDate(input?: DateInput): Date | null {
  if (!input) return new Date();
  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? null : input;
  }
  if (typeof input === 'object') {
    if (typeof input.toDate === 'function') {
      const d = input.toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
    }
    if (typeof input.seconds === 'number' && Number.isFinite(input.seconds)) {
      return new Date(input.seconds * 1000);
    }
    return null;
  }
  const parsed = new Date(input);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function getISTDateParts(input?: DateInput): {
  year: string;
  month: string;
  day: string;
} {
  const date = toValidDate(input) ?? new Date();
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: IST_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const parts = formatter.formatToParts(date);
    const year = parts.find((p) => p.type === 'year')?.value || '';
    const month = parts.find((p) => p.type === 'month')?.value || '';
    const day = parts.find((p) => p.type === 'day')?.value || '';
    if (year && month && day) {
      return { year, month, day };
    }
  } catch {
    // Fallback to fixed UTC+05:30 offset if Intl timezone data is unavailable
  }
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return {
    year: String(ist.getUTCFullYear()),
    month: String(ist.getUTCMonth() + 1).padStart(2, '0'),
    day: String(ist.getUTCDate()).padStart(2, '0'),
  };
}

/**
 * Returns YYYY-MM-DD in Asia/Kolkata (IST) for a given Date, Timestamp, or ISO string (defaults to now).
 * Preserves bare YYYY-MM-DD strings without UTC shifting.
 */
export function getISTDateString(date?: DateInput): string {
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
    return date.trim();
  }
  const { year, month, day } = getISTDateParts(date);
  return `${year}-${month}-${day}`;
}

/**
 * Safely converts a Firestore Timestamp, ISO string, Date, or YYYY-MM-DD string to an IST YYYY-MM-DD key.
 * Returns '' if missing or invalid (never falls back to today).
 */
export function toISTDateKey(value: DateInput): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return '';
    const { year, month, day } = getISTDateParts(parsed);
    return `${year}-${month}-${day}`;
  }
  const valid = toValidDate(value);
  if (!valid) return '';
  const { year, month, day } = getISTDateParts(valid);
  return `${year}-${month}-${day}`;
}

/**
 * Returns YYYY-MM in Asia/Kolkata (IST) for a given Date or ISO timestamp (defaults to now).
 */
export function getISTMonthString(date?: DateInput): string {
  const { year, month } = getISTDateParts(date);
  return `${year}-${month}`;
}

export function shiftISTDateString(dateStr: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return dateStr;
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + deltaDays));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Converts a YYYY-MM-DD string to DD/MM/YYYY without timezone conversion.
 */
export function formatISOToDDMMYYYY(isoDate?: string | null): string {
  if (!isoDate) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return '';
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/**
 * Parses a DD/MM/YYYY string and validates that it is an actual calendar date.
 * Returns canonical YYYY-MM-DD or null if invalid/incomplete.
 */
export function parseDDMMYYYYToISO(input: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(input.trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 2100) {
    return null;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Formats any Date, Firestore Timestamp, UTC ISO string, or YYYY-MM-DD string
 * to DD/MM/YYYY in Asia/Kolkata (IST). Preserves YYYY-MM-DD without UTC shifting.
 */
export function formatDateIST(value: DateInput, fallback = '—'): string {
  const key = toISTDateKey(value);
  if (!key) return fallback;
  return formatISOToDDMMYYYY(key) || fallback;
}

function getISTTimeParts(date: Date): { hour12: string; minute: string; period: 'AM' | 'PM' } {
  try {
    const formatter = new Intl.DateTimeFormat('en-IN', {
      timeZone: IST_TIMEZONE,
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    const parts = formatter.formatToParts(date);
    const hour = parts.find((p) => p.type === 'hour')?.value || '';
    const minute = parts.find((p) => p.type === 'minute')?.value || '';
    const dayPeriod = (parts.find((p) => p.type === 'dayPeriod')?.value || '').toUpperCase();
    if (hour && minute && (dayPeriod === 'AM' || dayPeriod === 'PM')) {
      return { hour12: hour.padStart(2, '0'), minute: minute.padStart(2, '0'), period: dayPeriod };
    }
  } catch {
    // Fallback below
  }
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const h24 = ist.getUTCHours();
  const min = String(ist.getUTCMinutes()).padStart(2, '0');
  const period: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { hour12: String(h12).padStart(2, '0'), minute: min, period };
}

/**
 * Formats a Date, Firestore Timestamp, or UTC ISO string to `DD/MM/YYYY • hh:mm AM/PM` in Asia/Kolkata.
 * If passed a bare YYYY-MM-DD date-only string, returns `DD/MM/YYYY` without inventing a time.
 */
export function formatDateTimeIST(value: DateInput, fallback = '—'): string {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return formatISOToDDMMYYYY(value.trim()) || fallback;
  }
  const valid = toValidDate(value);
  if (!valid) return fallback;
  const datePart = formatDateIST(valid, '');
  if (!datePart) return fallback;
  const { hour12, minute, period } = getISTTimeParts(valid);
  return `${datePart} • ${hour12}:${minute} ${period}`;
}

/**
 * Formats a Date, Firestore Timestamp, or UTC ISO string to `hh:mm AM/PM` in Asia/Kolkata.
 */
export function formatTimeIST(value: DateInput, fallback = '—'): string {
  if (value === null || value === undefined || value === '') return fallback;
  const valid = toValidDate(value);
  if (!valid) return fallback;
  const { hour12, minute, period } = getISTTimeParts(valid);
  return `${hour12}:${minute} ${period}`;
}

/**
 * Formats a YYYY-MM month key as `December 2026` (preserving month-only presentation).
 */
export function formatMonthYearIST(monthKey?: string | null, fallback = '—'): string {
  if (!monthKey) return fallback;
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
  if (!match) return monthKey;
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
  }).format(d);
}

export type DateFilterMode = 'all' | 'single' | 'range';

export type DatePresetId =
  | 'all'
  | 'today'
  | 'yesterday'
  | 'week'
  | 'month'
  | 'last_month'
  | 'last_7_days'
  | 'last_30_days';

export interface DateFilterState {
  mode: DateFilterMode;
  selectedDate: string;
  startDate: string;
  endDate: string;
}

export const DEFAULT_DATE_FILTER_STATE: DateFilterState = {
  mode: 'all',
  selectedDate: '',
  startDate: '',
  endDate: '',
};

export function getISTQuickPresetRange(
  preset: DatePresetId,
  referenceDate?: DateInput
): DateFilterState {
  const todayStr = getISTDateString(referenceDate);
  if (preset === 'all') {
    return { mode: 'all', selectedDate: todayStr, startDate: '', endDate: '' };
  }
  if (preset === 'today') {
    return { mode: 'single', selectedDate: todayStr, startDate: todayStr, endDate: todayStr };
  }
  if (preset === 'yesterday') {
    const yesterdayStr = shiftISTDateString(todayStr, -1);
    return { mode: 'single', selectedDate: yesterdayStr, startDate: yesterdayStr, endDate: yesterdayStr };
  }
  if (preset === 'week') {
    const [y, m, d] = todayStr.split('-').map(Number);
    const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
    const diffToMonday = utcDay === 0 ? -6 : 1 - utcDay;
    const mondayStr = shiftISTDateString(todayStr, diffToMonday);
    return { mode: 'range', selectedDate: todayStr, startDate: mondayStr, endDate: todayStr };
  }
  if (preset === 'month') {
    const firstDayStr = `${todayStr.slice(0, 7)}-01`;
    return { mode: 'range', selectedDate: todayStr, startDate: firstDayStr, endDate: todayStr };
  }
  if (preset === 'last_month') {
    const [y, m] = todayStr.split('-').map(Number);
    const firstPrev = new Date(Date.UTC(y, m - 2, 1));
    const lastPrev = new Date(Date.UTC(y, m - 1, 0));
    const fmt = (dt: Date) =>
      `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
    const startDate = fmt(firstPrev);
    const endDate = fmt(lastPrev);
    return { mode: 'range', selectedDate: endDate, startDate, endDate };
  }
  if (preset === 'last_7_days') {
    return {
      mode: 'range',
      selectedDate: todayStr,
      startDate: shiftISTDateString(todayStr, -6),
      endDate: todayStr,
    };
  }
  // last_30_days
  return {
    mode: 'range',
    selectedDate: todayStr,
    startDate: shiftISTDateString(todayStr, -29),
    endDate: todayStr,
  };
}

export function resolveActiveDatePreset(
  state: DateFilterState,
  presets: readonly DatePresetId[],
  referenceDate?: DateInput
): DatePresetId | 'custom' {
  if (state.mode === 'all') return 'all';

  for (const preset of presets) {
    if (preset === 'all') continue;
    const expected = getISTQuickPresetRange(preset, referenceDate);
    if (state.mode === 'single' && expected.mode === 'single' && state.selectedDate === expected.selectedDate) {
      return preset;
    }
    if (
      state.mode === 'range' &&
      expected.mode === 'range' &&
      state.startDate === expected.startDate &&
      state.endDate === expected.endDate
    ) {
      return preset;
    }
  }
  return 'custom';
}

export function validateDateRange(
  startDate: string,
  endDate: string
): { valid: boolean; error?: string } {
  if (startDate && endDate && endDate < startDate) {
    return { valid: false, error: 'End date cannot be earlier than start date.' };
  }
  return { valid: true };
}

export function matchesDateFilter(rawValue: DateInput, state: DateFilterState): boolean {
  if (state.mode === 'all') return true;
  const dateKey = toISTDateKey(rawValue);
  if (!dateKey) return false;

  if (state.mode === 'single') {
    return !state.selectedDate || dateKey === state.selectedDate;
  }

  const rangeCheck = validateDateRange(state.startDate, state.endDate);
  if (!rangeCheck.valid) return false;
  if (state.startDate && dateKey < state.startDate) return false;
  if (state.endDate && dateKey > state.endDate) return false;
  return true;
}

/**
 * Converts a DateFilterState into UTC ISO-8601 bounds aligned with IST (Asia/Kolkata) midnight,
 * using inclusive start (>=) and exclusive next-day end (<) boundaries.
 */
export function getISTTimestampRangeBounds(state: DateFilterState): {
  startIso?: string;
  endIsoExclusive?: string;
  valid: boolean;
} {
  if (state.mode === 'all') {
    return { valid: true };
  }
  if (state.mode === 'single') {
    if (!state.selectedDate || !/^\d{4}-\d{2}-\d{2}$/.test(state.selectedDate)) {
      return { valid: true };
    }
    const startIso = new Date(`${state.selectedDate}T00:00:00.000+05:30`).toISOString();
    const nextDay = shiftISTDateString(state.selectedDate, 1);
    const endIsoExclusive = new Date(`${nextDay}T00:00:00.000+05:30`).toISOString();
    return { startIso, endIsoExclusive, valid: true };
  }

  const check = validateDateRange(state.startDate, state.endDate);
  if (!check.valid) return { valid: false };

  const startIso =
    state.startDate && /^\d{4}-\d{2}-\d{2}$/.test(state.startDate)
      ? new Date(`${state.startDate}T00:00:00.000+05:30`).toISOString()
      : undefined;
  const endIsoExclusive =
    state.endDate && /^\d{4}-\d{2}-\d{2}$/.test(state.endDate)
      ? new Date(`${shiftISTDateString(state.endDate, 1)}T00:00:00.000+05:30`).toISOString()
      : undefined;
  return { startIso, endIsoExclusive, valid: true };
}
