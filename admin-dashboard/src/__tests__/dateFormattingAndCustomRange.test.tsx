import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import {
  DEFAULT_DATE_FILTER_STATE,
  formatDateIST,
  formatDateTimeIST,
  formatISOToDDMMYYYY,
  formatMonthYearIST,
  formatTimeIST,
  parseDDMMYYYYToISO,
} from '../utils/dateUtils';
import { DateFilterBar } from '../components/common/DateFilterBar';
import { ISTDateInput } from '../components/common/ISTDateInput';

describe('Global IST Date Formatting (DD/MM/YYYY & DD/MM/YYYY • hh:mm AM/PM)', () => {
  it('formats YYYY-MM-DD directly to DD/MM/YYYY without UTC shifting', () => {
    expect(formatDateIST('2026-12-06')).toBe('06/12/2026');
    expect(formatDateIST('2027-01-15')).toBe('15/01/2027');
    expect(formatDateIST('2026-03-09')).toBe('09/03/2026');
    expect(formatDateTimeIST('2026-12-06')).toBe('06/12/2026');
  });

  it('formats UTC ISO timestamps across the 12:00 AM – 5:30 AM IST midnight boundary', () => {
    // 2026-12-15T18:29:00.000Z === 15/12/2026 23:59 IST
    expect(formatDateIST('2026-12-15T18:29:00.000Z')).toBe('15/12/2026');
    expect(formatDateTimeIST('2026-12-15T18:29:00.000Z')).toBe('15/12/2026 • 11:59 PM');

    // 2026-12-15T18:30:00.000Z === 16/12/2026 00:00 IST (12:00 AM)
    expect(formatDateIST('2026-12-15T18:30:00.000Z')).toBe('16/12/2026');
    expect(formatDateTimeIST('2026-12-15T18:30:00.000Z')).toBe('16/12/2026 • 12:00 AM');

    // 2026-12-15T23:59:00.000Z === 16/12/2026 05:29 IST (05:29 AM)
    expect(formatDateIST('2026-12-15T23:59:00.000Z')).toBe('16/12/2026');
    expect(formatDateTimeIST('2026-12-15T23:59:00.000Z')).toBe('16/12/2026 • 05:29 AM');

    // 2026-12-06T11:00:00.000Z === 06/12/2026 16:30 IST (04:30 PM)
    expect(formatDateTimeIST('2026-12-06T11:00:00.000Z')).toBe('06/12/2026 • 04:30 PM');
  });

  it('formats Firestore Timestamp objects (toDate and seconds)', () => {
    const withToDate = { toDate: () => new Date('2026-12-06T11:00:00.000Z') };
    const withSeconds = { seconds: Math.floor(new Date('2026-12-15T18:30:00.000Z').getTime() / 1000) };

    expect(formatDateTimeIST(withToDate)).toBe('06/12/2026 • 04:30 PM');
    expect(formatDateIST(withSeconds)).toBe('16/12/2026');
    expect(formatTimeIST(withToDate)).toBe('04:30 PM');
  });

  it('handles null, undefined, empty, and invalid dates safely', () => {
    expect(formatDateIST(null)).toBe('—');
    expect(formatDateIST(undefined)).toBe('—');
    expect(formatDateIST('')).toBe('—');
    expect(formatDateIST('invalid-date')).toBe('—');
    expect(formatDateTimeIST(null)).toBe('—');
    expect(formatDateTimeIST('invalid-date')).toBe('—');
    expect(formatDateIST(undefined, 'Not Provided')).toBe('Not Provided');
  });

  it('preserves month-only formatting for payroll cycle selectors', () => {
    expect(formatMonthYearIST('2026-12')).toBe('December 2026');
    expect(formatMonthYearIST('2027-01')).toBe('January 2027');
  });

  it('validates and parses DD/MM/YYYY inputs strictly without impossible calendar dates', () => {
    expect(formatISOToDDMMYYYY('2026-12-06')).toBe('06/12/2026');
    expect(parseDDMMYYYYToISO('06/12/2026')).toBe('2026-12-06');
    expect(parseDDMMYYYYToISO('29/02/2024')).toBe('2024-02-29'); // Leap year valid
    expect(parseDDMMYYYYToISO('29/02/2025')).toBeNull(); // Non-leap year invalid
    expect(parseDDMMYYYYToISO('31/02/2026')).toBeNull();
    expect(parseDDMMYYYYToISO('32/01/2026')).toBeNull();
    expect(parseDDMMYYYYToISO('06-12-2026')).toBeNull();
  });
});

describe('DateFilterBar Custom Date Range UI & ISTDateInput', () => {
  it('renders DD/MM/YYYY placeholder and formatted value in ISTDateInput (never raw YYYY-MM-DD)', () => {
    const html = renderToStaticMarkup(
      <ISTDateInput label="Start Date" value="2026-12-06" onChange={() => {}} />
    );
    expect(html).toContain('placeholder="DD/MM/YYYY"');
    expect(html).toContain('value="06/12/2026"');
    expect(html).toContain('Open calendar');
  });

  it('renders Custom Date Range inputs, Apply, Reset, and Cancel even in compact mode', () => {
    const html = renderToStaticMarkup(
      <DateFilterBar
        label="Lead Created"
        compact
        value={{
          mode: 'range',
          selectedDate: '2026-12-10',
          startDate: '2026-12-01',
          endDate: '2026-12-10',
        }}
        onChange={() => {}}
        presets={['all', 'today', 'yesterday', 'week', 'month']}
      />
    );
    expect(html).toContain('Custom Date Range');
    expect(html).toContain('Start Date');
    expect(html).toContain('End Date');
    expect(html).toContain('value="01/12/2026"');
    expect(html).toContain('value="10/12/2026"');
    expect(html).toContain('Apply');
    expect(html).toContain('Reset');
    expect(html).toContain('Cancel');
  });

  it('displays validation error and disables Apply when Start Date > End Date', () => {
    const html = renderToStaticMarkup(
      <DateFilterBar
        label="Audit Period"
        compact
        value={{
          mode: 'range',
          selectedDate: '2026-12-05',
          startDate: '2026-12-15',
          endDate: '2026-12-05',
        }}
        onChange={() => {}}
      />
    );
    expect(html).toContain('End date cannot be earlier than start date.');
    expect(html).toContain('disabled=""');
  });

  it('does not render Custom Date Range panel when mode is all', () => {
    const html = renderToStaticMarkup(
      <DateFilterBar
        label="Lead Created"
        compact
        value={DEFAULT_DATE_FILTER_STATE}
        onChange={() => {}}
      />
    );
    expect(html).not.toContain('Custom Date Range');
    expect(html).toContain('Custom');
  });
});
