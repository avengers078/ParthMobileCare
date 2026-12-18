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
import { FirestoreSyncService } from '../src/services/firestoreSync';
import FirebaseService from '../src/services/firebase';
import { StorageService } from '../src/services/storageService';

describe('Reliability & Retry Regression Tests', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('CloudinaryService retries transient 503 errors and succeeds on subsequent attempt', async () => {
    const mockFetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({ error: { message: 'Service temporarily unavailable' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          secure_url: 'https://res.cloudinary.com/lbqtrrw5/image/upload/v1/parth_mobile_care/leads/ok.jpg',
          public_id: 'parth_mobile_care/leads/ok',
        }),
      });
    global.fetch = mockFetch as any;

    const res = await CloudinaryService.uploadImage('file:///tmp/device.jpg', { folder: 'leads' });
    expect(res.success).toBe(true);
    expect(res.secureUrl).toContain('ok.jpg');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('CloudinaryService does NOT retry permanent 400 client errors', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: { message: 'Invalid image file' } }),
    });
    global.fetch = mockFetch as any;

    const res = await CloudinaryService.uploadImage('file:///tmp/bad.jpg', { folder: 'leads' });
    expect(res.success).toBe(false);
    expect(res.error).toContain('Invalid image file');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('CloudinaryService does NOT auto-retry AbortError timeouts after dispatch (prevents duplicate assets)', async () => {
    const abortErr: any = new Error('The operation was aborted.');
    abortErr.name = 'AbortError';
    const mockFetch = jest.fn().mockRejectedValue(abortErr);
    global.fetch = mockFetch as any;

    const res = await CloudinaryService.uploadImage('file:///tmp/timeout.jpg', { folder: 'leads' });
    expect(res.success).toBe(false);
    expect(res.error).toContain('timed out');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('FirestoreSyncService.withRetry retries transient unavailable errors and NEVER retries permission-denied', async () => {
    let transientAttempts = 0;
    const result = await FirestoreSyncService.withRetry(async () => {
      transientAttempts++;
      if (transientAttempts < 2) {
        const err: any = new Error('Firestore unavailable');
        err.code = 'unavailable';
        throw err;
      }
      return 'ok';
    }, 'test-transient');

    expect(result).toBe('ok');
    expect(transientAttempts).toBe(2);

    let permAttempts = 0;
    await expect(
      FirestoreSyncService.withRetry(async () => {
        permAttempts++;
        const err: any = new Error('Missing or insufficient permissions');
        err.code = 'permission-denied';
        throw err;
      }, 'test-perm-denied')
    ).rejects.toThrow('Missing or insufficient permissions');
    expect(permAttempts).toBe(1);
  });

  it('FirestoreSyncService.pullAllCloudToLocal deduplicates concurrent in-flight pulls', async () => {
    const fetchSpy = jest.spyOn(FirestoreSyncService, 'fetchCollection').mockResolvedValue([]);
    const mergeSpy = jest.spyOn(StorageService, 'mergeCloudCollection').mockResolvedValue(undefined);
    jest.spyOn(FirebaseService, 'getFirestore').mockReturnValue({} as any);

    const [r1, r2, r3] = await Promise.all([
      FirestoreSyncService.pullAllCloudToLocal({ id: 'admin_1', role: 'admin' }),
      FirestoreSyncService.pullAllCloudToLocal({ id: 'admin_1', role: 'admin' }),
      FirestoreSyncService.pullAllCloudToLocal({ id: 'admin_1', role: 'admin' }),
    ]);

    expect(r1).toEqual(r2);
    expect(r2).toEqual(r3);
    // 10 collections pulled once, not 30 times
    expect(fetchSpy).toHaveBeenCalledTimes(10);

    fetchSpy.mockRestore();
    mergeSpy.mockRestore();
  });
});
