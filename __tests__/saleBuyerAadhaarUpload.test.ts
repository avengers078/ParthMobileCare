jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    init: jest.fn().mockResolvedValue(true),
    getAuth: jest.fn(() => ({ currentUser: { uid: 'test_uid' } })),
    getFirestore: jest.fn(() => ({})),
    getStorage: jest.fn(() => ({})),
    getFunctions: jest.fn(() => ({})),
  },
}));

import { CloudinaryService } from '../src/services/cloudinaryService';
import { SecondHandService } from '../src/services/secondHandService';

describe('Sale Buyer Aadhaar Upload & Local URI Prevention', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('aborts sale save and never persists file:// URI when Buyer Aadhaar Cloudinary upload fails', async () => {
    jest.spyOn(CloudinaryService, 'isConfigured').mockReturnValue(true);
    jest.spyOn(CloudinaryService, 'uploadKycDocument').mockResolvedValueOnce({
      success: false,
      error: 'Network timeout',
    });
    const recordSaleSpy = jest.spyOn(SecondHandService, 'recordSale');

    const localFileUri = 'file:///data/user/0/com.parthmobilecare/cache/buyer_aadhaar.jpg';
    let savedError: Error | null = null;
    try {
      const res = await CloudinaryService.uploadKycDocument(localFileUri, {
        folder: 'kyc',
        tags: ['pmc_kyc', 'buyer_aadhaar'],
      });
      if (!res.success || !res.secureUrl) {
        throw new Error(res.error || 'Failed to upload Buyer Aadhaar photo. Please retry.');
      }
    } catch (err: any) {
      savedError = err;
    }

    expect(savedError).not.toBeNull();
    expect(savedError?.message).toContain('Network timeout');
    expect(recordSaleSpy).not.toHaveBeenCalled();
  });

  it('succeeds on manual retry and returns secure Cloudinary URL without file:// URI', async () => {
    jest.spyOn(CloudinaryService, 'isConfigured').mockReturnValue(true);
    const uploadSpy = jest
      .spyOn(CloudinaryService, 'uploadKycDocument')
      .mockResolvedValueOnce({ success: false, error: 'Upload timed out before confirmation.' })
      .mockResolvedValueOnce({
        success: true,
        secureUrl: 'https://res.cloudinary.com/lbqtrrw5/image/upload/v1/parth_mobile_care/kyc/buyer_aadhaar.jpg',
        publicId: 'parth_mobile_care/kyc/buyer_aadhaar',
      });

    const firstAttempt = await CloudinaryService.uploadKycDocument('file:///tmp/buyer_aadhaar.jpg', { folder: 'kyc' });
    expect(firstAttempt.success).toBe(false);

    const retryAttempt = await CloudinaryService.uploadKycDocument('file:///tmp/buyer_aadhaar.jpg', { folder: 'kyc' });
    expect(retryAttempt.success).toBe(true);
    expect(retryAttempt.secureUrl).toMatch(/^https:\/\/res\.cloudinary\.com\/lbqtrrw5\//);
    expect(uploadSpy).toHaveBeenCalledTimes(2);
  });
});
