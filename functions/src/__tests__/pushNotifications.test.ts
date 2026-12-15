import * as admin from 'firebase-admin';

const sendEachForMulticastMock = jest.fn();
const mockDocGet = jest.fn();
const mockDocSet = jest.fn().mockResolvedValue(undefined);
const mockDocUpdate = jest.fn().mockResolvedValue(undefined);
const mockQueryGet = jest.fn();
const mockDocRefByPath = new Map<string, any>();

jest.mock('firebase-admin', () => {
  const getDocRef = (col: string, id: string) => {
    const key = `${col}/${id}`;
    if (!mockDocRefByPath.has(key)) {
      mockDocRefByPath.set(key, {
        id,
        get: (...args: any[]) => mockDocGet(col, id, ...args),
        set: (...args: any[]) => mockDocSet(col, id, ...args),
        update: (...args: any[]) => mockDocUpdate(col, id, ...args),
      });
    }
    return mockDocRefByPath.get(key);
  };

  const mockFirestore = {
    collection: jest.fn((col: string) => ({
      doc: jest.fn((id: string) => getDocRef(col, id)),
      where: jest.fn((field: string, op: string, val: any) => ({
        get: (...args: any[]) => mockQueryGet(col, field, op, val, ...args),
      })),
    })),
  };

  return {
    apps: [{}],
    initializeApp: jest.fn(),
    firestore: Object.assign(jest.fn(() => mockFirestore), {
      FieldValue: {
        serverTimestamp: jest.fn().mockReturnValue('MOCK_TIMESTAMP'),
        delete: jest.fn().mockReturnValue('MOCK_DELETE'),
        arrayRemove: jest.fn((...items: any[]) => ({ __arrayRemove: items })),
      },
    }),
    auth: jest.fn(() => ({})),
    messaging: jest.fn(() => ({
      sendEachForMulticast: (...args: any[]) => sendEachForMulticastMock(...args),
    })),
  };
});

import {
  buildFcmMulticastMessage,
  isUnregisteredTokenError,
  sanitizePushPreview,
  sendAdminNotification,
  validatePushNotificationInput,
} from '../index';

describe('Cloud Functions FCM Push Notification Helpers', () => {
  it('sanitizes Aadhaar and mobile numbers from push notification previews', () => {
    const out = sanitizePushPreview('Contact 9876543210 or Aadhaar 1234 5678 9012');
    expect(out).not.toContain('9876543210');
    expect(out).not.toContain('1234 5678 9012');
  });

  it('validates notification payloads and clamps TTL safely', () => {
    const valid = validatePushNotificationInput({
      notificationId: 'notif_1',
      title: '  Urgent Store Notice  ',
      body: '  Please check inventory  ',
      priority: 'urgent',
      targetAudience: 'specific_staff',
      targetStaffIds: ['staff_1', 'staff_1', 'staff_2'],
      ttlSeconds: 99999999,
    });

    expect(valid.title).toBe('Urgent Store Notice');
    expect(valid.body).toBe('Please check inventory');
    expect(valid.priority).toBe('urgent');
    expect(valid.targetStaffIds).toEqual(['staff_1', 'staff_2']);
    expect(valid.ttlSeconds).toBe(2419200);

    expect(() =>
      validatePushNotificationInput({
        notificationId: 'notif_2',
        title: 'Hello',
        body: 'World',
        targetAudience: 'specific_staff',
        targetStaffIds: [],
      })
    ).toThrow();
  });

  it('builds high-priority Android FCM message only for urgent/high and normal otherwise', () => {
    const urgentMsg = buildFcmMulticastMessage({
      tokens: ['tok_1'],
      notificationId: 'n_urgent',
      title: 'Urgent',
      body: 'Check now',
      priority: 'urgent',
      ttlSeconds: 3600,
      sentAt: '2026-12-04T08:00:00.000Z',
      expiresAt: '2026-12-04T09:00:00.000Z',
    });
    expect(urgentMsg.android?.priority).toBe('high');
    expect(urgentMsg.android?.ttl).toBe(3600000);
    expect(urgentMsg.android?.notification?.channelId).toBe('pmc_alerts_v1');
    expect(urgentMsg.android?.notification?.defaultSound).toBe(true);

    const normalMsg = buildFcmMulticastMessage({
      tokens: ['tok_1'],
      notificationId: 'n_normal',
      title: 'Update',
      body: 'Info',
      priority: 'normal',
      ttlSeconds: 86400,
      sentAt: '2026-12-04T08:00:00.000Z',
      expiresAt: '2026-12-05T08:00:00.000Z',
    });
    expect(normalMsg.android?.priority).toBe('normal');
  });

  it('identifies unregistered and invalid FCM token errors for cleanup', () => {
    expect(isUnregisteredTokenError('messaging/registration-token-not-registered')).toBe(true);
    expect(isUnregisteredTokenError('messaging/invalid-registration-token')).toBe(true);
    expect(isUnregisteredTokenError('messaging/internal-error')).toBe(false);
  });
});

describe('sendAdminNotification Callable Integration', () => {
  const invokeCallable = (request: any) => (sendAdminNotification as any).run(request);

  beforeEach(() => {
    jest.clearAllMocks();
    mockDocSet.mockResolvedValue(undefined);
    mockDocUpdate.mockResolvedValue(undefined);
  });

  it('rejects unauthenticated callers', async () => {
    await expect(
      invokeCallable({
        auth: undefined,
        data: { notificationId: 'n1', title: 'Hi', body: 'Msg' },
      })
    ).rejects.toThrow(/Authentication required/i);
  });

  it('rejects staff and inactive admin callers', async () => {
    mockDocGet.mockResolvedValueOnce({
      exists: true,
      data: () => ({ id: 'staff_1', role: 'staff', isActive: true }),
    });
    await expect(
      invokeCallable({
        auth: { uid: 'staff_1', token: { role: 'staff' } },
        data: { notificationId: 'n1', title: 'Hi', body: 'Msg' },
      })
    ).rejects.toThrow(/Only store administrators/i);

    mockDocGet.mockResolvedValueOnce({
      exists: true,
      data: () => ({ id: 'admin_2', role: 'admin', isActive: false }),
    });
    await expect(
      invokeCallable({
        auth: { uid: 'admin_2', token: { role: 'admin' } },
        data: { notificationId: 'n1', title: 'Hi', body: 'Msg' },
      })
    ).rejects.toThrow(/inactive or disabled/i);
  });

  it('dispatches all-staff notifications and records no_tokens when no staff tokens exist', async () => {
    mockDocGet.mockResolvedValueOnce({
      exists: true,
      data: () => ({ id: 'admin_1', role: 'admin', isActive: true }),
    });
    mockQueryGet.mockResolvedValueOnce([
      { id: 'staff_1', data: () => ({ role: 'staff', isActive: true, fcmTokens: [] }) },
    ]);

    const res = await invokeCallable({
      auth: { uid: 'admin_1', token: { role: 'admin' } },
      data: { notificationId: 'n_empty', title: 'Store Notice', body: 'Check stock', targetAudience: 'all' },
    });

    expect(res.status).toBe('no_tokens');
    expect(res.totalTokens).toBe(0);
    expect(sendEachForMulticastMock).not.toHaveBeenCalled();
    expect(mockDocSet).toHaveBeenCalledWith(
      'notifications',
      'n_empty',
      expect.objectContaining({
        pushDelivery: expect.objectContaining({ status: 'no_tokens', totalTokens: 0 }),
      }),
      { merge: true }
    );
  });

  it('targets selected staff, handles partial failures, and removes invalid tokens', async () => {
    mockDocGet.mockImplementation(async (col: string, id: string) => {
      if (col === 'users' && id === 'admin_1') {
        return { exists: true, data: () => ({ id: 'admin_1', role: 'admin', isActive: true }) };
      }
      if (col === 'users' && id === 'staff_1') {
        return {
          id: 'staff_1',
          exists: true,
          data: () => ({
            id: 'staff_1',
            role: 'staff',
            isActive: true,
            fcmTokens: ['valid_token_123456', 'dead_token_123456'],
          }),
        };
      }
      return { exists: false, data: () => null };
    });

    sendEachForMulticastMock.mockResolvedValueOnce({
      successCount: 1,
      failureCount: 1,
      responses: [
        { success: true, messageId: 'm1' },
        { success: false, error: { code: 'messaging/registration-token-not-registered' } },
      ],
    });

    const res = await invokeCallable({
      auth: { uid: 'admin_1', token: { role: 'admin' } },
      data: {
        notificationId: 'n_partial',
        title: 'Urgent Alert',
        body: 'Report to desk',
        priority: 'urgent',
        targetAudience: 'specific_staff',
        targetStaffIds: ['staff_1'],
      },
    });

    expect(res.status).toBe('partial');
    expect(res.totalTokens).toBe(2);
    expect(res.successCount).toBe(1);
    expect(res.failureCount).toBe(1);
    expect(res.invalidTokensRemoved).toBe(1);
    expect((admin as any).firestore.FieldValue.arrayRemove).toHaveBeenCalledWith('dead_token_123456');
    expect(mockDocUpdate).toHaveBeenCalledWith(
      'users',
      'staff_1',
      expect.objectContaining({ fcmTokens: { __arrayRemove: ['dead_token_123456'] } })
    );
  });

  it('batches multicast sends in chunks of 500 and reports sent status', async () => {
    const tokens = Array.from({ length: 505 }, (_, i) => `token_device_${i}_abcdef`);
    mockDocGet.mockResolvedValueOnce({
      exists: true,
      data: () => ({ id: 'admin_1', role: 'admin', isActive: true }),
    });
    mockQueryGet.mockResolvedValueOnce([
      { id: 'staff_bulk', data: () => ({ role: 'staff', isActive: true, fcmTokens: tokens }) },
    ]);

    sendEachForMulticastMock
      .mockResolvedValueOnce({
        successCount: 500,
        failureCount: 0,
        responses: Array.from({ length: 500 }, () => ({ success: true })),
      })
      .mockResolvedValueOnce({
        successCount: 5,
        failureCount: 0,
        responses: Array.from({ length: 5 }, () => ({ success: true })),
      });

    const res = await invokeCallable({
      auth: { uid: 'admin_1', token: { role: 'admin' } },
      data: {
        notificationId: 'n_batch',
        title: 'Broadcast',
        body: 'Batch test',
        targetAudience: 'all',
      },
    });

    expect(sendEachForMulticastMock).toHaveBeenCalledTimes(2);
    expect(res.status).toBe('sent');
    expect(res.totalTokens).toBe(505);
    expect(res.successCount).toBe(505);
    expect(res.failureCount).toBe(0);
  });
});
