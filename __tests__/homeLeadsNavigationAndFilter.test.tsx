import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { ScrollView, Text } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { HomeScreen } from '../src/screens/HomeScreen';
import {
  LeadListScreen,
  filterLeadsForView,
  resolveLeadsInitialFilter,
} from '../src/screens/LeadListScreen';
import { LeadService, isPendingFollowUpLead } from '../src/services/leadService';
import { StorageService } from '../src/services/storageService';
import { CustomerLead, User } from '../src/types';

jest.mock('react-native/Libraries/Lists/FlatList', () => {
  const React = require('react');
  const { View } = require('react-native');
  const MockFlatList = ({ data = [], renderItem, ListEmptyComponent }: any) => {
    if (!data.length && ListEmptyComponent) return ListEmptyComponent;
    return React.createElement(
      View,
      null,
      data.map((item: any, index: number) =>
        React.createElement(React.Fragment, { key: item?.id || index }, renderItem({ item, index }))
      )
    );
  };
  return { __esModule: true, default: MockFlatList };
});

jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    init: jest.fn().mockResolvedValue(true),
    getAuth: jest.fn(() => ({ currentUser: { uid: 'staff_lead_1' } })),
    getFirestore: jest.fn(() => null),
    getStorage: jest.fn(() => null),
  },
}));

jest.mock('../src/context/ShopConfigContext', () => ({
  useShopConfig: () => ({
    config: {
      shopName: 'Parth Mobile Care',
      latitude: 21.1702,
      longitude: 72.8311,
      geofenceRadius: 100,
    },
    refreshShopConfig: jest.fn(),
  }),
}));

const mockNavigate = jest.fn();
const mockSetParams = jest.fn();
const mockTabPressCallbacks: Array<() => void> = [];
const mockAddListener = jest.fn((event: string, cb: () => void) => {
  if (event === 'tabPress' && typeof cb === 'function') {
    mockTabPressCallbacks.push(cb);
  }
  return jest.fn();
});
const mockNavigation = {
  navigate: mockNavigate,
  addListener: mockAddListener,
  setParams: mockSetParams,
};

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useFocusEffect: jest.fn(),
}));

const mockAuthValue = {
  currentUser: {
    id: 'staff_lead_1',
    name: 'Ramesh',
    email: 'ramesh@pmc.in',
    phone: '9876543210',
    role: 'staff',
    designation: 'Sales Executive',
    joinedDate: '2026-01-01',
    basicSalary: 15000,
    monthlyTarget: 100000,
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  logout: jest.fn(),
};

jest.mock('../src/context/AuthContext', () => ({
  useAuth: () => mockAuthValue,
}));

jest.mock('../src/context/ThemeContext', () => ({
  useTheme: () => ({
    isDark: false,
    colors: {
      primary: '#2563EB',
      primaryLight: '#EFF6FF',
      background: '#F8FAFC',
      card: '#FFFFFF',
      text: '#0F172A',
      textSecondary: '#475569',
      textMuted: '#94A3B8',
      border: '#E2E8F0',
      borderLight: '#F1F5F9',
      success: '#16A34A',
      warning: '#D97706',
      danger: '#DC2626',
      info: '#0284C7',
      accent: '#10B981',
    },
  }),
}));

jest.mock('../src/context/AlertContext', () => ({
  useAlert: () => ({
    showSuccess: jest.fn(),
    showError: jest.fn(),
    showWarning: jest.fn(),
    showConfirm: jest.fn(),
  }),
}));

jest.mock('../src/services/firestoreSync', () => ({
  FIRESTORE_COLLECTIONS: {
    LEADS: 'leads',
  },
  FirestoreSyncService: {
    subscribeToLeads: jest.fn(() => jest.fn()),
    fetchMySecondHandSales: jest.fn().mockResolvedValue([]),
    fetchAllSecondHandSalesAdmin: jest.fn().mockResolvedValue([]),
    fetchMySalesTargets: jest.fn().mockResolvedValue([]),
    syncLead: jest.fn().mockResolvedValue(true),
  },
}));

jest.mock('../src/services/notificationService', () => ({
  NotificationService: {
    requestNotificationPermission: jest.fn().mockResolvedValue(true),
    checkAndTriggerLeadReminders: jest.fn().mockResolvedValue(undefined),
  },
}));

const sampleLeads: CustomerLead[] = [
  {
    id: 'lead_pending_1',
    name: 'Asha Patel',
    phone: '9876500001',
    interestedBrand: 'Apple',
    interestedModel: 'iPhone 15',
    budget: 65000,
    remarks: '',
    status: 'follow_up',
    followUpDate: '2026-12-16',
    createdBy: 'staff_lead_1',
    createdByName: 'Ramesh',
    assignedTo: 'staff_lead_1',
    createdAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T10:00:00.000Z',
    history: [],
  },
  {
    id: 'lead_pending_2',
    name: 'Vikram Joshi',
    phone: '9876500002',
    interestedBrand: 'Samsung',
    interestedModel: 'S24',
    budget: 55000,
    remarks: '',
    status: 'interested',
    followUpDate: '2026-12-17',
    createdBy: 'staff_lead_1',
    createdByName: 'Ramesh',
    assignedTo: 'staff_lead_1',
    createdAt: '2026-12-17T09:00:00.000Z',
    updatedAt: '2026-12-17T09:00:00.000Z',
    history: [],
  },
  {
    id: 'lead_converted_1',
    name: 'Karan Mehta',
    phone: '9876500003',
    interestedBrand: 'OnePlus',
    interestedModel: '12R',
    budget: 40000,
    remarks: '',
    status: 'purchased',
    followUpDate: '2026-12-16', // even if old followUpDate remains, purchased must NEVER appear in Pending Follow-Ups
    createdBy: 'staff_lead_1',
    createdByName: 'Ramesh',
    assignedTo: 'staff_lead_1',
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-17T11:00:00.000Z',
    history: [],
  },
  {
    id: 'lead_future_1',
    name: 'Neha Shah',
    phone: '9876500004',
    interestedBrand: 'Vivo',
    interestedModel: 'V40',
    budget: 35000,
    remarks: '',
    status: 'follow_up',
    followUpDate: '2026-12-25',
    createdBy: 'staff_lead_1',
    createdByName: 'Ramesh',
    assignedTo: 'staff_lead_1',
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
    history: [],
  },
  {
    id: 'lead_other_staff',
    name: 'Other Staff Lead',
    phone: '9876500005',
    interestedBrand: 'Oppo',
    interestedModel: 'Reno 12',
    budget: 30000,
    remarks: '',
    status: 'purchased',
    followUpDate: '2026-12-16',
    createdBy: 'staff_lead_2',
    createdByName: 'Suresh',
    assignedTo: 'staff_lead_2',
    createdAt: '2026-12-16T10:00:00.000Z',
    updatedAt: '2026-12-16T10:00:00.000Z',
    history: [],
  },
];

describe('Home Screen Pending Follow-Ups & Converted Leads Navigation', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    mockTabPressCallbacks.length = 0;
    await AsyncStorage.clear();
    StorageService.clearMemoryCache();
    await AsyncStorage.setItem('@pmc_leads', JSON.stringify(sampleLeads));
  });

  it('resolves explicit navigation parameters and preserves generic All default', () => {
    expect(resolveLeadsInitialFilter('pending_followups')).toBe('Pending_FollowUps');
    expect(resolveLeadsInitialFilter('converted')).toBe('Purchased');
    expect(resolveLeadsInitialFilter('purchased')).toBe('Purchased');
    expect(resolveLeadsInitialFilter('all')).toBe('All');
    expect(resolveLeadsInitialFilter(undefined)).toBe('All');
  });

  it('filters Pending Follow-Ups without converted/lost/future leads and Converted without pending leads', () => {
    const today = '2026-12-17';
    const staffLeads = sampleLeads.filter(l => l.createdBy === 'staff_lead_1');

    const pending = filterLeadsForView(staffLeads, 'Pending_FollowUps', '', today);
    expect(pending.map(l => l.id)).toEqual(['lead_pending_1', 'lead_pending_2']);
    expect(pending.some(l => l.status === 'purchased')).toBe(false);
    expect(isPendingFollowUpLead(sampleLeads[2], today)).toBe(false);

    const converted = filterLeadsForView(staffLeads, 'Purchased', '', today);
    expect(converted.map(l => l.id)).toEqual(['lead_converted_1']);
    expect(converted).toHaveLength(1);
  });

  it('scopes leads by staff ownership in LeadService.getLeadsForUser', async () => {
    const staffUser: User = {
      id: 'staff_lead_1',
      name: 'Ramesh',
      email: 'ramesh@pmc.in',
      phone: '9876543210',
      role: 'staff',
      designation: 'Sales Executive',
      joinedDate: '2026-01-01',
      basicSalary: 15000,
      monthlyTarget: 100000,
      isActive: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const adminUser: User = { ...staffUser, id: 'admin_1', role: 'admin' };

    const staffScoped = await LeadService.getLeadsForUser(staffUser);
    expect(staffScoped.some(l => l.id === 'lead_other_staff')).toBe(false);

    const adminScoped = await LeadService.getLeadsForUser(adminUser);
    expect(adminScoped.some(l => l.id === 'lead_other_staff')).toBe(true);
  });

  it('navigates from HomeScreen Pending Follow-Ups and Closed Leads (CONVERTED) cards with explicit filter params', async () => {
    jest.useFakeTimers();
    let tree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(
          <HomeScreen navigation={{ navigate: mockNavigate, addListener: mockAddListener }} />
        );
      });
      await act(async () => {
        jest.advanceTimersByTime(100);
        await Promise.resolve();
      });

      const findCardByLabel = (label: string) => {
        const pressables = tree.root.findAll(n => typeof n.props?.onPress === 'function');
        return pressables.find(t =>
          t.findAllByType(Text).some(txt => txt.props.children === label)
        );
      };

      const pendingCard = findCardByLabel('Pending Follow-Ups');
      expect(pendingCard).toBeDefined();
      await act(async () => {
        pendingCard!.props.onPress();
      });
      expect(mockNavigate).toHaveBeenCalledWith(
        'LeadsTab',
        expect.objectContaining({ initialFilter: 'pending_followups' })
      );

      const closedCard = findCardByLabel('Closed Leads');
      expect(closedCard).toBeDefined();
      await act(async () => {
        closedCard!.props.onPress();
      });
      expect(mockNavigate).toHaveBeenCalledWith(
        'LeadsTab',
        expect.objectContaining({ initialFilter: 'converted' })
      );

      const todayCard = findCardByLabel('Today Leads');
      expect(todayCard).toBeDefined();
      await act(async () => {
        todayCard!.props.onPress();
      });
      expect(mockNavigate).toHaveBeenCalledWith(
        'LeadsTab',
        expect.objectContaining({ initialFilter: 'all' })
      );
    } finally {
      if (tree) {
        await act(async () => {
          tree.unmount();
        });
      }
      jest.useRealTimers();
    }
  });

  it('updates LeadListScreen displayed records immediately when switching between pending_followups and converted params', async () => {
    let tree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(
          <LeadListScreen route={{ params: { initialFilter: 'pending_followups', filterRequestId: 1 } }} />
        );
      });
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 20));
      });

      const getVisibleNames = () =>
        tree.root.findAllByType(Text).map(t => t.props.children).filter(c => typeof c === 'string');

      let texts = getVisibleNames();
      expect(texts).toContain('Asha Patel');
      expect(texts).not.toContain('Karan Mehta');

      await act(async () => {
        tree.update(
          <LeadListScreen route={{ params: { initialFilter: 'converted', filterRequestId: 2 } }} />
        );
      });

      texts = getVisibleNames();
      expect(texts).toContain('Karan Mehta');
      expect(texts).not.toContain('Asha Patel');
    } finally {
      if (tree) {
        await act(async () => {
          tree.unmount();
        });
      }
    }
  });

  it('resets LeadListScreen filter back to All Leads on tabPress or initialFilter="all" after viewing Converted or Pending Follow-Ups', async () => {
    let tree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(
          <LeadListScreen route={{ params: { initialFilter: 'converted', filterRequestId: 10 } }} />
        );
      });
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 20));
      });

      const getVisibleNames = () =>
        tree.root.findAllByType(Text).map(t => t.props.children).filter(c => typeof c === 'string');

      expect(getVisibleNames()).toContain('Karan Mehta');
      expect(getVisibleNames()).not.toContain('Asha Patel');

      // Simulate tapping bottom Leads tab (triggers tabPress listener)
      expect(mockTabPressCallbacks.length).toBeGreaterThan(0);
      await act(async () => {
        mockTabPressCallbacks.forEach(cb => cb());
      });

      expect(mockSetParams).toHaveBeenCalledWith(
        expect.objectContaining({ initialFilter: 'all' })
      );
      expect(getVisibleNames()).toContain('Asha Patel');
      expect(getVisibleNames()).toContain('Karan Mehta');
      expect(getVisibleNames()).toContain('Neha Shah');

      // Also verify switching from Pending Follow-Ups to All via params
      await act(async () => {
        tree.update(
          <LeadListScreen route={{ params: { initialFilter: 'pending_followups', filterRequestId: 11 } }} />
        );
      });
      expect(getVisibleNames()).toContain('Asha Patel');
      expect(getVisibleNames()).not.toContain('Karan Mehta');

      await act(async () => {
        tree.update(
          <LeadListScreen route={{ params: { initialFilter: 'all', filterRequestId: 12 } }} />
        );
      });
      expect(getVisibleNames()).toContain('Asha Patel');
      expect(getVisibleNames()).toContain('Karan Mehta');
    } finally {
      if (tree) {
        await act(async () => {
          tree.unmount();
        });
      }
    }
  });

  it('auto-scrolls the horizontal filter ScrollView so Converted and Pending Follow-Ups chips are immediately visible', async () => {
    const scrollSpy = jest.spyOn(ScrollView.prototype as any, 'scrollTo').mockImplementation(() => {});
    let tree!: renderer.ReactTestRenderer;
    try {
      await act(async () => {
        tree = renderer.create(
          <LeadListScreen route={{ params: { initialFilter: 'converted', filterRequestId: 20 } }} />
        );
      });
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 20));
      });

      const convertedWrapper = tree.root.findByProps({ testID: 'lead-filter-chip-Purchased' });
      await act(async () => {
        convertedWrapper.props.onLayout({ nativeEvent: { layout: { x: 240, width: 110 } } });
      });

      expect(scrollSpy).toHaveBeenCalledWith(
        expect.objectContaining({ x: 228 })
      );

      // Switching to Pending Follow-Ups also scrolls to Pending Follow-Ups chip
      const pendingWrapper = tree.root.findByProps({ testID: 'lead-filter-chip-Pending_FollowUps' });
      await act(async () => {
        pendingWrapper.props.onLayout({ nativeEvent: { layout: { x: 96, width: 132 } } });
      });
      await act(async () => {
        tree.update(
          <LeadListScreen route={{ params: { initialFilter: 'pending_followups', filterRequestId: 21 } }} />
        );
      });

      expect(scrollSpy).toHaveBeenCalledWith(
        expect.objectContaining({ x: 84 })
      );
    } finally {
      scrollSpy.mockRestore();
      if (tree) {
        await act(async () => {
          tree.unmount();
        });
      }
    }
  });
});
