import { AttendanceRecord, LeaveRequest, LeaveType, UserRole } from '../types';

export const LEAVE_TYPE_LABELS: Record<LeaveType, string> = {
  casual: 'Casual Leave',
  sick: 'Sick Leave',
  emergency: 'Emergency Leave',
  other: 'Other',
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function enumerateLeaveDates(fromDate: string, toDate: string): string[] {
  if (!isValidIsoDate(fromDate) || !isValidIsoDate(toDate) || fromDate > toDate) {
    return [];
  }
  const [fy, fm, fd] = fromDate.split('-').map(Number);
  const [ty, tm, td] = toDate.split('-').map(Number);
  const start = Date.UTC(fy, fm - 1, fd);
  const end = Date.UTC(ty, tm - 1, td);
  const dates: string[] = [];
  const maxDays = 60;
  for (let t = start, i = 0; t <= end && i < maxDays; t += 86400000, i++) {
    dates.push(new Date(t).toISOString().slice(0, 10));
  }
  return dates;
}

export function validateLeaveRequestInput(
  input: {
    staffId: string;
    leaveType: LeaveType;
    fromDate: string;
    toDate: string;
    reason: string;
  },
  existingRequests: LeaveRequest[]
): string | null {
  if (!input.staffId) return 'Staff session is required.';
  if (!['casual', 'sick', 'emergency', 'other'].includes(input.leaveType)) {
    return 'Please select a valid leave type.';
  }
  if (!isValidIsoDate(input.fromDate) || !isValidIsoDate(input.toDate)) {
    return 'Please enter valid From and To dates.';
  }
  if (input.fromDate > input.toDate) {
    return 'To Date cannot be earlier than From Date.';
  }
  const days = enumerateLeaveDates(input.fromDate, input.toDate);
  if (days.length === 0 || days.length > 31) {
    return 'Leave duration must be between 1 and 31 days.';
  }
  const reason = (input.reason || '').trim();
  if (reason.length < 3) {
    return 'Please enter a short reason (at least 3 characters).';
  }
  if (reason.length > 300) {
    return 'Reason must be 300 characters or fewer.';
  }

  const hasOverlap = existingRequests.some(req => {
    if (req.staffId !== input.staffId) return false;
    if (req.status !== 'pending' && req.status !== 'approved') return false;
    return req.fromDate <= input.toDate && req.toDate >= input.fromDate;
  });

  if (hasOverlap) {
    return 'You already have a pending or approved leave request overlapping these dates.';
  }

  return null;
}

/**
 * Merges ONLY approved leave requests into attendance display records without
 * modifying or overwriting any existing punch-in / punch-out records.
 * Pending and rejected leave requests are never treated as leave.
 */
export function mergeApprovedLeavesIntoAttendance(
  records: AttendanceRecord[],
  leaveRequests: LeaveRequest[],
  options?: {
    userRole?: UserRole;
    startDate?: string;
    endDate?: string;
  }
): AttendanceRecord[] {
  const approved = (leaveRequests || []).filter(r => r.status === 'approved');
  if (approved.length === 0) return records;

  const existingKeys = new Set(records.map(r => `${r.userId}_${r.date}`));
  const virtualLeaveRecords: AttendanceRecord[] = [];

  for (const req of approved) {
    const dates = enumerateLeaveDates(req.fromDate, req.toDate);
    for (const date of dates) {
      if (options?.startDate && date < options.startDate) continue;
      if (options?.endDate && date > options.endDate) continue;
      const key = `${req.staffId}_${date}`;
      if (existingKeys.has(key)) continue;
      existingKeys.add(key);

      virtualLeaveRecords.push({
        id: `leave_${req.id}_${date}`,
        userId: req.staffId,
        userName: req.staffName,
        userRole: options?.userRole || 'staff',
        date,
        status: 'leave',
        totalHours: 0,
        isLate: false,
        isEarlyExit: false,
        branchId: req.branchId,
        branchName: req.branchName,
        notes: `Approved ${LEAVE_TYPE_LABELS[req.leaveType] || 'Leave'}: ${req.reason}`,
      });
    }
  }

  return [...records, ...virtualLeaveRecords].sort((a, b) =>
    b.date.localeCompare(a.date)
  );
}
