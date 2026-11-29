/**
 * Format number into Indian Rupee format (e.g. ₹24,999)
 */
export function formatCurrency(amount: number): string {
  if (amount === undefined || amount === null || isNaN(amount)) {
    return '₹0';
  }
  const formatted = new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 0,
  }).format(amount);
  return `₹${formatted}`;
}

/**
 * Format Date into readable string: DD MMM YYYY
 */
export function formatDate(dateStr?: string | Date): string {
  if (!dateStr) return '';
  const d = typeof dateStr === 'string' ? new Date(dateStr) : dateStr;
  if (isNaN(d.getTime())) return dateStr as string;
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * Format Time into 12-hour AM/PM format: e.g. 10:15 AM
 */
export function formatTime(timeStr?: string): string {
  if (!timeStr) return '';
  // If already in 12h format
  if (timeStr.includes('AM') || timeStr.includes('PM')) {
    return timeStr;
  }
  const parts = timeStr.split(':');
  let h = parseInt(parts[0], 10);
  const m = parts[1] || '00';
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12;
  h = h ? h : 12; // 0 is 12
  const hStr = h < 10 ? `0${h}` : `${h}`;
  return `${hStr}:${m} ${ampm}`;
}

const IST_TIMEZONE = 'Asia/Kolkata';
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function toValidDate(input?: Date | string): Date {
  if (!input) return new Date();
  const parsed = input instanceof Date ? input : new Date(input);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function getISTParts(input?: Date | string): {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
} {
  const date = toValidDate(input);
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: IST_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(date);
    const getPart = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find(p => p.type === type)?.value || '';
    const year = getPart('year');
    const month = getPart('month');
    const day = getPart('day');
    const hour = getPart('hour') === '24' ? '00' : getPart('hour');
    const minute = getPart('minute');
    const second = getPart('second');
    if (year && month && day && hour && minute && second) {
      return { year, month, day, hour, minute, second };
    }
  } catch {
    // Fallback to fixed UTC+05:30 offset if Intl timezone data is unavailable
  }
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return {
    year: String(ist.getUTCFullYear()),
    month: String(ist.getUTCMonth() + 1).padStart(2, '0'),
    day: String(ist.getUTCDate()).padStart(2, '0'),
    hour: String(ist.getUTCHours()).padStart(2, '0'),
    minute: String(ist.getUTCMinutes()).padStart(2, '0'),
    second: String(ist.getUTCSeconds()).padStart(2, '0'),
  };
}

/**
 * Format a Date or ISO timestamp as YYYY-MM-DD in Asia/Kolkata (IST)
 */
export function formatDateIST(date?: Date | string): string {
  const { year, month, day } = getISTParts(date);
  return `${year}-${month}-${day}`;
}

/**
 * Format a Date or ISO timestamp as YYYY-MM in Asia/Kolkata (IST)
 */
export function formatMonthIST(date?: Date | string): string {
  const { year, month } = getISTParts(date);
  return `${year}-${month}`;
}

/**
 * Get current date string in YYYY-MM-DD (Asia/Kolkata IST)
 */
export function getTodayDateString(): string {
  return formatDateIST();
}

/**
 * Get current time string in HH:mm:ss (Asia/Kolkata IST)
 */
export function getCurrentTimeString(): string {
  const { hour, minute, second } = getISTParts();
  return `${hour}:${minute}:${second}`;
}

/**
 * Generate unique Invoice Number (e.g. PMC-202610-001) using IST year/month
 */
export function generateInvoiceNumber(prefix: string = 'PMC'): string {
  const { year, month } = getISTParts();
  const random = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${year}${month}-${random}`;
}

/**
 * Convert YYYY-MM-DD to DD-MM-YYYY
 */
export function toDisplayDate(isoDateStr?: string): string {
  if (!isoDateStr) return '';
  const parts = isoDateStr.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}-${parts[1]}-${parts[0]}`;
  }
  return isoDateStr;
}

/**
 * Convert DD-MM-YYYY to YYYY-MM-DD
 */
export function toStorageDate(displayDateStr?: string): string {
  if (!displayDateStr) return '';
  const parts = displayDateStr.split('-');
  if (parts.length === 3 && parts[2].length === 4) {
    return `${parts[2]}-${parts[1]}-${parts[0]}`;
  }
  return displayDateStr;
}

/**
 * Get current date string in DD-MM-YYYY
 */
export function getTodayDisplayDate(): string {
  const d = new Date();
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}-${month}-${year}`;
}

