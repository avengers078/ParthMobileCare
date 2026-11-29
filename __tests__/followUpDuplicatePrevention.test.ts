import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    init: jest.fn().mockResolvedValue(true),
    getAuth: jest.fn(() => ({ currentUser: { uid: 'staff_1' } })),
    getFirestore: jest.fn(() => ({})),
    getStorage: jest.fn(() => ({})),
  },
}));

import { StorageService } from '../src/services/storageService';
import { LeadService } from '../src/services/leadService';
import { NotificationService } from '../src/services/notificationService';
import { FirestoreSyncService } from '../src/services/firestoreSync';
import { getTodayDateString } from '../src/utils/format';

describe('Follow-Up & Lead Duplicate Alert Prevention', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    StorageService.clearMemoryCache();
    await AsyncStorage.clear();
    jest.spyOn(FirestoreSyncService, 'syncDocument').mockResolvedValue(true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('prevents duplicate Follow-Up Due Today alerts across repeated concurrent checks', async () => {
    const today = getTodayDateString();
    jest.spyOn(LeadService, 'getDueFollowUps').mockResolvedValue([
      {
        id: 'lead_1795698462846_8qr9j',
        name: 'Parthiv',
        phone: '9876543210',
        interestedBrand: 'Vivo',
        interestedModel: 'Xiaomi',
        budget: 25000,
        remarks: 'Test',
        status: 'follow_up',
        followUpDate: today,
        followUpTime: '09:00 PM',
        createdBy: 'staff_1',
        createdByName: 'Ramesh',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        history: [],
      },
    ]);

    await Promise.all([
      NotificationService.checkAndTriggerLeadReminders(),
      NotificationService.checkAndTriggerLeadReminders(),
      NotificationService.checkAndTriggerLeadReminders(),
    ]);

    const notifs = await StorageService.getNotifications();
    const dueNotifs = notifs.filter(n => n.relatedId === 'lead_1795698462846_8qr9j');
    expect(dueNotifs).toHaveLength(1);
    expect(dueNotifs[0].title).toBe('Follow-Up Due Today: Parthiv');
    expect(dueNotifs[0].id).toContain('notif_followup_due_lead_1795698462846_8qr9j_');
  });

  it('distinguishes Follow-Up Overdue from Follow-Up Due Today and prevents duplicates', async () => {
    jest.spyOn(LeadService, 'getDueFollowUps').mockResolvedValue([
      {
        id: 'lead_overdue_1',
        name: 'Kiran',
        phone: '9999988888',
        interestedBrand: 'Apple',
        interestedModel: 'iPhone 15',
        budget: 70000,
        remarks: 'Test',
        status: 'follow_up',
        followUpDate: '2020-01-01',
        followUpTime: '11:00 AM',
        createdBy: 'staff_1',
        createdByName: 'Ramesh',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        history: [],
      },
    ]);

    const first = await NotificationService.checkAndTriggerLeadReminders();
    const second = await NotificationService.checkAndTriggerLeadReminders();

    expect(first).toBe(1);
    expect(second).toBe(0);

    const notifs = await StorageService.getNotifications();
    expect(notifs).toHaveLength(1);
    expect(notifs[0].title).toBe('Follow-Up Overdue: Kiran');
  });
});
