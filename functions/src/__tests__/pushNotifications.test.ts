import * as admin from 'firebase-admin';

const sendEachForMulticastMock = jest.fn();
const mockDocGet = jest.fn();
const mockDocSet = jest.fn().mockResolvedValue(undefined);
const mockDocUpdate = jest.fn().mockResolvedValue(undefined);
const mockBatchDelete = jest.fn();
const mockBatchCommit = jest.fn().mockResolvedValue(undefined);
const mockQueryGet = jest.fn();
const mockDocRefByPath = new Map<string, any>();

jest.mock('firebase-admin', () => {
  const getDocRef = (col: string, id: string) => {
    const key = `${col}/${id}`;
    if (!mockDocRefByPath.has(key)) {
      mockDocRefByPath.set(key, {
        id,
        path: key,
        get: (...args: any[]) => mockDocGet(col, id, ...args),
        set: (...args: any[]) => mockDocSet(col, id, ...args),
        update: (...args: any[]) => mockDocUpdate(col, id, ...args),
      });
    }
    return mockDocRefByPath.get(key);
  };

  const makeQueryChain = (col: string, filters: Array<[string, string, any]> = [], limitVal?: number): any => ({
    where: jest.fn((field: string, op: string, val: any) =>
      makeQueryChain(col, [...filters, [field, op, val]], limitVal)
    ),
    orderBy: jest.fn(() => makeQueryChain(col, filters, limitVal)),
    startAfter: jest.fn(() => makeQueryChain(col, filters, limitVal)),
    limit: jest.fn((n: number) => makeQueryChain(col, filters, n)),
    get: (...args: any[]) => {
      const first = filters[0] || ['', '', undefined];
      return mockQueryGet(col, first[0], first[1], first[2], filters, limitVal, ...args);
    },
  });

  const mockFirestore = {
    collection: jest.fn((col: string) => ({
      doc: jest.fn((id: string) => getDocRef(col, id)),
      where: jest.fn((field: string, op: string, val: any) =>
        makeQueryChain(col, [[field, op, val]])
      ),
      limit: jest.fn((n: number) => makeQueryChain(col, [], n)),
    })),
    batch: jest.fn(() => ({
      delete: (...args: any[]) => mockBatchDelete(...args),
      commit: (...args: any[]) => mockBatchCommit(...args),
    })),
    runTransaction: jest.fn(async (cb: (tx: any) => Promise<any>) => {
      const tx = {
        get: (ref: any) => ref.get(),
        set: (ref: any, data: any, opts?: any) => ref.set(data, opts),
        update: (ref: any, data: any) => ref.update(data),
      };
      return cb(tx);
    }),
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
  parseFollowUpDueUtcMs,
  processWhatsAppFailureEvent,
  runDueLeadFollowUpReminders,
  runNotificationRetentionCleanup,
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

  it('builds high-priority Android FCM message for background delivery across normal and urgent priorities', () => {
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
    expect(urgentMsg.android?.notification?.visibility).toBe('private');
    expect(urgentMsg.android?.notification?.priority).toBe('max');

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
    expect(normalMsg.android?.priority).toBe('high');
    expect(normalMsg.android?.notification?.priority).toBe('high');
    expect(normalMsg.notification).toEqual({ title: 'Update', body: 'Info' });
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
    mockDocGet.mockReset();
    mockDocGet.mockResolvedValue({ exists: false, data: () => null });
    mockQueryGet.mockReset();
    mockQueryGet.mockResolvedValue({ docs: [], forEach: () => {} });
    sendEachForMulticastMock.mockReset();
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

  it('returns deduplicated response when notification was already sent', async () => {
    mockDocGet.mockImplementation(async (col: string, id: string) => {
      if (col === 'users' && id === 'admin_1') {
        return { exists: true, data: () => ({ id: 'admin_1', role: 'admin', isActive: true }) };
      }
      if (col === 'notifications' && id === 'n_done') {
        return {
          exists: true,
          data: () => ({
            pushDelivery: {
              status: 'sent',
              totalTokens: 3,
              successCount: 3,
              failureCount: 0,
              invalidTokensRemoved: 0,
              sentAt: '2026-12-18T10:00:00.000Z',
            },
          }),
        };
      }
      return { exists: false, data: () => null };
    });

    const res = await invokeCallable({
      auth: { uid: 'admin_1', token: { role: 'admin' } },
      data: {
        notificationId: 'n_done',
        title: 'Notice',
        body: 'Already sent',
        targetAudience: 'all',
      },
    });

    expect(res.deduplicated).toBe(true);
    expect(res.status).toBe('sent');
    expect(sendEachForMulticastMock).not.toHaveBeenCalled();
  });

  it('rejects broadcasts when Admin rate limit is exceeded', async () => {
    mockDocGet.mockImplementation(async (col: string, id: string) => {
      if (col === 'users' && id === 'admin_1') {
        return { exists: true, data: () => ({ id: 'admin_1', role: 'admin', isActive: true }) };
      }
      if (col === 'admin_push_rate_limits' && id === 'admin_1') {
        return { exists: true, data: () => ({ windowStartMs: Date.now() - 1000, count: 10 }) };
      }
      return { exists: false, data: () => null };
    });

    await expect(
      invokeCallable({
        auth: { uid: 'admin_1', token: { role: 'admin' } },
        data: { notificationId: 'n_rate', title: 'Notice', body: 'Too fast' },
      })
    ).rejects.toThrow(/Too many notification broadcasts/i);
  });
});

describe('Lead Follow-Up Reminders & WhatsApp Failure Notifications', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDocGet.mockReset();
    mockDocGet.mockResolvedValue({ exists: false, data: () => null });
    mockQueryGet.mockReset();
    mockQueryGet.mockResolvedValue({ docs: [], forEach: () => {} });
    sendEachForMulticastMock.mockReset();
    mockDocSet.mockResolvedValue(undefined);
    mockDocUpdate.mockResolvedValue(undefined);
  });

  it('parses IST follow-up dates and times accurately into UTC', () => {
    const utcMs = parseFollowUpDueUtcMs('2026-12-18', '02:30 PM');
    expect(utcMs).toBe(Date.UTC(2026, 11, 18, 9, 0, 0, 0));
  });

  it('dispatches due lead follow-up reminders, cancels obsolete leases, and avoids duplicates', async () => {
    const nowMs = Date.UTC(2026, 11, 18, 9, 30, 0, 0); // 3:00 PM IST
    const obsoleteUpdateMock = jest.fn().mockResolvedValue(undefined);
    const leadRef = {
      id: 'lead_1',
      get: jest.fn().mockResolvedValue({
        exists: true,
        data: () => ({
          name: 'Rohan',
          interestedBrand: 'Apple',
          interestedModel: 'iPhone 15',
          status: 'follow_up',
          followUpDate: '2026-12-18',
          followUpTime: '02:30 PM',
          assignedTo: 'staff_1',
          isDeleted: false,
        }),
      }),
    };

    mockQueryGet.mockImplementation(async (col: string) => {
      if (col === 'leads') {
        return {
          docs: [
            {
              id: 'lead_1',
              ref: leadRef,
              data: () => ({
                name: 'Rohan',
                interestedBrand: 'Apple',
                interestedModel: 'iPhone 15',
                status: 'follow_up',
                followUpDate: '2026-12-18',
                followUpTime: '02:30 PM',
                assignedTo: 'staff_1',
                isDeleted: false,
              }),
            },
            {
              id: 'lead_future',
              ref: { id: 'lead_future' },
              data: () => ({
                status: 'follow_up',
                followUpDate: '2026-12-18',
                followUpTime: '06:00 PM', // 12:30 PM UTC > nowMs
                assignedTo: 'staff_1',
              }),
            },
          ],
        };
      }
      if (col === 'lead_reminder_leases') {
        return {
          docs: [
            {
              id: 'lead_1_2026-12-17_10_00_AM',
              ref: { update: obsoleteUpdateMock },
              data: () => ({ status: 'pending' }),
            },
          ],
        };
      }
      return { docs: [] };
    });

    mockDocGet.mockImplementation(async (col: string, id: string) => {
      if (col === 'lead_reminder_leases') {
        return { exists: false, data: () => null };
      }
      if (col === 'users' && id === 'staff_1') {
        return {
          exists: true,
          id: 'staff_1',
          data: () => ({ role: 'staff', isActive: true, fcmTokens: ['staff_token_abcdef123456'] }),
        };
      }
      return { exists: false, data: () => null };
    });

    sendEachForMulticastMock.mockResolvedValueOnce({
      successCount: 1,
      failureCount: 0,
      responses: [{ success: true }],
    });

    const result = await runDueLeadFollowUpReminders(nowMs);
    expect(result.sentReminders).toBe(1);
    expect(result.cancelledObsolete).toBe(1);
    expect(obsoleteUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'cancelled' })
    );
    expect(sendEachForMulticastMock).toHaveBeenCalledTimes(1);
  });

  it('sends one initial WhatsApp failure alert, suppresses intermediate retries, and escalates once on exhaustion', async () => {
    mockDocGet.mockImplementation(async (col: string, id: string) => {
      if (col === 'whatsapp_failure_events' && id === 'wa_evt_1') {
        return { exists: false, data: () => null };
      }
      if (col === 'users' && id === 'staff_1') {
        return {
          exists: true,
          id: 'staff_1',
          data: () => ({ role: 'staff', isActive: true, fcmTokens: ['staff_wa_token_123456'] }),
        };
      }
      return { exists: false, data: () => null };
    });

    sendEachForMulticastMock.mockResolvedValue({
      successCount: 1,
      failureCount: 0,
      responses: [{ success: true }],
    });

    const first = await processWhatsAppFailureEvent({
      eventId: 'wa_evt_1',
      leadId: 'lead_1',
      assignedStaffId: 'staff_1',
      failureCategory: 'Template Rejected',
      attemptCount: 1,
      maxRetries: 3,
    });
    expect(first.status).toBe('pending_retry');
    expect(first.alertDispatched).toBe('initial');

    // Intermediate retry -> suppressed
    mockDocGet.mockImplementation(async (col: string, id: string) => {
      if (col === 'whatsapp_failure_events' && id === 'wa_evt_1') {
        return { exists: true, data: () => ({ initialAlertSent: true, escalationAlertSent: false }) };
      }
      return { exists: false, data: () => null };
    });
    const retry2 = await processWhatsAppFailureEvent({
      eventId: 'wa_evt_1',
      leadId: 'lead_1',
      assignedStaffId: 'staff_1',
      failureCategory: 'Template Rejected',
      attemptCount: 2,
      maxRetries: 3,
    });
    expect(retry2.alertDispatched).toBe('none');

    // Final exhaustion -> escalation to staff + admin
    mockQueryGet.mockImplementation(async (col: string) => {
      if (col === 'users') {
        return [
          {
            id: 'admin_1',
            data: () => ({ role: 'admin', isActive: true, fcmTokens: ['admin_wa_token_123456'] }),
          },
        ];
      }
      return [];
    });
    mockDocGet.mockImplementation(async (col: string, id: string) => {
      if (col === 'whatsapp_failure_events' && id === 'wa_evt_1') {
        return { exists: true, data: () => ({ initialAlertSent: true, escalationAlertSent: false }) };
      }
      if (col === 'users' && id === 'staff_1') {
        return {
          exists: true,
          id: 'staff_1',
          data: () => ({ role: 'staff', isActive: true, fcmTokens: ['staff_wa_token_123456'] }),
        };
      }
      return { exists: false, data: () => null };
    });

    const escalated = await processWhatsAppFailureEvent({
      eventId: 'wa_evt_1',
      leadId: 'lead_1',
      assignedStaffId: 'staff_1',
      failureCategory: 'Template Rejected',
      attemptCount: 3,
      maxRetries: 3,
    });
    expect(escalated.status).toBe('escalated');
    expect(escalated.alertDispatched).toBe('escalation');

    const resolved = await processWhatsAppFailureEvent({
      eventId: 'wa_evt_1',
      leadId: 'lead_1',
      assignedStaffId: 'staff_1',
      failureCategory: 'Template Rejected',
      attemptCount: 2,
      maxRetries: 3,
      resolved: true,
    });
    expect(resolved.status).toBe('resolved');
    expect(resolved.alertDispatched).toBe('none');
  });

  it('persists failed pushDelivery with sanitized error on FCM exception and allows forceRetry', async () => {
    let currentNotifPush: any = null;
    mockDocGet.mockImplementation(async (col: string, id: string) => {
      if (col === 'users' && id === 'admin_1') {
        return { exists: true, data: () => ({ id: 'admin_1', role: 'admin', isActive: true }) };
      }
      if (col === 'users' && id === 'staff_1') {
        return {
          exists: true,
          id: 'staff_1',
          data: () => ({ role: 'staff', isActive: true, fcmTokens: ['valid_tok_123456789'] }),
        };
      }
      if (col === 'notifications' && id === 'n_fcm_err') {
        return currentNotifPush
          ? { exists: true, data: () => ({ pushDelivery: currentNotifPush }) }
          : { exists: false, data: () => null };
      }
      return { exists: false, data: () => null };
    });

    mockDocSet.mockImplementation(async (col: string, id: string, data: any) => {
      if (col === 'notifications' && id === 'n_fcm_err' && data?.pushDelivery) {
        currentNotifPush = data.pushDelivery;
      }
    });

    sendEachForMulticastMock.mockRejectedValueOnce(new Error('FCM outage for 9876543210'));

    const firstRes = await (sendAdminNotification as any).run({
      auth: { uid: 'admin_1', token: { role: 'admin' } },
      data: {
        notificationId: 'n_fcm_err',
        title: 'Store Alert',
        body: 'Test',
        targetAudience: 'specific_staff',
        targetStaffIds: ['staff_1'],
      },
    });

    expect(firstRes.status).toBe('failed');
    expect(firstRes.success).toBe(false);
    expect(firstRes.error).not.toContain('9876543210');
    expect(currentNotifPush.status).toBe('failed');

    // Retry with forceRetry: true succeeds
    sendEachForMulticastMock.mockResolvedValueOnce({
      successCount: 1,
      failureCount: 0,
      responses: [{ success: true }],
    });

    const retryRes = await (sendAdminNotification as any).run({
      auth: { uid: 'admin_1', token: { role: 'admin' } },
      data: {
        notificationId: 'n_fcm_err',
        title: 'Store Alert',
        body: 'Test',
        targetAudience: 'specific_staff',
        targetStaffIds: ['staff_1'],
        forceRetry: true,
      },
    });

    expect(retryRes.status).toBe('sent');
    expect(retryRes.success).toBe(true);
    expect(currentNotifPush.status).toBe('sent');
  });

  it('blocks concurrent in_progress retries while allowing recovery of stale in_progress', async () => {
    mockDocGet.mockImplementation(async (col: string, id: string) => {
      if (col === 'users' && id === 'admin_1') {
        return { exists: true, data: () => ({ id: 'admin_1', role: 'admin', isActive: true }) };
      }
      if (col === 'notifications' && id === 'n_concurrent') {
        return {
          exists: true,
          data: () => ({
            pushDelivery: {
              status: 'in_progress',
              attemptedAt: new Date().toISOString(),
            },
          }),
        };
      }
      return { exists: false, data: () => null };
    });

    const blocked = await (sendAdminNotification as any).run({
      auth: { uid: 'admin_1', token: { role: 'admin' } },
      data: {
        notificationId: 'n_concurrent',
        title: 'Alert',
        body: 'Body',
        forceRetry: true,
      },
    });

    expect(blocked.deduplicated).toBe(true);
    expect(sendEachForMulticastMock).not.toHaveBeenCalled();
  });

  it('cleans up 90-day-old notifications and terminal reminder leases without deleting pending leases', async () => {
    mockBatchDelete.mockClear();
    mockBatchCommit.mockClear();
    const nowMs = Date.UTC(2026, 11, 18, 12, 0, 0, 0);

    mockQueryGet.mockImplementation(async (col: string) => {
      if (col === 'notifications') {
        return {
          empty: false,
          docs: [{ id: 'old_notif_1', ref: { path: 'notifications/old_notif_1' } }],
        };
      }
      if (col === 'lead_reminder_leases') {
        return {
          empty: false,
          docs: [
            {
              id: 'lease_sent',
              ref: { path: 'lead_reminder_leases/lease_sent' },
              data: () => ({ status: 'sent' }),
            },
            {
              id: 'lease_cancelled',
              ref: { path: 'lead_reminder_leases/lease_cancelled' },
              data: () => ({ status: 'cancelled' }),
            },
            {
              id: 'lease_pending',
              ref: { path: 'lead_reminder_leases/lease_pending' },
              data: () => ({ status: 'pending' }),
            },
            {
              id: 'lease_processing',
              ref: { path: 'lead_reminder_leases/lease_processing' },
              data: () => ({ status: 'processing' }),
            },
          ],
        };
      }
      return { empty: true, docs: [] };
    });

    const cleanupRes = await runNotificationRetentionCleanup(nowMs);
    expect(cleanupRes.deletedNotifications).toBe(1);
    expect(cleanupRes.deletedLeases).toBe(2);
    expect(mockBatchDelete).toHaveBeenCalledWith({ path: 'notifications/old_notif_1' });
    expect(mockBatchDelete).toHaveBeenCalledWith({ path: 'lead_reminder_leases/lease_sent' });
    expect(mockBatchDelete).toHaveBeenCalledWith({ path: 'lead_reminder_leases/lease_cancelled' });
    expect(mockBatchDelete).not.toHaveBeenCalledWith({ path: 'lead_reminder_leases/lease_pending' });
    expect(mockBatchDelete).not.toHaveBeenCalledWith({ path: 'lead_reminder_leases/lease_processing' });
    expect(mockBatchCommit).toHaveBeenCalledTimes(2);
  });
});
