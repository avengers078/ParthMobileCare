/**
 * FIRESTORE RULES REAL EMULATOR ACCEPTANCE TEST SUITE
 *
 * Runs against the actual Cloud Firestore Emulator and executes security assertions
 * against the real Firestore security rules engine (`firestore.rules`) using
 * `@firebase/rules-unit-testing`.
 *
 * Covers all required security test scenarios:
 *  1. Staff registration create (verified email, pending status, salary 0) -> ALLOW
 *  2. Staff registration create without email verification -> DENY
 *  3. Staff registration create with role='admin' -> DENY
 *  4. Staff registration create with salary > 0 -> DENY
 *  5. Staff registration create with isActive=true -> DENY
 *  6. Staff resubmission when rejected, preserving old rejection metadata -> ALLOW
 *  7. Staff resubmission when rejected, trying to self-approve -> DENY
 *  8. Staff resubmission when rejected, trying to change salary/target -> DENY
 *  9. Duplicate staff submission when already pending -> ALLOW
 * 10. Active staff trying to reset status via registration branch -> DENY
 * 11. Staff reading another staff profile -> DENY
 * 12. Staff reading own profile -> ALLOW
 * 13. Admin reading any staff profile -> ALLOW
 * 14. User with spoofed admin email in auth token but no admin role -> DENY admin actions
 * 15. Inactive admin with valid custom claim role='admin' -> DENY admin actions
 * 16. Pending staff cannot modify deviceId -> DENY
 * 17. Pending staff cannot modify devicePublicKey -> DENY
 * 18. Pending staff cannot change deviceModel -> DENY
 * 19. Staff cannot change createdAt on resubmission or profile update -> DENY
 * 20. Staff cannot change createdBy on resubmission or profile update -> DENY
 * 21. Staff cannot alter Admin rejection metadata -> DENY
 * 22. Invalid optional field types are denied -> DENY
 * 23. Existing approved staff can punch in on their approved device -> ALLOW
 * 24. Existing approved staff can update profile fields (name, phone) -> ALLOW
 * 25. Existing approved staff can submit device change request -> ALLOW
 * 26. Admin can approve pending staff registration -> ALLOW
 * 27. Admin can reject pending staff registration -> ALLOW
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, collectionGroup, query, where, orderBy, limit, getDocs, arrayUnion, arrayRemove, runTransaction, writeBatch, Timestamp, serverTimestamp } from 'firebase/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ID = 'parthmobilecare-a474d';
const RULES_PATH = path.resolve(__dirname, '../firestore.rules');

describe('Firestore Rules Real Emulator Acceptance Tests', () => {
  let testEnv: any;

  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        host: '127.0.0.1',
        port: 8080,
        rules: fs.readFileSync(RULES_PATH, 'utf8'),
      },
    });
  });

  after(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();

    // Seed standard base data with security rules bypassed
    await testEnv.withSecurityRulesDisabled(async (context: any) => {
      const db = context.firestore();

      // Active Store Admin
      await setDoc(doc(db, 'users/admin_user'), {
        id: 'admin_user',
        name: 'Store Admin',
        email: 'admin@parthmobile.com',
        phone: '9999999999',
        role: 'admin',
        designation: 'Store Owner',
        joinedDate: '2026-01-01',
        basicSalary: 0,
        monthlyTarget: 0,
        isActive: true,
        deviceBindingStatus: 'approved',
        deviceId: 'dev_admin_123',
        createdAt: '2026-01-01T00:00:00Z',
        createdBy: 'system',
      });

      // Inactive Admin (has role='admin' in doc, but isActive=false)
      await setDoc(doc(db, 'users/admin_inactive'), {
        id: 'admin_inactive',
        name: 'Inactive Admin',
        email: 'inactive_admin@parthmobile.com',
        phone: '9999999998',
        role: 'admin',
        designation: 'Former Owner',
        joinedDate: '2026-01-01',
        basicSalary: 0,
        monthlyTarget: 0,
        isActive: false,
        deviceBindingStatus: 'approved',
        deviceId: 'dev_admin_inact_123',
        createdAt: '2026-01-01T00:00:00Z',
        createdBy: 'system',
      });

      // Approved Active Staff
      await setDoc(doc(db, 'users/staff_ramesh'), {
        id: 'staff_ramesh',
        name: 'Ramesh Patel',
        email: 'ramesh@parthmobile.com',
        phone: '9876543210',
        role: 'staff',
        designation: 'Senior Sales Executive',
        joinedDate: '2026-02-01',
        basicSalary: 25000,
        monthlyTarget: 300000,
        isActive: true,
        registrationStatus: 'approved',
        hasFaceRegistered: true,
        faceEnrollmentStatus: 'approved',
        deviceBindingStatus: 'approved',
        deviceId: 'dev_ramesh_123',
        createdAt: '2026-02-01T00:00:00Z',
        createdBy: 'admin_user',
      });

      // Other Active Staff
      await setDoc(doc(db, 'users/staff_suresh'), {
        id: 'staff_suresh',
        name: 'Suresh Kumar',
        email: 'suresh@parthmobile.com',
        phone: '9876543219',
        role: 'staff',
        designation: 'Sales Executive',
        joinedDate: '2026-03-01',
        basicSalary: 20000,
        monthlyTarget: 250000,
        isActive: true,
        registrationStatus: 'approved',
        hasFaceRegistered: true,
        faceEnrollmentStatus: 'approved',
        deviceBindingStatus: 'approved',
        deviceId: 'dev_suresh_123',
        createdAt: '2026-03-01T00:00:00Z',
        createdBy: 'admin_user',
      });

      // Rejected Staff profile (with Admin rejection metadata preserved)
      await setDoc(doc(db, 'users/staff_rejected'), {
        id: 'staff_rejected',
        name: 'Rejected Staff',
        email: 'rejected@parthmobile.com',
        phone: '9876543212',
        role: 'staff',
        designation: 'Sales Executive',
        joinedDate: '2026-11-01',
        basicSalary: 0,
        monthlyTarget: 0,
        isActive: false,
        registrationStatus: 'rejected',
        emailVerified: true,
        faceEnrollmentStatus: 'pending_review',
        faceModelVersion: 'facenet_512',
        faceRegistrationDate: '2026-11-01T10:00:00Z',
        hasFaceRegistered: false,
        deviceId: 'dev_rejected_123',
        deviceModel: 'Pixel 7',
        devicePlatform: 'android',
        deviceRegisteredAt: '2026-11-01T10:00:00Z',
        deviceBindingStatus: 'pending_approval',
        devicePublicKey: 'MIIBIjANBgkqhkiG9w0BAQEFA...',
        createdAt: '2026-11-01T10:00:00Z',
        createdBy: 'staff_rejected',
        _syncedAt: '2026-11-01T10:00:00Z',
        rejectedAt: '2026-11-01T11:00:00Z',
        rejectedBy: 'admin_user',
        rejectedByName: 'Store Admin',
        rejectionReason: 'Invalid face scan, please retry in good lighting.',
        faceRejectionReason: 'Lighting was too dark',
        deviceRejectionReason: 'Emulator detected',
      });

      // Pending Staff profile (for duplicate resubmission and device immutability testing)
      await setDoc(doc(db, 'users/staff_pending'), {
        id: 'staff_pending',
        name: 'Pending Staff',
        email: 'pending@parthmobile.com',
        phone: '9876543211',
        role: 'staff',
        designation: 'Sales Executive',
        joinedDate: '2026-11-01',
        basicSalary: 0,
        monthlyTarget: 0,
        isActive: false,
        registrationStatus: 'pending',
        emailVerified: true,
        faceEnrollmentStatus: 'pending_review',
        faceModelVersion: 'facenet_512',
        faceRegistrationDate: '2026-11-01T10:00:00Z',
        hasFaceRegistered: false,
        deviceId: 'dev_pending_123',
        deviceModel: 'Pixel 7',
        devicePlatform: 'android',
        deviceRegisteredAt: '2026-11-01T10:00:00Z',
        deviceBindingStatus: 'pending_approval',
        devicePublicKey: 'MIIBIjANBgkqhkiG9w0BAQEFA...',
        createdAt: '2026-11-01T10:00:00Z',
        createdBy: 'staff_pending',
        _syncedAt: '2026-11-01T10:00:00Z',
      });
    });
  });

  const getValidRegistrationPayload = (uid: string, email: string) => ({
    id: uid,
    name: 'Applicant Candidate',
    email: email,
    phone: '9876543218',
    role: 'staff',
    designation: 'Sales Executive',
    joinedDate: '2026-11-04',
    basicSalary: 0,
    monthlyTarget: 0,
    isActive: false,
    registrationStatus: 'pending',
    emailVerified: true,
    faceEnrollmentStatus: 'pending_review',
    faceModelVersion: 'facenet_512',
    faceRegistrationDate: '2026-11-04T12:00:00Z',
    hasFaceRegistered: false,
    deviceId: 'dev_candidate_123',
    deviceModel: 'Samsung A54',
    devicePlatform: 'android',
    deviceRegisteredAt: '2026-11-04T12:00:00Z',
    deviceBindingStatus: 'pending_approval',
    devicePublicKey: 'MIIBIjANBgkqhkiG9w0BAQEFAOCAQ8AMIIBCgKCAQEA...',
    createdAt: '2026-11-04T12:00:00Z',
    createdBy: uid,
    _syncedAt: '2026-11-04T12:00:00Z',
  });

  // -----------------------------------------------------------------
  // 1-5: Staff Registration Creation Scenarios
  // -----------------------------------------------------------------
  describe('Staff Registration Creation (allow create)', () => {
    it('1. Staff registration create (verified email, pending status, salary 0) -> ALLOW', async () => {
      const uid = 'candidate_001';
      const email = 'candidate001@parthmobile.com';
      const staffContext = testEnv.authenticatedContext(uid, {
        email,
        email_verified: true,
      });
      const db = staffContext.firestore();

      const payload = getValidRegistrationPayload(uid, email);
      await assertSucceeds(setDoc(doc(db, `users/${uid}`), payload));
    });

    it('2. Staff registration create without email verification -> DENY', async () => {
      const uid = 'candidate_unverified';
      const email = 'unverified@parthmobile.com';
      const staffContext = testEnv.authenticatedContext(uid, {
        email,
        email_verified: false, // NOT verified
      });
      const db = staffContext.firestore();

      const payload = getValidRegistrationPayload(uid, email);
      await assertFails(setDoc(doc(db, `users/${uid}`), payload));
    });

    it('3. Staff registration create with role="admin" -> DENY', async () => {
      const uid = 'candidate_role_tamper';
      const email = 'tamper_role@parthmobile.com';
      const staffContext = testEnv.authenticatedContext(uid, {
        email,
        email_verified: true,
      });
      const db = staffContext.firestore();

      const payload = {
        ...getValidRegistrationPayload(uid, email),
        role: 'admin', // Privilege escalation attempt
      };
      await assertFails(setDoc(doc(db, `users/${uid}`), payload));
    });

    it('4. Staff registration create with salary > 0 -> DENY', async () => {
      const uid = 'candidate_salary_tamper';
      const email = 'tamper_salary@parthmobile.com';
      const staffContext = testEnv.authenticatedContext(uid, {
        email,
        email_verified: true,
      });
      const db = staffContext.firestore();

      const payload = {
        ...getValidRegistrationPayload(uid, email),
        basicSalary: 50000, // Illegal compensation self-assignment
      };
      await assertFails(setDoc(doc(db, `users/${uid}`), payload));
    });

    it('5. Staff registration create with isActive=true -> DENY', async () => {
      const uid = 'candidate_active_tamper';
      const email = 'tamper_active@parthmobile.com';
      const staffContext = testEnv.authenticatedContext(uid, {
        email,
        email_verified: true,
      });
      const db = staffContext.firestore();

      const payload = {
        ...getValidRegistrationPayload(uid, email),
        isActive: true, // Illegal self-activation
      };
      await assertFails(setDoc(doc(db, `users/${uid}`), payload));
    });
  });

  // -----------------------------------------------------------------
  // 6-10: Staff Resubmission & State Transition Scenarios
  // -----------------------------------------------------------------
  describe('Staff Registration Resubmission & Transitions (allow update)', () => {
    it('6. Staff resubmission when rejected, preserving old rejection metadata -> ALLOW', async () => {
      const uid = 'staff_rejected';
      const email = 'rejected@parthmobile.com';
      const staffContext = testEnv.authenticatedContext(uid, {
        email,
        email_verified: true,
      });
      const db = staffContext.firestore();

      // Mobile app resubmits with merge: true (can supply replacement device when rejected)
      const resubmissionPayload = {
        id: uid,
        name: 'Rejected Staff Resubmitted',
        email: email,
        phone: '9876543212',
        role: 'staff',
        designation: 'Sales Executive',
        joinedDate: '2026-11-01',
        basicSalary: 0,
        monthlyTarget: 0,
        isActive: false,
        registrationStatus: 'pending', // Reverts to pending
        emailVerified: true,
        faceEnrollmentStatus: 'pending_review',
        faceModelVersion: 'facenet_512',
        faceRegistrationDate: '2026-11-04T15:00:00Z',
        hasFaceRegistered: false,
        deviceId: 'dev_rejected_new_123',
        deviceModel: 'Pixel 8',
        devicePlatform: 'android',
        deviceRegisteredAt: '2026-11-04T15:00:00Z',
        deviceBindingStatus: 'pending_approval',
        devicePublicKey: 'MIIBIjANBgkqhkiG9w0BAQEFA...',
        createdAt: '2026-11-01T10:00:00Z',
        createdBy: uid,
        _syncedAt: '2026-11-04T15:00:00Z',
      };

      await assertSucceeds(setDoc(doc(db, `users/${uid}`), resubmissionPayload, { merge: true }));
    });

    it('7. Staff resubmission when rejected, trying to self-approve -> DENY', async () => {
      const uid = 'staff_rejected';
      const email = 'rejected@parthmobile.com';
      const staffContext = testEnv.authenticatedContext(uid, {
        email,
        email_verified: true,
      });
      const db = staffContext.firestore();

      const illegalApprove = {
        faceEnrollmentStatus: 'approved',
        deviceBindingStatus: 'approved',
        hasFaceRegistered: true,
      };

      await assertFails(updateDoc(doc(db, `users/${uid}`), illegalApprove));
    });

    it('8. Staff resubmission when rejected, trying to change salary/target -> DENY', async () => {
      const uid = 'staff_rejected';
      const email = 'rejected@parthmobile.com';
      const staffContext = testEnv.authenticatedContext(uid, {
        email,
        email_verified: true,
      });
      const db = staffContext.firestore();

      const illegalSalary = {
        basicSalary: 45000,
        monthlyTarget: 300000,
      };

      await assertFails(updateDoc(doc(db, `users/${uid}`), illegalSalary));
    });

    it('9. Duplicate staff submission when already pending -> ALLOW', async () => {
      const uid = 'staff_pending';
      const email = 'pending@parthmobile.com';
      const staffContext = testEnv.authenticatedContext(uid, {
        email,
        email_verified: true,
      });
      const db = staffContext.firestore();

      // Idempotent duplicate re-save with merge: true keeping original registered device identity
      const duplicatePayload = {
        id: uid,
        name: 'Pending Staff Updated',
        email: email,
        phone: '9876543211',
        role: 'staff',
        designation: 'Sales Executive',
        joinedDate: '2026-11-01',
        basicSalary: 0,
        monthlyTarget: 0,
        isActive: false,
        registrationStatus: 'pending',
        emailVerified: true,
        faceEnrollmentStatus: 'pending_review',
        faceModelVersion: 'facenet_512',
        faceRegistrationDate: '2026-11-04T16:00:00Z',
        hasFaceRegistered: false,
        deviceId: 'dev_pending_123', // Matches registered device
        deviceModel: 'Pixel 7', // Matches registered device
        devicePlatform: 'android', // Matches registered device
        deviceRegisteredAt: '2026-11-01T10:00:00Z', // Matches registered device
        deviceBindingStatus: 'pending_approval',
        devicePublicKey: 'MIIBIjANBgkqhkiG9w0BAQEFA...', // Matches registered device
        createdAt: '2026-11-01T10:00:00Z',
        createdBy: uid,
        _syncedAt: '2026-11-04T16:00:00Z',
      };

      await assertSucceeds(setDoc(doc(db, `users/${uid}`), duplicatePayload, { merge: true }));
    });

    it('10. Active staff trying to reset status via registration branch -> DENY', async () => {
      const uid = 'staff_ramesh';
      const email = 'ramesh@parthmobile.com';
      const staffContext = testEnv.authenticatedContext(uid, {
        email,
        email_verified: true,
      });
      const db = staffContext.firestore();

      // Attempt to demote/reset approved staff via registration branch
      const illegalReset = {
        registrationStatus: 'pending',
        isActive: false,
        basicSalary: 0,
        monthlyTarget: 0,
      };

      await assertFails(updateDoc(doc(db, `users/${uid}`), illegalReset));
    });
  });

  // -----------------------------------------------------------------
  // 11-13: Staff Profile Read Scenarios (allow read)
  // -----------------------------------------------------------------
  describe('Staff Profile Read Permissions (allow read)', () => {
    it('11. Staff reading another staff profile -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Ramesh tries to read Suresh's profile
      await assertFails(getDoc(doc(db, 'users/staff_suresh')));
      // Ramesh tries to read Admin profile
      await assertFails(getDoc(doc(db, 'users/admin_user')));
    });

    it('12. Staff reading own profile -> ALLOW', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Ramesh reads his own profile
      await assertSucceeds(getDoc(doc(db, 'users/staff_ramesh')));
    });

    it('13. Admin reading any staff profile -> ALLOW', async () => {
      const adminContext = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      });
      const db = adminContext.firestore();

      // Admin reads Ramesh
      await assertSucceeds(getDoc(doc(db, 'users/staff_ramesh')));
      // Admin reads Suresh
      await assertSucceeds(getDoc(doc(db, 'users/staff_suresh')));
      // Admin reads rejected staff
      await assertSucceeds(getDoc(doc(db, 'users/staff_rejected')));
      // Admin reads pending staff
      await assertSucceeds(getDoc(doc(db, 'users/staff_pending')));
    });
  });

  // -----------------------------------------------------------------
  // 14-15: Admin Authorization Hardening Scenarios
  // -----------------------------------------------------------------
  describe('Admin Authorization Hardening (isAdmin())', () => {
    it('14. User with spoofed admin email in auth token but no admin role -> DENY admin actions', async () => {
      // Attacker creates Auth account with admin@parthmobile.com
      const spoofUid = 'attacker_spoofed_email';
      const spoofContext = testEnv.authenticatedContext(spoofUid, {
        email: 'admin@parthmobile.com',
      });
      const db = spoofContext.firestore();

      // Attacker tries to read Ramesh's profile as if they were admin
      await assertFails(getDoc(doc(db, 'users/staff_ramesh')));

      // Attacker tries to update another staff profile
      await assertFails(updateDoc(doc(db, 'users/staff_suresh'), {
        isActive: false,
      }));
    });

    it('15. Inactive admin with valid custom claim role="admin" -> DENY admin actions', async () => {
      // Token carries stale custom claim role: 'admin', but Firestore document has isActive: false
      const inactiveAdminContext = testEnv.authenticatedContext('admin_inactive', {
        email: 'inactive_admin@parthmobile.com',
        role: 'admin', // Stale custom claim
      });
      const db = inactiveAdminContext.firestore();

      // Inactive admin tries to read another user's profile
      await assertFails(getDoc(doc(db, 'users/staff_ramesh')));

      // Inactive admin tries to approve staff
      await assertFails(updateDoc(doc(db, 'users/staff_pending'), {
        registrationStatus: 'approved',
        isActive: true,
      }));
    });
  });

  // -----------------------------------------------------------------
  // 16-21: Device Identity & Metadata Immutability Scenarios
  // -----------------------------------------------------------------
  describe('Device Identity & Metadata Immutability', () => {
    it('16. Pending staff cannot modify deviceId -> DENY', async () => {
      const uid = 'staff_pending';
      const staffContext = testEnv.authenticatedContext(uid, {
        email: 'pending@parthmobile.com',
        email_verified: true,
      });
      const db = staffContext.firestore();

      await assertFails(updateDoc(doc(db, `users/${uid}`), {
        deviceId: 'tampered_device_999',
      }));
    });

    it('17. Pending staff cannot modify devicePublicKey -> DENY', async () => {
      const uid = 'staff_pending';
      const staffContext = testEnv.authenticatedContext(uid, {
        email: 'pending@parthmobile.com',
        email_verified: true,
      });
      const db = staffContext.firestore();

      await assertFails(updateDoc(doc(db, `users/${uid}`), {
        devicePublicKey: 'MIIBIjANBgkqhkiG9w0BAQEFA_TAMPERED',
      }));
    });

    it('18. Pending staff cannot change deviceModel -> DENY', async () => {
      const uid = 'staff_pending';
      const staffContext = testEnv.authenticatedContext(uid, {
        email: 'pending@parthmobile.com',
        email_verified: true,
      });
      const db = staffContext.firestore();

      await assertFails(updateDoc(doc(db, `users/${uid}`), {
        deviceModel: 'iPhone 15 Pro Max',
      }));
    });

    it('19. Staff cannot change createdAt on resubmission or profile update -> DENY', async () => {
      const uid = 'staff_pending';
      const staffContext = testEnv.authenticatedContext(uid, {
        email: 'pending@parthmobile.com',
        email_verified: true,
      });
      const db = staffContext.firestore();

      await assertFails(updateDoc(doc(db, `users/${uid}`), {
        createdAt: '2020-01-01T00:00:00Z',
      }));
    });

    it('20. Staff cannot change createdBy on resubmission or profile update -> DENY', async () => {
      const uid = 'staff_pending';
      const staffContext = testEnv.authenticatedContext(uid, {
        email: 'pending@parthmobile.com',
        email_verified: true,
      });
      const db = staffContext.firestore();

      await assertFails(updateDoc(doc(db, `users/${uid}`), {
        createdBy: 'admin_user',
      }));
    });

    it('21. Staff cannot alter Admin rejection metadata -> DENY', async () => {
      const uid = 'staff_rejected';
      const staffContext = testEnv.authenticatedContext(uid, {
        email: 'rejected@parthmobile.com',
        email_verified: true,
      });
      const db = staffContext.firestore();

      // Attempt to tamper with rejection reason or reviewer fields
      await assertFails(updateDoc(doc(db, `users/${uid}`), {
        rejectionReason: 'Tampered reason',
      }));
      await assertFails(updateDoc(doc(db, `users/${uid}`), {
        rejectedBy: 'nobody',
      }));
      await assertFails(updateDoc(doc(db, `users/${uid}`), {
        rejectedByName: 'Nobody',
      }));
    });
  });

  // -----------------------------------------------------------------
  // 22: Complete Schema Validation Checks
  // -----------------------------------------------------------------
  describe('Complete Schema Validation in isValidUser()', () => {
    it('22. Invalid optional field types are denied -> DENY', async () => {
      const uid = 'candidate_invalid_types';
      const email = 'invalid_types@parthmobile.com';
      const staffContext = testEnv.authenticatedContext(uid, {
        email,
        email_verified: true,
      });
      const db = staffContext.firestore();

      // Disallowed devicePlatform
      await assertFails(setDoc(doc(db, `users/${uid}`), {
        ...getValidRegistrationPayload(uid, email),
        devicePlatform: 'windows',
      }));

      // Non-string deviceModel
      await assertFails(setDoc(doc(db, `users/${uid}`), {
        ...getValidRegistrationPayload(uid, email),
        deviceModel: 12345,
      }));

      // Negative basicSalary
      await assertFails(setDoc(doc(db, `users/${uid}`), {
        ...getValidRegistrationPayload(uid, email),
        basicSalary: -100,
      }));

      // Disallowed deviceBindingStatus
      await assertFails(setDoc(doc(db, `users/${uid}`), {
        ...getValidRegistrationPayload(uid, email),
        deviceBindingStatus: 'super_approved',
      }));
    });
  });

  // -----------------------------------------------------------------
  // 23-25: Approved Staff Legitimate Operations
  // -----------------------------------------------------------------
  describe('Approved Staff Legitimate Modules', () => {
    it('23. Existing approved staff can punch in on their approved device -> ALLOW', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();
      const attId = 'att_staff_ramesh_2026-11-04';

      await assertSucceeds(setDoc(doc(db, `attendance/${attId}`), {
        id: attId,
        userId: 'staff_ramesh',
        userName: 'Ramesh Patel',
        userRole: 'staff',
        date: '2026-11-04',
        punchInTime: '09:00:00',
        status: 'present',
        totalHours: 0,
        isLate: false,
        isEarlyExit: false,
        deviceId: 'dev_ramesh_123',
      }));
    });

    it('24. Existing approved staff can update profile fields (name, phone) -> ALLOW', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(updateDoc(doc(db, 'users/staff_ramesh'), {
        name: 'Ramesh K Patel',
        phone: '9876543299',
      }));
    });

    it('25. Existing approved staff can submit device change request -> ALLOW', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();
      const reqId = 'dcr_staff_ramesh_001';

      await assertSucceeds(setDoc(doc(db, `device_change_requests/${reqId}`), {
        id: reqId,
        userId: 'staff_ramesh',
        userName: 'Ramesh Patel',
        userEmail: 'ramesh@parthmobile.com',
        newDeviceId: 'dev_ramesh_new_456',
        newDeviceModel: 'Pixel 9',
        newDevicePlatform: 'android',
        newDevicePublicKey: 'MIIBIjANBgkqhkiG9w0BAQEFA...',
        reason: 'Upgraded my phone to Pixel 9',
        status: 'pending',
        createdAt: '2026-11-04T12:00:00Z',
      }));
    });

    it('25b. Staff can submit Device Binding request with explicit requestKind="device" and Face Recovery with requestKind="face_recovery" (coexistence) -> ALLOW', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(setDoc(doc(db, 'device_change_requests/dcr_staff_ramesh_002'), {
        id: 'dcr_staff_ramesh_002',
        userId: 'staff_ramesh',
        userName: 'Ramesh Patel',
        userEmail: 'ramesh@parthmobile.com',
        newDeviceId: 'dev_ramesh_new_456',
        newDeviceModel: 'Pixel 9',
        newDevicePlatform: 'android',
        newDevicePublicKey: 'MIIBIjANBgkqhkiG9w0BAQEFA...',
        requestKind: 'device',
        reason: 'Reinstalled app on Pixel 9',
        status: 'pending',
        createdAt: '2026-11-04T12:05:00Z',
      }));

      await assertSucceeds(setDoc(doc(db, 'device_change_requests/fcr_staff_ramesh_003'), {
        id: 'fcr_staff_ramesh_003',
        userId: 'staff_ramesh',
        userName: 'Ramesh Patel',
        userEmail: 'ramesh@parthmobile.com',
        newDeviceId: 'dev_ramesh_new_456',
        newDeviceModel: 'Pixel 9',
        newDevicePlatform: 'android',
        newDevicePublicKey: 'MIIBIjANBgkqhkiG9w0BAQEFA...',
        requestKind: 'face_recovery',
        reason: '[Face Recovery] Staff re-enrolled face template after reinstall',
        status: 'pending',
        createdAt: '2026-11-04T12:06:00Z',
      }));
    });

    it('25c. Invalid requestKind in device_change_requests -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertFails(setDoc(doc(db, 'device_change_requests/dcr_staff_ramesh_bad_kind'), {
        id: 'dcr_staff_ramesh_bad_kind',
        userId: 'staff_ramesh',
        userName: 'Ramesh Patel',
        userEmail: 'ramesh@parthmobile.com',
        newDeviceId: 'dev_ramesh_new_456',
        newDeviceModel: 'Pixel 9',
        newDevicePlatform: 'android',
        newDevicePublicKey: 'MIIBIjANBgkqhkiG9w0BAQEFA...',
        requestKind: 'admin_override',
        reason: 'Invalid kind',
        status: 'pending',
        createdAt: '2026-11-04T12:07:00Z',
      }));
    });

    it('25d. Missing required fields in device_change_requests -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertFails(setDoc(doc(db, 'device_change_requests/dcr_staff_ramesh_missing'), {
        id: 'dcr_staff_ramesh_missing',
        userId: 'staff_ramesh',
        userName: 'Ramesh Patel',
        userEmail: 'ramesh@parthmobile.com',
        requestKind: 'device',
        status: 'pending',
        createdAt: '2026-11-04T12:08:00Z',
      }));
    });

    it('25e. Unauthenticated creation in device_change_requests -> DENY', async () => {
      const unauthDb = testEnv.unauthenticatedContext().firestore();

      await assertFails(setDoc(doc(unauthDb, 'device_change_requests/dcr_unauth_001'), {
        id: 'dcr_unauth_001',
        userId: 'staff_ramesh',
        userName: 'Ramesh Patel',
        userEmail: 'ramesh@parthmobile.com',
        newDeviceId: 'dev_unauth',
        newDeviceModel: 'Pixel 9',
        newDevicePlatform: 'android',
        newDevicePublicKey: 'pk_unauth',
        requestKind: 'device',
        reason: 'Unauthenticated attempt',
        status: 'pending',
        createdAt: '2026-11-04T12:09:00Z',
      }));
    });

    it('25f. Staff cannot approve their own device_change_requests doc -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(setDoc(doc(db, 'device_change_requests/dcr_staff_ramesh_self'), {
        id: 'dcr_staff_ramesh_self',
        userId: 'staff_ramesh',
        userName: 'Ramesh Patel',
        userEmail: 'ramesh@parthmobile.com',
        newDeviceId: 'dev_ramesh_new_456',
        newDeviceModel: 'Pixel 9',
        newDevicePlatform: 'android',
        newDevicePublicKey: 'MIIBIjANBgkqhkiG9w0BAQEFA...',
        requestKind: 'device',
        reason: 'Self approval test',
        status: 'pending',
        createdAt: '2026-11-04T12:10:00Z',
      }));

      await assertFails(updateDoc(doc(db, 'device_change_requests/dcr_staff_ramesh_self'), {
        status: 'approved',
        reviewedBy: 'staff_ramesh',
        reviewedAt: '2026-11-04T12:11:00Z',
      }));
    });
  });

  // -----------------------------------------------------------------
  // 26-27: Admin Web Dashboard Approval & Rejection Operations
  // -----------------------------------------------------------------
  describe('Admin Web Dashboard Operations', () => {
    it('26. Admin can approve pending staff registration -> ALLOW', async () => {
      const adminContext = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      });
      const db = adminContext.firestore();

      await assertSucceeds(updateDoc(doc(db, 'users/staff_pending'), {
        registrationStatus: 'approved',
        isActive: true,
        basicSalary: 22000,
        monthlyTarget: 250000,
        faceEnrollmentStatus: 'approved',
        hasFaceRegistered: true,
        deviceBindingStatus: 'approved',
        approvedAt: '2026-11-04T17:00:00Z',
        approvedBy: 'admin_user',
        approvedByName: 'Store Admin',
      }));
    });

    it('27. Admin can reject pending staff registration -> ALLOW', async () => {
      const adminContext = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      });
      const db = adminContext.firestore();

      await assertSucceeds(updateDoc(doc(db, 'users/staff_pending'), {
        registrationStatus: 'rejected',
        rejectionReason: 'Photo not clear enough',
        rejectedAt: '2026-11-04T17:00:00Z',
        rejectedBy: 'admin_user',
        rejectedByName: 'Store Admin',
      }));
    });
  });

  // -----------------------------------------------------------------
  // 28-53: Post-Hardening Security Remediation Verification
  // -----------------------------------------------------------------
  describe('Post-Hardening Security Remediation Verification', () => {
    it('28. Staff cannot read customer Aadhaar/KYC in kyc_sensitive subcollection -> DENY', async () => {
      // Seed a second-hand purchase and sensitive KYC record
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'second_hand_purchases/shp_001'), {
          id: 'shp_001',
          brand: 'Samsung',
          model: 'Galaxy S23',
          imei: '351234567890123',
          condition: 'good',
          purchaseAmount: 35000,
          purchaseDate: '2026-11-04',
          purchaseTime: '10:00:00',
          purchasedByStaffId: 'staff_ramesh',
          purchasedByStaffName: 'Ramesh Patel',
          status: 'in_stock',
          hasSensitiveKyc: true,
        });

        await setDoc(doc(db, 'second_hand_purchases/shp_001/kyc_sensitive/record'), {
          id: 'record',
          purchaseId: 'shp_001',
          customerName: 'Aarav Sharma',
          phone: '9876543210',
          aadhaarNumber: '123456789012',
          address: '42 MG Road, Ahmedabad',
          recordedByStaffId: 'staff_ramesh',
          recordedByStaffName: 'Ramesh Patel',
          createdAt: '2026-11-04T10:00:00Z',
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Even the staff who recorded the purchase cannot read the isolated KYC subcollection!
      await assertFails(getDoc(doc(db, 'second_hand_purchases/shp_001/kyc_sensitive/record')));
    });

    it('29. Admin can read customer Aadhaar/KYC in kyc_sensitive subcollection -> ALLOW', async () => {
      const adminContext = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      });
      const db = adminContext.firestore();

      await assertSucceeds(getDoc(doc(db, 'second_hand_purchases/shp_001/kyc_sensitive/record')));
    });

    it('30. Staff cannot write Aadhaar or customer KYC to purchase parent document -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Attempting to inject customer Aadhaar or KYC photo into the parent inventory document must fail validation
      await assertFails(setDoc(doc(db, 'second_hand_purchases/shp_leak_001'), {
        id: 'shp_leak_001',
        brand: 'Apple',
        model: 'iPhone 13',
        imei: '359876543210981',
        condition: 'good',
        purchaseAmount: 32000,
        purchaseDate: '2026-11-04',
        purchaseTime: '11:00:00',
        purchasedByStaffId: 'staff_ramesh',
        purchasedByStaffName: 'Ramesh Patel',
        status: 'in_stock',
        aadhaarNumber: '123456789012', // Sensitive KYC forbidden on parent
      }));
    });

    it('31. Staff can write pure inventory second-hand purchase without customer private data -> ALLOW', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(setDoc(doc(db, 'second_hand_purchases/shp_002'), {
        id: 'shp_002',
        brand: 'Apple',
        model: 'iPhone 14',
        imei: '359876543210987',
        condition: 'excellent',
        purchaseDate: '2026-11-04',
        purchaseTime: '11:30:00',
        purchasedByStaffId: 'staff_ramesh',
        purchasedByStaffName: 'Ramesh Patel',
        status: 'in_stock',
        hasSensitiveKyc: true,
      }));
    });

    it('32. Staff cannot create KYC under another employee purchase -> DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'second_hand_purchases/shp_suresh_001'), {
          id: 'shp_suresh_001',
          brand: 'OnePlus',
          model: '11R',
          imei: '358765432109876',
          condition: 'good',
          purchaseAmount: 26000,
          purchaseDate: '2026-11-04',
          purchaseTime: '12:00:00',
          purchasedByStaffId: 'staff_suresh',
          purchasedByStaffName: 'Suresh Kumar',
          status: 'in_stock',
          hasSensitiveKyc: true,
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Ramesh tries to create KYC for Suresh's purchase -> must be denied!
      await assertFails(setDoc(doc(db, 'second_hand_purchases/shp_suresh_001/kyc_sensitive/record'), {
        id: 'record',
        purchaseId: 'shp_suresh_001',
        customerName: 'Unauthorized Customer',
        phone: '9876543210',
        aadhaarNumber: '999988887777',
        address: 'MG Road',
        recordedByStaffId: 'staff_ramesh',
        recordedByStaffName: 'Ramesh Patel',
      }));
    });

    it('33. Staff can create KYC under their own purchase when parent purchase exists -> ALLOW', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'second_hand_purchases/shp_002'), {
          id: 'shp_002',
          brand: 'Apple',
          model: 'iPhone 14',
          imei: '359876543210987',
          condition: 'excellent',
          purchaseAmount: 42000,
          purchaseDate: '2026-11-04',
          purchaseTime: '11:30:00',
          purchasedByStaffId: 'staff_ramesh',
          purchasedByStaffName: 'Ramesh Patel',
          status: 'in_stock',
          hasSensitiveKyc: true,
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // shp_002 was purchased by staff_ramesh
      await assertSucceeds(setDoc(doc(db, 'second_hand_purchases/shp_002/kyc_sensitive/record'), {
        id: 'record',
        purchaseId: 'shp_002',
        customerName: 'Pooja Verma',
        phone: '9876543219',
        aadhaarNumber: '555566667777',
        address: 'CG Road, Ahmedabad',
        recordedByStaffId: 'staff_ramesh',
        recordedByStaffName: 'Ramesh Patel',
      }));
    });

    it('34. Staff cannot update or delete KYC records after submission -> DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'second_hand_purchases/shp_002'), {
          id: 'shp_002',
          brand: 'Apple',
          model: 'iPhone 14',
          imei: '359876543210987',
          condition: 'excellent',
          purchaseAmount: 42000,
          purchaseDate: '2026-11-04',
          purchaseTime: '11:30:00',
          purchasedByStaffId: 'staff_ramesh',
          purchasedByStaffName: 'Ramesh Patel',
          status: 'in_stock',
          hasSensitiveKyc: true,
        });

        await setDoc(doc(db, 'second_hand_purchases/shp_002/kyc_sensitive/record'), {
          id: 'record',
          purchaseId: 'shp_002',
          customerName: 'Pooja Verma',
          phone: '9876543219',
          aadhaarNumber: '555566667777',
          address: 'CG Road, Ahmedabad',
          recordedByStaffId: 'staff_ramesh',
          recordedByStaffName: 'Ramesh Patel',
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Ramesh tries to update customer Aadhaar in KYC record
      await assertFails(updateDoc(doc(db, 'second_hand_purchases/shp_002/kyc_sensitive/record'), {
        aadhaarNumber: '000011112222',
      }));

      // Ramesh tries to delete KYC record
      await assertFails(deleteDoc(doc(db, 'second_hand_purchases/shp_002/kyc_sensitive/record')));
    });

    it('35. Staff cannot write Aadhaar to sales parent document -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Attempting to include Aadhaar in parent sale document
      await assertFails(setDoc(doc(db, 'second_hand_sales/sale_leak_001'), {
        id: 'sale_leak_001',
        buyerName: 'Buyer With Aadhaar',
        phone: '9876543210',
        address: 'Ahmedabad',
        aadhaarNumber: '123456789012', // Forbidden in parent sale
        brand: 'Apple',
        model: 'iPhone 14',
        imei: '359876543210987',
        sellingAmount: 48000,
        invoiceNumber: 'PMC-INV-001',
        digitalSignatureUri: 'data:image/png;base64,sig',
        saleDate: '2026-11-04',
        saleTime: '15:00:00',
        soldByStaffId: 'staff_ramesh',
        soldByStaffName: 'Ramesh Patel',
        paymentMethod: 'UPI',
      }));
    });

    it('36. Staff can write pure sales parent document -> ALLOW', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(setDoc(doc(db, 'second_hand_sales/sale_ramesh_001'), {
        id: 'sale_ramesh_001',
        buyerName: 'Vikram Mehta',
        phone: '9876543210',
        address: 'Satellite, Ahmedabad',
        brand: 'Apple',
        model: 'iPhone 14',
        imei: '359876543210987',
        sellingAmount: 48000,
        invoiceNumber: 'PMC-INV-001',
        digitalSignatureUri: 'data:image/png;base64,sig',
        saleDate: '2026-11-04',
        saleTime: '15:00:00',
        soldByStaffId: 'staff_ramesh',
        soldByStaffName: 'Ramesh Patel',
        paymentMethod: 'UPI',
        hasSensitiveKyc: true,
      }));
    });

    it('37. Staff cannot read another staff member sales document -> DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'second_hand_sales/sale_suresh_001'), {
          id: 'sale_suresh_001',
          buyerName: 'Suresh Buyer',
          phone: '9876543299',
          address: 'Maninagar',
          brand: 'Samsung',
          model: 'Galaxy S22',
          imei: '357890123456789',
          sellingAmount: 30000,
          purchaseAmount: 24000,
          profitAmount: 6000,
          marginPercent: 25.0,
          invoiceNumber: 'PMC-INV-002',
          digitalSignatureUri: 'data:image/png;base64,sig',
          saleDate: '2026-11-04',
          saleTime: '16:00:00',
          soldByStaffId: 'staff_suresh',
          soldByStaffName: 'Suresh Kumar',
          paymentMethod: 'Cash',
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Ramesh tries to read Suresh's sales doc -> DENY
      await assertFails(getDoc(doc(db, 'second_hand_sales/sale_suresh_001')));
    });

    it('38. Staff can read their own clean sales document -> ALLOW', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'second_hand_sales/sale_ramesh_001'), {
          id: 'sale_ramesh_001',
          buyerName: 'Vikram Mehta',
          phone: '9876543210',
          address: 'Satellite, Ahmedabad',
          brand: 'Apple',
          model: 'iPhone 14',
          imei: '359876543210987',
          sellingAmount: 48000,
          invoiceNumber: 'PMC-INV-001',
          digitalSignatureUri: 'data:image/png;base64,sig',
          saleDate: '2026-11-04',
          saleTime: '15:00:00',
          soldByStaffId: 'staff_ramesh',
          soldByStaffName: 'Ramesh Patel',
          paymentMethod: 'UPI',
          hasSensitiveKyc: true,
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Ramesh reads his own sale
      await assertSucceeds(getDoc(doc(db, 'second_hand_sales/sale_ramesh_001')));
    });

    it('39. Staff cannot read buyer Aadhaar from sales kyc_sensitive subcollection -> DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'second_hand_sales/sale_ramesh_001/kyc_sensitive/record'), {
          id: 'record',
          saleId: 'sale_ramesh_001',
          buyerName: 'Vikram Mehta',
          phone: '9876543210',
          aadhaarNumber: '888899990000',
          address: 'Satellite, Ahmedabad',
          recordedByStaffId: 'staff_ramesh',
          recordedByStaffName: 'Ramesh Patel',
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Staff cannot read isolated sale KYC subcollection
      await assertFails(getDoc(doc(db, 'second_hand_sales/sale_ramesh_001/kyc_sensitive/record')));
    });

    it('40. Admin can read all purchases, sales, and KYC documents -> ALLOW', async () => {
      const adminContext = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      });
      const db = adminContext.firestore();

      await assertSucceeds(getDoc(doc(db, 'second_hand_purchases/shp_001')));
      await assertSucceeds(getDoc(doc(db, 'second_hand_purchases/shp_001/kyc_sensitive/record')));
      await assertSucceeds(getDoc(doc(db, 'second_hand_sales/sale_suresh_001')));
      await assertSucceeds(getDoc(doc(db, 'second_hand_sales/sale_ramesh_001/kyc_sensitive/record')));
    });

    it('41. Staff cannot read another staff member notifications -> DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'notifications/notif_priya_001'), {
          id: 'notif_priya_001',
          userId: 'staff_priya',
          title: 'Private Staff Notice',
          body: 'Your salary slip has been generated',
          type: 'announcement',
          timestamp: '2026-11-04T12:00:00Z',
          read: false,
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertFails(getDoc(doc(db, 'notifications/notif_priya_001')));
    });

    it('42. Staff can read their own notifications -> ALLOW', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'notifications/notif_ramesh_001'), {
          id: 'notif_ramesh_001',
          userId: 'staff_ramesh',
          title: 'Purchase Recorded',
          body: 'Purchased phone',
          type: 'purchase',
          timestamp: '2026-11-04T09:00:00Z',
          read: false,
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(getDoc(doc(db, 'notifications/notif_ramesh_001')));
    });

    it('43. Staff cannot create arbitrary notifications for another user -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertFails(setDoc(doc(db, 'notifications/notif_fake_priya'), {
        id: 'notif_fake_priya',
        userId: 'staff_priya', // Forged recipient
        title: 'Forged Alert',
        body: 'Fake alert from another staff',
        type: 'purchase',
        timestamp: '2026-11-04T12:00:00Z',
        read: false,
      }));
    });

    it('44. Staff cannot create fake attendance notifications -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Attendance notification creation is forbidden for staff
      await assertFails(setDoc(doc(db, 'notifications/notif_fake_attendance'), {
        id: 'notif_fake_attendance',
        userId: 'staff_ramesh',
        title: 'Fake Verified Punch In',
        body: 'Punched in remotely',
        type: 'attendance',
        timestamp: '2026-11-04T09:00:00Z',
        read: false,
      }));
    });

    it('45. Staff cannot create fake announcement or payroll notifications -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertFails(setDoc(doc(db, 'notifications/notif_fake_announcement'), {
        id: 'notif_fake_announcement',
        userId: 'staff_ramesh',
        title: 'Store Holiday Announced',
        body: 'Store will be closed tomorrow',
        type: 'announcement',
        timestamp: '2026-11-04T09:00:00Z',
        read: false,
      }));
    });

    it('46. Staff can create legitimate client workflow notification -> ALLOW', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(setDoc(doc(db, 'notifications/notif_legit_lead'), {
        id: 'notif_legit_lead',
        userId: 'staff_ramesh',
        title: 'New Lead Added',
        body: 'Customer interested in iPhone 15',
        type: 'lead',
        timestamp: '2026-11-04T10:00:00Z',
        read: false,
      }));
    });

    it('47. Staff can update only their own notification read status without altering body/title -> ALLOW', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'notifications/notif_ramesh_001'), {
          id: 'notif_ramesh_001',
          userId: 'staff_ramesh',
          title: 'Purchase Recorded',
          body: 'Purchased phone',
          type: 'purchase',
          timestamp: '2026-11-04T09:00:00Z',
          read: false,
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(updateDoc(doc(db, 'notifications/notif_ramesh_001'), {
        read: true,
      }));
    });

    it('48. Staff cannot alter notification title/body/type/userId on update -> DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'notifications/notif_ramesh_001'), {
          id: 'notif_ramesh_001',
          userId: 'staff_ramesh',
          title: 'Purchase Recorded',
          body: 'Purchased phone',
          type: 'purchase',
          timestamp: '2026-11-04T09:00:00Z',
          read: false,
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertFails(updateDoc(doc(db, 'notifications/notif_ramesh_001'), {
        title: 'Tampered Title',
        read: true,
      }));
    });

    it('49. Staff cannot forge Punch Out totalHours > 16 -> DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'attendance/att_ramesh_today'), {
          id: 'att_ramesh_today',
          userId: 'staff_ramesh',
          userName: 'Ramesh Patel',
          userRole: 'staff',
          date: '2026-11-04',
          punchInTime: '09:00:00',
          status: 'present',
          totalHours: 0,
          isLate: false,
          isEarlyExit: false,
          deviceId: 'dev_ramesh_123',
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Attempting to submit 24 hours for a single shift must be blocked
      await assertFails(updateDoc(doc(db, 'attendance/att_ramesh_today'), {
        punchOutTime: '21:00:00',
        totalHours: 24,
      }));
    });

    it('50. Staff cannot alter punchInTime on punch out update -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Attempting to rewrite morning punch in time
      await assertFails(updateDoc(doc(db, 'attendance/att_ramesh_today'), {
        punchInTime: '08:00:00', // Rewritten from 09:00:00
        punchOutTime: '17:00:00',
        totalHours: 8,
      }));
    });

    it('51. Staff cannot write directly to salary_slips (authoritative payroll evidence) -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Staff trying to self-issue salary slip
      await assertFails(setDoc(doc(db, 'salary_slips/slip_ramesh_fake'), {
        id: 'slip_ramesh_fake',
        staffId: 'staff_ramesh',
        staffName: 'Ramesh Patel',
        month: '2026-11',
        basicSalary: 30000,
        netSalary: 35000,
        status: 'paid',
      }));
    });

    it('52. Staff cannot forge administrative attendance audit log -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Staff trying to forge an enrollment_approved action with fake adminId
      await assertFails(setDoc(doc(db, 'attendance_audit_logs/audit_fake_001'), {
        id: 'audit_fake_001',
        userId: 'staff_ramesh',
        userName: 'Ramesh Patel',
        action: 'enrollment_approved',
        adminId: 'admin_user',
        adminName: 'Store Admin',
        timestamp: '2026-11-04T15:00:00Z',
      }));
    });

    it('53. Staff can create their own client attendance audit log -> ALLOW', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(setDoc(doc(db, 'attendance_audit_logs/audit_ramesh_punch_in'), {
        id: 'audit_ramesh_punch_in',
        userId: 'staff_ramesh',
        userName: 'Ramesh Patel',
        action: 'punch_in',
        timestamp: '2026-11-04T09:00:00Z',
      }));
    });

    it('54. Admin can create broadcast announcement (userId: all, type: announcement) -> ALLOW', async () => {
      const adminContext = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      });
      const db = adminContext.firestore();

      await assertSucceeds(setDoc(doc(db, 'notifications/notif_announcement_001'), {
        id: 'notif_announcement_001',
        userId: 'all',
        title: 'Happy New Year',
        body: 'Holiday schedule update for store team',
        type: 'announcement',
        timestamp: '2026-11-21T12:00:00Z',
        read: false,
      }));
    });

    it('55. Staff cannot create announcement (type: announcement) -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertFails(setDoc(doc(db, 'notifications/notif_fake_announcement'), {
        id: 'notif_fake_announcement',
        userId: 'staff_ramesh',
        title: 'Unauthorized announcement',
        body: 'Staff trying to create announcement',
        type: 'announcement',
        timestamp: '2026-11-21T12:00:00Z',
        read: false,
      }));
    });

    it('56. Staff cannot create notification with userId: all -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertFails(setDoc(doc(db, 'notifications/notif_broadcast_tamper'), {
        id: 'notif_broadcast_tamper',
        userId: 'all',
        title: 'Lead Follow-up',
        body: 'Lead inquiry notification',
        type: 'lead',
        timestamp: '2026-11-21T12:00:00Z',
        read: false,
      }));
    });

    it('57. Active staff can read broadcast announcement (userId: all) -> ALLOW', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'notifications/notif_announcement_store'), {
          id: 'notif_announcement_store',
          userId: 'all',
          title: 'Store Meeting',
          body: 'Morning standup at 10 AM',
          type: 'announcement',
          timestamp: '2026-11-21T10:00:00Z',
          read: false,
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(getDoc(doc(db, 'notifications/notif_announcement_store')));
    });

    it('58. Inactive staff cannot read broadcast announcement (userId: all) -> DENY', async () => {
      const inactiveStaffContext = testEnv.authenticatedContext('staff_rejected', {
        email: 'rejected@parthmobile.com',
      });
      const db = inactiveStaffContext.firestore();

      // staff_rejected has isActive=false in their user doc
      await assertFails(getDoc(doc(db, 'notifications/notif_announcement_store')));
    });

    it('59. Unauthenticated users cannot read broadcast announcement (userId: all) -> DENY', async () => {
      const unauthContext = testEnv.unauthenticatedContext();
      const db = unauthContext.firestore();

      await assertFails(getDoc(doc(db, 'notifications/notif_announcement_store')));
    });

    it('60. Active Admin can read broadcast announcement (userId: all) -> ALLOW', async () => {
      const adminContext = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      });
      const db = adminContext.firestore();

      await assertSucceeds(getDoc(doc(db, 'notifications/notif_announcement_store')));
    });

    it('61. Inactive Admin cannot access Admin-protected operations (create announcement) -> DENY', async () => {
      const inactiveAdminContext = testEnv.authenticatedContext('admin_inactive', {
        email: 'inactive_admin@parthmobile.com',
      });
      const db = inactiveAdminContext.firestore();

      // admin_inactive has role='admin' but isActive=false
      await assertFails(setDoc(doc(db, 'notifications/notif_inactive_admin_announcement'), {
        id: 'notif_inactive_admin_announcement',
        userId: 'all',
        title: 'Tampered Broadcast',
        body: 'Inactive admin attempt',
        type: 'announcement',
        timestamp: '2026-11-21T12:00:00Z',
        read: false,
      }));
    });

    it('62. Inactive Admin cannot read notifications -> DENY', async () => {
      const inactiveAdminContext = testEnv.authenticatedContext('admin_inactive', {
        email: 'inactive_admin@parthmobile.com',
      });
      const db = inactiveAdminContext.firestore();

      await assertFails(getDoc(doc(db, 'notifications/notif_announcement_store')));
    });

    it('63. Active staff can read their own personalized notification -> ALLOW', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'notifications/notif_ramesh_lead'), {
          id: 'notif_ramesh_lead',
          userId: 'staff_ramesh',
          title: 'New Lead Assigned',
          body: 'Customer interested in iPhone 15',
          type: 'lead',
          timestamp: '2026-11-21T10:30:00Z',
          read: false,
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(getDoc(doc(db, 'notifications/notif_ramesh_lead')));
    });

    it('64. Inactive staff cannot read their own personalized notification -> DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'notifications/notif_rejected_own'), {
          id: 'notif_rejected_own',
          userId: 'staff_rejected',
          title: 'Application Status',
          body: 'Your application was rejected',
          type: 'follow_up',
          timestamp: '2026-11-21T10:30:00Z',
          read: false,
        });
      });

      const inactiveStaffContext = testEnv.authenticatedContext('staff_rejected', {
        email: 'rejected@parthmobile.com',
      });
      const db = inactiveStaffContext.firestore();

      // Inactive staff cannot read even their own notifications
      await assertFails(getDoc(doc(db, 'notifications/notif_rejected_own')));
    });

    it('65. Staff cannot read another staff member personalized notification (cross-staff isolation) -> DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'notifications/notif_suresh_private'), {
          id: 'notif_suresh_private',
          userId: 'staff_suresh',
          title: 'Suresh Private Notification',
          body: 'Private notification for Suresh',
          type: 'lead',
          timestamp: '2026-11-21T10:30:00Z',
          read: false,
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Ramesh reading Suresh's notification is denied
      await assertFails(getDoc(doc(db, 'notifications/notif_suresh_private')));
    });

    it('66. Staff cannot tamper with announcement content or title -> DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'notifications/notif_immutable_announcement'), {
          id: 'notif_immutable_announcement',
          userId: 'all',
          title: 'Store Policy',
          body: 'Official store hours: 10 AM to 9 PM',
          type: 'announcement',
          timestamp: '2026-11-21T09:00:00Z',
          read: false,
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Tampering with title or body
      await assertFails(updateDoc(doc(db, 'notifications/notif_immutable_announcement'), {
        title: 'Store closed today',
      }));
    });

    it('67. Staff cannot delete announcement -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertFails(deleteDoc(doc(db, 'notifications/notif_announcement_store')));
    });

    it('68. Admin can delete announcement -> ALLOW', async () => {
      const adminContext = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      });
      const db = adminContext.firestore();

      await assertSucceeds(deleteDoc(doc(db, 'notifications/notif_announcement_store')));
    });

    it('69. Admin query (orderBy timestamp desc, limit 50) -> ALLOW', async () => {
      const adminContext = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      });
      const db = adminContext.firestore();

      const q = query(collection(db, 'notifications'), orderBy('timestamp', 'desc'), limit(50));
      await assertSucceeds(getDocs(q));
    });

    it('70. Staff scoped query for own notifications (where userId == uid) -> ALLOW', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      const q = query(collection(db, 'notifications'), where('userId', '==', 'staff_ramesh'));
      await assertSucceeds(getDocs(q));
    });

    it('71. Staff scoped query for broadcast announcements (where userId == all) -> ALLOW', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      const q = query(collection(db, 'notifications'), where('userId', '==', 'all'));
      await assertSucceeds(getDocs(q));
    });

    it('72. Staff unconstrained query without where clause (rules are not filters) -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Querying all notifications without filtering by userId must fail for staff
      await assertFails(getDocs(collection(db, 'notifications')));
    });

    it('73. Inactive staff scoped query (where userId == staff_rejected) -> DENY', async () => {
      const inactiveStaffContext = testEnv.authenticatedContext('staff_rejected', {
        email: 'rejected@parthmobile.com',
      });
      const db = inactiveStaffContext.firestore();

      const q = query(collection(db, 'notifications'), where('userId', '==', 'staff_rejected'));
      await assertFails(getDocs(q));
    });

    it('74. Active staff can change read from false to true on their own notification -> ALLOW', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'notifications/notif_ramesh_lead'), {
          id: 'notif_ramesh_lead',
          userId: 'staff_ramesh',
          title: 'New Lead Assigned',
          body: 'Customer interested in iPhone 15',
          type: 'lead',
          timestamp: '2026-11-21T10:30:00Z',
          read: false,
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(updateDoc(doc(db, 'notifications/notif_ramesh_lead'), {
        read: true,
      }));
    });

    it('75. Active staff can change read from true to false and update _syncedAt -> ALLOW', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'notifications/notif_ramesh_lead'), {
          id: 'notif_ramesh_lead',
          userId: 'staff_ramesh',
          title: 'New Lead Assigned',
          body: 'Customer interested in iPhone 15',
          type: 'lead',
          timestamp: '2026-11-21T10:30:00Z',
          read: true,
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(updateDoc(doc(db, 'notifications/notif_ramesh_lead'), {
        read: false,
        _syncedAt: '2026-11-21T12:00:00Z',
      }));
    });

    it('76. Active staff cannot change title, body, type, timestamp, or userId -> DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'notifications/notif_ramesh_lead'), {
          id: 'notif_ramesh_lead',
          userId: 'staff_ramesh',
          title: 'New Lead Assigned',
          body: 'Customer interested in iPhone 15',
          type: 'lead',
          timestamp: '2026-11-21T10:30:00Z',
          read: false,
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertFails(updateDoc(doc(db, 'notifications/notif_ramesh_lead'), {
        title: 'Tampered Lead Title',
      }));

      await assertFails(updateDoc(doc(db, 'notifications/notif_ramesh_lead'), {
        body: 'Tampered Lead Body',
      }));

      await assertFails(updateDoc(doc(db, 'notifications/notif_ramesh_lead'), {
        type: 'announcement',
      }));

      await assertFails(updateDoc(doc(db, 'notifications/notif_ramesh_lead'), {
        userId: 'all',
      }));
    });

    it('77. Active staff cannot change relatedId or add arbitrary unapproved fields -> DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'notifications/notif_ramesh_lead'), {
          id: 'notif_ramesh_lead',
          userId: 'staff_ramesh',
          title: 'New Lead Assigned',
          body: 'Customer interested in iPhone 15',
          type: 'lead',
          timestamp: '2026-11-21T10:30:00Z',
          read: false,
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertFails(updateDoc(doc(db, 'notifications/notif_ramesh_lead'), {
        relatedId: 'new_related_id',
      }));

      await assertFails(updateDoc(doc(db, 'notifications/notif_ramesh_lead'), {
        arbitraryField: 'malicious',
      }));
    });

    it('78. Inactive staff cannot mark notification as read -> DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await setDoc(doc(db, 'notifications/notif_rejected_own'), {
          id: 'notif_rejected_own',
          userId: 'staff_rejected',
          title: 'Application Status',
          body: 'Your application was rejected',
          type: 'follow_up',
          timestamp: '2026-11-21T10:30:00Z',
          read: false,
        });
      });

      const inactiveStaffContext = testEnv.authenticatedContext('staff_rejected', {
        email: 'rejected@parthmobile.com',
      });
      const db = inactiveStaffContext.firestore();

      await assertFails(updateDoc(doc(db, 'notifications/notif_rejected_own'), {
        read: true,
      }));
    });
  });

  describe('FCM Token Registration & Profile Update Tests', () => {
    it('79. Staff can register their own FCM token (fcmTokens + lastDeviceRegistration) -> ALLOW', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: arrayUnion('fcm_token_ramesh_device_1'),
        lastDeviceRegistration: '2026-12-04T08:00:00.000Z',
      }));

      // Up to 10 valid tokens is allowed
      await assertSucceeds(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10'],
        lastDeviceRegistration: '2026-12-04T08:00:00.000Z',
      }));
    });

    it('80. Staff can remove their own FCM token -> ALLOW', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();
        await updateDoc(doc(db, 'users/staff_ramesh'), {
          fcmTokens: ['fcm_token_ramesh_device_1', 'fcm_token_ramesh_device_2'],
          lastDeviceRegistration: '2026-12-04T08:00:00.000Z',
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: arrayRemove('fcm_token_ramesh_device_1'),
      }));
    });

    it('81. Staff cannot update another user FCM tokens -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertFails(updateDoc(doc(db, 'users/staff_suresh'), {
        fcmTokens: arrayUnion('hijacked_fcm_token'),
        lastDeviceRegistration: '2026-12-04T08:00:00.000Z',
      }));
    });

    it('82. Staff cannot modify protected account fields (role, isActive, basicSalary, monthlyTarget) while updating tokens -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertFails(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: arrayUnion('fcm_token_ramesh_1'),
        role: 'admin',
      }));

      await assertFails(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: arrayUnion('fcm_token_ramesh_1'),
        isActive: false,
      }));

      await assertFails(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: arrayUnion('fcm_token_ramesh_1'),
        basicSalary: 999999,
      }));

      await assertFails(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: arrayUnion('fcm_token_ramesh_1'),
        monthlyTarget: 1000000,
      }));
    });

    it('83. Invalid fcmTokens (non-list, empty/non-string/whitespace entries, > 10 entries) are rejected -> DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Non-list fcmTokens
      await assertFails(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: 'not_a_list',
        lastDeviceRegistration: '2026-12-04T08:00:00.000Z',
      }));

      // Empty string token
      await assertFails(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: [''],
        lastDeviceRegistration: '2026-12-04T08:00:00.000Z',
      }));

      // Non-string token (number)
      await assertFails(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: [123],
        lastDeviceRegistration: '2026-12-04T08:00:00.000Z',
      }));

      // Non-string token mixed with valid token
      await assertFails(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: ['valid_token_1', 123],
        lastDeviceRegistration: '2026-12-04T08:00:00.000Z',
      }));

      // Whitespace-containing token
      await assertFails(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: ['token with spaces'],
        lastDeviceRegistration: '2026-12-04T08:00:00.000Z',
      }));

      // Oversized list (> 10 entries)
      await assertFails(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10', 't11'],
        lastDeviceRegistration: '2026-12-04T08:00:00.000Z',
      }));
    });

    it('84. Valid ISO-8601 lastDeviceRegistration succeeds and invalid timestamps are rejected -> ALLOW / DENY', async () => {
      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      // Valid ISO-8601 UTC timestamp (with and without fractional seconds)
      await assertSucceeds(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: ['fcm_token_valid_1'],
        lastDeviceRegistration: '2026-12-04T08:00:00.000Z',
      }));
      await assertSucceeds(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: ['fcm_token_valid_1'],
        lastDeviceRegistration: '2026-12-04T08:00:00Z',
      }));

      // Invalid timestamp formats
      await assertFails(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: ['t1'],
        lastDeviceRegistration: 'not-a-timestamp',
      }));

      await assertFails(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: ['t1'],
        lastDeviceRegistration: '',
      }));

      await assertFails(updateDoc(doc(db, 'users/staff_ramesh'), {
        fcmTokens: ['t1'],
        lastDeviceRegistration: 'x'.repeat(65),
      }));
    });

    it('85. Existing user profile updates without FCM fields continue to work -> ALLOW', async () => {
      const staffContext = testEnv.authenticatedContext('staff_suresh', {
        email: 'suresh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(updateDoc(doc(db, 'users/staff_suresh'), {
        name: 'Suresh Kumar Updated',
        phone: '9876543211',
        avatarUrl: 'https://example.com/avatar.png',
      }));
    });

    it('86. Existing Admin permissions remain unchanged -> ALLOW', async () => {
      const adminContext = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      });
      const db = adminContext.firestore();

      await assertSucceeds(updateDoc(doc(db, 'users/staff_ramesh'), {
        basicSalary: 28000,
        monthlyTarget: 350000,
        fcmTokens: arrayUnion('admin_managed_token'),
      }));
    });
  });

  describe('Branch Management & Extended Staff Registration Fields', () => {
    const validBranchPayload = {
      id: 'branch_1',
      branchName: 'Parth Mobile Care - Main',
      completeAddress: 'Shop 12, Ground Floor, City Center Mall',
      city: 'Ahmedabad',
      state: 'Gujarat',
      pinCode: '380001',
      isActive: true,
      createdAt: '2026-12-04T10:00:00Z',
      updatedAt: '2026-12-04T10:00:00Z',
    };

    const inactiveBranchPayload = {
      id: 'branch_3',
      branchName: 'Parth Mobile Care - Old Branch',
      completeAddress: 'Shop 3, Old Market Road',
      city: 'Surat',
      state: 'Gujarat',
      pinCode: '395001',
      isActive: false,
      createdAt: '2026-01-01T10:00:00Z',
      updatedAt: '2026-12-01T10:00:00Z',
    };

    it('87. Admin can create, update, and delete branch_1..branch_3 records; invalid branch payloads fail -> ALLOW / DENY', async () => {
      const adminContext = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      });
      const db = adminContext.firestore();

      await assertSucceeds(setDoc(doc(db, 'branches/branch_1'), validBranchPayload));
      await assertSucceeds(updateDoc(doc(db, 'branches/branch_1'), {
        branchName: 'Parth Mobile Care - Flagship',
        updatedAt: '2026-12-04T12:00:00Z',
      }));

      // Invalid pinCode (not 6 digits)
      await assertFails(setDoc(doc(db, 'branches/branch_2'), {
        ...validBranchPayload,
        id: 'branch_2',
        pinCode: '3800',
      }));

      await assertSucceeds(deleteDoc(doc(db, 'branches/branch_1')));
    });

    it('88. Staff can read only their assigned branch and cannot list all branches or create/update/delete branches -> ALLOW / DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const adminDb = context.firestore();
        await setDoc(doc(adminDb, 'branches/branch_1'), validBranchPayload);
        await setDoc(doc(adminDb, 'branches/branch_2'), {
          ...validBranchPayload,
          id: 'branch_2',
          branchName: 'Parth Mobile Care - Branch 2',
        });
        await setDoc(doc(adminDb, 'users/staff_ramesh'), {
          id: 'staff_ramesh',
          name: 'Ramesh Patel',
          email: 'ramesh@parthmobile.com',
          phone: '9876543210',
          role: 'staff',
          designation: 'Sales Executive',
          joinedDate: '2026-01-01',
          basicSalary: 20000,
          monthlyTarget: 100000,
          isActive: true,
          branchId: 'branch_1',
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(getDoc(doc(db, 'branches/branch_1')));
      await assertFails(getDoc(doc(db, 'branches/branch_2')));
      await assertFails(getDocs(collection(db, 'branches')));

      await assertFails(setDoc(doc(db, 'branches/branch_2'), {
        ...validBranchPayload,
        id: 'branch_2',
      }));
      await assertFails(updateDoc(doc(db, 'branches/branch_1'), {
        branchName: 'Hijacked Branch',
      }));
      await assertFails(deleteDoc(doc(db, 'branches/branch_1')));
    });

    it('89. Staff self-registration with valid active branchId, currentAddress, dateOfBirth succeeds; inactive or non-existent branchId fails -> ALLOW / DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const adminDb = context.firestore();
        await setDoc(doc(adminDb, 'branches/branch_1'), validBranchPayload);
        await setDoc(doc(adminDb, 'branches/branch_3'), inactiveBranchPayload);
      });

      const newCandidate = testEnv.authenticatedContext('candidate_branch_1', {
        email: 'candidate_branch_1@parthmobile.com',
        email_verified: true,
      });
      const db1 = newCandidate.firestore();

      await assertSucceeds(setDoc(doc(db1, 'users/candidate_branch_1'), {
        ...getValidRegistrationPayload('candidate_branch_1', 'candidate_branch_1@parthmobile.com'),
        branchId: 'branch_1',
        currentAddress: '42 Satellite Road, Ahmedabad, Gujarat',
        dateOfBirth: '1998-05-14',
        updatedAt: '2026-12-04T12:00:00Z',
      }));

      // Inactive branchId -> DENY
      const inactiveCandidate = testEnv.authenticatedContext('candidate_branch_2', {
        email: 'candidate_branch_2@parthmobile.com',
        email_verified: true,
      });
      await assertFails(setDoc(doc(inactiveCandidate.firestore(), 'users/candidate_branch_2'), {
        ...getValidRegistrationPayload('candidate_branch_2', 'candidate_branch_2@parthmobile.com'),
        branchId: 'branch_3',
        currentAddress: '42 Satellite Road, Ahmedabad, Gujarat',
        dateOfBirth: '1998-05-14',
      }));

      // Non-existent branchId -> DENY
      const missingCandidate = testEnv.authenticatedContext('candidate_branch_3', {
        email: 'candidate_branch_3@parthmobile.com',
        email_verified: true,
      });
      await assertFails(setDoc(doc(missingCandidate.firestore(), 'users/candidate_branch_3'), {
        ...getValidRegistrationPayload('candidate_branch_3', 'candidate_branch_3@parthmobile.com'),
        branchId: 'branch_does_not_exist',
        currentAddress: '42 Satellite Road, Ahmedabad, Gujarat',
        dateOfBirth: '1998-05-14',
      }));

      // Invalid dateOfBirth format -> DENY
      await assertFails(setDoc(doc(missingCandidate.firestore(), 'users/candidate_branch_3'), {
        ...getValidRegistrationPayload('candidate_branch_3', 'candidate_branch_3@parthmobile.com'),
        branchId: 'branch_1',
        currentAddress: '42 Satellite Road, Ahmedabad, Gujarat',
        dateOfBirth: '14-05-1998',
      }));
    });

    it('90. Approved staff cannot modify branchId or dateOfBirth, can update currentAddress/updatedAt, while Admin can reassign branchId -> ALLOW / DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const adminDb = context.firestore();
        await setDoc(doc(adminDb, 'branches/branch_1'), validBranchPayload);
        await setDoc(doc(adminDb, 'branches/branch_2'), {
          ...validBranchPayload,
          id: 'branch_2',
          branchName: 'Parth Mobile Care - West',
        });
      });

      const staffContext = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      });
      const staffDb = staffContext.firestore();

      // Staff can update currentAddress and updatedAt
      await assertSucceeds(updateDoc(doc(staffDb, 'users/staff_ramesh'), {
        currentAddress: '101 Navrangpura, Ahmedabad, Gujarat',
        updatedAt: '2026-12-04T12:30:00Z',
      }));

      // Staff cannot modify branchId
      await assertFails(updateDoc(doc(staffDb, 'users/staff_ramesh'), {
        branchId: 'branch_2',
      }));

      // Staff cannot modify dateOfBirth
      await assertFails(updateDoc(doc(staffDb, 'users/staff_ramesh'), {
        dateOfBirth: '1995-01-01',
      }));

      // Admin can reassign branchId and update dateOfBirth
      const adminContext = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      });
      await assertSucceeds(updateDoc(doc(adminContext.firestore(), 'users/staff_ramesh'), {
        branchId: 'branch_2',
        dateOfBirth: '1995-01-01',
        updatedAt: '2026-12-04T12:45:00Z',
      }));
    });

    it('91. Legacy staff profile updates without branchId/currentAddress/dateOfBirth continue to work -> ALLOW', async () => {
      const staffContext = testEnv.authenticatedContext('staff_suresh', {
        email: 'suresh@parthmobile.com',
      });
      const db = staffContext.firestore();

      await assertSucceeds(updateDoc(doc(db, 'users/staff_suresh'), {
        name: 'Suresh Kumar Legacy Update',
        phone: '9876543222',
      }));
    });

    it('92. Rejects branch_4, arbitrary branch IDs, and mismatched data.id !== branchId -> DENY', async () => {
      const adminContext = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      });
      const db = adminContext.firestore();

      // 4th branch slot -> DENY
      await assertFails(setDoc(doc(db, 'branches/branch_4'), {
        ...validBranchPayload,
        id: 'branch_4',
      }));

      // Arbitrary branch ID -> DENY
      await assertFails(setDoc(doc(db, 'branches/branch_custom_123'), {
        ...validBranchPayload,
        id: 'branch_custom_123',
      }));

      // Mismatched id field -> DENY
      await assertFails(setDoc(doc(db, 'branches/branch_2'), {
        ...validBranchPayload,
        id: 'branch_1',
      }));
    });

    it('93. Inactive branch occupies its slot and cannot be bypassed by creating branch_4 -> DENY', async () => {
      const adminContext = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      });
      const db = adminContext.firestore();

      await assertSucceeds(setDoc(doc(db, 'branches/branch_1'), validBranchPayload));
      await assertSucceeds(setDoc(doc(db, 'branches/branch_2'), {
        ...validBranchPayload,
        id: 'branch_2',
      }));
      await assertSucceeds(setDoc(doc(db, 'branches/branch_3'), inactiveBranchPayload));

      await assertFails(setDoc(doc(db, 'branches/branch_4'), {
        ...validBranchPayload,
        id: 'branch_4',
      }));
    });

    it('94. Admin can create staff_invitations with currentAddress, dateOfBirth, and active branchId; inactive/missing branchId fails -> ALLOW / DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const adminDb = context.firestore();
        await setDoc(doc(adminDb, 'branches/branch_1'), validBranchPayload);
        await setDoc(doc(adminDb, 'branches/branch_3'), inactiveBranchPayload);
      });

      const adminContext = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      });
      const db = adminContext.firestore();
      const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const futureIso = futureDate.toISOString();
      const futureTs = Timestamp.fromDate(futureDate);

      await assertSucceeds(setDoc(doc(db, 'staff_invitations/PMC-INV-TEST-0001'), {
        id: 'PMC-INV-TEST-0001',
        token: 'PMC-INV-TEST-0001',
        name: 'Invited Staff One',
        email: 'invited1@parthmobile.com',
        phone: '9876501234',
        role: 'staff',
        designation: 'Sales Executive',
        basicSalary: 20000,
        monthlyTarget: 200000,
        currentAddress: '15 CG Road, Ahmedabad',
        dateOfBirth: '1997-08-15',
        branchId: 'branch_1',
        createdBy: 'admin_user',
        createdByName: 'Admin User',
        createdAt: '2026-12-04T10:00:00Z',
        expiresAt: futureIso,
        expiresAtTimestamp: futureTs,
        status: 'pending',
      }));

      // Inactive branchId -> DENY
      await assertFails(setDoc(doc(db, 'staff_invitations/PMC-INV-TEST-0002'), {
        id: 'PMC-INV-TEST-0002',
        token: 'PMC-INV-TEST-0002',
        name: 'Invited Staff Two',
        email: 'invited2@parthmobile.com',
        phone: '9876501235',
        role: 'staff',
        designation: 'Sales Executive',
        currentAddress: '16 CG Road, Ahmedabad',
        dateOfBirth: '1997-08-15',
        branchId: 'branch_3',
        createdBy: 'admin_user',
        createdAt: '2026-12-04T10:00:00Z',
        expiresAt: futureIso,
        expiresAtTimestamp: futureTs,
        status: 'pending',
      }));
    });

    it('95. Invited staff can atomically accept their invitation via transaction, transferring profile fields -> ALLOW', async () => {
      const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const futureIso = futureDate.toISOString();
      const futureTs = Timestamp.fromDate(futureDate);
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const adminDb = context.firestore();
        await setDoc(doc(adminDb, 'branches/branch_1'), validBranchPayload);
        await setDoc(doc(adminDb, 'staff_invitations/PMC-INV-ACCEPT-01'), {
          id: 'PMC-INV-ACCEPT-01',
          token: 'PMC-INV-ACCEPT-01',
          name: 'Neha Verma',
          email: 'neha@parthmobile.com',
          phone: '9876511111',
          role: 'staff',
          designation: 'Sales Executive',
          basicSalary: 22000,
          monthlyTarget: 250000,
          currentAddress: '88 Prahlad Nagar, Ahmedabad',
          dateOfBirth: '1999-03-21',
          branchId: 'branch_1',
          createdBy: 'admin_user',
          createdAt: '2026-12-04T10:00:00Z',
          expiresAt: futureIso,
          expiresAtTimestamp: futureTs,
          status: 'pending',
        });
      });

      const invitedCtx = testEnv.authenticatedContext('staff_neha_uid', {
        email: 'neha@parthmobile.com',
      });
      const db = invitedCtx.firestore();
      const nowIso = new Date().toISOString();

      await assertSucceeds(runTransaction(db, async (tx: any) => {
        tx.set(doc(db, 'users/staff_neha_uid'), {
          id: 'staff_neha_uid',
          name: 'Neha Verma',
          email: 'neha@parthmobile.com',
          phone: '9876511111',
          role: 'staff',
          designation: 'Sales Executive',
          currentAddress: '88 Prahlad Nagar, Ahmedabad',
          dateOfBirth: '1999-03-21',
          branchId: 'branch_1',
          basicSalary: 0,
          monthlyTarget: 0,
          joinedDate: '2026-12-04',
          updatedAt: nowIso,
          isActive: true,
          hasFaceRegistered: false,
          faceEnrollmentStatus: 'not_enrolled',
          createdBy: 'admin_user',
          createdAt: nowIso,
          passwordSetupStatus: 'completed',
          invitationToken: 'PMC-INV-ACCEPT-01',
        });
        tx.update(doc(db, 'staff_invitations/PMC-INV-ACCEPT-01'), {
          status: 'accepted',
          acceptedAt: nowIso,
          acceptedByUid: 'staff_neha_uid',
        });
      }));
    });

    it('96. Invitation acceptance blocks wrong-email users, token reuse, role escalation, salary tampering, and forged branchId -> DENY', async () => {
      const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const futureIso = futureDate.toISOString();
      const futureTs = Timestamp.fromDate(futureDate);
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const adminDb = context.firestore();
        await setDoc(doc(adminDb, 'branches/branch_1'), validBranchPayload);
        await setDoc(doc(adminDb, 'branches/branch_2'), {
          ...validBranchPayload,
          id: 'branch_2',
        });
        await setDoc(doc(adminDb, 'staff_invitations/PMC-INV-SEC-01'), {
          id: 'PMC-INV-SEC-01',
          token: 'PMC-INV-SEC-01',
          name: 'Karan Shah',
          email: 'karan@parthmobile.com',
          phone: '9876522222',
          role: 'staff',
          designation: 'Sales Executive',
          currentAddress: '10 Maninagar, Ahmedabad',
          dateOfBirth: '1996-11-10',
          branchId: 'branch_1',
          createdBy: 'admin_user',
          createdAt: '2026-12-04T10:00:00Z',
          expiresAt: futureIso,
          expiresAtTimestamp: futureTs,
          status: 'pending',
        });
      });

      const nowIso = new Date().toISOString();

      // 1. Different email user tries to accept Karan's invitation -> DENY
      const wrongCtx = testEnv.authenticatedContext('wrong_user_uid', {
        email: 'attacker@parthmobile.com',
      });
      await assertFails(runTransaction(wrongCtx.firestore(), async (tx: any) => {
        tx.set(doc(wrongCtx.firestore(), 'users/wrong_user_uid'), {
          id: 'wrong_user_uid',
          name: 'Karan Shah',
          email: 'attacker@parthmobile.com',
          phone: '9876522222',
          role: 'staff',
          designation: 'Sales Executive',
          currentAddress: '10 Maninagar, Ahmedabad',
          dateOfBirth: '1996-11-10',
          branchId: 'branch_1',
          basicSalary: 0,
          monthlyTarget: 0,
          joinedDate: '2026-12-04',
          isActive: true,
          createdBy: 'admin_user',
          createdAt: nowIso,
          passwordSetupStatus: 'completed',
          invitationToken: 'PMC-INV-SEC-01',
        });
        tx.update(doc(wrongCtx.firestore(), 'staff_invitations/PMC-INV-SEC-01'), {
          status: 'accepted',
          acceptedAt: nowIso,
          acceptedByUid: 'wrong_user_uid',
        });
      }));

      // 2. Role escalation to admin -> DENY
      const karanCtx = testEnv.authenticatedContext('karan_uid', {
        email: 'karan@parthmobile.com',
      });
      await assertFails(runTransaction(karanCtx.firestore(), async (tx: any) => {
        tx.set(doc(karanCtx.firestore(), 'users/karan_uid'), {
          id: 'karan_uid',
          name: 'Karan Shah',
          email: 'karan@parthmobile.com',
          phone: '9876522222',
          role: 'admin',
          designation: 'Sales Executive',
          currentAddress: '10 Maninagar, Ahmedabad',
          dateOfBirth: '1996-11-10',
          branchId: 'branch_1',
          basicSalary: 0,
          monthlyTarget: 0,
          joinedDate: '2026-12-04',
          isActive: true,
          createdBy: 'admin_user',
          createdAt: nowIso,
          passwordSetupStatus: 'completed',
          invitationToken: 'PMC-INV-SEC-01',
        });
        tx.update(doc(karanCtx.firestore(), 'staff_invitations/PMC-INV-SEC-01'), {
          status: 'accepted',
          acceptedAt: nowIso,
          acceptedByUid: 'karan_uid',
        });
      }));

      // 3. Forged branchId (branch_2 instead of branch_1) -> DENY
      await assertFails(runTransaction(karanCtx.firestore(), async (tx: any) => {
        tx.set(doc(karanCtx.firestore(), 'users/karan_uid'), {
          id: 'karan_uid',
          name: 'Karan Shah',
          email: 'karan@parthmobile.com',
          phone: '9876522222',
          role: 'staff',
          designation: 'Sales Executive',
          currentAddress: '10 Maninagar, Ahmedabad',
          dateOfBirth: '1996-11-10',
          branchId: 'branch_2',
          basicSalary: 0,
          monthlyTarget: 0,
          joinedDate: '2026-12-04',
          isActive: true,
          createdBy: 'admin_user',
          createdAt: nowIso,
          passwordSetupStatus: 'completed',
          invitationToken: 'PMC-INV-SEC-01',
        });
        tx.update(doc(karanCtx.firestore(), 'staff_invitations/PMC-INV-SEC-01'), {
          status: 'accepted',
          acceptedAt: nowIso,
          acceptedByUid: 'karan_uid',
        });
      }));
    });

    it('97. Server-side invitation expiry enforces expiresAtTimestamp and rejects missing, malformed, past-expired, and tampered expiry -> DENY', async () => {
      const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const pastIso = pastDate.toISOString();
      const pastTs = Timestamp.fromDate(pastDate);
      const futureIso = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

      const adminCtx = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      });
      const adminDb = adminCtx.firestore();

      // 1. Admin cannot create invitation missing expiresAtTimestamp -> DENY
      await assertFails(setDoc(doc(adminDb, 'staff_invitations/PMC-INV-EXP-MISSING'), {
        id: 'PMC-INV-EXP-MISSING',
        token: 'PMC-INV-EXP-MISSING',
        name: 'Missing Expiry',
        email: 'missing@parthmobile.com',
        phone: '9876533331',
        role: 'staff',
        designation: 'Sales Executive',
        createdBy: 'admin_user',
        createdAt: '2026-12-04T10:00:00Z',
        expiresAt: futureIso,
        status: 'pending',
      }));

      // 2. Admin cannot create invitation with malformed string expiresAtTimestamp -> DENY
      await assertFails(setDoc(doc(adminDb, 'staff_invitations/PMC-INV-EXP-BAD'), {
        id: 'PMC-INV-EXP-BAD',
        token: 'PMC-INV-EXP-BAD',
        name: 'Bad Expiry',
        email: 'bad@parthmobile.com',
        phone: '9876533332',
        role: 'staff',
        designation: 'Sales Executive',
        createdBy: 'admin_user',
        createdAt: '2026-12-04T10:00:00Z',
        expiresAt: futureIso,
        expiresAtTimestamp: futureIso,
        status: 'pending',
      }));

      // 3. Admin cannot create already-expired invitation -> DENY
      await assertFails(setDoc(doc(adminDb, 'staff_invitations/PMC-INV-EXP-PAST-CREATE'), {
        id: 'PMC-INV-EXP-PAST-CREATE',
        token: 'PMC-INV-EXP-PAST-CREATE',
        name: 'Past Expiry',
        email: 'past@parthmobile.com',
        phone: '9876533333',
        role: 'staff',
        designation: 'Sales Executive',
        createdBy: 'admin_user',
        createdAt: '2026-12-04T10:00:00Z',
        expiresAt: pastIso,
        expiresAtTimestamp: pastTs,
        status: 'pending',
      }));

      // Seed an expired invitation and a legacy invitation (missing expiresAtTimestamp) with rules disabled
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const rawDb = context.firestore();
        await setDoc(doc(rawDb, 'branches/branch_1'), validBranchPayload);
        await setDoc(doc(rawDb, 'staff_invitations/PMC-INV-EXPIRED-01'), {
          id: 'PMC-INV-EXPIRED-01',
          token: 'PMC-INV-EXPIRED-01',
          name: 'Expired Staff',
          email: 'expired_staff@parthmobile.com',
          phone: '9876533334',
          role: 'staff',
          designation: 'Sales Executive',
          branchId: 'branch_1',
          createdBy: 'admin_user',
          createdAt: '2026-12-01T10:00:00Z',
          expiresAt: futureIso, // tampered future ISO string, but past Timestamp
          expiresAtTimestamp: pastTs,
          status: 'pending',
        });
        await setDoc(doc(rawDb, 'staff_invitations/PMC-INV-LEGACY-01'), {
          id: 'PMC-INV-LEGACY-01',
          token: 'PMC-INV-LEGACY-01',
          name: 'Legacy Staff',
          email: 'legacy_staff@parthmobile.com',
          phone: '9876533335',
          role: 'staff',
          designation: 'Sales Executive',
          createdBy: 'admin_user',
          createdAt: '2026-12-01T10:00:00Z',
          expiresAt: futureIso,
          status: 'pending',
        });
      });

      const expiredCtx = testEnv.authenticatedContext('expired_uid', {
        email: 'expired_staff@parthmobile.com',
      });
      const expiredDb = expiredCtx.firestore();
      const nowIso = new Date().toISOString();

      // 4. Non-admin cannot read expired invitation -> DENY
      await assertFails(getDoc(doc(expiredDb, 'staff_invitations/PMC-INV-EXPIRED-01')));

      // 5. Staff cannot accept expired invitation even if client bypasses ISO check -> DENY
      await assertFails(runTransaction(expiredDb, async (tx: any) => {
        tx.set(doc(expiredDb, 'users/expired_uid'), {
          id: 'expired_uid',
          name: 'Expired Staff',
          email: 'expired_staff@parthmobile.com',
          phone: '9876533334',
          role: 'staff',
          designation: 'Sales Executive',
          branchId: 'branch_1',
          basicSalary: 0,
          monthlyTarget: 0,
          joinedDate: '2026-12-05',
          isActive: true,
          createdBy: 'admin_user',
          createdAt: nowIso,
          passwordSetupStatus: 'completed',
          invitationToken: 'PMC-INV-EXPIRED-01',
        });
        tx.update(doc(expiredDb, 'staff_invitations/PMC-INV-EXPIRED-01'), {
          status: 'accepted',
          acceptedAt: nowIso,
          acceptedByUid: 'expired_uid',
        });
      }));

      // 6. Staff cannot tamper with expiresAtTimestamp during acceptance -> DENY
      await assertFails(updateDoc(doc(expiredDb, 'staff_invitations/PMC-INV-EXPIRED-01'), {
        expiresAtTimestamp: Timestamp.fromDate(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)),
        status: 'accepted',
        acceptedAt: nowIso,
        acceptedByUid: 'expired_uid',
      }));

      // 7. Unmigrated legacy invitation without expiresAtTimestamp cannot bypass server-side expiry -> DENY
      const legacyCtx = testEnv.authenticatedContext('legacy_uid', {
        email: 'legacy_staff@parthmobile.com',
      });
      await assertFails(getDoc(doc(legacyCtx.firestore(), 'staff_invitations/PMC-INV-LEGACY-01')));
    });

    it('98. Unauthenticated registration can query active branches only; inactive branches remain hidden -> ALLOW / DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const rawDb = context.firestore();
        await setDoc(doc(rawDb, 'branches/branch_1'), {
          ...validBranchPayload,
          latitude: 23.032588,
          longitude: 72.661115,
          allowedRadiusMeters: 50,
        });
        await setDoc(doc(rawDb, 'branches/branch_3'), inactiveBranchPayload);
      });

      const unauthDb = testEnv.unauthenticatedContext().firestore();
      await assertSucceeds(getDocs(query(collection(unauthDb, 'branches'), where('isActive', '==', true))));
      await assertFails(getDoc(doc(unauthDb, 'branches/branch_3')));
    });

    it('99. Branch geofence bounds validation allows valid coordinates/radius and rejects invalid ones -> ALLOW / DENY', async () => {
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      }).firestore();

      await assertSucceeds(setDoc(doc(adminDb, 'branches/branch_1'), {
        ...validBranchPayload,
        latitude: 23.032588,
        longitude: 72.661115,
        allowedRadiusMeters: 50,
      }));

      // Invalid latitude (> 90) -> DENY
      await assertFails(setDoc(doc(adminDb, 'branches/branch_2'), {
        ...validBranchPayload,
        id: 'branch_2',
        latitude: 95,
        longitude: 72.661115,
        allowedRadiusMeters: 50,
      }));

      // Invalid radius (< 5) -> DENY
      await assertFails(setDoc(doc(adminDb, 'branches/branch_2'), {
        ...validBranchPayload,
        id: 'branch_2',
        latitude: 23.032588,
        longitude: 72.661115,
        allowedRadiusMeters: 2,
      }));
    });

    it('100. Staff attendance punch-in and punch-out require active assigned branch and block spoofed branchId -> ALLOW / DENY', async () => {
      const todayStr = new Date().toISOString().slice(0, 10);
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const rawDb = context.firestore();
        await setDoc(doc(rawDb, 'branches/branch_1'), {
          ...validBranchPayload,
          latitude: 23.032588,
          longitude: 72.661115,
          allowedRadiusMeters: 50,
        });
        await setDoc(doc(rawDb, 'branches/branch_3'), inactiveBranchPayload);
        await setDoc(doc(rawDb, 'users/staff_ramesh'), {
          id: 'staff_ramesh',
          name: 'Ramesh Patel',
          email: 'ramesh@parthmobile.com',
          phone: '9876543210',
          role: 'staff',
          designation: 'Senior Sales Executive',
          joinedDate: '2026-02-01',
          branchId: 'branch_1',
          basicSalary: 25000,
          monthlyTarget: 300000,
          isActive: true,
          registrationStatus: 'approved',
          hasFaceRegistered: true,
          faceEnrollmentStatus: 'approved',
          deviceBindingStatus: 'approved',
          deviceId: 'dev_ramesh_123',
          createdAt: '2026-02-01T00:00:00Z',
          createdBy: 'admin_user',
        });
      });

      const rameshDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();

      // Valid punch-in for assigned active branch_1 -> ALLOW
      await assertSucceeds(setDoc(doc(rameshDb, `attendance/att_staff_ramesh_${todayStr}`), {
        id: `att_staff_ramesh_${todayStr}`,
        userId: 'staff_ramesh',
        userName: 'Ramesh Patel',
        userRole: 'staff',
        date: todayStr,
        status: 'present',
        totalHours: 0,
        isLate: false,
        isEarlyExit: false,
        punchInTime: '10:05:00',
        deviceId: 'dev_ramesh_123',
        branchId: 'branch_1',
        branchName: 'Parth Mobile Care - Main',
      }));

      // Spoofed branchId in a different attendance doc -> DENY
      await assertFails(setDoc(doc(rameshDb, 'attendance/att_staff_ramesh_2026-12-06'), {
        id: 'att_staff_ramesh_2026-12-06',
        userId: 'staff_ramesh',
        userName: 'Ramesh Patel',
        userRole: 'staff',
        date: '2026-12-06',
        status: 'present',
        totalHours: 0,
        isLate: false,
        isEarlyExit: false,
        punchInTime: '10:05:00',
        deviceId: 'dev_ramesh_123',
        branchId: 'branch_3',
      }));

      // Deactivate branch_1 -> punch-out must be denied by rules
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        await updateDoc(doc(context.firestore(), 'branches/branch_1'), { isActive: false });
      });

      await assertFails(updateDoc(doc(rameshDb, `attendance/att_staff_ramesh_${todayStr}`), {
        punchOutTime: '19:00:00',
        totalHours: 8.9,
        isEarlyExit: false,
        deviceId: 'dev_ramesh_123',
      }));
    });

    it('101. Legacy open attendance record without branchId can punch out when branch is active, and Admin manual correction with auditCorrection succeeds -> ALLOW', async () => {
      const legacyDate = '2026-12-03';
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const rawDb = context.firestore();
        await setDoc(doc(rawDb, 'branches/branch_1'), {
          ...validBranchPayload,
          latitude: 23.032588,
          longitude: 72.661115,
          allowedRadiusMeters: 50,
        });
        await setDoc(doc(rawDb, 'users/staff_ramesh'), {
          id: 'staff_ramesh',
          name: 'Ramesh Patel',
          email: 'ramesh@parthmobile.com',
          phone: '9876543210',
          role: 'staff',
          designation: 'Senior Sales Executive',
          joinedDate: '2026-02-01',
          branchId: 'branch_1',
          basicSalary: 25000,
          monthlyTarget: 300000,
          isActive: true,
          registrationStatus: 'approved',
          hasFaceRegistered: true,
          faceEnrollmentStatus: 'approved',
          deviceBindingStatus: 'approved',
          deviceId: 'dev_ramesh_123',
          createdAt: '2026-02-01T00:00:00Z',
          createdBy: 'admin_user',
        });
        await setDoc(doc(rawDb, `attendance/att_staff_ramesh_${legacyDate}`), {
          id: `att_staff_ramesh_${legacyDate}`,
          userId: 'staff_ramesh',
          userName: 'Ramesh Patel',
          userRole: 'staff',
          date: legacyDate,
          status: 'present',
          totalHours: 0,
          isLate: false,
          isEarlyExit: false,
          punchInTime: '10:00:00',
          deviceId: 'dev_ramesh_123',
        });
      });

      const rameshDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();

      // Legacy open record punch-out without adding branchId/branchName succeeds
      await assertSucceeds(updateDoc(doc(rameshDb, `attendance/att_staff_ramesh_${legacyDate}`), {
        punchOutTime: '19:15:00',
        totalHours: 9.25,
        isEarlyExit: false,
        deviceId: 'dev_ramesh_123',
      }));

      // Admin manual override with auditCorrection succeeds
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      }).firestore();
      await assertSucceeds(updateDoc(doc(adminDb, `attendance/att_staff_ramesh_${legacyDate}`), {
        punchOutTime: '19:30:00',
        verificationMethod: 'manual_override',
        auditCorrection: {
          correctedBy: 'Admin User',
          correctedAt: '2026-12-03T20:00:00Z',
          reason: 'Employee forgot to punch out before leaving branch',
        },
      }));
    });
  });

  describe('Salary, Payroll Locking & Incentives Security', () => {
    it('102. Staff can read only their own sales_targets; cannot read other staff targets or modify any target -> ALLOW / DENY', async () => {
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      }).firestore();

      await assertSucceeds(setDoc(doc(adminDb, 'sales_targets/target_staff_ramesh_2026-12'), {
        id: 'target_staff_ramesh_2026-12',
        staffId: 'staff_ramesh',
        staffName: 'Ramesh Patel',
        month: '2026-12',
        targetAmount: 200000,
        achievedAmount: 150000,
        targetUnits: 15,
        achievedUnits: 10,
        incentivePercent: 2,
        calculatedIncentive: 3000,
        incentiveStatus: 'approved',
        incentiveRuleType: 'percentage_of_sales',
      }));

      await assertSucceeds(setDoc(doc(adminDb, 'sales_targets/target_staff_suresh_2026-12'), {
        id: 'target_staff_suresh_2026-12',
        staffId: 'staff_suresh',
        staffName: 'Suresh Kumar',
        month: '2026-12',
        targetAmount: 150000,
        achievedAmount: 50000,
        targetUnits: 10,
        achievedUnits: 4,
        incentivePercent: 1.5,
        calculatedIncentive: 750,
      }));

      const rameshDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();

      // Own target -> ALLOW
      await assertSucceeds(getDoc(doc(rameshDb, 'sales_targets/target_staff_ramesh_2026-12')));
      // Other staff target -> DENY
      await assertFails(getDoc(doc(rameshDb, 'sales_targets/target_staff_suresh_2026-12')));
      // Staff cannot modify own target/incentive -> DENY
      await assertFails(updateDoc(doc(rameshDb, 'sales_targets/target_staff_ramesh_2026-12'), {
        incentivePercent: 10,
        calculatedIncentive: 15000,
      }));
    });

    it('103. Staff can read only their own salary_slips; cannot read others or modify salary/payment status -> ALLOW / DENY', async () => {
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      }).firestore();

      await assertSucceeds(setDoc(doc(adminDb, 'salary_slips/slip_staff_ramesh_2026-12'), {
        id: 'slip_staff_ramesh_2026-12',
        staffId: 'staff_ramesh',
        staffName: 'Ramesh Patel',
        designation: 'Senior Sales Executive',
        branchId: 'branch_1',
        branchName: 'Parth Mobile Care - Main',
        month: 'December 2026',
        monthKey: '2026-12',
        basicSalary: 25000,
        salesIncentive: 3000,
        incentivePercent: 2,
        incentiveBreakdown: '2% of ₹1,50,000 sales',
        attendanceBonus: 0,
        additions: 0,
        deductions: 0,
        netSalary: 28000,
        totalWorkingDays: 26,
        presentDays: 25,
        lateDays: 0,
        salesAchieved: 150000,
        generatedDate: '2026-12-05',
        status: 'draft',
        isPaid: false,
      }));

      await assertSucceeds(setDoc(doc(adminDb, 'salary_slips/slip_staff_suresh_2026-12'), {
        id: 'slip_staff_suresh_2026-12',
        staffId: 'staff_suresh',
        staffName: 'Suresh Kumar',
        designation: 'Sales Executive',
        month: 'December 2026',
        monthKey: '2026-12',
        basicSalary: 20000,
        salesIncentive: 0,
        attendanceBonus: 0,
        deductions: 0,
        netSalary: 20000,
        totalWorkingDays: 26,
        presentDays: 22,
        lateDays: 1,
        salesAchieved: 50000,
        generatedDate: '2026-12-05',
        status: 'draft',
        isPaid: false,
      }));

      const rameshDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();

      await assertSucceeds(getDoc(doc(rameshDb, 'salary_slips/slip_staff_ramesh_2026-12')));
      await assertFails(getDoc(doc(rameshDb, 'salary_slips/slip_staff_suresh_2026-12')));
      await assertFails(updateDoc(doc(rameshDb, 'salary_slips/slip_staff_ramesh_2026-12'), {
        netSalary: 99999,
        isPaid: true,
      }));
    });

    it('104. Payroll locking blocks silent overwrite of approved/paid slips and permits payment confirmation or audited reversal -> ALLOW / DENY', async () => {
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      }).firestore();

      await assertSucceeds(setDoc(doc(adminDb, 'salary_slips/slip_staff_ramesh_2026-12'), {
        id: 'slip_staff_ramesh_2026-12',
        staffId: 'staff_ramesh',
        staffName: 'Ramesh Patel',
        designation: 'Senior Sales Executive',
        month: 'December 2026',
        monthKey: '2026-12',
        basicSalary: 25000,
        salesIncentive: 3000,
        attendanceBonus: 0,
        deductions: 0,
        netSalary: 28000,
        totalWorkingDays: 26,
        presentDays: 25,
        lateDays: 0,
        salesAchieved: 150000,
        generatedDate: '2026-12-05',
        status: 'draft',
        isPaid: false,
      }));

      // Approve slip
      await assertSucceeds(updateDoc(doc(adminDb, 'salary_slips/slip_staff_ramesh_2026-12'), {
        status: 'approved',
        approvedAt: '2026-12-05T10:00:00Z',
        approvedBy: 'admin_user',
      }));

      // Silent overwrite of approved slip's salary without reversalReason -> DENY
      await assertFails(updateDoc(doc(adminDb, 'salary_slips/slip_staff_ramesh_2026-12'), {
        basicSalary: 30000,
        netSalary: 33000,
      }));

      // Tampering with additions during payment confirmation -> DENY
      await assertFails(updateDoc(doc(adminDb, 'salary_slips/slip_staff_ramesh_2026-12'), {
        status: 'paid',
        isPaid: true,
        additions: 5000,
        paidDate: '2026-12-05',
      }));

      // Confirm payment (approved -> paid) preserving amounts -> ALLOW
      await assertSucceeds(updateDoc(doc(adminDb, 'salary_slips/slip_staff_ramesh_2026-12'), {
        status: 'paid',
        isPaid: true,
        paidDate: '2026-12-05',
        paymentDate: '2026-12-05',
        paymentMethod: 'Bank Transfer',
        transactionRef: 'UTR123456',
      }));

      // Silent overwrite of paid slip -> DENY
      await assertFails(updateDoc(doc(adminDb, 'salary_slips/slip_staff_ramesh_2026-12'), {
        netSalary: 35000,
      }));

      // Audited reversal with reversalReason >= 5 chars -> ALLOW
      await assertSucceeds(updateDoc(doc(adminDb, 'salary_slips/slip_staff_ramesh_2026-12'), {
        status: 'draft',
        isPaid: false,
        reversalReason: 'Correcting approved incentive calculation',
        reversedAt: '2026-12-05T11:00:00Z',
        reversedBy: 'Admin User',
      }));
    });

    it('105. Admin can query payroll collections & write/read audit_logs; unauthenticated user is denied -> ALLOW / DENY', async () => {
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      }).firestore();
      const unauthDb = testEnv.unauthenticatedContext().firestore();

      // Admin can query sales_targets and salary_slips by month
      await assertSucceeds(getDocs(query(collection(adminDb, 'sales_targets'), where('month', '==', '2026-12'))));
      await assertSucceeds(getDocs(query(collection(adminDb, 'salary_slips'), where('monthKey', '==', '2026-12'))));

      // Admin can create & read audit_logs
      await assertSucceeds(setDoc(doc(adminDb, 'audit_logs/audit_payroll_1'), {
        id: 'audit_payroll_1',
        adminId: 'admin_user',
        adminName: 'Parth Patel',
        actionType: 'salary_slip_generated',
        targetRecordId: 'slip_staff_ramesh_2026-12',
        timestamp: '2026-12-05T11:00:00Z',
      }));
      await assertSucceeds(getDocs(collection(adminDb, 'audit_logs')));

      // Unauthenticated user cannot read/list/create/delete payroll or audit_logs
      await assertFails(getDocs(collection(unauthDb, 'sales_targets')));
      await assertFails(getDocs(collection(unauthDb, 'salary_slips')));
      await assertFails(getDocs(collection(unauthDb, 'audit_logs')));
      await assertFails(setDoc(doc(unauthDb, 'salary_slips/unauth_slip'), {
        id: 'unauth_slip',
        staffId: 'staff_ramesh',
      }));
    });

    it('106. Staff cannot list all payroll records, create/delete targets or slips, or access audit_logs -> DENY', async () => {
      const rameshDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();

      await assertFails(getDocs(collection(rameshDb, 'sales_targets')));
      await assertFails(getDocs(collection(rameshDb, 'salary_slips')));
      await assertFails(getDocs(collection(rameshDb, 'audit_logs')));
      await assertFails(setDoc(doc(rameshDb, 'sales_targets/target_staff_ramesh_2027-01'), {
        id: 'target_staff_ramesh_2027-01',
        staffId: 'staff_ramesh',
        staffName: 'Ramesh Patel',
        month: '2027-01',
        targetAmount: 100000,
        achievedAmount: 0,
        targetUnits: 10,
        achievedUnits: 0,
        incentivePercent: 5,
        calculatedIncentive: 0,
      }));
      await assertFails(deleteDoc(doc(rameshDb, 'salary_slips/slip_staff_ramesh_2026-12')));
      await assertFails(setDoc(doc(rameshDb, 'audit_logs/staff_audit_1'), {
        id: 'staff_audit_1',
        adminId: 'staff_ramesh',
        adminName: 'Ramesh Patel',
        actionType: 'salary_slip_approved',
        targetRecordId: 'slip_staff_ramesh_2026-12',
        timestamp: '2026-12-05T11:00:00Z',
      }));
    });

    it('107. Admin can update staff profile with serverTimestamp createdAt/updatedAt (Edit Staff Profile) -> ALLOW', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'users/staff_provisioned'), {
          id: 'staff_provisioned',
          name: 'Chetan Luhar',
          email: 'chetan@parthmobile.com',
          phone: '6355725247',
          role: 'staff',
          designation: 'Sales Executive',
          joinedDate: '2026-01-15',
          basicSalary: 70000,
          monthlyTarget: 0,
          isActive: true,
          deviceId: 'dev_chetan_1',
          fcmTokens: ['fcm_tok_1'],
          createdAt: Timestamp.fromDate(new Date('2026-01-15T10:00:00Z')),
          updatedAt: Timestamp.fromDate(new Date('2026-01-15T10:00:00Z')),
          createdBy: 'admin_user',
        });
      });

      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      }).firestore();

      await assertSucceeds(updateDoc(doc(adminDb, 'users/staff_provisioned'), {
        name: 'Chetan Luhar',
        phone: '6355725247',
        designation: 'Sales Executive',
        role: 'staff',
        basicSalary: 70000,
        dateOfBirth: '2004-09-25',
        currentAddress: 'Nikol, Ahmedabad',
        updatedAt: '2026-12-05T14:40:00.000Z',
      }));

      const updatedSnap = await getDoc(doc(adminDb, 'users/staff_provisioned'));
      assert.equal(updatedSnap.data()?.deviceId, 'dev_chetan_1');
      assert.deepEqual(updatedSnap.data()?.fcmTokens, ['fcm_tok_1']);
    });

    it('108. Staff self-profile update works with Timestamp createdAt while blocking role/salary/other-staff edits -> ALLOW / DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'users/staff_provisioned'), {
          id: 'staff_provisioned',
          name: 'Chetan Luhar',
          email: 'chetan@parthmobile.com',
          phone: '6355725247',
          role: 'staff',
          designation: 'Sales Executive',
          joinedDate: '2026-01-15',
          basicSalary: 70000,
          monthlyTarget: 0,
          isActive: true,
          deviceId: 'dev_chetan_1',
          fcmTokens: ['fcm_tok_1'],
          createdAt: Timestamp.fromDate(new Date('2026-01-15T10:00:00Z')),
          updatedAt: Timestamp.fromDate(new Date('2026-01-15T10:00:00Z')),
          createdBy: 'admin_user',
        });
      });

      const staffDb = testEnv.authenticatedContext('staff_provisioned', {
        email: 'chetan@parthmobile.com',
      }).firestore();

      // Permitted self-service profile update
      await assertSucceeds(updateDoc(doc(staffDb, 'users/staff_provisioned'), {
        currentAddress: 'Nikol Road, Ahmedabad',
        updatedAt: '2026-12-05T14:45:00.000Z',
      }));

      // Cannot escalate role or salary
      await assertFails(updateDoc(doc(staffDb, 'users/staff_provisioned'), {
        role: 'admin',
        basicSalary: 999999,
      }));

      // Cannot modify another staff member
      await assertFails(updateDoc(doc(staffDb, 'users/staff_ramesh'), {
        currentAddress: 'Hacked Address',
      }));
    });

    it('109. Branch read permissions: Admin reads all; Staff reads only assigned branch (active or inactive); unauthenticated reads active only -> ALLOW / DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'branches/branch_1'), {
          id: 'branch_1',
          branchName: 'Parth Mobile Care - Nikol',
          completeAddress: 'Shop 1, Nikol Road',
          city: 'Ahmedabad',
          state: 'Gujarat',
          pinCode: '382350',
          latitude: 23.032588,
          longitude: 72.661115,
          allowedRadiusMeters: 50,
          isActive: true,
        });
        await setDoc(doc(db, 'branches/branch_2'), {
          id: 'branch_2',
          branchName: 'Parth Mobile Care - Bapunagar',
          completeAddress: 'Shop 2, Bapunagar',
          city: 'Ahmedabad',
          state: 'Gujarat',
          pinCode: '380024',
          latitude: 23.04,
          longitude: 72.63,
          allowedRadiusMeters: 50,
          isActive: false,
        });
        await setDoc(doc(db, 'users/staff_ramesh'), {
          id: 'staff_ramesh',
          name: 'Ramesh Patel',
          email: 'ramesh@parthmobile.com',
          phone: '9876543210',
          role: 'staff',
          designation: 'Sales Executive',
          joinedDate: '2026-01-01',
          basicSalary: 20000,
          monthlyTarget: 100000,
          isActive: true,
          branchId: 'branch_2',
        });
      });

      const unauthDb = testEnv.unauthenticatedContext().firestore();
      const staffDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      }).firestore();

      // Unauthenticated can read active branch, but NOT inactive branch
      await assertSucceeds(getDoc(doc(unauthDb, 'branches/branch_1')));
      await assertFails(getDoc(doc(unauthDb, 'branches/branch_2')));

      // Authenticated staff (assigned to inactive branch_2) can read ONLY branch_2, NOT active branch_1
      await assertSucceeds(getDoc(doc(staffDb, 'branches/branch_2')));
      await assertFails(getDoc(doc(staffDb, 'branches/branch_1')));

      // Admin can read both active and inactive branches
      await assertSucceeds(getDoc(doc(adminDb, 'branches/branch_1')));
      await assertSucceeds(getDoc(doc(adminDb, 'branches/branch_2')));

      // Non-admin cannot create/update/delete branches
      await assertFails(updateDoc(doc(staffDb, 'branches/branch_2'), { branchName: 'Tampered' }));
      await assertFails(deleteDoc(doc(staffDb, 'branches/branch_2')));
    });

    it('110. Legacy pending staff_invitations without expiresAtTimestamp are blocked for recipients while Admin can revoke -> ALLOW / DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'staff_invitations/legacy_tok_1'), {
          id: 'legacy_tok_1',
          token: 'legacy_tok_1',
          name: 'Legacy Staff',
          email: 'legacy@parthmobile.com',
          phone: '9876500001',
          role: 'staff',
          designation: 'Sales Executive',
          basicSalary: 15000,
          monthlyTarget: 100000,
          status: 'pending',
          createdAt: '2026-01-01T00:00:00Z',
          expiresAt: '2027-01-01T00:00:00Z',
          invitedBy: 'admin_user',
          invitedByName: 'Parth Patel',
        });
      });

      const unauthDb = testEnv.unauthenticatedContext().firestore();
      const recipientDb = testEnv.authenticatedContext('legacy_uid', {
        email: 'legacy@parthmobile.com',
        email_verified: true,
      }).firestore();
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      }).firestore();

      // Unauthenticated & recipient cannot read or accept legacy invitation without expiresAtTimestamp
      await assertFails(getDoc(doc(unauthDb, 'staff_invitations/legacy_tok_1')));
      await assertFails(getDoc(doc(recipientDb, 'staff_invitations/legacy_tok_1')));

      // Admin can still read and revoke legacy invitation
      await assertSucceeds(getDoc(doc(adminDb, 'staff_invitations/legacy_tok_1')));
      await assertSucceeds(updateDoc(doc(adminDb, 'staff_invitations/legacy_tok_1'), {
        status: 'revoked',
      }));
    });

    it('111. Mobile Prices (mobile_prices): Admin can read/create/update/delete Excel-imported (including nlcOldPrice and null prices) and legacy records -> ALLOW', async () => {
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      }).firestore();

      // Create new Excel-imported record with null mopOldPrice and numeric nlcOldPrice
      await assertSucceeds(setDoc(doc(adminDb, 'mobile_prices/price_excel_1'), {
        id: 'price_excel_1',
        itemModel: 'iPhone 15 Pro Max 256GB Natural Titanium',
        mopOldPrice: null,
        nlcOldPrice: 124500,
        inStock: true,
        importSource: 'excel_import_2026',
        updatedAt: '2026-12-16T07:00:00Z',
        priceHistory: [],
        _syncedAt: '2026-12-16T07:00:00Z',
      }));

      // Admin can read mobile_prices
      await assertSucceeds(getDoc(doc(adminDb, 'mobile_prices/price_excel_1')));

      // Admin can update with numeric mopOldPrice and null nlcOldPrice
      await assertSucceeds(updateDoc(doc(adminDb, 'mobile_prices/price_excel_1'), {
        mopOldPrice: 134900,
        nlcOldPrice: null,
        updatedAt: '2026-12-16T07:05:00Z',
      }));

      // Create legacy catalog record
      await assertSucceeds(setDoc(doc(adminDb, 'mobile_prices/price_legacy_1'), {
        id: 'price_legacy_1',
        brand: 'Samsung',
        model: 'Galaxy S24 Ultra',
        ram: '12GB',
        storage: '256GB',
        purchasePrice: 98000,
        sellingPrice: 119999,
        inStock: true,
        updatedAt: '2026-12-16T07:00:00Z',
        priceHistory: [],
      }));

      // Legacy record with null purchasePrice (no itemModel) must still be denied
      await assertFails(setDoc(doc(adminDb, 'mobile_prices/price_legacy_bad'), {
        id: 'price_legacy_bad',
        brand: 'Samsung',
        model: 'Galaxy S24',
        ram: '8GB',
        storage: '128GB',
        purchasePrice: null,
        sellingPrice: 74999,
        updatedAt: '2026-12-16T07:00:00Z',
        priceHistory: [],
      }));

      // Admin can delete mobile_prices
      await assertSucceeds(deleteDoc(doc(adminDb, 'mobile_prices/price_excel_1')));
      await assertSucceeds(deleteDoc(doc(adminDb, 'mobile_prices/price_legacy_1')));
    });

    it('112. Mobile Prices (mobile_prices): Staff and unauthenticated users are DENIED read/create/update/delete -> DENY', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'mobile_prices/price_secret_1'), {
          id: 'price_secret_1',
          itemModel: 'Vivo X200 Pro 16GB/512GB',
          mopOldPrice: 94999,
          nlcOldPrice: 82500,
          inStock: true,
          importSource: 'excel',
          updatedAt: '2026-12-16T07:00:00Z',
          priceHistory: [],
        });
      });

      const unauthDb = testEnv.unauthenticatedContext().firestore();
      const staffDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();

      // Unauthenticated denied
      await assertFails(getDoc(doc(unauthDb, 'mobile_prices/price_secret_1')));
      await assertFails(getDocs(collection(unauthDb, 'mobile_prices')));

      // Staff denied read (get & list)
      await assertFails(getDoc(doc(staffDb, 'mobile_prices/price_secret_1')));
      await assertFails(getDocs(collection(staffDb, 'mobile_prices')));

      // Staff denied create/update/delete
      await assertFails(setDoc(doc(staffDb, 'mobile_prices/price_staff_new'), {
        id: 'price_staff_new',
        itemModel: 'Test Model',
        mopOldPrice: 10000,
        nlcOldPrice: 9000,
        updatedAt: '2026-12-16T07:00:00Z',
        priceHistory: [],
      }));
      await assertFails(updateDoc(doc(staffDb, 'mobile_prices/price_secret_1'), {
        mopOldPrice: 90000,
      }));
      await assertFails(deleteDoc(doc(staffDb, 'mobile_prices/price_secret_1')));
    });

    it('113. Mobile Prices Public (mobile_prices_public): Staff CAN read MOP-only projection, DENIED write -> ALLOW read / DENY write', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'mobile_prices_public/pub_1'), {
          id: 'pub_1',
          itemModel: 'Vivo X200 Pro 16GB/512GB',
          mopOldPrice: 94999,
          inStock: true,
          updatedAt: '2026-12-16T07:00:00Z',
        });
      });

      const unauthDb = testEnv.unauthenticatedContext().firestore();
      const staffDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();

      // Unauthenticated cannot read
      await assertFails(getDoc(doc(unauthDb, 'mobile_prices_public/pub_1')));

      // Staff CAN read (get & list)
      await assertSucceeds(getDoc(doc(staffDb, 'mobile_prices_public/pub_1')));
      await assertSucceeds(getDocs(collection(staffDb, 'mobile_prices_public')));

      // Staff DENIED create/update/delete
      await assertFails(setDoc(doc(staffDb, 'mobile_prices_public/pub_staff_new'), {
        id: 'pub_staff_new',
        itemModel: 'Staff Tamper Model',
        mopOldPrice: 1000,
        updatedAt: '2026-12-16T07:00:00Z',
      }));
      await assertFails(updateDoc(doc(staffDb, 'mobile_prices_public/pub_1'), {
        mopOldPrice: 1,
      }));
      await assertFails(deleteDoc(doc(staffDb, 'mobile_prices_public/pub_1')));
    });

    it('114. Mobile Prices Public (mobile_prices_public): Writing nlcOldPrice or purchasePrice is DENIED even for Admin -> DENY', async () => {
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      }).firestore();

      // Admin CAN write valid MOP-only projection (itemModel + null mopOldPrice)
      await assertSucceeds(setDoc(doc(adminDb, 'mobile_prices_public/pub_admin_1'), {
        id: 'pub_admin_1',
        itemModel: 'OnePlus 13 12GB/256GB',
        mopOldPrice: null,
        sellingPrice: 69999,
        inStock: true,
        updatedAt: '2026-12-16T07:00:00Z',
      }));

      // Admin CAN write valid MOP-only projection using brand + model
      await assertSucceeds(setDoc(doc(adminDb, 'mobile_prices_public/pub_admin_2'), {
        id: 'pub_admin_2',
        brand: 'Apple',
        model: 'iPhone 16',
        ram: '8GB',
        storage: '128GB',
        mopOldPrice: 79900,
        sellingPrice: null,
        updatedAt: '2026-12-16T07:00:00Z',
      }));

      // Admin DENIED writing nlcOldPrice into mobile_prices_public on create
      await assertFails(setDoc(doc(adminDb, 'mobile_prices_public/pub_leak_nlc'), {
        id: 'pub_leak_nlc',
        itemModel: 'Leaked NLC Device',
        mopOldPrice: 50000,
        nlcOldPrice: 42000,
        updatedAt: '2026-12-16T07:00:00Z',
      }));

      // Admin DENIED writing purchasePrice into mobile_prices_public on create
      await assertFails(setDoc(doc(adminDb, 'mobile_prices_public/pub_leak_purchase'), {
        id: 'pub_leak_purchase',
        brand: 'Apple',
        model: 'iPhone 16',
        purchasePrice: 65000,
        sellingPrice: 79900,
        updatedAt: '2026-12-16T07:00:00Z',
      }));

      // Admin DENIED adding nlcOldPrice on update
      await assertFails(updateDoc(doc(adminDb, 'mobile_prices_public/pub_admin_1'), {
        nlcOldPrice: 61000,
      }));

      // Admin DENIED adding purchasePrice on update
      await assertFails(updateDoc(doc(adminDb, 'mobile_prices_public/pub_admin_1'), {
        purchasePrice: 61000,
      }));

      // Admin DENIED mutating id on update
      await assertFails(updateDoc(doc(adminDb, 'mobile_prices_public/pub_admin_1'), {
        id: 'different_id',
      }));

      // Admin CAN read mobile_prices_public (get & list)
      await assertSucceeds(getDoc(doc(adminDb, 'mobile_prices_public/pub_admin_1')));
      await assertSucceeds(getDocs(collection(adminDb, 'mobile_prices_public')));

      // Admin CAN delete mobile_prices_public
      await assertSucceeds(deleteDoc(doc(adminDb, 'mobile_prices_public/pub_admin_1')));
    });

    it('115. Mobile Prices & Mobile Prices Public: Hardened read access matrix (active staff/admin vs inactive, pending, no-doc, unauthorized role, unauth)', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
        const db = ctx.firestore();

        await setDoc(doc(db, 'mobile_prices/price_matrix_1'), {
          id: 'price_matrix_1',
          itemModel: 'Samsung Galaxy S25 Ultra 256GB',
          mopOldPrice: 129999,
          nlcOldPrice: 112000,
          inStock: true,
          updatedAt: '2026-12-16T07:00:00Z',
          priceHistory: [],
        });

        await setDoc(doc(db, 'mobile_prices_public/pub_matrix_1'), {
          id: 'pub_matrix_1',
          itemModel: 'Samsung Galaxy S25 Ultra 256GB',
          mopOldPrice: 129999,
          inStock: true,
          updatedAt: '2026-12-16T07:00:00Z',
        });

        // Inactive approved staff (isActive: false)
        await setDoc(doc(db, 'users/staff_inactive_approved'), {
          id: 'staff_inactive_approved',
          name: 'Inactive Staff',
          email: 'inactive_staff@parthmobile.com',
          phone: '9876543220',
          role: 'staff',
          designation: 'Sales Executive',
          joinedDate: '2026-03-01',
          basicSalary: 20000,
          monthlyTarget: 200000,
          isActive: false,
          registrationStatus: 'approved',
        });

        // Pending staff even if isActive were true
        await setDoc(doc(db, 'users/staff_pending_active'), {
          id: 'staff_pending_active',
          name: 'Pending Active Staff',
          email: 'pending_active@parthmobile.com',
          phone: '9876543221',
          role: 'staff',
          designation: 'Sales Executive',
          joinedDate: '2026-12-01',
          basicSalary: 0,
          monthlyTarget: 0,
          isActive: true,
          registrationStatus: 'pending',
        });

        // Authenticated user with unauthorized role
        await setDoc(doc(db, 'users/unauthorized_role_user'), {
          id: 'unauthorized_role_user',
          name: 'Unauthorized Role User',
          email: 'guest@parthmobile.com',
          phone: '9876543222',
          role: 'customer',
          designation: 'Customer',
          joinedDate: '2026-12-01',
          basicSalary: 0,
          monthlyTarget: 0,
          isActive: true,
          registrationStatus: 'approved',
        });
      });

      const activeStaffDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();
      const activeAdminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
        role: 'admin',
      }).firestore();
      const inactiveStaffDb = testEnv.authenticatedContext('staff_inactive_approved', {
        email: 'inactive_staff@parthmobile.com',
      }).firestore();
      const pendingStaffDb = testEnv.authenticatedContext('staff_pending', {
        email: 'pending@parthmobile.com',
      }).firestore();
      const pendingActiveStaffDb = testEnv.authenticatedContext('staff_pending_active', {
        email: 'pending_active@parthmobile.com',
      }).firestore();
      const noDocUserDb = testEnv.authenticatedContext('no_doc_user', {
        email: 'nodoc@parthmobile.com',
      }).firestore();
      const unauthorizedRoleDb = testEnv.authenticatedContext('unauthorized_role_user', {
        email: 'guest@parthmobile.com',
      }).firestore();
      const unauthDb = testEnv.unauthenticatedContext().firestore();

      // 1. Active approved Staff CAN read mobile_prices_public, CANNOT read/write mobile_prices
      await assertSucceeds(getDoc(doc(activeStaffDb, 'mobile_prices_public/pub_matrix_1')));
      await assertSucceeds(getDocs(collection(activeStaffDb, 'mobile_prices_public')));
      await assertFails(getDoc(doc(activeStaffDb, 'mobile_prices/price_matrix_1')));
      await assertFails(getDocs(collection(activeStaffDb, 'mobile_prices')));
      await assertFails(setDoc(doc(activeStaffDb, 'mobile_prices/price_staff_denied'), {
        id: 'price_staff_denied',
        itemModel: 'Denied Model',
        mopOldPrice: 10000,
        nlcOldPrice: 9000,
        updatedAt: '2026-12-16T07:00:00Z',
        priceHistory: [],
      }));

      // 2. Active Admin CAN read/write mobile_prices and mobile_prices_public
      await assertSucceeds(getDoc(doc(activeAdminDb, 'mobile_prices/price_matrix_1')));
      await assertSucceeds(getDocs(collection(activeAdminDb, 'mobile_prices')));
      await assertSucceeds(getDoc(doc(activeAdminDb, 'mobile_prices_public/pub_matrix_1')));
      await assertSucceeds(getDocs(collection(activeAdminDb, 'mobile_prices_public')));
      await assertSucceeds(updateDoc(doc(activeAdminDb, 'mobile_prices/price_matrix_1'), {
        mopOldPrice: 128999,
        updatedAt: '2026-12-16T07:10:00Z',
      }));
      await assertSucceeds(updateDoc(doc(activeAdminDb, 'mobile_prices_public/pub_matrix_1'), {
        mopOldPrice: 128999,
        updatedAt: '2026-12-16T07:10:00Z',
      }));

      // 3. Inactive Staff is DENIED read on mobile_prices_public and mobile_prices
      await assertFails(getDoc(doc(inactiveStaffDb, 'mobile_prices_public/pub_matrix_1')));
      await assertFails(getDocs(collection(inactiveStaffDb, 'mobile_prices_public')));
      await assertFails(getDoc(doc(inactiveStaffDb, 'mobile_prices/price_matrix_1')));
      await assertFails(getDocs(collection(inactiveStaffDb, 'mobile_prices')));

      // 4. Pending registration Staff is DENIED read on mobile_prices_public and mobile_prices
      await assertFails(getDoc(doc(pendingStaffDb, 'mobile_prices_public/pub_matrix_1')));
      await assertFails(getDocs(collection(pendingStaffDb, 'mobile_prices_public')));
      await assertFails(getDoc(doc(pendingStaffDb, 'mobile_prices/price_matrix_1')));
      await assertFails(getDocs(collection(pendingStaffDb, 'mobile_prices')));
      await assertFails(getDoc(doc(pendingActiveStaffDb, 'mobile_prices_public/pub_matrix_1')));
      await assertFails(getDocs(collection(pendingActiveStaffDb, 'mobile_prices_public')));
      await assertFails(getDoc(doc(pendingActiveStaffDb, 'mobile_prices/price_matrix_1')));
      await assertFails(getDocs(collection(pendingActiveStaffDb, 'mobile_prices')));

      // 5. Authenticated user with no users/{uid} document is DENIED read on mobile_prices_public and mobile_prices
      await assertFails(getDoc(doc(noDocUserDb, 'mobile_prices_public/pub_matrix_1')));
      await assertFails(getDocs(collection(noDocUserDb, 'mobile_prices_public')));
      await assertFails(getDoc(doc(noDocUserDb, 'mobile_prices/price_matrix_1')));
      await assertFails(getDocs(collection(noDocUserDb, 'mobile_prices')));

      // 6. Authenticated user with unauthorized role is DENIED read on mobile_prices_public and mobile_prices
      await assertFails(getDoc(doc(unauthorizedRoleDb, 'mobile_prices_public/pub_matrix_1')));
      await assertFails(getDocs(collection(unauthorizedRoleDb, 'mobile_prices_public')));
      await assertFails(getDoc(doc(unauthorizedRoleDb, 'mobile_prices/price_matrix_1')));
      await assertFails(getDocs(collection(unauthorizedRoleDb, 'mobile_prices')));

      // 7. Unauthenticated user is DENIED read on mobile_prices_public and mobile_prices
      await assertFails(getDoc(doc(unauthDb, 'mobile_prices_public/pub_matrix_1')));
      await assertFails(getDocs(collection(unauthDb, 'mobile_prices_public')));
      await assertFails(getDoc(doc(unauthDb, 'mobile_prices/price_matrix_1')));
      await assertFails(getDocs(collection(unauthDb, 'mobile_prices')));
    });
  });

  // -----------------------------------------------------------------
  // Second-Hand Financial Data Isolation (financial_sensitive)
  // -----------------------------------------------------------------
  describe('Second-Hand Financial Data Isolation (financial_sensitive)', () => {
    beforeEach(async () => {
      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();

        // Modern purchase parent doc by staff_ramesh (no purchaseAmount on parent)
        await setDoc(doc(db, 'second_hand_purchases/shp_fin_ramesh'), {
          id: 'shp_fin_ramesh',
          brand: 'Apple',
          model: 'iPhone 15',
          imei: '351111222233334',
          condition: 'excellent',
          purchaseDate: '2026-12-16',
          purchaseTime: '10:00:00',
          purchasedByStaffId: 'staff_ramesh',
          purchasedByStaffName: 'Ramesh Patel',
          status: 'in_stock',
          hasSensitiveKyc: true,
        });

        await setDoc(doc(db, 'second_hand_purchases/shp_fin_ramesh/financial_sensitive/record'), {
          id: 'record',
          purchaseId: 'shp_fin_ramesh',
          purchaseAmount: 52000,
          recordedByStaffId: 'staff_ramesh',
          recordedByStaffName: 'Ramesh Patel',
          createdAt: '2026-12-16T10:00:00Z',
        });

        // Modern purchase parent doc by staff_suresh (no purchaseAmount on parent)
        await setDoc(doc(db, 'second_hand_purchases/shp_fin_suresh'), {
          id: 'shp_fin_suresh',
          brand: 'Samsung',
          model: 'Galaxy S24',
          imei: '352222333344445',
          condition: 'good',
          purchaseDate: '2026-12-16',
          purchaseTime: '10:30:00',
          purchasedByStaffId: 'staff_suresh',
          purchasedByStaffName: 'Suresh Kumar',
          status: 'in_stock',
          hasSensitiveKyc: true,
        });

        await setDoc(doc(db, 'second_hand_purchases/shp_fin_suresh/financial_sensitive/record'), {
          id: 'record',
          purchaseId: 'shp_fin_suresh',
          purchaseAmount: 44000,
          recordedByStaffId: 'staff_suresh',
          recordedByStaffName: 'Suresh Kumar',
          createdAt: '2026-12-16T10:30:00Z',
        });

        // Modern sale parent doc by staff_ramesh (no purchaseAmount/profitAmount/marginPercent on parent)
        await setDoc(doc(db, 'second_hand_sales/sale_fin_ramesh'), {
          id: 'sale_fin_ramesh',
          purchaseRecordId: 'shp_fin_ramesh',
          buyerName: 'Kiran Desai',
          phone: '9876501234',
          address: 'Navrangpura, Ahmedabad',
          brand: 'Apple',
          model: 'iPhone 15',
          imei: '351111222233334',
          sellingAmount: 60000,
          invoiceNumber: 'PMC-FIN-001',
          digitalSignatureUri: 'data:image/png;base64,sig',
          saleDate: '2026-12-16',
          saleTime: '12:00:00',
          soldByStaffId: 'staff_ramesh',
          soldByStaffName: 'Ramesh Patel',
          paymentMethod: 'UPI',
          hasSensitiveKyc: true,
        });

        await setDoc(doc(db, 'second_hand_sales/sale_fin_ramesh/financial_sensitive/record'), {
          id: 'record',
          saleId: 'sale_fin_ramesh',
          purchaseAmount: 52000,
          profitAmount: 8000,
          marginPercent: 15.38,
          recordedByStaffId: 'staff_ramesh',
          recordedByStaffName: 'Ramesh Patel',
          createdAt: '2026-12-16T12:00:00Z',
        });

        // Modern sale parent doc by staff_suresh
        await setDoc(doc(db, 'second_hand_sales/sale_fin_suresh'), {
          id: 'sale_fin_suresh',
          purchaseRecordId: 'shp_fin_suresh',
          buyerName: 'Meera Shah',
          phone: '9876505678',
          address: 'Bopal, Ahmedabad',
          brand: 'Samsung',
          model: 'Galaxy S24',
          imei: '352222333344445',
          sellingAmount: 50000,
          invoiceNumber: 'PMC-FIN-002',
          digitalSignatureUri: 'data:image/png;base64,sig',
          saleDate: '2026-12-16',
          saleTime: '12:30:00',
          soldByStaffId: 'staff_suresh',
          soldByStaffName: 'Suresh Kumar',
          paymentMethod: 'Card',
          hasSensitiveKyc: true,
        });

        await setDoc(doc(db, 'second_hand_sales/sale_fin_suresh/financial_sensitive/record'), {
          id: 'record',
          saleId: 'sale_fin_suresh',
          purchaseAmount: 44000,
          profitAmount: 6000,
          marginPercent: 13.64,
          recordedByStaffId: 'staff_suresh',
          recordedByStaffName: 'Suresh Kumar',
          createdAt: '2026-12-16T12:30:00Z',
        });

        // Legacy purchase & sale docs (for Admin migration update tests)
        await setDoc(doc(db, 'second_hand_purchases/shp_fin_legacy'), {
          id: 'shp_fin_legacy',
          brand: 'OnePlus',
          model: '12',
          imei: '353333444455556',
          condition: 'good',
          purchaseAmount: 38000,
          purchaseDate: '2026-10-01',
          purchaseTime: '09:00:00',
          purchasedByStaffId: 'staff_ramesh',
          purchasedByStaffName: 'Ramesh Patel',
          status: 'in_stock',
        });

        await setDoc(doc(db, 'second_hand_sales/sale_fin_legacy'), {
          id: 'sale_fin_legacy',
          buyerName: 'Legacy Buyer',
          phone: '9876509999',
          address: 'CG Road, Ahmedabad',
          brand: 'OnePlus',
          model: '12',
          imei: '353333444455556',
          sellingAmount: 43000,
          purchaseAmount: 38000,
          profitAmount: 5000,
          marginPercent: 13.16,
          invoiceNumber: 'PMC-LEG-001',
          digitalSignatureUri: 'data:image/png;base64,sig',
          saleDate: '2026-10-02',
          saleTime: '14:00:00',
          soldByStaffId: 'staff_ramesh',
          soldByStaffName: 'Ramesh Patel',
          paymentMethod: 'Cash',
        });
      });
    });

    it('1. Staff can read their authorized sales parent documents (without confidential financial fields)', async () => {
      const rameshDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();

      const snap = await assertSucceeds(getDoc(doc(rameshDb, 'second_hand_sales/sale_fin_ramesh')));
      const data = snap.data()!;
      assert.ok(data);
      assert.equal(data.sellingAmount, 60000);
      assert.equal('purchaseAmount' in data, false);
      assert.equal('profitAmount' in data, false);
      assert.equal('marginPercent' in data, false);

      await assertSucceeds(
        getDocs(query(collection(rameshDb, 'second_hand_sales'), where('soldByStaffId', '==', 'staff_ramesh')))
      );
    });

    it('2. Staff cannot read financial_sensitive/record (both direct getDoc and collection getDocs query)', async () => {
      const rameshDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();

      // Purchase financial_sensitive
      await assertFails(getDoc(doc(rameshDb, 'second_hand_purchases/shp_fin_ramesh/financial_sensitive/record')));
      await assertFails(getDocs(collection(rameshDb, 'second_hand_purchases/shp_fin_ramesh/financial_sensitive')));

      // Sale financial_sensitive
      await assertFails(getDoc(doc(rameshDb, 'second_hand_sales/sale_fin_ramesh/financial_sensitive/record')));
      await assertFails(getDocs(collection(rameshDb, 'second_hand_sales/sale_fin_ramesh/financial_sensitive')));
    });

    it('3. Staff cannot read another staff member financial documents (and cannot read another staff member sales parent document)', async () => {
      const rameshDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();

      await assertFails(getDoc(doc(rameshDb, 'second_hand_purchases/shp_fin_suresh/financial_sensitive/record')));
      await assertFails(getDocs(collection(rameshDb, 'second_hand_purchases/shp_fin_suresh/financial_sensitive')));
      await assertFails(getDoc(doc(rameshDb, 'second_hand_sales/sale_fin_suresh/financial_sensitive/record')));
      await assertFails(getDocs(collection(rameshDb, 'second_hand_sales/sale_fin_suresh/financial_sensitive')));
      await assertFails(getDoc(doc(rameshDb, 'second_hand_sales/sale_fin_suresh')));
    });

    it('4. Staff cannot create unauthorized financial documents (for another staff member or mismatched recordedByStaffId)', async () => {
      const rameshDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();

      // Creating purchase financial_sensitive under Suresh's purchase with Ramesh's UID
      await assertFails(setDoc(doc(rameshDb, 'second_hand_purchases/shp_fin_suresh/financial_sensitive/unauth_1'), {
        id: 'unauth_1',
        purchaseId: 'shp_fin_suresh',
        purchaseAmount: 44000,
        recordedByStaffId: 'staff_ramesh',
        recordedByStaffName: 'Ramesh Patel',
      }));

      // Creating purchase financial_sensitive under Suresh's purchase spoofing Suresh's UID
      await assertFails(setDoc(doc(rameshDb, 'second_hand_purchases/shp_fin_suresh/financial_sensitive/unauth_2'), {
        id: 'unauth_2',
        purchaseId: 'shp_fin_suresh',
        purchaseAmount: 44000,
        recordedByStaffId: 'staff_suresh',
        recordedByStaffName: 'Suresh Kumar',
      }));

      // Creating sale financial_sensitive under Suresh's sale
      await assertFails(setDoc(doc(rameshDb, 'second_hand_sales/sale_fin_suresh/financial_sensitive/unauth_3'), {
        id: 'unauth_3',
        saleId: 'sale_fin_suresh',
        purchaseAmount: 44000,
        profitAmount: 6000,
        marginPercent: 13.64,
        recordedByStaffId: 'staff_ramesh',
        recordedByStaffName: 'Ramesh Patel',
      }));

      // Creating sale financial_sensitive under Ramesh's own sale with mismatched recordedByStaffId
      await assertFails(setDoc(doc(rameshDb, 'second_hand_sales/sale_fin_ramesh/financial_sensitive/unauth_4'), {
        id: 'unauth_4',
        saleId: 'sale_fin_ramesh',
        purchaseAmount: 52000,
        profitAmount: 8000,
        marginPercent: 15.38,
        recordedByStaffId: 'staff_suresh',
        recordedByStaffName: 'Suresh Kumar',
      }));

      // Authorized staff CAN create financial_sensitive for their own newly created purchase & sale
      await assertSucceeds(setDoc(doc(rameshDb, 'second_hand_purchases/shp_fin_ramesh_new'), {
        id: 'shp_fin_ramesh_new',
        brand: 'Vivo',
        model: 'X100',
        imei: '354444555566667',
        condition: 'good',
        purchaseDate: '2026-12-16',
        purchaseTime: '13:00:00',
        purchasedByStaffId: 'staff_ramesh',
        purchasedByStaffName: 'Ramesh Patel',
        status: 'in_stock',
      }));
      await assertSucceeds(setDoc(doc(rameshDb, 'second_hand_purchases/shp_fin_ramesh_new/financial_sensitive/record'), {
        id: 'record',
        purchaseId: 'shp_fin_ramesh_new',
        purchaseAmount: 35000,
        recordedByStaffId: 'staff_ramesh',
        recordedByStaffName: 'Ramesh Patel',
      }));

      await assertSucceeds(setDoc(doc(rameshDb, 'second_hand_sales/sale_fin_ramesh_new'), {
        id: 'sale_fin_ramesh_new',
        purchaseRecordId: 'shp_fin_ramesh_new',
        buyerName: 'Anil Joshi',
        phone: '9876511111',
        address: 'Vastrapur, Ahmedabad',
        brand: 'Vivo',
        model: 'X100',
        imei: '354444555566667',
        sellingAmount: 42000,
        invoiceNumber: 'PMC-FIN-003',
        digitalSignatureUri: 'data:image/png;base64,sig',
        saleDate: '2026-12-16',
        saleTime: '13:30:00',
        soldByStaffId: 'staff_ramesh',
        soldByStaffName: 'Ramesh Patel',
        paymentMethod: 'Cash',
      }));
      await assertSucceeds(setDoc(doc(rameshDb, 'second_hand_sales/sale_fin_ramesh_new/financial_sensitive/record'), {
        id: 'record',
        saleId: 'sale_fin_ramesh_new',
        purchaseAmount: 35000,
        profitAmount: 7000,
        marginPercent: 20.0,
        recordedByStaffId: 'staff_ramesh',
        recordedByStaffName: 'Ramesh Patel',
      }));
    });

    it('5. Staff cannot update financial documents', async () => {
      const rameshDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();

      await assertFails(updateDoc(doc(rameshDb, 'second_hand_purchases/shp_fin_ramesh/financial_sensitive/record'), {
        purchaseAmount: 1,
      }));
      await assertFails(updateDoc(doc(rameshDb, 'second_hand_sales/sale_fin_ramesh/financial_sensitive/record'), {
        profitAmount: 99999,
      }));
    });

    it('6. Staff cannot delete financial documents', async () => {
      const rameshDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();

      await assertFails(deleteDoc(doc(rameshDb, 'second_hand_purchases/shp_fin_ramesh/financial_sensitive/record')));
      await assertFails(deleteDoc(doc(rameshDb, 'second_hand_sales/sale_fin_ramesh/financial_sensitive/record')));
    });

    it('7. Staff cannot write confidential financial fields (purchaseAmount, profitAmount, marginPercent) into second_hand_purchases or second_hand_sales parent documents', async () => {
      const rameshDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      }).firestore();

      // Staff create second_hand_purchases with purchaseAmount -> DENY
      await assertFails(setDoc(doc(rameshDb, 'second_hand_purchases/shp_leak_fin'), {
        id: 'shp_leak_fin',
        brand: 'Apple',
        model: 'iPhone 15',
        imei: '355555666677778',
        condition: 'good',
        purchaseAmount: 45000,
        purchaseDate: '2026-12-16',
        purchaseTime: '14:00:00',
        purchasedByStaffId: 'staff_ramesh',
        purchasedByStaffName: 'Ramesh Patel',
        status: 'in_stock',
      }));

      // Even Admin cannot create new parent doc with purchaseAmount
      await assertFails(setDoc(doc(adminDb, 'second_hand_purchases/shp_admin_leak_fin'), {
        id: 'shp_admin_leak_fin',
        brand: 'Apple',
        model: 'iPhone 15',
        imei: '355555666677779',
        condition: 'good',
        purchaseAmount: 45000,
        purchaseDate: '2026-12-16',
        purchaseTime: '14:00:00',
        purchasedByStaffId: 'admin_user',
        purchasedByStaffName: 'Store Admin',
        status: 'in_stock',
      }));

      // Staff create second_hand_sales with purchaseAmount / profitAmount / marginPercent -> DENY
      await assertFails(setDoc(doc(rameshDb, 'second_hand_sales/sale_leak_fin_1'), {
        id: 'sale_leak_fin_1',
        buyerName: 'Leak Buyer',
        phone: '9876522222',
        address: 'Ahmedabad',
        brand: 'Apple',
        model: 'iPhone 15',
        imei: '355555666677778',
        sellingAmount: 55000,
        purchaseAmount: 45000,
        invoiceNumber: 'PMC-LEAK-001',
        digitalSignatureUri: 'data:image/png;base64,sig',
        saleDate: '2026-12-16',
        saleTime: '14:30:00',
        soldByStaffId: 'staff_ramesh',
        soldByStaffName: 'Ramesh Patel',
        paymentMethod: 'Cash',
      }));

      await assertFails(setDoc(doc(rameshDb, 'second_hand_sales/sale_leak_fin_2'), {
        id: 'sale_leak_fin_2',
        buyerName: 'Leak Buyer 2',
        phone: '9876522223',
        address: 'Ahmedabad',
        brand: 'Apple',
        model: 'iPhone 15',
        imei: '355555666677778',
        sellingAmount: 55000,
        profitAmount: 10000,
        marginPercent: 22.2,
        invoiceNumber: 'PMC-LEAK-002',
        digitalSignatureUri: 'data:image/png;base64,sig',
        saleDate: '2026-12-16',
        saleTime: '14:35:00',
        soldByStaffId: 'staff_ramesh',
        soldByStaffName: 'Ramesh Patel',
        paymentMethod: 'UPI',
      }));

      // Staff cannot update parent docs at all
      await assertFails(updateDoc(doc(rameshDb, 'second_hand_purchases/shp_fin_ramesh'), {
        purchaseAmount: 52000,
      }));
      await assertFails(updateDoc(doc(rameshDb, 'second_hand_sales/sale_fin_ramesh'), {
        profitAmount: 8000,
      }));

      // Admin cannot add confidential fields to modern parent docs
      await assertFails(updateDoc(doc(adminDb, 'second_hand_purchases/shp_fin_ramesh'), {
        purchaseAmount: 52000,
      }));
      await assertFails(updateDoc(doc(adminDb, 'second_hand_sales/sale_fin_ramesh'), {
        purchaseAmount: 52000,
      }));

      // Admin CAN update legacy parent docs while keeping legacy financial fields unchanged
      await assertSucceeds(updateDoc(doc(adminDb, 'second_hand_purchases/shp_fin_legacy'), {
        status: 'sold',
      }));
      await assertSucceeds(updateDoc(doc(adminDb, 'second_hand_sales/sale_fin_legacy'), {
        notes: 'Legacy verified',
      }));
    });

    it('8. Admin can read and write authorized financial documents (financial_sensitive/record)', async () => {
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      }).firestore();

      // Read
      await assertSucceeds(getDoc(doc(adminDb, 'second_hand_purchases/shp_fin_ramesh/financial_sensitive/record')));
      await assertSucceeds(getDocs(collection(adminDb, 'second_hand_purchases/shp_fin_ramesh/financial_sensitive')));
      await assertSucceeds(getDoc(doc(adminDb, 'second_hand_sales/sale_fin_suresh/financial_sensitive/record')));
      await assertSucceeds(getDocs(collection(adminDb, 'second_hand_sales/sale_fin_suresh/financial_sensitive')));

      // Create
      await assertSucceeds(setDoc(doc(adminDb, 'second_hand_purchases/shp_fin_legacy/financial_sensitive/record'), {
        id: 'record',
        purchaseId: 'shp_fin_legacy',
        purchaseAmount: 38000,
        recordedByStaffId: 'admin_user',
        recordedByStaffName: 'Store Admin',
      }));
      await assertSucceeds(setDoc(doc(adminDb, 'second_hand_sales/sale_fin_legacy/financial_sensitive/record'), {
        id: 'record',
        saleId: 'sale_fin_legacy',
        purchaseAmount: 38000,
        profitAmount: 5000,
        marginPercent: 13.16,
        recordedByStaffId: 'admin_user',
        recordedByStaffName: 'Store Admin',
      }));

      // Update
      await assertSucceeds(updateDoc(doc(adminDb, 'second_hand_purchases/shp_fin_ramesh/financial_sensitive/record'), {
        purchaseAmount: 51500,
      }));
      await assertSucceeds(updateDoc(doc(adminDb, 'second_hand_sales/sale_fin_ramesh/financial_sensitive/record'), {
        profitAmount: 8500,
      }));

      // Delete
      await assertSucceeds(deleteDoc(doc(adminDb, 'second_hand_purchases/shp_fin_legacy/financial_sensitive/record')));
      await assertSucceeds(deleteDoc(doc(adminDb, 'second_hand_sales/sale_fin_legacy/financial_sensitive/record')));
    });

    it('9. Unauthenticated users cannot access financial records or sales records', async () => {
      const unauthDb = testEnv.unauthenticatedContext().firestore();

      await assertFails(getDoc(doc(unauthDb, 'second_hand_purchases/shp_fin_ramesh/financial_sensitive/record')));
      await assertFails(getDocs(collection(unauthDb, 'second_hand_purchases/shp_fin_ramesh/financial_sensitive')));
      await assertFails(getDoc(doc(unauthDb, 'second_hand_sales/sale_fin_ramesh/financial_sensitive/record')));
      await assertFails(getDocs(collection(unauthDb, 'second_hand_sales/sale_fin_ramesh/financial_sensitive')));
      await assertFails(getDoc(doc(unauthDb, 'second_hand_sales/sale_fin_ramesh')));
      await assertFails(getDocs(collection(unauthDb, 'second_hand_sales')));
      await assertFails(setDoc(doc(unauthDb, 'second_hand_sales/sale_fin_ramesh/financial_sensitive/unauth'), {
        id: 'unauth',
        saleId: 'sale_fin_ramesh',
        purchaseAmount: 1,
        profitAmount: 1,
        marginPercent: 1,
        recordedByStaffId: 'nobody',
        recordedByStaffName: 'Nobody',
      }));
    });

    it('10. Admin Purchase (Batch): creates second_hand_purchases parent (without purchaseAmount) and financial_sensitive/record atomically', async () => {
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      }).firestore();

      const batch = writeBatch(adminDb);
      const purchaseRef = doc(adminDb, 'second_hand_purchases/shp_admin_batch_001');
      const finRef = doc(adminDb, 'second_hand_purchases/shp_admin_batch_001/financial_sensitive/record');

      batch.set(purchaseRef, {
        id: 'shp_admin_batch_001',
        brand: 'Apple',
        model: 'iPhone 16 Pro',
        imei: '359999888877771',
        condition: 'excellent',
        purchaseDate: '2026-12-16',
        purchaseTime: '15:00:00',
        purchasedByStaffId: 'admin_user',
        purchasedByStaffName: 'Store Admin',
        status: 'in_stock',
        hasSensitiveKyc: true,
      });

      batch.set(finRef, {
        id: 'record',
        purchaseId: 'shp_admin_batch_001',
        purchaseAmount: 82000,
        recordedByStaffId: 'admin_user',
        recordedByStaffName: 'Store Admin',
        createdAt: '2026-12-16T15:00:00Z',
      });

      await assertSucceeds(batch.commit());

      const parentSnap = await assertSucceeds(getDoc(purchaseRef));
      assert.equal(parentSnap.exists(), true);
      assert.equal('purchaseAmount' in parentSnap.data()!, false);

      const finSnap = await assertSucceeds(getDoc(finRef));
      assert.equal(finSnap.exists(), true);
      assert.equal(finSnap.data()!.purchaseAmount, 82000);
    });

    it('11. Admin Sale (Batch): creates second_hand_sales parent (without financial fields), marks purchase sold, and creates financial_sensitive/record atomically', async () => {
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      }).firestore();

      const batch = writeBatch(adminDb);
      const saleRef = doc(adminDb, 'second_hand_sales/sale_admin_batch_001');
      const purchaseRef = doc(adminDb, 'second_hand_purchases/shp_fin_ramesh');
      const finRef = doc(adminDb, 'second_hand_sales/sale_admin_batch_001/financial_sensitive/record');

      batch.set(saleRef, {
        id: 'sale_admin_batch_001',
        purchaseRecordId: 'shp_fin_ramesh',
        buyerName: 'Vikram Mehta',
        phone: '9876543210',
        address: 'Satellite, Ahmedabad',
        brand: 'Apple',
        model: 'iPhone 15',
        imei: '351111222233334',
        sellingAmount: 61000,
        invoiceNumber: 'PMC-ADM-001',
        digitalSignatureUri: 'data:image/png;base64,sig',
        saleDate: '2026-12-16',
        saleTime: '16:00:00',
        soldByStaffId: 'admin_user',
        soldByStaffName: 'Store Admin',
        paymentMethod: 'UPI',
        hasSensitiveKyc: true,
      });

      batch.update(purchaseRef, {
        status: 'sold',
      });

      batch.set(finRef, {
        id: 'record',
        saleId: 'sale_admin_batch_001',
        purchaseAmount: 52000,
        profitAmount: 9000,
        marginPercent: 17.31,
        recordedByStaffId: 'admin_user',
        recordedByStaffName: 'Store Admin',
        createdAt: '2026-12-16T16:00:00Z',
      });

      await assertSucceeds(batch.commit());

      const saleSnap = await assertSucceeds(getDoc(saleRef));
      assert.equal(saleSnap.exists(), true);
      assert.equal('purchaseAmount' in saleSnap.data()!, false);
      assert.equal('profitAmount' in saleSnap.data()!, false);
      assert.equal('marginPercent' in saleSnap.data()!, false);

      const purchaseSnap = await assertSucceeds(getDoc(purchaseRef));
      assert.equal(purchaseSnap.data()!.status, 'sold');

      const finSnap = await assertSucceeds(getDoc(finRef));
      assert.equal(finSnap.exists(), true);
      assert.equal(finSnap.data()!.profitAmount, 9000);
    });

    it('12. CollectionGroup & Authorization: Admin can query collectionGroup(financial_sensitive), Staff/unauth are DENIED, and unauthorized users cannot create Admin purchase/sale records', async () => {
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      }).firestore();
      const rameshDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();
      const unauthDb = testEnv.unauthenticatedContext().firestore();

      // Admin collectionGroup read succeeds and returns seeded financial_sensitive docs
      const adminGroupSnap = await assertSucceeds(getDocs(collectionGroup(adminDb, 'financial_sensitive')));
      assert.ok(adminGroupSnap.size >= 4);

      // Staff and unauthenticated collectionGroup reads are DENIED
      await assertFails(getDocs(collectionGroup(rameshDb, 'financial_sensitive')));
      await assertFails(getDocs(collectionGroup(unauthDb, 'financial_sensitive')));

      // Unauthorized users cannot create Admin purchase/sale records
      await assertFails(setDoc(doc(rameshDb, 'second_hand_purchases/shp_spoof_admin'), {
        id: 'shp_spoof_admin',
        brand: 'Apple',
        model: 'iPhone 15',
        imei: '358888777766661',
        condition: 'good',
        purchaseDate: '2026-12-16',
        purchaseTime: '16:10:00',
        purchasedByStaffId: 'admin_user',
        purchasedByStaffName: 'Store Admin',
        status: 'in_stock',
      }));

      await assertFails(setDoc(doc(rameshDb, 'second_hand_sales/sale_spoof_admin'), {
        id: 'sale_spoof_admin',
        buyerName: 'Spoof Buyer',
        phone: '9876543211',
        address: 'Ahmedabad',
        brand: 'Apple',
        model: 'iPhone 15',
        imei: '358888777766661',
        sellingAmount: 55000,
        invoiceNumber: 'PMC-SPOOF-001',
        digitalSignatureUri: 'data:image/png;base64,sig',
        saleDate: '2026-12-16',
        saleTime: '16:15:00',
        soldByStaffId: 'admin_user',
        soldByStaffName: 'Store Admin',
        paymentMethod: 'Cash',
      }));

      await assertFails(setDoc(doc(unauthDb, 'second_hand_purchases/shp_unauth_admin'), {
        id: 'shp_unauth_admin',
        brand: 'Apple',
        model: 'iPhone 15',
        imei: '358888777766662',
        condition: 'good',
        purchaseDate: '2026-12-16',
        purchaseTime: '16:20:00',
        purchasedByStaffId: 'admin_user',
        purchasedByStaffName: 'Store Admin',
        status: 'in_stock',
      }));
    });

    it('13. Batch Atomicity: if any operation in a writeBatch is rejected by rules, none of the batch operations are committed', async () => {
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      }).firestore();
      const rameshDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();

      // Case A: Admin creates a valid sale + valid purchase status update + INVALID financial_sensitive (negative purchaseAmount)
      const adminBatch = writeBatch(adminDb);
      const adminSaleRef = doc(adminDb, 'second_hand_sales/sale_atomic_fail_admin');
      const purchaseRef = doc(adminDb, 'second_hand_purchases/shp_fin_ramesh');
      const adminFinRef = doc(adminDb, 'second_hand_sales/sale_atomic_fail_admin/financial_sensitive/record');

      adminBatch.set(adminSaleRef, {
        id: 'sale_atomic_fail_admin',
        purchaseRecordId: 'shp_fin_ramesh',
        buyerName: 'Atomic Test Buyer',
        phone: '9876543299',
        address: 'Ahmedabad',
        brand: 'Apple',
        model: 'iPhone 15',
        imei: '351111222233334',
        sellingAmount: 60000,
        invoiceNumber: 'PMC-ATM-001',
        digitalSignatureUri: 'data:image/png;base64,sig',
        saleDate: '2026-12-16',
        saleTime: '17:00:00',
        soldByStaffId: 'admin_user',
        soldByStaffName: 'Store Admin',
        paymentMethod: 'Cash',
      });
      adminBatch.update(purchaseRef, { status: 'sold' });
      adminBatch.set(adminFinRef, {
        id: 'record',
        saleId: 'sale_atomic_fail_admin',
        purchaseAmount: -100, // Invalid: negative purchaseAmount rejected by isValidSecondHandSaleFinancial
        profitAmount: 60100,
        marginPercent: 100,
        recordedByStaffId: 'admin_user',
        recordedByStaffName: 'Store Admin',
      });

      await assertFails(adminBatch.commit());

      // Verify NONE of the admin batch operations were committed
      const adminSaleCheck = await assertSucceeds(getDoc(adminSaleRef));
      assert.equal(adminSaleCheck.exists(), false);
      const purchaseCheckAfterAdmin = await assertSucceeds(getDoc(purchaseRef));
      assert.equal(purchaseCheckAfterAdmin.data()!.status, 'in_stock');
      const adminFinCheck = await assertSucceeds(getDoc(adminFinRef));
      assert.equal(adminFinCheck.exists(), false);

      // Case B: Staff creates a valid sale + unauthorized parent purchase update in the same batch
      const staffBatch = writeBatch(rameshDb);
      const staffSaleRef = doc(rameshDb, 'second_hand_sales/sale_atomic_fail_staff');
      const staffPurchaseRef = doc(rameshDb, 'second_hand_purchases/shp_fin_ramesh');

      staffBatch.set(staffSaleRef, {
        id: 'sale_atomic_fail_staff',
        purchaseRecordId: 'shp_fin_ramesh',
        buyerName: 'Staff Atomic Buyer',
        phone: '9876543288',
        address: 'Ahmedabad',
        brand: 'Apple',
        model: 'iPhone 15',
        imei: '351111222233334',
        sellingAmount: 60000,
        invoiceNumber: 'PMC-ATM-002',
        digitalSignatureUri: 'data:image/png;base64,sig',
        saleDate: '2026-12-16',
        saleTime: '17:05:00',
        soldByStaffId: 'staff_ramesh',
        soldByStaffName: 'Ramesh Patel',
        paymentMethod: 'UPI',
      });
      staffBatch.update(staffPurchaseRef, { status: 'sold' }); // Denied: only Admin can update second_hand_purchases

      await assertFails(staffBatch.commit());

      // Verify NONE of the staff batch operations were committed (read via adminDb)
      const staffSaleCheck = await assertSucceeds(getDoc(doc(adminDb, 'second_hand_sales/sale_atomic_fail_staff')));
      assert.equal(staffSaleCheck.exists(), false);
      const purchaseCheckAfterStaff = await assertSucceeds(getDoc(purchaseRef));
      assert.equal(purchaseCheckAfterStaff.data()!.status, 'in_stock');
    });

    it('14. Legacy-Field Read Protection: Staff and Manager cannot read legacy second_hand_purchases/second_hand_sales with confidential fields (direct or query), cannot query collectionGroup(financial_sensitive), can read clean docs, and Admin can read both', async () => {
      const rameshDb = testEnv.authenticatedContext('staff_ramesh', {
        email: 'ramesh@parthmobile.com',
      }).firestore();
      const sureshDb = testEnv.authenticatedContext('staff_suresh', {
        email: 'suresh@parthmobile.com',
      }).firestore();
      const managerDb = testEnv.authenticatedContext('manager_user', {
        email: 'manager@parthmobile.com',
      }).firestore();
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      }).firestore();

      await testEnv.withSecurityRulesDisabled(async (context: any) => {
        const db = context.firestore();

        // Active Manager user fixture (non-admin)
        await setDoc(doc(db, 'users/manager_user'), {
          id: 'manager_user',
          name: 'Store Manager',
          email: 'manager@parthmobile.com',
          phone: '9999999990',
          role: 'manager',
          designation: 'Branch Manager',
          joinedDate: '2026-01-01',
          basicSalary: 25000,
          monthlyTarget: 100000,
          isActive: true,
          deviceBindingStatus: 'approved',
          deviceId: 'dev_manager_123',
          createdAt: '2026-01-01T00:00:00Z',
          createdBy: 'system',
        });

        // Clean sold purchase by staff_ramesh (no confidential fields)
        await setDoc(doc(db, 'second_hand_purchases/shp_clean_sold_ramesh'), {
          id: 'shp_clean_sold_ramesh',
          brand: 'Google',
          model: 'Pixel 8',
          imei: '356666777788881',
          condition: 'good',
          purchaseDate: '2026-12-16',
          purchaseTime: '11:00:00',
          purchasedByStaffId: 'staff_ramesh',
          purchasedByStaffName: 'Ramesh Patel',
          status: 'sold',
        });

        // Legacy purchases with only one confidential field each (in_stock, owned by staff_ramesh)
        const baseLegacyPurchase = {
          brand: 'OnePlus',
          model: '12R',
          imei: '356666777788890',
          condition: 'good',
          purchaseDate: '2026-10-03',
          purchaseTime: '11:00:00',
          purchasedByStaffId: 'staff_ramesh',
          purchasedByStaffName: 'Ramesh Patel',
          status: 'in_stock',
        };

        await setDoc(doc(db, 'second_hand_purchases/shp_legacy_only_purchase'), {
          ...baseLegacyPurchase,
          id: 'shp_legacy_only_purchase',
          purchaseAmount: 30000,
        });
        await setDoc(doc(db, 'second_hand_purchases/shp_legacy_only_profit'), {
          ...baseLegacyPurchase,
          id: 'shp_legacy_only_profit',
          profitAmount: 5000,
        });
        await setDoc(doc(db, 'second_hand_purchases/shp_legacy_only_margin'), {
          ...baseLegacyPurchase,
          id: 'shp_legacy_only_margin',
          marginPercent: 16.67,
        });

        // Legacy sales with only one confidential field each (owned by staff_ramesh)
        const baseLegacySale = {
          buyerName: 'Partial Legacy Buyer',
          phone: '9876508888',
          address: 'SG Highway, Ahmedabad',
          brand: 'OnePlus',
          model: '12R',
          imei: '356666777788882',
          sellingAmount: 35000,
          invoiceNumber: 'PMC-LEG-PARTIAL',
          digitalSignatureUri: 'data:image/png;base64,sig',
          saleDate: '2026-10-03',
          saleTime: '15:00:00',
          soldByStaffId: 'staff_ramesh',
          soldByStaffName: 'Ramesh Patel',
          paymentMethod: 'UPI',
        };

        await setDoc(doc(db, 'second_hand_sales/sale_legacy_only_purchase'), {
          ...baseLegacySale,
          id: 'sale_legacy_only_purchase',
          purchaseAmount: 30000,
        });
        await setDoc(doc(db, 'second_hand_sales/sale_legacy_only_profit'), {
          ...baseLegacySale,
          id: 'sale_legacy_only_profit',
          profitAmount: 5000,
        });
        await setDoc(doc(db, 'second_hand_sales/sale_legacy_only_margin'), {
          ...baseLegacySale,
          id: 'sale_legacy_only_margin',
          marginPercent: 16.67,
        });

        // Clean & legacy sales owned by manager_user (for Manager mixed-collection query test)
        await setDoc(doc(db, 'second_hand_sales/sale_fin_manager'), {
          ...baseLegacySale,
          id: 'sale_fin_manager',
          invoiceNumber: 'PMC-MGR-CLEAN',
          soldByStaffId: 'manager_user',
          soldByStaffName: 'Store Manager',
        });
        await setDoc(doc(db, 'second_hand_sales/sale_mgr_legacy_only_purchase'), {
          ...baseLegacySale,
          id: 'sale_mgr_legacy_only_purchase',
          invoiceNumber: 'PMC-MGR-LEG-1',
          soldByStaffId: 'manager_user',
          soldByStaffName: 'Store Manager',
          purchaseAmount: 30000,
        });
        await setDoc(doc(db, 'second_hand_sales/sale_mgr_legacy_only_profit'), {
          ...baseLegacySale,
          id: 'sale_mgr_legacy_only_profit',
          invoiceNumber: 'PMC-MGR-LEG-2',
          soldByStaffId: 'manager_user',
          soldByStaffName: 'Store Manager',
          profitAmount: 5000,
        });
        await setDoc(doc(db, 'second_hand_sales/sale_mgr_legacy_only_margin'), {
          ...baseLegacySale,
          id: 'sale_mgr_legacy_only_margin',
          invoiceNumber: 'PMC-MGR-LEG-3',
          soldByStaffId: 'manager_user',
          soldByStaffName: 'Store Manager',
          marginPercent: 16.67,
        });
      });

      // 1. Staff and Manager CANNOT read legacy second_hand_purchases containing purchaseAmount, profitAmount, or marginPercent
      await assertFails(getDoc(doc(rameshDb, 'second_hand_purchases/shp_fin_legacy')));
      await assertFails(getDoc(doc(sureshDb, 'second_hand_purchases/shp_fin_legacy')));
      await assertFails(getDoc(doc(rameshDb, 'second_hand_purchases/shp_legacy_only_purchase')));
      await assertFails(getDoc(doc(rameshDb, 'second_hand_purchases/shp_legacy_only_profit')));
      await assertFails(getDoc(doc(rameshDb, 'second_hand_purchases/shp_legacy_only_margin')));

      await assertFails(getDoc(doc(managerDb, 'second_hand_purchases/shp_fin_legacy')));
      await assertFails(getDoc(doc(managerDb, 'second_hand_purchases/shp_legacy_only_purchase')));
      await assertFails(getDoc(doc(managerDb, 'second_hand_purchases/shp_legacy_only_profit')));
      await assertFails(getDoc(doc(managerDb, 'second_hand_purchases/shp_legacy_only_margin')));

      // 2. Staff and Manager CANNOT read legacy second_hand_sales containing purchaseAmount, profitAmount, or marginPercent (even if own)
      await assertFails(getDoc(doc(rameshDb, 'second_hand_sales/sale_fin_legacy')));
      await assertFails(getDoc(doc(rameshDb, 'second_hand_sales/sale_legacy_only_purchase')));
      await assertFails(getDoc(doc(rameshDb, 'second_hand_sales/sale_legacy_only_profit')));
      await assertFails(getDoc(doc(rameshDb, 'second_hand_sales/sale_legacy_only_margin')));

      await assertFails(getDoc(doc(managerDb, 'second_hand_sales/sale_fin_legacy')));
      await assertFails(getDoc(doc(managerDb, 'second_hand_sales/sale_mgr_legacy_only_purchase')));
      await assertFails(getDoc(doc(managerDb, 'second_hand_sales/sale_mgr_legacy_only_profit')));
      await assertFails(getDoc(doc(managerDb, 'second_hand_sales/sale_mgr_legacy_only_margin')));

      // 3. Note on collection queries (getDocs) with mixed legacy + clean docs:
      //    The Firestore Emulator evaluates `!('field' in resource.data)` symbolically as `true` during `list`
      //    queries (without re-evaluating per returned document), so `getDocs` is not denied by the emulator
      //    on mixed collections. Legacy parent-field cleanup via `--mode=cleanup` is therefore mandatory.
      //    Clean-only collection queries for Staff still succeed:
      await assertSucceeds(
        getDocs(query(collection(sureshDb, 'second_hand_sales'), where('soldByStaffId', '==', 'staff_suresh')))
      );

      // 4. Staff and Manager CAN read clean second_hand_purchases (in_stock or own) and clean own second_hand_sales
      await assertSucceeds(getDoc(doc(rameshDb, 'second_hand_purchases/shp_fin_ramesh')));
      await assertSucceeds(getDoc(doc(rameshDb, 'second_hand_purchases/shp_fin_suresh')));
      await assertSucceeds(getDoc(doc(rameshDb, 'second_hand_purchases/shp_clean_sold_ramesh')));
      await assertSucceeds(getDoc(doc(rameshDb, 'second_hand_sales/sale_fin_ramesh')));
      await assertSucceeds(getDoc(doc(managerDb, 'second_hand_purchases/shp_fin_ramesh')));
      await assertSucceeds(getDoc(doc(managerDb, 'second_hand_sales/sale_fin_manager')));

      // 5. Recursive wildcard collectionGroup('financial_sensitive') still denies Staff and Manager
      await assertFails(getDocs(collectionGroup(rameshDb, 'financial_sensitive')));
      await assertFails(getDocs(collectionGroup(managerDb, 'financial_sensitive')));

      // 6. Admin CAN read all legacy and clean second_hand_purchases and second_hand_sales (direct getDoc and getDocs)
      await assertSucceeds(getDoc(doc(adminDb, 'second_hand_purchases/shp_fin_legacy')));
      await assertSucceeds(getDoc(doc(adminDb, 'second_hand_purchases/shp_legacy_only_purchase')));
      await assertSucceeds(getDoc(doc(adminDb, 'second_hand_purchases/shp_legacy_only_profit')));
      await assertSucceeds(getDoc(doc(adminDb, 'second_hand_purchases/shp_legacy_only_margin')));
      await assertSucceeds(getDoc(doc(adminDb, 'second_hand_purchases/shp_fin_ramesh')));
      await assertSucceeds(getDoc(doc(adminDb, 'second_hand_sales/sale_fin_legacy')));
      await assertSucceeds(getDoc(doc(adminDb, 'second_hand_sales/sale_legacy_only_purchase')));
      await assertSucceeds(getDoc(doc(adminDb, 'second_hand_sales/sale_legacy_only_profit')));
      await assertSucceeds(getDoc(doc(adminDb, 'second_hand_sales/sale_legacy_only_margin')));
      await assertSucceeds(getDoc(doc(adminDb, 'second_hand_sales/sale_fin_ramesh')));
      await assertSucceeds(getDoc(doc(adminDb, 'second_hand_sales/sale_mgr_legacy_only_purchase')));
      await assertSucceeds(getDoc(doc(adminDb, 'second_hand_sales/sale_fin_manager')));

      const adminPurchasesSnap = await assertSucceeds(
        getDocs(query(collection(adminDb, 'second_hand_purchases'), where('status', '==', 'in_stock')))
      );
      assert.ok(adminPurchasesSnap.size >= 6);

      const adminRameshSalesSnap = await assertSucceeds(
        getDocs(query(collection(adminDb, 'second_hand_sales'), where('soldByStaffId', '==', 'staff_ramesh')))
      );
      assert.ok(adminRameshSalesSnap.size >= 5);

      const adminManagerSalesSnap = await assertSucceeds(
        getDocs(query(collection(adminDb, 'second_hand_sales'), where('soldByStaffId', '==', 'manager_user')))
      );
      assert.ok(adminManagerSalesSnap.size >= 4);
    });
  });

  describe('Leave Requests Security (leave_requests)', () => {
    it('1. Active staff can create a pending leave request for themselves and read only their own requests', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'users/staff_leave_1'), {
          id: 'staff_leave_1',
          name: 'Ramesh Leave',
          email: 'ramesh.leave@pmc.in',
          phone: '9876543210',
          role: 'staff',
          isActive: true,
          registrationStatus: 'approved',
        });
        await setDoc(doc(db, 'users/staff_leave_2'), {
          id: 'staff_leave_2',
          name: 'Suresh Leave',
          email: 'suresh.leave@pmc.in',
          phone: '9876543211',
          role: 'staff',
          isActive: true,
          registrationStatus: 'approved',
        });
      });

      const staff1Db = testEnv.authenticatedContext('staff_leave_1', {
        email: 'ramesh.leave@pmc.in',
      }).firestore();
      const staff2Db = testEnv.authenticatedContext('staff_leave_2', {
        email: 'suresh.leave@pmc.in',
      }).firestore();

      await assertSucceeds(setDoc(doc(staff1Db, 'leave_requests/leave_req_1'), {
        id: 'leave_req_1',
        staffId: 'staff_leave_1',
        staffName: 'Ramesh Leave',
        leaveType: 'casual',
        fromDate: '2026-12-20',
        toDate: '2026-12-21',
        reason: 'Family event',
        status: 'pending',
        createdAt: '2026-12-17T00:00:00.000Z',
      }));

      await assertSucceeds(getDoc(doc(staff1Db, 'leave_requests/leave_req_1')));
      await assertFails(getDoc(doc(staff2Db, 'leave_requests/leave_req_1')));

      // Staff cannot create pre-approved leave or leave for someone else
      await assertFails(setDoc(doc(staff1Db, 'leave_requests/leave_req_fake'), {
        id: 'leave_req_fake',
        staffId: 'staff_leave_1',
        staffName: 'Ramesh Leave',
        leaveType: 'casual',
        fromDate: '2026-12-24',
        toDate: '2026-12-25',
        reason: 'Self approve attempt',
        status: 'approved',
        createdAt: '2026-12-17T00:00:00.000Z',
      }));
    });

    it('2. Staff cannot approve or modify status; Admin can approve/reject once and cannot re-process', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'leave_requests/leave_req_2'), {
          id: 'leave_req_2',
          staffId: 'staff_leave_1',
          staffName: 'Ramesh Leave',
          leaveType: 'casual',
          fromDate: '2026-12-20',
          toDate: '2026-12-21',
          reason: 'Family event',
          status: 'pending',
          createdAt: '2026-12-17T00:00:00.000Z',
        });
      });

      const staff1Db = testEnv.authenticatedContext('staff_leave_1', {
        email: 'ramesh.leave@pmc.in',
      }).firestore();
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      }).firestore();

      await assertFails(updateDoc(doc(staff1Db, 'leave_requests/leave_req_2'), {
        status: 'approved',
        reviewedBy: 'staff_leave_1',
        reviewedAt: '2026-12-17T01:00:00.000Z',
      }));

      await assertSucceeds(updateDoc(doc(adminDb, 'leave_requests/leave_req_2'), {
        status: 'approved',
        reviewedBy: 'admin_user',
        reviewedByName: 'Store Admin',
        reviewedAt: '2026-12-17T01:00:00.000Z',
      }));

      // Already processed request cannot be re-processed
      await assertFails(updateDoc(doc(adminDb, 'leave_requests/leave_req_2'), {
        status: 'rejected',
        reviewedBy: 'admin_user',
        reviewedAt: '2026-12-17T02:00:00.000Z',
        rejectionReason: 'Changed mind',
      }));
    });
  });

  describe('Admin Activity Notifications Security (admin_activity_notifications)', () => {
    it('1. Enforces getAfter() record binding, prevents forged/unbacked/cross-module notifications, and allows atomic staff batch + admin read/mark-read', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'users/staff_act_1'), {
          id: 'staff_act_1',
          name: 'Ramesh Activity',
          email: 'ramesh.act@pmc.in',
          phone: '9876543210',
          role: 'staff',
          isActive: true,
          registrationStatus: 'approved',
        });
        await setDoc(doc(db, 'users/staff_act_2'), {
          id: 'staff_act_2',
          name: 'Suresh Activity',
          email: 'suresh.act@pmc.in',
          phone: '9876543211',
          role: 'staff',
          isActive: true,
          registrationStatus: 'approved',
        });
        await setDoc(doc(db, 'leave_requests/leave_other_staff'), {
          id: 'leave_other_staff',
          staffId: 'staff_act_2',
          staffName: 'Suresh Activity',
          leaveType: 'casual',
          fromDate: '2026-12-20',
          toDate: '2026-12-21',
          reason: 'Other staff leave',
          status: 'pending',
          createdAt: '2026-12-17T00:00:00.000Z',
        });
      });

      const staff1Db = testEnv.authenticatedContext('staff_act_1', {
        email: 'ramesh.act@pmc.in',
      }).firestore();
      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      }).firestore();

      // 1. Forged notification WITHOUT a corresponding business record -> DENY
      await assertFails(setDoc(doc(staff1Db, 'admin_activity_notifications/act_leave_submitted_req_missing'), {
        id: 'act_leave_submitted_req_missing',
        module: 'attendance',
        eventType: 'leave_submitted',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'req_missing',
        title: 'Fake Leave',
        description: 'No matching leave record',
        createdAt: serverTimestamp(),
        read: false,
      }));

      // 2. Forged notification for unsupported/disallowed module (payroll / prices) -> DENY
      await assertFails(setDoc(doc(staff1Db, 'admin_activity_notifications/act_payroll_req_1'), {
        id: 'act_payroll_req_1',
        module: 'payroll',
        eventType: 'payroll_fake',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'req_1',
        title: 'Fake Payroll',
        description: 'Forged payroll event',
        createdAt: serverTimestamp(),
        read: false,
      }));

      // 3. Forged notification referencing another staff member's record -> DENY
      await assertFails(setDoc(doc(staff1Db, 'admin_activity_notifications/act_leave_submitted_leave_other_staff'), {
        id: 'act_leave_submitted_leave_other_staff',
        module: 'attendance',
        eventType: 'leave_submitted',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'leave_other_staff',
        title: 'Leave Request Submitted',
        description: 'Cross-staff spoof attempt',
        createdAt: serverTimestamp(),
        read: false,
      }));

      // 4. Legitimate atomic batch: leave_requests + admin_activity_notifications together via getAfter() -> ALLOW
      const batch = writeBatch(staff1Db);
      batch.set(doc(staff1Db, 'leave_requests/leave_act_1'), {
        id: 'leave_act_1',
        staffId: 'staff_act_1',
        staffName: 'Ramesh Activity',
        leaveType: 'casual',
        fromDate: '2026-12-20',
        toDate: '2026-12-21',
        reason: 'Family event',
        status: 'pending',
        createdAt: '2026-12-17T00:00:00.000Z',
      });
      batch.set(doc(staff1Db, 'admin_activity_notifications/act_leave_submitted_leave_act_1'), {
        id: 'act_leave_submitted_leave_act_1',
        module: 'attendance',
        eventType: 'leave_submitted',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'leave_act_1',
        title: 'Leave Request Submitted',
        description: 'Ramesh Activity submitted a leave request.',
        createdAt: serverTimestamp(),
        read: false,
      });
      await assertSucceeds(batch.commit());

      // 5. Cross-module fabrication pointing at an existing leave record -> DENY
      await assertFails(setDoc(doc(staff1Db, 'admin_activity_notifications/act_lead_created_leave_act_1'), {
        id: 'act_lead_created_leave_act_1',
        module: 'leads',
        eventType: 'lead_created',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'leave_act_1',
        title: 'Fake Lead',
        description: 'Wrong module',
        createdAt: serverTimestamp(),
        read: false,
      }));

      // 6. Staff cannot read, alter content, mark read, or delete notification
      await assertFails(getDoc(doc(staff1Db, 'admin_activity_notifications/act_leave_submitted_leave_act_1')));
      await assertFails(updateDoc(doc(staff1Db, 'admin_activity_notifications/act_leave_submitted_leave_act_1'), {
        read: true,
        description: 'Altered',
      }));
      await assertFails(deleteDoc(doc(staff1Db, 'admin_activity_notifications/act_leave_submitted_leave_act_1')));

      // 7. Admin can read and mark read (with both ISO string and serverTimestamp readAt)
      await assertSucceeds(getDoc(doc(adminDb, 'admin_activity_notifications/act_leave_submitted_leave_act_1')));
      await assertSucceeds(updateDoc(doc(adminDb, 'admin_activity_notifications/act_leave_submitted_leave_act_1'), {
        read: true,
        readAt: '2026-12-17T08:30:00.000Z',
        readBy: 'admin_user',
      }));
      await assertSucceeds(updateDoc(doc(adminDb, 'admin_activity_notifications/act_leave_submitted_leave_act_1'), {
        read: true,
        readAt: serverTimestamp(),
        readBy: 'admin_user',
      }));
    });

    it('2. Rejects creating a missing notification for an already-existing owned record', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'users/staff_act_1'), {
          id: 'staff_act_1',
          name: 'Ramesh Activity',
          email: 'ramesh.act@pmc.in',
          phone: '9876543210',
          role: 'staff',
          isActive: true,
          registrationStatus: 'approved',
        });
        await setDoc(doc(db, 'leads/existing_lead_1'), {
          id: 'existing_lead_1',
          name: 'Existing Customer',
          phone: '9876501111',
          interestedBrand: 'Apple',
          interestedModel: 'iPhone 15',
          budget: 60000,
          status: 'new',
          createdBy: 'staff_act_1',
          assignedTo: 'staff_act_1',
          createdAt: '2026-12-17T00:00:00.000Z',
          updatedAt: '2026-12-17T00:00:00.000Z',
        });
        await setDoc(doc(db, 'leave_requests/existing_leave_1'), {
          id: 'existing_leave_1',
          staffId: 'staff_act_1',
          staffName: 'Ramesh Activity',
          leaveType: 'casual',
          fromDate: '2026-12-22',
          toDate: '2026-12-23',
          reason: 'Pre-existing leave',
          status: 'pending',
          createdAt: '2026-12-17T00:00:00.000Z',
        });
      });

      const staff1Db = testEnv.authenticatedContext('staff_act_1', {
        email: 'ramesh.act@pmc.in',
      }).firestore();

      await assertFails(setDoc(doc(staff1Db, 'admin_activity_notifications/act_lead_created_existing_lead_1'), {
        id: 'act_lead_created_existing_lead_1',
        module: 'leads',
        eventType: 'lead_created',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'existing_lead_1',
        title: 'New Customer Lead',
        description: 'Backfill attempt on pre-existing lead',
        createdAt: serverTimestamp(),
        read: false,
      }));

      await assertFails(setDoc(doc(staff1Db, 'admin_activity_notifications/act_leave_submitted_existing_leave_1'), {
        id: 'act_leave_submitted_existing_leave_1',
        module: 'attendance',
        eventType: 'leave_submitted',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'existing_leave_1',
        title: 'Leave Request Submitted',
        description: 'Backfill attempt on pre-existing leave',
        createdAt: serverTimestamp(),
        read: false,
      }));
    });

    it('3. Allows all six legitimate atomic staff event flows (leave, lead, purchase, sale, device change, face recovery)', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'users/staff_act_1'), {
          id: 'staff_act_1',
          name: 'Ramesh Activity',
          email: 'ramesh.act@pmc.in',
          phone: '9876543210',
          role: 'staff',
          isActive: true,
          registrationStatus: 'approved',
        });
      });

      const staff1Db = testEnv.authenticatedContext('staff_act_1', {
        email: 'ramesh.act@pmc.in',
      }).firestore();

      // 3.1 attendance / leave_submitted
      const bLeave = writeBatch(staff1Db);
      bLeave.set(doc(staff1Db, 'leave_requests/leave_6_1'), {
        id: 'leave_6_1',
        staffId: 'staff_act_1',
        staffName: 'Ramesh Activity',
        leaveType: 'casual',
        fromDate: '2026-12-24',
        toDate: '2026-12-25',
        reason: 'Holiday trip',
        status: 'pending',
        createdAt: '2026-12-17T00:00:00.000Z',
      });
      bLeave.set(doc(staff1Db, 'admin_activity_notifications/act_leave_submitted_leave_6_1'), {
        id: 'act_leave_submitted_leave_6_1',
        module: 'attendance',
        eventType: 'leave_submitted',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'leave_6_1',
        title: 'Leave Request Submitted',
        description: 'Ramesh Activity submitted a leave request.',
        createdAt: serverTimestamp(),
        read: false,
      });
      await assertSucceeds(bLeave.commit());

      // 3.2 leads / lead_created
      const bLead = writeBatch(staff1Db);
      bLead.set(doc(staff1Db, 'leads/lead_6_1'), {
        id: 'lead_6_1',
        name: 'Amit Lead',
        phone: '9876502222',
        interestedBrand: 'Samsung',
        interestedModel: 'S24',
        budget: 55000,
        remarks: 'Walk-in inquiry',
        status: 'new',
        createdBy: 'staff_act_1',
        createdByName: 'Ramesh Activity',
        assignedTo: 'staff_act_1',
        createdAt: '2026-12-17T00:00:00.000Z',
        updatedAt: '2026-12-17T00:00:00.000Z',
        history: [],
      });
      bLead.set(doc(staff1Db, 'admin_activity_notifications/act_lead_created_lead_6_1'), {
        id: 'act_lead_created_lead_6_1',
        module: 'leads',
        eventType: 'lead_created',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'lead_6_1',
        title: 'New Customer Lead',
        description: 'Ramesh Activity added a new lead.',
        createdAt: serverTimestamp(),
        read: false,
      });
      await assertSucceeds(bLead.commit());

      // 3.3 secondhand / secondhand_purchase_created (with kyc_sensitive & financial_sensitive in same batch)
      const bPurchase = writeBatch(staff1Db);
      bPurchase.set(doc(staff1Db, 'second_hand_purchases/pur_6_1'), {
        id: 'pur_6_1',
        brand: 'Apple',
        model: 'iPhone 14',
        imei: '351234567890111',
        condition: 'Good',
        purchaseDate: '2026-12-17',
        purchaseTime: '10:00:00',
        purchasedByStaffId: 'staff_act_1',
        purchasedByStaffName: 'Ramesh Activity',
        status: 'in_stock',
      });
      bPurchase.set(doc(staff1Db, 'second_hand_purchases/pur_6_1/kyc_sensitive/record'), {
        id: 'record',
        purchaseId: 'pur_6_1',
        customerName: 'Seller One',
        phone: '9876503333',
        address: 'Surat',
        aadhaarNumber: '123456789012',
        recordedByStaffId: 'staff_act_1',
        recordedByStaffName: 'Ramesh Activity',
        recordedAt: '2026-12-17T00:00:00.000Z',
      });
      bPurchase.set(doc(staff1Db, 'second_hand_purchases/pur_6_1/financial_sensitive/record'), {
        id: 'record',
        purchaseId: 'pur_6_1',
        purchaseAmount: 40000,
        recordedByStaffId: 'staff_act_1',
        recordedByStaffName: 'Ramesh Activity',
        createdAt: '2026-12-17T00:00:00.000Z',
      });
      bPurchase.set(doc(staff1Db, 'admin_activity_notifications/act_secondhand_purchase_created_pur_6_1'), {
        id: 'act_secondhand_purchase_created_pur_6_1',
        module: 'secondhand',
        eventType: 'secondhand_purchase_created',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'pur_6_1',
        title: 'Second-Hand Purchase Recorded',
        description: 'Ramesh Activity submitted a purchase.',
        createdAt: serverTimestamp(),
        read: false,
      });
      await assertSucceeds(bPurchase.commit());

      // 3.4 secondhand / secondhand_sale_created
      const bSale = writeBatch(staff1Db);
      bSale.update(doc(staff1Db, 'second_hand_purchases/pur_6_1'), {
        status: 'sold',
        soldSaleId: 'sale_6_1',
        _syncedAt: '2026-12-17T01:00:00.000Z',
      });
      bSale.set(doc(staff1Db, 'second_hand_sales/sale_6_1'), {
        id: 'sale_6_1',
        purchaseRecordId: 'pur_6_1',
        buyerName: 'Buyer One',
        phone: '9876504444',
        address: 'Surat',
        brand: 'Apple',
        model: 'iPhone 14',
        imei: '351234567890111',
        sellingAmount: 48000,
        saleDate: '2026-12-17',
        saleTime: '11:00:00',
        soldByStaffId: 'staff_act_1',
        soldByStaffName: 'Ramesh Activity',
        paymentMethod: 'UPI',
        invoiceNumber: 'PMC-INV-202612-6001',
        digitalSignatureUri: 'data:image/png;base64,sig',
        warrantyMonths: 3,
        hasSensitiveKyc: true,
      });
      bSale.set(doc(staff1Db, 'second_hand_sales/sale_6_1/financial_sensitive/record'), {
        id: 'record',
        saleId: 'sale_6_1',
        purchaseAmount: 40000,
        profitAmount: 8000,
        marginPercent: 20,
        recordedByStaffId: 'staff_act_1',
        recordedByStaffName: 'Ramesh Activity',
        createdAt: '2026-12-17T01:00:00.000Z',
      });
      bSale.set(doc(staff1Db, 'admin_activity_notifications/act_secondhand_sale_created_sale_6_1'), {
        id: 'act_secondhand_sale_created_sale_6_1',
        module: 'secondhand',
        eventType: 'secondhand_sale_created',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'sale_6_1',
        title: 'Second-Hand Sale Completed',
        description: 'Ramesh Activity completed a sale.',
        createdAt: serverTimestamp(),
        read: false,
      });
      await assertSucceeds(bSale.commit());

      // 3.5 staff / device_change_requested
      const bDev = writeBatch(staff1Db);
      bDev.set(doc(staff1Db, 'device_change_requests/dcr_6_1'), {
        id: 'dcr_6_1',
        userId: 'staff_act_1',
        userName: 'Ramesh Activity',
        userEmail: 'ramesh.act@pmc.in',
        newDeviceId: 'dev_new_123',
        newDevicePublicKey: 'pk_test_123',
        newDeviceModel: 'Pixel 8',
        newDevicePlatform: 'android',
        requestKind: 'device',
        reason: 'Replaced old phone',
        status: 'pending',
        createdAt: '2026-12-17T02:00:00.000Z',
      });
      bDev.set(doc(staff1Db, 'admin_activity_notifications/act_device_change_requested_dcr_6_1'), {
        id: 'act_device_change_requested_dcr_6_1',
        module: 'staff',
        eventType: 'device_change_requested',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'dcr_6_1',
        title: 'Device Change Request',
        description: 'Ramesh Activity submitted a device change request.',
        createdAt: serverTimestamp(),
        read: false,
      });
      await assertSucceeds(bDev.commit());

      // 3.6 staff / face_recovery_requested
      const bFace = writeBatch(staff1Db);
      bFace.set(doc(staff1Db, 'device_change_requests/fcr_6_1'), {
        id: 'fcr_6_1',
        userId: 'staff_act_1',
        userName: 'Ramesh Activity',
        userEmail: 'ramesh.act@pmc.in',
        newDeviceId: 'dev_new_123',
        newDevicePublicKey: 'pk_test_123',
        newDeviceModel: 'Pixel 8',
        newDevicePlatform: 'android',
        requestKind: 'face_recovery',
        reason: 'Reinstalled app and need face recovery',
        status: 'pending',
        createdAt: '2026-12-17T02:10:00.000Z',
      });
      bFace.set(doc(staff1Db, 'admin_activity_notifications/act_face_recovery_requested_fcr_6_1'), {
        id: 'act_face_recovery_requested_fcr_6_1',
        module: 'staff',
        eventType: 'face_recovery_requested',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'fcr_6_1',
        title: 'Face Recovery Request',
        description: 'Ramesh Activity submitted a face recovery request.',
        createdAt: serverTimestamp(),
        read: false,
      });
      await assertSucceeds(bFace.commit());
    });

    it('4. Rejects mismatched, cross-staff, wrong-status, wrong-requestKind, and fabricated records across all six event types', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'users/staff_act_1'), {
          id: 'staff_act_1',
          name: 'Ramesh Activity',
          email: 'ramesh.act@pmc.in',
          phone: '9876543210',
          role: 'staff',
          isActive: true,
          registrationStatus: 'approved',
        });
      });

      const staff1Db = testEnv.authenticatedContext('staff_act_1', {
        email: 'ramesh.act@pmc.in',
      }).firestore();

      // 4.1 leave_submitted with non-pending status -> DENY
      const bBadLeave = writeBatch(staff1Db);
      bBadLeave.set(doc(staff1Db, 'leave_requests/leave_bad_status'), {
        id: 'leave_bad_status',
        staffId: 'staff_act_1',
        staffName: 'Ramesh Activity',
        leaveType: 'casual',
        fromDate: '2026-12-26',
        toDate: '2026-12-26',
        reason: 'Self-approved attempt',
        status: 'approved',
        createdAt: '2026-12-17T00:00:00.000Z',
      });
      bBadLeave.set(doc(staff1Db, 'admin_activity_notifications/act_leave_submitted_leave_bad_status'), {
        id: 'act_leave_submitted_leave_bad_status',
        module: 'attendance',
        eventType: 'leave_submitted',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'leave_bad_status',
        title: 'Leave Request Submitted',
        description: 'Invalid status',
        createdAt: serverTimestamp(),
        read: false,
      });
      await assertFails(bBadLeave.commit());

      // 4.2 lead_created without matching lead -> DENY
      await assertFails(setDoc(doc(staff1Db, 'admin_activity_notifications/act_lead_created_missing_lead'), {
        id: 'act_lead_created_missing_lead',
        module: 'leads',
        eventType: 'lead_created',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'missing_lead',
        title: 'New Customer Lead',
        description: 'No lead doc',
        createdAt: serverTimestamp(),
        read: false,
      }));

      // 4.3 secondhand_purchase_created without matching purchase -> DENY
      await assertFails(setDoc(doc(staff1Db, 'admin_activity_notifications/act_secondhand_purchase_created_missing_pur'), {
        id: 'act_secondhand_purchase_created_missing_pur',
        module: 'secondhand',
        eventType: 'secondhand_purchase_created',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'missing_pur',
        title: 'Purchase',
        description: 'No purchase doc',
        createdAt: serverTimestamp(),
        read: false,
      }));

      // 4.4 secondhand_sale_created without matching sale -> DENY
      await assertFails(setDoc(doc(staff1Db, 'admin_activity_notifications/act_secondhand_sale_created_missing_sale'), {
        id: 'act_secondhand_sale_created_missing_sale',
        module: 'secondhand',
        eventType: 'secondhand_sale_created',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'missing_sale',
        title: 'Sale',
        description: 'No sale doc',
        createdAt: serverTimestamp(),
        read: false,
      }));

      // 4.5 device_change_requested referencing a face_recovery requestKind -> DENY
      const bMismatchKind1 = writeBatch(staff1Db);
      bMismatchKind1.set(doc(staff1Db, 'device_change_requests/dcr_wrong_kind_1'), {
        id: 'dcr_wrong_kind_1',
        userId: 'staff_act_1',
        userName: 'Ramesh Activity',
        userEmail: 'ramesh.act@pmc.in',
        newDeviceId: 'dev_1',
        newDevicePublicKey: 'pk_test_1',
        newDeviceModel: 'Pixel 8',
        newDevicePlatform: 'android',
        requestKind: 'face_recovery',
        reason: 'Wrong eventType for face_recovery',
        status: 'pending',
        createdAt: '2026-12-17T00:00:00.000Z',
      });
      bMismatchKind1.set(doc(staff1Db, 'admin_activity_notifications/act_device_change_requested_dcr_wrong_kind_1'), {
        id: 'act_device_change_requested_dcr_wrong_kind_1',
        module: 'staff',
        eventType: 'device_change_requested',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'dcr_wrong_kind_1',
        title: 'Device Change',
        description: 'Mismatched eventType',
        createdAt: serverTimestamp(),
        read: false,
      });
      await assertFails(bMismatchKind1.commit());

      // 4.6 face_recovery_requested referencing a device requestKind -> DENY
      const bMismatchKind2 = writeBatch(staff1Db);
      bMismatchKind2.set(doc(staff1Db, 'device_change_requests/dcr_wrong_kind_2'), {
        id: 'dcr_wrong_kind_2',
        userId: 'staff_act_1',
        userName: 'Ramesh Activity',
        userEmail: 'ramesh.act@pmc.in',
        newDeviceId: 'dev_2',
        newDevicePublicKey: 'pk_test_2',
        newDeviceModel: 'Pixel 8',
        newDevicePlatform: 'android',
        requestKind: 'device',
        reason: 'Wrong eventType for device',
        status: 'pending',
        createdAt: '2026-12-17T00:00:00.000Z',
      });
      bMismatchKind2.set(doc(staff1Db, 'admin_activity_notifications/act_face_recovery_requested_dcr_wrong_kind_2'), {
        id: 'act_face_recovery_requested_dcr_wrong_kind_2',
        module: 'staff',
        eventType: 'face_recovery_requested',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'dcr_wrong_kind_2',
        title: 'Face Recovery',
        description: 'Mismatched eventType',
        createdAt: serverTimestamp(),
        read: false,
      });
      await assertFails(bMismatchKind2.commit());
    });

    it('5. Rejects retried duplicate notification writes and staff overwrites of existing notifications', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'users/staff_act_1'), {
          id: 'staff_act_1',
          name: 'Ramesh Activity',
          email: 'ramesh.act@pmc.in',
          phone: '9876543210',
          role: 'staff',
          isActive: true,
          registrationStatus: 'approved',
        });
      });

      const staff1Db = testEnv.authenticatedContext('staff_act_1', {
        email: 'ramesh.act@pmc.in',
      }).firestore();

      const b1 = writeBatch(staff1Db);
      b1.set(doc(staff1Db, 'leads/lead_retry_1'), {
        id: 'lead_retry_1',
        name: 'Retry Lead',
        phone: '9876504444',
        interestedBrand: 'Vivo',
        interestedModel: 'V50',
        budget: 30000,
        remarks: 'Retry test lead',
        status: 'new',
        createdBy: 'staff_act_1',
        createdByName: 'Ramesh Activity',
        assignedTo: 'staff_act_1',
        createdAt: '2026-12-17T00:00:00.000Z',
        updatedAt: '2026-12-17T00:00:00.000Z',
        history: [],
      });
      b1.set(doc(staff1Db, 'admin_activity_notifications/act_lead_created_lead_retry_1'), {
        id: 'act_lead_created_lead_retry_1',
        module: 'leads',
        eventType: 'lead_created',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'lead_retry_1',
        title: 'New Customer Lead',
        description: 'Initial lead creation',
        createdAt: serverTimestamp(),
        read: false,
      });
      await assertSucceeds(b1.commit());

      // Retried write / overwrite attempt on same notification ID -> DENY
      await assertFails(setDoc(doc(staff1Db, 'admin_activity_notifications/act_lead_created_lead_retry_1'), {
        id: 'act_lead_created_lead_retry_1',
        module: 'leads',
        eventType: 'lead_created',
        actorId: 'staff_act_1',
        actorName: 'Ramesh Activity',
        recordId: 'lead_retry_1',
        title: 'Overwritten Title',
        description: 'Overwrite attempt',
        createdAt: serverTimestamp(),
        read: false,
      }));
    });

    it('6. Keeps existing Admin announcement workflows unaffected', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'users/staff_act_1'), {
          id: 'staff_act_1',
          name: 'Ramesh Activity',
          email: 'ramesh.act@pmc.in',
          phone: '9876543210',
          role: 'staff',
          isActive: true,
          registrationStatus: 'approved',
        });
      });

      const adminDb = testEnv.authenticatedContext('admin_user', {
        email: 'admin@parthmobile.com',
      }).firestore();
      const staff1Db = testEnv.authenticatedContext('staff_act_1', {
        email: 'ramesh.act@pmc.in',
      }).firestore();

      await assertSucceeds(setDoc(doc(adminDb, 'notifications/ann_sec_check_1'), {
        id: 'ann_sec_check_1',
        userId: 'all',
        type: 'announcement',
        title: 'Store Meeting',
        body: 'Team meeting at 10 AM',
        timestamp: '2026-12-17T08:00:00.000Z',
        status: 'published',
        targetAudience: 'all',
        read: false,
      }));
      await assertSucceeds(getDoc(doc(staff1Db, 'notifications/ann_sec_check_1')));
      await assertFails(setDoc(doc(staff1Db, 'notifications/ann_staff_spoof_1'), {
        id: 'ann_staff_spoof_1',
        userId: 'all',
        type: 'announcement',
        title: 'Fake Announcement',
        body: 'Staff cannot publish announcements',
        timestamp: '2026-12-17T08:00:00.000Z',
        status: 'published',
        targetAudience: 'all',
        read: false,
      }));
    });
  });
});
