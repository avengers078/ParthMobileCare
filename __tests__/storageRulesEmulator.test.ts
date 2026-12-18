/**
 * FIREBASE STORAGE RULES REAL EMULATOR ACCEPTANCE TEST SUITE
 *
 * Runs against the actual Firebase Storage + Firestore Emulators using
 * `@firebase/rules-unit-testing`.
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { doc, setDoc } from 'firebase/firestore';
import { ref, uploadBytes, getBytes, deleteObject } from 'firebase/storage';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ID = 'parthmobilecare-a474d';
const FIRESTORE_RULES_PATH = path.resolve(__dirname, '../firestore.rules');
const STORAGE_RULES_PATH = path.resolve(__dirname, '../storage.rules');

describe('Firebase Storage Rules Real Emulator Acceptance Tests (BUG-01)', () => {
  let testEnv: any;

  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: fs.readFileSync(FIRESTORE_RULES_PATH, 'utf8'),
        host: '127.0.0.1',
        port: 8080,
      },
      storage: {
        rules: fs.readFileSync(STORAGE_RULES_PATH, 'utf8'),
        host: '127.0.0.1',
        port: 9199,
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
    await testEnv.clearStorage();

    await testEnv.withSecurityRulesDisabled(async (context: any) => {
      const db = context.firestore();
      await setDoc(doc(db, 'users', 'staff_1'), {
        id: 'staff_1',
        name: 'Staff One',
        email: 'staff1@parthmobilecare.com',
        role: 'staff',
        isActive: true,
        registrationStatus: 'approved',
      });
      await setDoc(doc(db, 'users', 'staff_2'), {
        id: 'staff_2',
        name: 'Staff Two',
        email: 'staff2@parthmobilecare.com',
        role: 'staff',
        isActive: true,
        registrationStatus: 'approved',
      });
      await setDoc(doc(db, 'users', 'staff_inactive'), {
        id: 'staff_inactive',
        name: 'Inactive Staff',
        email: 'inactive@parthmobilecare.com',
        role: 'staff',
        isActive: false,
        registrationStatus: 'approved',
      });
      await setDoc(doc(db, 'second_hand_purchases', 'pur_staff1'), {
        id: 'pur_staff1',
        purchasedByStaffId: 'staff_1',
        brand: 'Apple',
        model: 'iPhone 14',
      });
      await setDoc(doc(db, 'second_hand_sales', 'sale_staff1'), {
        id: 'sale_staff1',
        soldByStaffId: 'staff_1',
        brand: 'Apple',
        model: 'iPhone 14',
      });
    });
  });

  it('1. Unauthenticated user is denied access to KYC, signatures, avatars, and salary slips', async () => {
    const anonStorage = testEnv.unauthenticatedContext().storage();
    const sample = new Uint8Array([1, 2, 3, 4]);
    await assertFails(uploadBytes(ref(anonStorage, 'kyc/pur_staff1/aadhaar.jpg'), sample, { contentType: 'image/jpeg' }));
    await assertFails(getBytes(ref(anonStorage, 'kyc/pur_staff1/aadhaar.jpg')));
    await assertFails(uploadBytes(ref(anonStorage, 'signatures/pur_staff1/sig.png'), sample, { contentType: 'image/png' }));
    await assertFails(getBytes(ref(anonStorage, 'salary_slips/staff_1/sep.pdf')));
  });

  it('2. Unverified email and inactive staff cannot upload KYC or signature files', async () => {
    const unverified = testEnv.authenticatedContext('staff_1', {
      email: 'staff1@parthmobilecare.com',
      email_verified: false,
    }).storage();
    const inactive = testEnv.authenticatedContext('staff_inactive', {
      email: 'inactive@parthmobilecare.com',
      email_verified: true,
    }).storage();
    const sample = new Uint8Array([1, 2, 3, 4]);

    await assertFails(uploadBytes(ref(unverified, 'kyc/pur_staff1/aadhaar.jpg'), sample, { contentType: 'image/jpeg' }));
    await assertFails(uploadBytes(ref(inactive, 'kyc/pur_staff1/aadhaar.jpg'), sample, { contentType: 'image/jpeg' }));
    await assertFails(uploadBytes(ref(inactive, 'signatures/pur_staff1/sig.png'), sample, { contentType: 'image/png' }));
  });

  it('3. Active verified staff can create KYC/signature for own purchase, but cannot upload into another staff purchase', async () => {
    const staff1 = testEnv.authenticatedContext('staff_1', {
      email: 'staff1@parthmobilecare.com',
      email_verified: true,
    }).storage();
    const staff2 = testEnv.authenticatedContext('staff_2', {
      email: 'staff2@parthmobilecare.com',
      email_verified: true,
    }).storage();
    const sample = new Uint8Array([10, 20, 30, 40]);

    await assertSucceeds(uploadBytes(ref(staff1, 'kyc/pur_staff1/aadhaar_front.jpg'), sample, { contentType: 'image/jpeg' }));
    await assertSucceeds(uploadBytes(ref(staff1, 'signatures/pur_staff1/sig.png'), sample, { contentType: 'image/png' }));

    // staff_2 cannot upload into staff_1's purchase or sale record merely by knowing its ID
    await assertFails(uploadBytes(ref(staff2, 'kyc/pur_staff1/evil.jpg'), sample, { contentType: 'image/jpeg' }));
    await assertFails(uploadBytes(ref(staff2, 'signatures/pur_staff1/evil.png'), sample, { contentType: 'image/png' }));
    await assertFails(uploadBytes(ref(staff2, 'kyc/sale_staff1/evil.jpg'), sample, { contentType: 'image/jpeg' }));
    await assertFails(uploadBytes(ref(staff2, 'signatures/sale_staff1/evil.png'), sample, { contentType: 'image/png' }));
    // staff_2 cannot spoof uploadedBy metadata for another user
    await assertFails(uploadBytes(ref(staff2, 'kyc/new_pur_tmp/spoof.jpg'), sample, {
      contentType: 'image/jpeg',
      customMetadata: { uploadedBy: 'staff_1' },
    }));
  });

  it('4. Staff cannot read, overwrite (update), or delete KYC or signature files; only verified Admin can', async () => {
    const staff1 = testEnv.authenticatedContext('staff_1', {
      email: 'staff1@parthmobilecare.com',
      email_verified: true,
    }).storage();
    const retiredAdmin = testEnv.authenticatedContext('old_admin', {
      email: 'admin@parthmobile.com',
      email_verified: true,
    }).storage();
    const realAdmin = testEnv.authenticatedContext('admin_uid', {
      email: 'parthmobilecare07@gmail.com',
      email_verified: true,
    }).storage();
    const sample = new Uint8Array([1, 2, 3, 4]);

    await assertSucceeds(uploadBytes(ref(staff1, 'kyc/pur_staff1/aadhaar_front_t4.jpg'), sample, { contentType: 'image/jpeg' }));
    await assertSucceeds(uploadBytes(ref(staff1, 'signatures/pur_staff1/sig_t4.png'), sample, { contentType: 'image/png' }));

    // Staff cannot read, overwrite, or delete
    await assertFails(getBytes(ref(staff1, 'kyc/pur_staff1/aadhaar_front_t4.jpg')));
    await assertFails(uploadBytes(ref(staff1, 'kyc/pur_staff1/aadhaar_front_t4.jpg'), sample, { contentType: 'image/jpeg' }));
    await assertFails(deleteObject(ref(staff1, 'kyc/pur_staff1/aadhaar_front_t4.jpg')));
    await assertFails(getBytes(ref(staff1, 'signatures/pur_staff1/sig_t4.png')));

    // Retired admin email is rejected
    await assertFails(getBytes(ref(retiredAdmin, 'kyc/pur_staff1/aadhaar_front_t4.jpg')));
    await assertFails(deleteObject(ref(retiredAdmin, 'kyc/pur_staff1/aadhaar_front_t4.jpg')));

    // Verified admin can read, update, and delete
    await assertSucceeds(getBytes(ref(realAdmin, 'kyc/pur_staff1/aadhaar_front_t4.jpg')));
    await assertSucceeds(uploadBytes(ref(realAdmin, 'kyc/pur_staff1/aadhaar_front_t4.jpg'), sample, { contentType: 'image/jpeg' }));
    await assertSucceeds(deleteObject(ref(realAdmin, 'kyc/pur_staff1/aadhaar_front_t4.jpg')));
    await assertSucceeds(getBytes(ref(realAdmin, 'signatures/pur_staff1/sig_t4.png')));
    await assertSucceeds(deleteObject(ref(realAdmin, 'signatures/pur_staff1/sig_t4.png')));
  });

  it('5. Enforces MIME type restrictions and blocks unknown paths', async () => {
    const staff1 = testEnv.authenticatedContext('staff_1', {
      email: 'staff1@parthmobilecare.com',
      email_verified: true,
    }).storage();
    const sample = new Uint8Array([1, 2, 3, 4]);

    // Invalid MIME type for KYC (text/plain) and signature (application/pdf)
    await assertFails(uploadBytes(ref(staff1, 'kyc/pur_staff1/script.txt'), sample, { contentType: 'text/plain' }));
    await assertFails(uploadBytes(ref(staff1, 'signatures/pur_staff1/sig.pdf'), sample, { contentType: 'application/pdf' }));
    // Unknown directory blocked
    await assertFails(uploadBytes(ref(staff1, 'public_dump/test.jpg'), sample, { contentType: 'image/jpeg' }));
  });

  it('6. Salary slips are readable only by owner or admin, writable only by admin', async () => {
    const realAdmin = testEnv.authenticatedContext('admin_uid', {
      email: 'parthmobilecare07@gmail.com',
      email_verified: true,
    }).storage();
    const staff1 = testEnv.authenticatedContext('staff_1', {
      email: 'staff1@parthmobilecare.com',
      email_verified: true,
    }).storage();
    const staff2 = testEnv.authenticatedContext('staff_2', {
      email: 'staff2@parthmobilecare.com',
      email_verified: true,
    }).storage();
    const pdfBytes = new Uint8Array([37, 80, 68, 70]);

    await assertSucceeds(uploadBytes(ref(realAdmin, 'salary_slips/staff_1/2026-11.pdf'), pdfBytes, { contentType: 'application/pdf' }));
    await assertSucceeds(getBytes(ref(staff1, 'salary_slips/staff_1/2026-11.pdf')));
    await assertFails(getBytes(ref(staff2, 'salary_slips/staff_1/2026-11.pdf')));
    await assertFails(uploadBytes(ref(staff1, 'salary_slips/staff_1/2026-11.pdf'), pdfBytes, { contentType: 'application/pdf' }));
  });
});
