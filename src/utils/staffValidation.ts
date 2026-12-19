import { Branch } from '../types';

export const MAX_CONFIGURED_BRANCHES = 3;

export interface ValidationOutcome<T = string> {
  valid: boolean;
  value: T;
  error?: string;
}

export function validateFullName(rawName: string): ValidationOutcome<string> {
  const trimmed = String(rawName || '').replace(/\s+/g, ' ').trim();
  if (trimmed.length < 2) {
    return { valid: false, value: trimmed, error: 'Full Name must be at least 2 characters.' };
  }
  if (trimmed.length > 100) {
    return { valid: false, value: trimmed, error: 'Full Name must not exceed 100 characters.' };
  }
  return { valid: true, value: trimmed };
}

export function normalizeIndianMobile(rawPhone: string): ValidationOutcome<string> {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  let normalized = digits;
  if (digits.length === 12 && digits.startsWith('91')) {
    normalized = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    normalized = digits.slice(1);
  }

  if (!/^[6-9]\d{9}$/.test(normalized)) {
    return {
      valid: false,
      value: normalized,
      error: 'Enter a valid 10-digit Indian mobile number starting with 6–9.',
    };
  }
  return { valid: true, value: normalized };
}

export function isDuplicateStaffMobile(
  rawPhone: string,
  users: ReadonlyArray<{ id?: string; phone?: string }>,
  excludeUserId?: string
): boolean {
  const target = normalizeIndianMobile(rawPhone);
  if (!target.valid) return false;
  return users.some(u => {
    if (excludeUserId && u.id === excludeUserId) return false;
    const existing = normalizeIndianMobile(u.phone || '');
    return existing.valid && existing.value === target.value;
  });
}

export function validateCurrentAddress(rawAddress: string): ValidationOutcome<string> {
  const trimmed = String(rawAddress || '').replace(/\s+/g, ' ').trim();
  if (trimmed.length < 5) {
    return {
      valid: false,
      value: trimmed,
      error: 'Current residential address must be at least 5 characters.',
    };
  }
  if (trimmed.length > 300) {
    return {
      valid: false,
      value: trimmed,
      error: 'Current residential address must not exceed 300 characters.',
    };
  }
  return { valid: true, value: trimmed };
}

export function validateDateOfBirth(
  rawDob: string,
  referenceToday?: string
): ValidationOutcome<string> {
  const trimmed = String(rawDob || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return { valid: false, value: trimmed, error: 'Date of Birth must be in YYYY-MM-DD format.' };
  }

  const [yStr, mStr, dStr] = trimmed.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const parsed = new Date(Date.UTC(year, month - 1, day));

  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return { valid: false, value: trimmed, error: 'Enter a valid calendar Date of Birth.' };
  }

  const now = new Date();
  const todayStr =
    referenceToday ||
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;

  if (trimmed > todayStr) {
    return { valid: false, value: trimmed, error: 'Date of Birth cannot be in the future.' };
  }

  if (year < 1925) {
    return { valid: false, value: trimmed, error: 'Enter a reasonable Date of Birth.' };
  }

  const [ty, tm, td] = todayStr.split('-').map(Number);
  let age = ty - year;
  if (tm < month || (tm === month && td < day)) {
    age -= 1;
  }
  if (age < 16) {
    return { valid: false, value: trimmed, error: 'Staff member must be at least 16 years old.' };
  }

  return { valid: true, value: trimmed };
}

export function validateBranchAssignment(
  branchId: string | undefined,
  branches: readonly Branch[],
  options?: { allowExistingInactiveId?: string }
): ValidationOutcome<string> {
  const trimmed = String(branchId || '').trim();
  if (!trimmed) {
    return { valid: false, value: '', error: 'Assigned Branch is required.' };
  }
  const branch = branches.find(b => b.id === trimmed);
  if (!branch) {
    return { valid: false, value: trimmed, error: 'Selected branch does not exist.' };
  }
  if (!branch.isActive && options?.allowExistingInactiveId !== trimmed) {
    return {
      valid: false,
      value: trimmed,
      error: 'Selected branch is inactive. Choose an active branch.',
    };
  }
  return { valid: true, value: trimmed };
}

export interface ResolvedBranchInfo {
  status: 'assigned' | 'inactive' | 'unassigned' | 'missing';
  branch: Branch | null;
  branchName: string;
  formattedAddress: string;
}

export function resolveBranchDetails(
  branchId: string | undefined,
  branches: readonly Branch[]
): ResolvedBranchInfo {
  const trimmed = String(branchId || '').trim();
  if (!trimmed) {
    return {
      status: 'unassigned',
      branch: null,
      branchName: 'Not Assigned',
      formattedAddress: '',
    };
  }
  const branch = branches.find(b => b.id === trimmed) || null;
  if (!branch) {
    return {
      status: 'missing',
      branch: null,
      branchName: 'Branch Unavailable',
      formattedAddress: '',
    };
  }
  const formattedAddress = [branch.completeAddress, branch.city, branch.state, branch.pinCode]
    .filter(Boolean)
    .join(', ');
  return {
    status: branch.isActive ? 'assigned' : 'inactive',
    branch,
    branchName: branch.branchName,
    formattedAddress,
  };
}

export function formatDobDisplay(isoDob: string | undefined): string {
  const trimmed = String(isoDob || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return trimmed;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function formatDobInputMask(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

export function parseDobDisplayToIso(
  displayDob: string | undefined,
  referenceTodayIso?: string
): ValidationOutcome<string> {
  const trimmed = String(displayDob || '').trim();
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (!match) {
    return { valid: false, value: '', error: 'Enter Date of Birth in DD/MM/YYYY format.' };
  }
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  return validateDateOfBirth(iso, referenceTodayIso);
}

export interface BranchGeofenceConfig {
  latitude: number;
  longitude: number;
  allowedRadiusMeters: number;
}

export function validateBranchGeofence(
  latitude: unknown,
  longitude: unknown,
  allowedRadiusMeters: unknown
): ValidationOutcome<BranchGeofenceConfig> {
  const lat = typeof latitude === 'number' ? latitude : Number(latitude);
  const lng = typeof longitude === 'number' ? longitude : Number(longitude);
  const radius = typeof allowedRadiusMeters === 'number' ? allowedRadiusMeters : Number(allowedRadiusMeters);

  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    return { valid: false, value: { latitude: 0, longitude: 0, allowedRadiusMeters: 50 }, error: 'Branch latitude must be between -90 and 90.' };
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    return { valid: false, value: { latitude: 0, longitude: 0, allowedRadiusMeters: 50 }, error: 'Branch longitude must be between -180 and 180.' };
  }
  if (lat === 0 && lng === 0) {
    return { valid: false, value: { latitude: 0, longitude: 0, allowedRadiusMeters: 50 }, error: 'Enter valid branch GPS coordinates.' };
  }
  if (!Number.isFinite(radius) || radius < 5 || radius > 5000) {
    return { valid: false, value: { latitude: lat, longitude: lng, allowedRadiusMeters: 50 }, error: 'Allowed geofence radius must be between 5 and 5000 meters.' };
  }
  return {
    valid: true,
    value: {
      latitude: lat,
      longitude: lng,
      allowedRadiusMeters: Math.round(radius),
    },
  };
}

export type BranchGeofenceResolution =
  | {
      valid: true;
      branch: Branch;
      coords: { latitude: number; longitude: number };
      allowedRadiusMeters: number;
    }
  | {
      valid: false;
      code: 'missing_branch' | 'branch_not_found' | 'branch_inactive' | 'missing_coordinates';
      branch: Branch | null;
      message: string;
    };

export function resolveAssignedBranchGeofence(
  branchId: string | undefined,
  branches: readonly Branch[]
): BranchGeofenceResolution {
  const trimmed = String(branchId || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      code: 'missing_branch',
      branch: null,
      message: 'No store branch is assigned to your account. Please contact your administrator.',
    };
  }
  const branch = branches.find(b => b.id === trimmed) || null;
  if (!branch) {
    return {
      valid: false,
      code: 'branch_not_found',
      branch: null,
      message: 'Your assigned store branch could not be found. Please contact your administrator.',
    };
  }
  if (!branch.isActive) {
    return {
      valid: false,
      code: 'branch_inactive',
      branch,
      message: `Assigned branch "${branch.branchName}" is currently inactive. Please contact your administrator.`,
    };
  }
  const geoCheck = validateBranchGeofence(
    branch.latitude,
    branch.longitude,
    branch.allowedRadiusMeters
  );
  if (!geoCheck.valid) {
    return {
      valid: false,
      code: 'missing_coordinates',
      branch,
      message: `Geofence coordinates are not configured for "${branch.branchName}". Please contact your administrator.`,
    };
  }
  return {
    valid: true,
    branch,
    coords: {
      latitude: geoCheck.value.latitude,
      longitude: geoCheck.value.longitude,
    },
    allowedRadiusMeters: geoCheck.value.allowedRadiusMeters,
  };
}
