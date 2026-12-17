import { toDisplayDate, toStorageDate } from './format';

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const DMY_DASH_RE = /^\d{2}-\d{2}-\d{4}$/;
const DMY_SLASH_RE = /^\d{2}\/\d{2}\/\d{4}$/;

export function isValidIsoCalendarDate(iso: string): boolean {
  if (!ISO_RE.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Normalizes YYYY-MM-DD, DD-MM-YYYY, or DD/MM/YYYY into YYYY-MM-DD without timezone shifts.
 */
export function normalizeToIsoDate(raw?: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (ISO_RE.test(trimmed)) {
    return isValidIsoCalendarDate(trimmed) ? trimmed : '';
  }
  if (DMY_DASH_RE.test(trimmed)) {
    const iso = toStorageDate(trimmed);
    return isValidIsoCalendarDate(iso) ? iso : '';
  }
  if (DMY_SLASH_RE.test(trimmed)) {
    const iso = toStorageDate(trimmed.replace(/\//g, '-'));
    return isValidIsoCalendarDate(iso) ? iso : '';
  }
  return '';
}

/**
 * Formats YYYY-MM-DD or DD-MM-YYYY into DD-MM-YYYY display string.
 */
export function formatCalendarDisplayDate(raw?: string): string {
  const iso = normalizeToIsoDate(raw);
  if (!iso) return '';
  return toDisplayDate(iso);
}

export interface CalendarCell {
  isoDate: string;
  day: number;
}

/**
 * Generates a Sunday-first calendar grid for (year, monthIndex0) using UTC arithmetic.
 */
export function getCalendarMonthGrid(year: number, monthIndex0: number): Array<CalendarCell | null> {
  const firstDayWeekday = new Date(Date.UTC(year, monthIndex0, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
  const cells: Array<CalendarCell | null> = [];

  for (let i = 0; i < firstDayWeekday; i++) {
    cells.push(null);
  }
  const mm = String(monthIndex0 + 1).padStart(2, '0');
  for (let day = 1; day <= daysInMonth; day++) {
    const dd = String(day).padStart(2, '0');
    cells.push({
      isoDate: `${year}-${mm}-${dd}`,
      day,
    });
  }
  return cells;
}

export function isDateWithinRange(
  isoDate: string,
  minimumDate?: string,
  maximumDate?: string
): boolean {
  const target = normalizeToIsoDate(isoDate);
  if (!target) return false;
  const minIso = normalizeToIsoDate(minimumDate);
  const maxIso = normalizeToIsoDate(maximumDate);
  if (minIso && target < minIso) return false;
  if (maxIso && target > maxIso) return false;
  return true;
}

export function clampDateRange(
  fromRaw: string,
  toRaw: string
): { fromDate: string; toDate: string } {
  const fromDate = normalizeToIsoDate(fromRaw);
  const toDate = normalizeToIsoDate(toRaw);
  if (fromDate && (!toDate || toDate < fromDate)) {
    return { fromDate, toDate: fromDate };
  }
  return { fromDate, toDate };
}
