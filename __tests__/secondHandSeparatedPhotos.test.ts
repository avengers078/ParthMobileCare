import { SecondHandPurchase } from '../src/types';

jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    init: jest.fn().mockResolvedValue(true),
    getAuth: jest.fn(() => ({ currentUser: { uid: 'staff_uid_1' } })),
    getFirestore: jest.fn(() => ({})),
    getStorage: jest.fn(() => ({})),
  },
}));

const mockSyncDocument = jest.fn().mockResolvedValue(true);

jest.mock('firebase/firestore', () => ({
  doc: jest.fn((_db, col, id) => ({ col, id })),
  serverTimestamp: jest.fn(() => ({ _serverTimestamp: true })),
  writeBatch: jest.fn(() => {
    const ops: Array<() => Promise<any>> = [];
    return {
      set: (ref: any, data: any) => ops.push(() => mockSyncDocument(ref.col, ref.id, data)),
      update: (ref: any, data: any) => ops.push(() => mockSyncDocument(ref.col, ref.id, data)),
      delete: () => ops.push(async () => undefined),
      commit: async () => {
        for (const op of ops) {
          await op();
        }
      },
    };
  }),
}));

import { FirestoreSyncService } from '../src/services/firestoreSync';
import { StorageService } from '../src/services/storageService';

describe('Buy & Sell Separated Image Persistence (StorageService.savePurchase)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(FirestoreSyncService, 'syncDocument').mockImplementation((...args: any[]) => mockSyncDocument(...args));
  });

  const basePurchase: SecondHandPurchase = {
    id: 'pur_sep_test_1',
    customerName: 'Ramesh Patel',
    phone: '9876543210',
    address: 'Surat',
    aadhaarNumber: 'XXXX-XXXX-9012',
    rawAadhaarNumber: '123456789012',
    aadhaarFrontUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/front.jpg',
    aadhaarBackUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/back.jpg',
    customerPhotoUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/customer.jpg',
    brand: 'Apple',
    model: 'iPhone 14',
    imei: '123456789012345',
    condition: 'Good condition',
    purchaseAmount: 35000,
    deviceInspectionPhotos: [
      'https://res.cloudinary.com/demo/image/upload/v1/devices/front.jpg',
      'https://res.cloudinary.com/demo/image/upload/v1/devices/back.jpg',
      'https://res.cloudinary.com/demo/image/upload/v1/devices/screen.jpg',
      'https://res.cloudinary.com/demo/image/upload/v1/devices/ports.jpg',
      'file:///local/cache/ignored.jpg',
      'https://res.cloudinary.com/demo/image/upload/v1/devices/front.jpg',
    ],
    billImageUri: 'https://res.cloudinary.com/demo/image/upload/v1/bills/bill.jpg',
    digitalSignatureUri: 'M 10 20 L 50 60',
    status: 'in_stock',
    purchasedByStaffId: 'staff_uid_1',
    purchasedByStaffName: 'Ankit',
    purchaseDate: '2026-12-01',
    purchaseTime: '10:00:00',
  };

  test('stores customerPhotoUri separately from deviceInspectionPhotos and filters out file:// URIs', async () => {
    await StorageService.savePurchase(basePurchase);

    expect(mockSyncDocument).toHaveBeenCalledTimes(4);

    const parentCall = mockSyncDocument.mock.calls.find(
      ([collection, id]) => collection === 'second_hand_purchases' && id === 'pur_sep_test_1'
    );
    const kycCall = mockSyncDocument.mock.calls.find(
      ([collection, id]) =>
        collection === 'second_hand_purchases/pur_sep_test_1/kyc_sensitive' && id === 'record'
    );
    const finCall = mockSyncDocument.mock.calls.find(
      ([collection, id]) =>
        collection === 'second_hand_purchases/pur_sep_test_1/financial_sensitive' && id === 'record'
    );

    expect(parentCall).toBeDefined();
    expect(kycCall).toBeDefined();
    expect(finCall).toBeDefined();
    expect(parentCall![2].purchaseAmount).toBeUndefined();
    expect(finCall![2].purchaseAmount).toBe(35000);

    const parentDoc = parentCall![2];
    const kycDoc = kycCall![2];

    // Parent doc has only deduplicated HTTPS deviceInspectionPhotos (max 4)
    expect(parentDoc.deviceInspectionPhotos).toEqual([
      'https://res.cloudinary.com/demo/image/upload/v1/devices/front.jpg',
      'https://res.cloudinary.com/demo/image/upload/v1/devices/back.jpg',
      'https://res.cloudinary.com/demo/image/upload/v1/devices/screen.jpg',
      'https://res.cloudinary.com/demo/image/upload/v1/devices/ports.jpg',
    ]);
    expect(parentDoc.customerPhotoUri).toBeUndefined();
    expect(parentDoc.aadhaarFrontUri).toBeUndefined();
    expect(parentDoc.aadhaarBackUri).toBeUndefined();

    // KYC doc has ONLY the customer photo URL, never JSON-stringified device photos
    expect(kycDoc.customerPhotoUri).toBe(
      'https://res.cloudinary.com/demo/image/upload/v1/kyc/customer.jpg'
    );
    expect(kycDoc.customerPhotoUri.startsWith('[')).toBe(false);
    expect(kycDoc.aadhaarFrontUri).toBe(
      'https://res.cloudinary.com/demo/image/upload/v1/kyc/front.jpg'
    );
    expect(kycDoc.aadhaarBackUri).toBe(
      'https://res.cloudinary.com/demo/image/upload/v1/kyc/back.jpg'
    );
    expect(kycDoc.billImageUri).toBe(
      'https://res.cloudinary.com/demo/image/upload/v1/bills/bill.jpg'
    );
    expect(kycDoc.digitalSignatureUri).toBe('M 10 20 L 50 60');
  });

  test('persists inspectionExceptionReason on parent doc when provided', async () => {
    await StorageService.savePurchase({
      ...basePurchase,
      id: 'pur_sep_test_2',
      deviceInspectionPhotos: [
        'https://res.cloudinary.com/demo/image/upload/v1/devices/front.jpg',
      ],
      inspectionExceptionReason: 'Rear panel shattered; customer declined back-side photo.',
    });

    const parentCall = mockSyncDocument.mock.calls.find(
      ([collection, id]) => collection === 'second_hand_purchases' && id === 'pur_sep_test_2'
    );
    expect(parentCall![2].inspectionExceptionReason).toBe(
      'Rear panel shattered; customer declined back-side photo.'
    );
    expect(parentCall![2].deviceInspectionPhotos).toEqual([
      'https://res.cloudinary.com/demo/image/upload/v1/devices/front.jpg',
    ]);
  });
});
