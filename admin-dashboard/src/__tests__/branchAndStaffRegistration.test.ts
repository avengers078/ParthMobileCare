import { describe, it, expect } from 'vitest';
import {
  validateFullName,
  normalizeIndianMobile,
  isDuplicateStaffMobile,
  validateCurrentAddress,
  validateDateOfBirth,
  validateBranchAssignment,
  resolveBranchDetails,
  validateBranchGeofence,
  formatDobDisplay,
  MAX_CONFIGURED_BRANCHES,
} from '../utils/staffValidation';
import { Branch } from '../types';

const BRANCHES: Branch[] = [
  {
    id: 'branch_a',
    branchName: 'Branch A',
    completeAddress: '101 Plaza',
    city: 'Ahmedabad',
    state: 'Gujarat',
    pinCode: '380001',
    isActive: true,
  },
  {
    id: 'branch_b',
    branchName: 'Branch B',
    completeAddress: '202 Complex',
    city: 'Ahmedabad',
    state: 'Gujarat',
    pinCode: '380002',
    isActive: false,
  },
];

describe('Admin Staff Registration & Branch Management Validation', () => {
  it('validates all 5 required registration fields consistently with mobile app', () => {
    expect(MAX_CONFIGURED_BRANCHES).toBe(3);
    expect(validateFullName('  Priya Shah ').value).toBe('Priya Shah');
    expect(normalizeIndianMobile('+91 98250 12345').value).toBe('9825012345');
    expect(validateCurrentAddress('45 Satellite Road, Ahmedabad').valid).toBe(true);
    expect(validateDateOfBirth('1996-11-20', '2026-12-04').valid).toBe(true);
    expect(validateDateOfBirth('2030-01-01', '2026-12-04').valid).toBe(false);
    expect(validateBranchAssignment('branch_a', BRANCHES).valid).toBe(true);
    expect(validateBranchAssignment('branch_b', BRANCHES).valid).toBe(false);
  });

  it('prevents duplicate staff mobile numbers while allowing self-update', () => {
    const staff = [{ id: 's1', phone: '9825012345' }];
    expect(isDuplicateStaffMobile('+91 9825012345', staff)).toBe(true);
    expect(isDuplicateStaffMobile('9825012345', staff, 's1')).toBe(false);
  });

  it('resolves assigned branch and safely handles legacy unassigned staff records', () => {
    expect(resolveBranchDetails('branch_a', BRANCHES).formattedAddress).toBe(
      '101 Plaza, Ahmedabad, Gujarat, 380001'
    );
    expect(resolveBranchDetails(undefined, BRANCHES).branchName).toBe('Not Assigned');
  });

  it('validates branch geofence coordinates and radius and formats DOB for DD/MM/YYYY display', () => {
    expect(validateBranchGeofence(23.032588, 72.661115, 50).valid).toBe(true);
    expect(validateBranchGeofence(95, 72.66, 50).valid).toBe(false);
    expect(validateBranchGeofence(23.03, 190, 50).valid).toBe(false);
    expect(validateBranchGeofence(0, 0, 50).valid).toBe(false);
    expect(validateBranchGeofence(23.03, 72.66, 2).valid).toBe(false);
    expect(formatDobDisplay('1998-05-14')).toBe('14/05/1998');
  });
});
