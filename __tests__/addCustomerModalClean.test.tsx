import React from 'react';
import renderer, { act } from 'react-test-renderer';

const mockCreateLead = jest.fn().mockResolvedValue({
  id: 'lead_test_1',
  name: 'Rajesh Kumar',
  phone: '9876543210',
  interestedBrand: 'Vivo',
  interestedModel: 'Vivo V50',
  budget: 25000,
  remarks: '',
  status: 'new',
  createdBy: 'staff_1',
  createdByName: 'Iron Man',
  createdAt: '2026-12-04T05:00:00.000Z',
  updatedAt: '2026-12-04T05:00:00.000Z',
  history: [],
});

const mockShowWarning = jest.fn();
const mockShowSuccess = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()) }),
}));

jest.mock('../src/context/AuthContext', () => ({
  useAuth: () => ({
    currentUser: {
      id: 'staff_1',
      name: 'Iron Man',
      role: 'staff',
      isActive: true,
    },
  }),
}));

jest.mock('../src/context/ThemeContext', () => ({
  useTheme: () => ({
    isDark: false,
    colors: {
      primary: '#1E40AF',
      background: '#F8FAFC',
      card: '#FFFFFF',
      surface: '#FFFFFF',
      text: '#0F172A',
      textSecondary: '#475569',
      textMuted: '#94A3B8',
      border: '#E2E8F0',
      danger: '#DC2626',
      success: '#16A34A',
      warning: '#D97706',
    },
  }),
}));

jest.mock('../src/context/AlertContext', () => ({
  useAlert: () => ({
    showSuccess: mockShowSuccess,
    showError: jest.fn(),
    showWarning: mockShowWarning,
    showConfirm: jest.fn(),
  }),
}));

jest.mock('../src/services/leadService', () => ({
  LeadService: {
    getLeadsForUser: jest.fn().mockResolvedValue([]),
    createLead: (...args: any[]) => mockCreateLead(...args),
  },
}));

jest.mock('../src/services/firebase', () => ({
  __esModule: true,
  default: {
    getFirestore: jest.fn(() => null),
    getAuth: jest.fn(() => ({ currentUser: null })),
  },
}));

jest.mock('../src/services/firestoreSync', () => ({
  FIRESTORE_COLLECTIONS: { LEADS: 'leads' },
  FirestoreSyncService: {
    subscribeToLeads: jest.fn(() => jest.fn()),
  },
}));

import { LeadListScreen } from '../src/screens/LeadListScreen';

describe('Add Customer Modal — Notes & Device Issue Photos Removed', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    jest.setSystemTime(new Date('2026-12-17T04:00:00.000Z'));
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const collectText = (node: any): string[] => {
    if (!node) return [];
    if (typeof node === 'string') return [node];
    if (Array.isArray(node)) return node.flatMap(collectText);
    return (node.children || []).flatMap(collectText);
  };

  it('does not render Notes / Remarks or Device Issue / Repair Photos in Add Customer modal, while preserving remaining fields and Save Customer', async () => {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<LeadListScreen />);
    });

    // Open Add Customer modal via FAB
    const fab = tree.root.findAll(
      n => typeof n.props?.onPress === 'function' && n.props?.activeOpacity === 0.85
    )[0];
    expect(fab).toBeDefined();
    await act(async () => {
      fab.props.onPress();
    });

    const json = tree.toJSON();
    const allText = collectText(json).join(' ');

    // Removed sections must NOT appear
    expect(allText).not.toContain('Notes / Remarks');
    expect(allText).not.toContain('Device Issue / Repair Photos');
    expect(allText).not.toContain('Capture up to 3 photos');
    expect(allText).not.toContain('Device Issue Photo 1');

    // Preserved sections MUST appear
    expect(allText).toContain('Add Customer');
    expect(allText).toContain('Save customer details & follow-up');
    expect(allText).toContain('Next Follow-up Time *');
    expect(allText).toContain('10:00 AM');
    expect(allText).toContain('11:30 AM');
    expect(allText).toContain('02:00 PM');
    expect(allText).toContain('04:30 PM');
    expect(allText).toContain('Save Customer');

    // Validation still works when saving empty form
    const saveBtn = tree.root.find(
      n => n.props?.title === 'Save Customer' && typeof n.props?.onPress === 'function'
    );
    await act(async () => {
      await saveBtn.props.onPress();
    });
    expect(mockShowWarning).toHaveBeenCalledWith('Validation Error', 'Customer name is required.');
    expect(mockCreateLead).not.toHaveBeenCalled();

    // Fill required fields & save
    const nameInput = tree.root.find(n => n.props?.label === 'Customer Name *');
    const phoneInput = tree.root.find(n => n.props?.label === 'Mobile Number *');
    await act(async () => {
      nameInput.props.onChangeText('Rajesh Kumar');
      phoneInput.props.onChangeText('9876543210');
    });

    await act(async () => {
      await saveBtn.props.onPress();
    });

    expect(mockCreateLead).toHaveBeenCalledTimes(1);
    const payload = mockCreateLead.mock.calls[0][0];
    expect(payload.name).toBe('Rajesh Kumar');
    expect(payload.phone).toBe('9876543210');
    expect(payload.remarks).toBe('');
    expect(payload.inquiryPhotos).toBeUndefined();
    expect(payload.repairPhotos).toBeUndefined();

    await act(async () => {
      tree.unmount();
    });
  });
});
