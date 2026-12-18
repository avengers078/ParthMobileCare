import { AdminActivityModule, AdminActivityNotification } from '../types';

export const ADMIN_ACTIVITY_MODULE_LABELS: Record<AdminActivityModule, string> = {
  staff: 'Staff Management',
  attendance: 'Attendance Tracker',
  leads: 'Leads & Inquiries',
  secondhand: 'Second-Hand Devices',
  payroll: 'Salary & Payroll',
  prices: 'Mobile Price Catalog',
};

export function formatBadgeCount(count: number): string | undefined {
  if (!Number.isFinite(count) || count <= 0) return undefined;
  if (count > 99) return '99+';
  return String(Math.floor(count));
}

export function normalizeActivityTimestamp(raw: any): string {
  if (!raw) return '';
  if (typeof raw === 'string') return raw;
  if (typeof raw?.toDate === 'function') {
    return raw.toDate().toISOString();
  }
  if (typeof raw?.seconds === 'number') {
    return new Date(raw.seconds * 1000).toISOString();
  }
  return '';
}

export function computeModuleUnreadCounts(
  items: AdminActivityNotification[]
): Record<AdminActivityModule, number> {
  const counts: Record<AdminActivityModule, number> = {
    staff: 0,
    attendance: 0,
    leads: 0,
    secondhand: 0,
    payroll: 0,
    prices: 0,
  };
  for (const item of items || []) {
    if (!item || item.read) continue;
    if (counts[item.module] !== undefined) {
      counts[item.module]++;
    }
  }
  return counts;
}
