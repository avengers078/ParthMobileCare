jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    init: jest.fn().mockResolvedValue(true),
    getAuth: jest.fn(() => ({ currentUser: { uid: 'staff_branch_a' } })),
    getFirestore: jest.fn(() => ({})),
    getStorage: jest.fn(() => ({})),
  },
}));

import {
  validateFullName,
  normalizeIndianMobile,
  isDuplicateStaffMobile,
  validateCurrentAddress,
  validateDateOfBirth,
  validateBranchAssignment,
  resolveBranchDetails,
  formatDobDisplay,
  formatDobInputMask,
  parseDobDisplayToIso,
  validateBranchGeofence,
  resolveAssignedBranchGeofence,
  MAX_CONFIGURED_BRANCHES,
} from '../src/utils/staffValidation';
import { AttendanceService } from '../src/services/attendanceService';
import { DeviceBindingService } from '../src/services/deviceBindingService';
import { FaceRecognitionService } from '../src/services/faceRecognitionService';
import { StorageService } from '../src/services/storageService';
import { Branch, ShopConfig, User } from '../src/types';

const SAMPLE_BRANCHES: Branch[] = [
  {
    id: 'branch_1',
    branchName: 'Branch One',
    completeAddress: 'Shop 1, Main Road',
    city: 'Ahmedabad',
    state: 'Gujarat',
    pinCode: '382350',
    isActive: true,
  },
  {
    id: 'branch_2',
    branchName: 'Branch Two',
    completeAddress: 'Shop 2, Market Square',
    city: 'Ahmedabad',
    state: 'Gujarat',
    pinCode: '382345',
    isActive: true,
  },
  {
    id: 'branch_3',
    branchName: 'Branch Three (Inactive)',
    completeAddress: 'Shop 3, Old Highway',
    city: 'Surat',
    state: 'Gujarat',
    pinCode: '395006',
    isActive: false,
  },
];

describe('Staff Registration & Branch Validation (Mobile)', () => {
  it('enforces max 3 configured branches constant', () => {
    expect(MAX_CONFIGURED_BRANCHES).toBe(3);
  });

  it('validates and trims full name', () => {
    expect(validateFullName('   Ramesh   Patel  ')).toEqual({ valid: true, value: 'Ramesh Patel' });
    expect(validateFullName('   ').valid).toBe(false);
    expect(validateFullName('A').valid).toBe(false);
  });

  it('validates, normalizes, and detects duplicate Indian mobile numbers', () => {
    expect(normalizeIndianMobile('+91 98765-43210')).toEqual({ valid: true, value: '9876543210' });
    expect(normalizeIndianMobile('09876543210')).toEqual({ valid: true, value: '9876543210' });
    expect(normalizeIndianMobile('1234567890').valid).toBe(false);
    expect(normalizeIndianMobile('98765').valid).toBe(false);

    const existing = [{ id: 'u1', phone: '+91 9876543210' }];
    expect(isDuplicateStaffMobile('9876543210', existing)).toBe(true);
    expect(isDuplicateStaffMobile('9876543210', existing, 'u1')).toBe(false);
    expect(isDuplicateStaffMobile('9876543211', existing)).toBe(false);
  });

  it('validates current residential address separately', () => {
    expect(validateCurrentAddress('  12 Green Park, Nikol  ')).toEqual({
      valid: true,
      value: '12 Green Park, Nikol',
    });
    expect(validateCurrentAddress('Abc').valid).toBe(false);
  });

  it('validates Date of Birth and rejects future, invalid calendar, or underage dates', () => {
    expect(validateDateOfBirth('1998-05-14', '2026-12-04')).toEqual({
      valid: true,
      value: '1998-05-14',
    });
    expect(validateDateOfBirth('2027-01-01', '2026-12-04').valid).toBe(false);
    expect(validateDateOfBirth('2000-02-30', '2026-12-04').valid).toBe(false);
    expect(validateDateOfBirth('2015-01-01', '2026-12-04').valid).toBe(false);
  });

  it('validates active branch assignment and rejects inactive or missing branches', () => {
    expect(validateBranchAssignment('branch_1', SAMPLE_BRANCHES)).toEqual({
      valid: true,
      value: 'branch_1',
    });
    expect(validateBranchAssignment('', SAMPLE_BRANCHES).valid).toBe(false);
    expect(validateBranchAssignment('unknown', SAMPLE_BRANCHES).valid).toBe(false);
    expect(validateBranchAssignment('branch_3', SAMPLE_BRANCHES).valid).toBe(false);
    expect(
      validateBranchAssignment('branch_3', SAMPLE_BRANCHES, { allowExistingInactiveId: 'branch_3' }).valid
    ).toBe(true);
  });

  it('resolves official branch details and handles legacy unassigned or inactive branches safely', () => {
    const active = resolveBranchDetails('branch_1', SAMPLE_BRANCHES);
    expect(active.status).toBe('assigned');
    expect(active.branchName).toBe('Branch One');
    expect(active.formattedAddress).toBe('Shop 1, Main Road, Ahmedabad, Gujarat, 382350');

    const inactive = resolveBranchDetails('branch_3', SAMPLE_BRANCHES);
    expect(inactive.status).toBe('inactive');
    expect(inactive.branchName).toBe('Branch Three (Inactive)');

    const legacy = resolveBranchDetails(undefined, SAMPLE_BRANCHES);
    expect(legacy.status).toBe('unassigned');
    expect(legacy.branchName).toBe('Not Assigned');
  });

  it('converts and validates Date of Birth in DD/MM/YYYY display and YYYY-MM-DD storage without timezone shift', () => {
    expect(formatDobDisplay('1998-05-14')).toBe('14/05/1998');
    expect(formatDobInputMask('14051998')).toBe('14/05/1998');
    expect(parseDobDisplayToIso('14/05/1998', '2026-12-05')).toEqual({ valid: true, value: '1998-05-14' });
    expect(parseDobDisplayToIso('29/02/2004', '2026-12-05')).toEqual({ valid: true, value: '2004-02-29' });
    expect(parseDobDisplayToIso('30/02/2000', '2026-12-05').valid).toBe(false);
    expect(parseDobDisplayToIso('01/01/2028', '2026-12-05').valid).toBe(false);
    expect(parseDobDisplayToIso('01/01/2018', '2026-12-05').valid).toBe(false);
  });

  it('validates branch geofence coordinates and resolves assigned branch geofence strictly', () => {
    const geoBranches: Branch[] = [
      { ...SAMPLE_BRANCHES[0], latitude: 23.032588, longitude: 72.661115, allowedRadiusMeters: 50 },
      { ...SAMPLE_BRANCHES[1], latitude: 23.050000, longitude: 72.680000, allowedRadiusMeters: 50 },
      { ...SAMPLE_BRANCHES[2], latitude: 21.170200, longitude: 72.831100, allowedRadiusMeters: 50 },
      { id: 'branch_no_geo', branchName: 'No Geo', completeAddress: 'Addr', city: 'City', state: 'State', pinCode: '380001', isActive: true },
    ];

    expect(validateBranchGeofence(23.032588, 72.661115, 50).valid).toBe(true);
    expect(validateBranchGeofence(0, 0, 50).valid).toBe(false);
    expect(validateBranchGeofence(23.03, 72.66, 2).valid).toBe(false);

    const ok = resolveAssignedBranchGeofence('branch_1', geoBranches);
    expect(ok.valid).toBe(true);

    const missing = resolveAssignedBranchGeofence(undefined, geoBranches);
    expect(missing.valid).toBe(false);
    if (!missing.valid) expect(missing.code).toBe('missing_branch');

    const inactive = resolveAssignedBranchGeofence('branch_3', geoBranches);
    expect(inactive.valid).toBe(false);
    if (!inactive.valid) expect(inactive.code).toBe('branch_inactive');

    const noGeo = resolveAssignedBranchGeofence('branch_no_geo', geoBranches);
    expect(noGeo.valid).toBe(false);
    if (!noGeo.valid) expect(noGeo.code).toBe('missing_coordinates');
  });

  it('enforces branch-specific geofencing on Punch In and Punch Out (Branch 1 staff cannot punch at Branch 2)', async () => {
    const branch1Coords = { latitude: 23.032588, longitude: 72.661115, accuracy: 5 };
    const branch2Coords = { latitude: 23.060000, longitude: 72.690000, accuracy: 5 };
    const branches: Branch[] = [
      { ...SAMPLE_BRANCHES[0], latitude: branch1Coords.latitude, longitude: branch1Coords.longitude, allowedRadiusMeters: 50 },
      { ...SAMPLE_BRANCHES[1], latitude: branch2Coords.latitude, longitude: branch2Coords.longitude, allowedRadiusMeters: 50 },
      { ...SAMPLE_BRANCHES[2], latitude: 21.1702, longitude: 72.8311, allowedRadiusMeters: 50 },
    ];
    const shopConfig: ShopConfig = {
      shopName: 'Parth Mobile Care',
      tagline: 'Store',
      shopAddress: 'Ahmedabad',
      phone: '9876543210',
      alternatePhone: '',
      email: 'info@parth.com',
      gstNumber: '24ABCDE1234F1Z5',
      latitude: branch2Coords.latitude,
      longitude: branch2Coords.longitude,
      allowedRadiusMeters: 50,
      openingTime: '00:00',
      closingTime: '23:59',
    };
    const staffA: User = {
      id: 'staff_branch_a',
      name: 'Staff A',
      email: 'a@parth.com',
      phone: '9876543210',
      role: 'staff',
      designation: 'Sales',
      joinedDate: '2026-01-01',
      branchId: 'branch_1',
      basicSalary: 20000,
      monthlyTarget: 200000,
      isActive: true,
      hasFaceRegistered: true,
      faceEnrollmentStatus: 'approved',
      deviceBindingStatus: 'approved',
      deviceId: 'dev_a',
    };

    jest.spyOn(DeviceBindingService, 'checkDeviceStatus').mockResolvedValue({
      canPunch: true,
      status: 'approved',
      message: 'Verified',
      currentDeviceId: 'dev_a',
    } as any);
    jest.spyOn(FaceRecognitionService, 'getBiometricEnrollmentStatus').mockResolvedValue({
      state: 'ENROLLED_AND_APPROVED',
      canVerify: true,
      message: 'Ready',
    } as any);
    jest.spyOn(FaceRecognitionService, 'validateVerificationToken').mockResolvedValue({
      valid: true,
    } as any);
    jest.spyOn(StorageService, 'saveAttendanceRecord').mockResolvedValue(undefined as any);
    jest.spyOn(StorageService, 'addAttendanceAuditLog').mockResolvedValue(undefined as any);
    jest.spyOn(StorageService, 'getAttendanceRecords').mockResolvedValue([]);

    const tokenIn = {
      tokenId: 'tok_a_in',
      userId: staffA.id,
      action: 'punch_in' as const,
      timestamp: Date.now(),
      similarityScore: 0.96,
      livenessScore: 0.96,
      challengesCompleted: ['CENTER_FACE'],
      signature: 'sig',
      facePhotoStoragePath: `attendance_face_photos/${staffA.id}/punch_in_test.jpg`,
    };

    // Near Branch 2 (which even matches global shopConfig!) must REJECT Branch 1 staff
    const atBranch2 = await AttendanceService.punchIn(staffA, shopConfig, branch2Coords, tokenIn, branches);
    expect(atBranch2.success).toBe(false);
    expect(atBranch2.message).toContain('outside your assigned branch');

    // Near Branch 1 must SUCCEED and store branchId/branchName
    const atBranch1 = await AttendanceService.punchIn(staffA, shopConfig, branch1Coords, tokenIn, branches);
    expect(atBranch1.success).toBe(true);
    expect(atBranch1.record?.branchId).toBe('branch_1');
    expect(atBranch1.record?.branchName).toBe('Branch One');

    // Punch Out near Branch 2 must REJECT Branch 1 staff
    jest.spyOn(StorageService, 'getAttendanceRecords').mockResolvedValue([atBranch1.record!]);
    const tokenOut = { ...tokenIn, tokenId: 'tok_a_out', action: 'punch_out' as const };
    const outAtBranch2 = await AttendanceService.punchOut(staffA, shopConfig, branch2Coords, tokenOut, branches);
    expect(outAtBranch2.success).toBe(false);
    expect(outAtBranch2.message).toContain('outside your assigned branch');

    // Punch Out near Branch 1 must SUCCEED
    const outAtBranch1 = await AttendanceService.punchOut(staffA, shopConfig, branch1Coords, tokenOut, branches);
    expect(outAtBranch1.success).toBe(true);
    expect(outAtBranch1.record?.branchId).toBe('branch_1');

    // Staff without branchId must be REJECTED
    const legacyStaff = { ...staffA, branchId: undefined };
    const noBranch = await AttendanceService.punchIn(legacyStaff, shopConfig, branch1Coords, tokenIn, branches);
    expect(noBranch.success).toBe(false);
    expect(noBranch.message).toContain('No store branch is assigned');

    // Legacy open attendance record (punched in without branchId/branchName) must close cleanly on Punch Out without adding branchId/branchName keys
    const legacyOpenRecord = {
      ...atBranch1.record!,
      punchOutTime: undefined,
      punchOutCoords: undefined,
    };
    delete (legacyOpenRecord as any).branchId;
    delete (legacyOpenRecord as any).branchName;
    jest.spyOn(StorageService, 'getAttendanceRecords').mockResolvedValue([legacyOpenRecord]);
    const legacyOut = await AttendanceService.punchOut(staffA, shopConfig, branch1Coords, tokenOut, branches);
    expect(legacyOut.success).toBe(true);
    expect(legacyOut.record?.branchId).toBeUndefined();
    expect(legacyOut.record?.branchName).toBeUndefined();

    jest.restoreAllMocks();
  });
});
