import React, { useMemo, useState } from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react-native';
import { useTheme } from '../context/ThemeContext';
import { RADIUS, SPACING, TYPOGRAPHY } from '../theme';
import { getTodayDateString } from '../utils/format';
import {
  formatCalendarDisplayDate,
  getCalendarMonthGrid,
  isDateWithinRange,
  normalizeToIsoDate,
} from '../utils/calendarDateUtils';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

type PickerViewMode = 'days' | 'months' | 'years';

interface CalendarDatePickerFieldProps {
  label?: string;
  value?: string; // YYYY-MM-DD, DD-MM-YYYY, or DD/MM/YYYY
  placeholder?: string;
  error?: string;
  minimumDate?: string;
  maximumDate?: string;
  displayFormat?: 'DD-MM-YYYY' | 'DD/MM/YYYY';
  defaultYear?: number;
  onChange: (isoDate: string) => void;
  testID?: string;
}

export const CalendarDatePickerField: React.FC<CalendarDatePickerFieldProps> = ({
  label,
  value,
  placeholder,
  error,
  minimumDate,
  maximumDate,
  displayFormat = 'DD-MM-YYYY',
  defaultYear,
  onChange,
  testID,
}) => {
  const { colors } = useTheme();
  const [visible, setVisible] = useState(false);
  const [viewMode, setViewMode] = useState<PickerViewMode>('days');

  const todayIso = getTodayDateString();
  const selectedIso = normalizeToIsoDate(value);
  const rawDisplay = formatCalendarDisplayDate(value);
  const displayValue =
    rawDisplay && displayFormat === 'DD/MM/YYYY'
      ? rawDisplay.replace(/-/g, '/')
      : rawDisplay;
  const resolvedPlaceholder = placeholder || displayFormat;

  const minIso = normalizeToIsoDate(minimumDate);
  const maxIso = normalizeToIsoDate(maximumDate);
  const currentYear = Number(todayIso.slice(0, 4));
  const minYear = minIso ? Number(minIso.slice(0, 4)) : currentYear - 85;
  const maxYear = maxIso ? Number(maxIso.slice(0, 4)) : currentYear + 5;

  const yearOptions = useMemo(() => {
    const years: number[] = [];
    for (let y = maxYear; y >= minYear; y--) {
      years.push(y);
    }
    return years;
  }, [minYear, maxYear]);

  const resolveInitialAnchor = () => {
    if (selectedIso) return selectedIso;
    if (defaultYear) {
      const clampedYear = Math.min(Math.max(defaultYear, minYear), maxYear);
      return `${clampedYear}-01-01`;
    }
    return minIso || todayIso;
  };

  const initialAnchor = resolveInitialAnchor();
  const [viewYear, setViewYear] = useState(() => Number(initialAnchor.slice(0, 4)));
  const [viewMonth0, setViewMonth0] = useState(() => Number(initialAnchor.slice(5, 7)) - 1);
  const [draftIso, setDraftIso] = useState<string>(() => selectedIso || initialAnchor);

  const openPicker = () => {
    const anchor = resolveInitialAnchor();
    setViewYear(Number(anchor.slice(0, 4)));
    setViewMonth0(Number(anchor.slice(5, 7)) - 1);
    setDraftIso(selectedIso || (isDateWithinRange(anchor, minIso, maxIso) ? anchor : ''));
    setViewMode('days');
    setVisible(true);
  };

  const goPrevMonth = () => {
    if (viewMonth0 === 0) {
      if (viewYear - 1 >= minYear) {
        setViewYear(y => y - 1);
        setViewMonth0(11);
      }
    } else {
      setViewMonth0(m => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth0 === 11) {
      if (viewYear + 1 <= maxYear) {
        setViewYear(y => y + 1);
        setViewMonth0(0);
      }
    } else {
      setViewMonth0(m => m + 1);
    }
  };

  const grid = useMemo(
    () => getCalendarMonthGrid(viewYear, viewMonth0),
    [viewYear, viewMonth0]
  );

  const handleSelectDay = (isoDate: string) => {
    if (!isDateWithinRange(isoDate, minIso, maxIso)) return;
    setDraftIso(isoDate);
  };

  const handleSelectMonth = (month0: number) => {
    setViewMonth0(month0);
    setViewMode('days');
  };

  const handleSelectYear = (year: number) => {
    setViewYear(year);
    setViewMode('months');
  };

  const handleJumpToday = () => {
    if (!isDateWithinRange(todayIso, minIso, maxIso)) return;
    setViewYear(Number(todayIso.slice(0, 4)));
    setViewMonth0(Number(todayIso.slice(5, 7)) - 1);
    setDraftIso(todayIso);
    setViewMode('days');
  };

  const handleConfirm = () => {
    if (draftIso && isDateWithinRange(draftIso, minIso, maxIso)) {
      onChange(draftIso);
      setVisible(false);
    }
  };

  const canSelectToday = isDateWithinRange(todayIso, minIso, maxIso);
  const canConfirm = Boolean(draftIso && isDateWithinRange(draftIso, minIso, maxIso));

  return (
    <View style={styles.container}>
      {label ? (
        <Text style={[styles.label, { color: colors.textSecondary }]}>{label}</Text>
      ) : null}

      <TouchableOpacity
        testID={testID}
        activeOpacity={0.75}
        onPress={openPicker}
        accessibilityRole="button"
        accessibilityLabel={label || 'Select date'}
        style={[
          styles.fieldBox,
          {
            backgroundColor: colors.card,
            borderColor: error ? colors.danger : colors.border,
          },
        ]}
      >
        <Text
          style={[
            styles.fieldText,
            { color: displayValue ? colors.text : colors.textMuted },
          ]}
        >
          {displayValue || resolvedPlaceholder}
        </Text>
        <Calendar size={18} color={colors.primary} />
      </TouchableOpacity>

      {error ? (
        <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text>
      ) : null}

      <Modal
        visible={visible}
        transparent
        animationType="fade"
        onRequestClose={() => setVisible(false)}
      >
        <View style={styles.backdrop}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.text }]}>
                {label ? label.replace(/\s*\*$/, '') : 'Select Date'}
              </Text>
              <TouchableOpacity
                onPress={() => setVisible(false)}
                accessibilityLabel="Close calendar"
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <X size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {/* Month + Year direct selector header */}
            <View style={styles.monthNav}>
              <TouchableOpacity
                onPress={goPrevMonth}
                disabled={viewMode !== 'days'}
                style={[
                  styles.navBtn,
                  { borderColor: colors.border, opacity: viewMode === 'days' ? 1 : 0.35 },
                ]}
                accessibilityLabel="Previous month"
              >
                <ChevronLeft size={18} color={colors.text} />
              </TouchableOpacity>

              <View style={styles.selectorRow}>
                <TouchableOpacity
                  onPress={() => setViewMode(m => (m === 'months' ? 'days' : 'months'))}
                  accessibilityRole="button"
                  accessibilityLabel="Select month"
                  style={[
                    styles.selectorPill,
                    {
                      borderColor: viewMode === 'months' ? colors.primary : colors.border,
                      backgroundColor:
                        viewMode === 'months' ? `${colors.primary}15` : 'transparent',
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.selectorText,
                      { color: viewMode === 'months' ? colors.primary : colors.text },
                    ]}
                  >
                    {MONTH_NAMES[viewMonth0]}
                  </Text>
                  <ChevronDown size={14} color={colors.textSecondary} />
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => setViewMode(m => (m === 'years' ? 'days' : 'years'))}
                  accessibilityRole="button"
                  accessibilityLabel="Select year"
                  style={[
                    styles.selectorPill,
                    {
                      borderColor: viewMode === 'years' ? colors.primary : colors.border,
                      backgroundColor:
                        viewMode === 'years' ? `${colors.primary}15` : 'transparent',
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.selectorText,
                      { color: viewMode === 'years' ? colors.primary : colors.text },
                    ]}
                  >
                    {viewYear}
                  </Text>
                  <ChevronDown size={14} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                onPress={goNextMonth}
                disabled={viewMode !== 'days'}
                style={[
                  styles.navBtn,
                  { borderColor: colors.border, opacity: viewMode === 'days' ? 1 : 0.35 },
                ]}
                accessibilityLabel="Next month"
              >
                <ChevronRight size={18} color={colors.text} />
              </TouchableOpacity>
            </View>

            {viewMode === 'years' ? (
              <ScrollView style={styles.pickerScroll} showsVerticalScrollIndicator={false}>
                <View style={styles.gridWrap}>
                  {yearOptions.map(y => {
                    const isSelectedYear = y === viewYear;
                    return (
                      <TouchableOpacity
                        key={y}
                        onPress={() => handleSelectYear(y)}
                        accessibilityLabel={`Year ${y}`}
                        style={[
                          styles.yearCell,
                          isSelectedYear && { backgroundColor: colors.primary },
                        ]}
                      >
                        <Text
                          style={[
                            styles.yearText,
                            {
                              color: isSelectedYear ? '#FFFFFF' : colors.text,
                              fontWeight: isSelectedYear ? '700' : '500',
                            },
                          ]}
                        >
                          {y}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </ScrollView>
            ) : viewMode === 'months' ? (
              <View style={styles.gridWrap}>
                {SHORT_MONTHS.map((mLabel, m0) => {
                  const isSelectedMonth = m0 === viewMonth0;
                  return (
                    <TouchableOpacity
                      key={mLabel}
                      onPress={() => handleSelectMonth(m0)}
                      accessibilityLabel={`Month ${MONTH_NAMES[m0]}`}
                      style={[
                        styles.monthCell,
                        isSelectedMonth && { backgroundColor: colors.primary },
                      ]}
                    >
                      <Text
                        style={[
                          styles.yearText,
                          {
                            color: isSelectedMonth ? '#FFFFFF' : colors.text,
                            fontWeight: isSelectedMonth ? '700' : '500',
                          },
                        ]}
                      >
                        {mLabel}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : (
              <>
                <View style={styles.weekRow}>
                  {WEEKDAYS.map(day => (
                    <Text
                      key={day}
                      style={[styles.weekLabel, { color: colors.textMuted }]}
                    >
                      {day}
                    </Text>
                  ))}
                </View>

                <View style={styles.grid}>
                  {grid.map((cell, idx) => {
                    if (!cell) {
                      return <View key={`empty_${idx}`} style={styles.dayCell} />;
                    }
                    const enabled = isDateWithinRange(cell.isoDate, minIso, maxIso);
                    const isSelected = cell.isoDate === draftIso;
                    const isToday = cell.isoDate === todayIso;

                    return (
                      <TouchableOpacity
                        key={cell.isoDate}
                        disabled={!enabled}
                        onPress={() => handleSelectDay(cell.isoDate)}
                        style={[
                          styles.dayCell,
                          isSelected && { backgroundColor: colors.primary },
                          !isSelected && isToday && {
                            borderWidth: 1,
                            borderColor: colors.primary,
                          },
                        ]}
                        accessibilityLabel={cell.isoDate}
                        accessibilityState={{ selected: isSelected, disabled: !enabled }}
                      >
                        <Text
                          style={[
                            styles.dayText,
                            {
                              color: isSelected
                                ? '#FFFFFF'
                                : enabled
                                ? colors.text
                                : colors.textMuted,
                              fontWeight: isSelected || isToday ? '700' : '500',
                              opacity: enabled ? 1 : 0.4,
                            },
                          ]}
                        >
                          {cell.day}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </>
            )}

            <View style={styles.footer}>
              {canSelectToday ? (
                <TouchableOpacity
                  onPress={handleJumpToday}
                  style={[styles.footerBtn, { borderColor: colors.border }]}
                >
                  <Text style={{ fontSize: 13, fontWeight: '600', color: colors.primary }}>
                    Today
                  </Text>
                </TouchableOpacity>
              ) : (
                <View />
              )}
              <View style={styles.footerRight}>
                <TouchableOpacity
                  onPress={() => setVisible(false)}
                  style={[styles.footerBtn, { borderColor: colors.border }]}
                >
                  <Text style={{ fontSize: 13, fontWeight: '600', color: colors.textSecondary }}>
                    Cancel
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={!canConfirm}
                  onPress={handleConfirm}
                  accessibilityRole="button"
                  accessibilityLabel="Confirm date"
                  style={[
                    styles.confirmBtn,
                    {
                      backgroundColor: colors.primary,
                      opacity: canConfirm ? 1 : 0.45,
                    },
                  ]}
                >
                  <Text style={{ fontSize: 13, fontWeight: '700', color: '#FFFFFF' }}>
                    Confirm
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginBottom: SPACING.md,
  },
  label: {
    ...TYPOGRAPHY.label,
    marginBottom: 6,
  },
  fieldBox: {
    minHeight: 46,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  fieldText: {
    fontSize: 15,
    fontWeight: '500',
  },
  errorText: {
    fontSize: 12,
    marginTop: 4,
    fontWeight: '500',
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.sm,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  monthNav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.sm,
    gap: 6,
  },
  navBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectorRow: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
  },
  selectorPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
  },
  selectorText: {
    fontSize: 13,
    fontWeight: '700',
  },
  pickerScroll: {
    maxHeight: 240,
  },
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingVertical: 4,
  },
  yearCell: {
    width: '25%',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 2,
  },
  monthCell: {
    width: '33.3333%',
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 3,
  },
  yearText: {
    fontSize: 13,
  },
  weekRow: {
    flexDirection: 'row',
    marginBottom: 4,
  },
  weekLabel: {
    width: '14.2857%',
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '600',
    paddingVertical: 4,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  dayCell: {
    width: '14.2857%',
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 2,
  },
  dayText: {
    fontSize: 13,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: SPACING.md,
  },
  footerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  footerBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  confirmBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
  },
});
