import AsyncStorage from '@react-native-async-storage/async-storage';

const mockGetDoc = jest.fn();
const mockSetDoc = jest.fn().mockResolvedValue(undefined);

jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    getFirestore: jest.fn(() => ({ _mockDb: true })),
  },
}));

jest.mock('firebase/firestore', () => ({
  doc: jest.fn((_db, col, id) => ({ path: `${col}/${id}`, id })),
  getDoc: (...args: any[]) => mockGetDoc(...args),
  setDoc: (...args: any[]) => mockSetDoc(...args),
}));

import { StorageService } from '../src/services/storageService';
import { SecondHandPurchase } from '../src/types';

describe('Idempotent Local-to-Cloud Buy Transaction Recovery', () => {
  const localPurchase: SecondHandPurchase = {
    id: 'pur_1796120000000_iron1',
    customerName: 'Test Seller',
    phone: '9876543210',
    address: 'Surat',
    aadhaarNumber: 'XXXX-XXXX-1234',
    rawAadhaarNumber: '123412341234',
    brand: 'Vivo',
    model: 'V30',
    imei: '123456789012345',
    condition: 'Good',
    purchaseAmount: 15000,
    purchaseDate: '2026-12-01',
    purchaseTime: '15:50:00',
    purchasedByStaffId: 'NK3a6CLGLKVHISAQPPSRc9AwIVd2',
    purchasedByStaffName: 'Iron Man',
    status: 'in_stock',
    deviceInspectionPhotos: ['https://res.cloudinary.com/demo/image/upload/v1/dev1.jpg'],
    inspectionExceptionReason: 'Single photo captured',
    customerPhotoUri: 'https://res.cloudinary.com/demo/image/upload/v1/cust1.jpg',
    digitalSignatureUri: 'data:image/png;base64,sig',
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.setItem('@pmc_second_hand_purchases', JSON.stringify([localPurchase]));
    StorageService.clearMemoryCache();
  });

  it('recovers missing parent purchase and kyc_sensitive using original transaction ID even when financial_sensitive read is denied for Staff', async () => {
    mockGetDoc
      .mockResolvedValueOnce({ exists: () => false })
      .mockResolvedValueOnce({ exists: () => false })
      .mockRejectedValueOnce({ code: 'permission-denied', message: 'Missing or insufficient permissions.' });

    const res = await StorageService.recoverUnsyncedPurchases();

    expect(res.recoveredIds).toEqual(['pur_1796120000000_iron1']);
    expect(res.failedIds).toEqual([]);
    expect(mockSetDoc).toHaveBeenCalledTimes(3);
    expect(mockSetDoc.mock.calls[0][0].path).toBe('second_hand_purchases/pur_1796120000000_iron1');
    expect(mockSetDoc.mock.calls[0][1].deviceInspectionPhotos).toEqual([
      'https://res.cloudinary.com/demo/image/upload/v1/dev1.jpg',
    ]);
    expect(mockSetDoc.mock.calls[1][0].path).toBe(
      'second_hand_purchases/pur_1796120000000_iron1/kyc_sensitive/record'
    );
    expect(mockSetDoc.mock.calls[2][0].path).toBe(
      'second_hand_purchases/pur_1796120000000_iron1/financial_sensitive/record'
    );
  });

  it('reconciles partial cloud write (parent exists, KYC missing) without duplicating parent', async () => {
    mockGetDoc
      .mockResolvedValueOnce({ exists: () => true })
      .mockResolvedValueOnce({ exists: () => false })
      .mockRejectedValueOnce({ code: 'permission-denied', message: 'Missing or insufficient permissions.' });

    const res = await StorageService.recoverUnsyncedPurchases();

    expect(res.recoveredIds).toEqual(['pur_1796120000000_iron1']);
    expect(mockSetDoc).toHaveBeenCalledTimes(1);
    expect(mockSetDoc.mock.calls[0][0].path).toBe(
      'second_hand_purchases/pur_1796120000000_iron1/kyc_sensitive/record'
    );
  });

  it('stops on permission-denied without deleting or overwriting local AsyncStorage', async () => {
    mockGetDoc.mockResolvedValueOnce({ exists: () => false });
    mockSetDoc.mockRejectedValueOnce({
      code: 'permission-denied',
      message: 'Missing or insufficient permissions.',
    });

    const res = await StorageService.recoverUnsyncedPurchases();

    expect(res.errorCode).toBe('permission-denied');
    expect(res.recoveredIds).toEqual([]);
    expect(res.failedIds).toEqual(['pur_1796120000000_iron1']);

    const stillLocal = await StorageService.getPurchases();
    expect(stillLocal).toHaveLength(1);
    expect(stillLocal[0].id).toBe('pur_1796120000000_iron1');
  });
});
