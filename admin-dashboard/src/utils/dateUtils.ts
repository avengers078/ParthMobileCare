const IST_TIMEZONE = 'Asia/Kolkata';
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function toValidDate(input?: Date | string): Date {
  if (!input) return new Date();
  const parsed = input instanceof Date ? input : new Date(input);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function getISTDateParts(input?: Date | string): {
  year: string;
  month: string;
  day: string;
} {
  const date = toValidDate(input);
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
 * Returns YYYY-MM-DD in Asia/Kolkata (IST) for a given Date or ISO timestamp (defaults to now).
 */
export function getISTDateString(date?: Date | string): string {
  const { year, month, day } = getISTDateParts(date);
  return `${year}-${month}-${day}`;
}

/**
 * Returns YYYY-MM in Asia/Kolkata (IST) for a given Date or ISO timestamp (defaults to now).
 */
export function getISTMonthString(date?: Date | string): string {
  const { year, month } = getISTDateParts(date);
  return `${year}-${month}`;
}
