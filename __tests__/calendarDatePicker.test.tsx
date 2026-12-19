import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Text, TextInput, TouchableOpacity } from 'react-native';
import { CalendarDatePickerField } from '../src/components/CalendarDatePickerField';
import {
  clampDateRange,
  formatCalendarDisplayDate,
  getCalendarMonthGrid,
  isDateWithinRange,
  normalizeToIsoDate,
} from '../src/utils/calendarDateUtils';

jest.mock('../src/context/ThemeContext', () => ({
  useTheme: () => ({
    isDark: false,
    colors: {
      primary: '#2563EB',
      card: '#FFFFFF',
      text: '#0F172A',
      textSecondary: '#475569',
      textMuted: '#94A3B8',
      border: '#E2E8F0',
      danger: '#DC2626',
    },
  }),
}));

describe('Native-Style Calendar Date Picker & Timezone-Safe Date Utilities', () => {
  it('converts YYYY-MM-DD, DD-MM-YYYY, and DD/MM/YYYY cleanly without timezone shifts', () => {
    expect(normalizeToIsoDate('2026-12-17')).toBe('2026-12-17');
    expect(normalizeToIsoDate('17-12-2026')).toBe('2026-12-17');
    expect(normalizeToIsoDate('17/12/2026')).toBe('2026-12-17');
    expect(normalizeToIsoDate('31-02-2026')).toBe('');

    expect(formatCalendarDisplayDate('2026-12-17')).toBe('17-12-2026');
    expect(formatCalendarDisplayDate('2026-01-01')).toBe('01-01-2026');
  });

  it('builds month calendar grid in UTC and validates leave date ranges accurately', () => {
    const dec2026 = getCalendarMonthGrid(2026, 11);
    expect(dec2026[0]).toBeNull();
    expect(dec2026[1]).toBeNull();
    expect(dec2026[2]).toEqual({ isoDate: '2026-12-01', day: 1 });
    expect(dec2026[dec2026.length - 1]).toEqual({ isoDate: '2026-12-31', day: 31 });

    expect(isDateWithinRange('2026-12-17', '2026-12-18')).toBe(false);
    expect(isDateWithinRange('2026-12-18', '2026-12-18')).toBe(true);
    expect(isDateWithinRange('2026-12-20', '2026-12-18', '2026-12-19')).toBe(false);

    expect(clampDateRange('2026-12-20', '2026-12-18')).toEqual({
      fromDate: '2026-12-20',
      toDate: '2026-12-20',
    });
  });

  it('supports Cancel and Confirm, enforces minimumDate, and never renders TextInput', () => {
    const onChange = jest.fn();
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <CalendarDatePickerField
          label="To Date *"
          value="2026-12-18"
          minimumDate="2026-12-18"
          onChange={onChange}
          testID="test-date-picker"
        />
      );
    });

    expect(tree.root.findAllByType(TextInput)).toHaveLength(0);
    expect(tree.root.findAllByType(Text).map(t => t.props.children)).toContain('18-12-2026');

    const trigger = tree.root.findByType(TouchableOpacity);
    act(() => {
      trigger.props.onPress();
    });

    // Day before minimumDate is disabled
    const dec17 = tree.root.findByProps({ accessibilityLabel: '2026-12-17' });
    expect(dec17.props.disabled).toBe(true);

    // Selecting valid day updates draft without calling onChange until Confirm
    const dec21 = tree.root.findByProps({ accessibilityLabel: '2026-12-21' });
    act(() => {
      dec21.props.onPress();
    });
    expect(onChange).not.toHaveBeenCalled();

    // Cancel discards selection
    const cancelBtn = tree.root
      .findAllByType(TouchableOpacity)
      .find(b => b.findAllByType(Text).some(t => t.props.children === 'Cancel'));
    act(() => {
      cancelBtn!.props.onPress();
    });
    expect(onChange).not.toHaveBeenCalled();

    // Re-open, select 21st, and Confirm
    act(() => {
      trigger.props.onPress();
    });
    act(() => {
      tree.root.findByProps({ accessibilityLabel: '2026-12-21' }).props.onPress();
    });
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Confirm date' }).props.onPress();
    });
    expect(onChange).toHaveBeenCalledWith('2026-12-21');

    act(() => {
      tree.unmount();
    });
  });

  it('supports direct year and month selection for DOB in DD/MM/YYYY format', () => {
    const onChange = jest.fn();
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <CalendarDatePickerField
          label="Date of Birth (DD/MM/YYYY) *"
          value="1998-05-14"
          displayFormat="DD/MM/YYYY"
          minimumDate="1940-01-01"
          maximumDate="2026-12-17"
          defaultYear={1998}
          onChange={onChange}
          testID="dob-picker"
        />
      );
    });

    expect(tree.root.findAllByType(Text).map(t => t.props.children)).toContain('14/05/1998');

    act(() => {
      tree.root.findByType(TouchableOpacity).props.onPress();
    });

    // Jump directly to birth year 1995 -> month May -> day 10 -> Confirm
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Select year' }).props.onPress();
    });
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Year 1995' }).props.onPress();
    });
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Month May' }).props.onPress();
    });
    act(() => {
      tree.root.findByProps({ accessibilityLabel: '1995-05-10' }).props.onPress();
    });
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Confirm date' }).props.onPress();
    });

    expect(onChange).toHaveBeenCalledWith('1995-05-10');

    act(() => {
      tree.unmount();
    });
  });
});
