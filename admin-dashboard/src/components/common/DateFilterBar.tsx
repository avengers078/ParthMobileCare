import React, { useEffect, useState } from 'react';
import { RotateCcw, Check, X } from 'lucide-react';
import {
  DateFilterState,
  DatePresetId,
  getISTDateString,
  getISTQuickPresetRange,
  resolveActiveDatePreset,
  validateDateRange,
} from '../../utils/dateUtils';
import { ISTDateInput } from './ISTDateInput';

const PRESET_LABELS: Record<DatePresetId, string> = {
  all: 'All Dates',
  today: 'Today',
  yesterday: 'Yesterday',
  week: 'This Week',
  month: 'This Month',
  last_month: 'Last Month',
  last_7_days: 'Last 7 Days',
  last_30_days: 'Last 30 Days',
};

interface DateFilterBarProps {
  label?: string;
  value: DateFilterState;
  onChange: (next: DateFilterState) => void;
  presets?: readonly DatePresetId[];
  allowSingleDay?: boolean;
  allowCustomRange?: boolean;
  showReset?: boolean;
  allDatesHint?: string;
  compact?: boolean;
}

export const DateFilterBar: React.FC<DateFilterBarProps> = ({
  label = 'Date Filter',
  value,
  onChange,
  presets = ['all', 'today', 'yesterday', 'week', 'month'],
  allowSingleDay = true,
  allowCustomRange = true,
  showReset = true,
  allDatesHint = 'Showing records across all dates',
  compact = false,
}) => {
  const activePreset = resolveActiveDatePreset(value, presets);
  const todayStr = getISTDateString();

  const [customOpen, setCustomOpen] = useState<boolean>(() => activePreset === 'custom');
  const [draftStart, setDraftStart] = useState<string>(value.startDate || '');
  const [draftEnd, setDraftEnd] = useState<string>(value.endDate || '');

  useEffect(() => {
    if (activePreset === 'custom') {
      setCustomOpen(true);
      setDraftStart(value.startDate || '');
      setDraftEnd(value.endDate || '');
    } else if (value.mode === 'all') {
      setCustomOpen(false);
      setDraftStart('');
      setDraftEnd('');
    }
  }, [activePreset, value.mode, value.startDate, value.endDate]);

  const rangeCheck = validateDateRange(draftStart, draftEnd);
  const isCustomComplete = Boolean(
    draftStart &&
      draftEnd &&
      /^\d{4}-\d{2}-\d{2}$/.test(draftStart) &&
      /^\d{4}-\d{2}-\d{2}$/.test(draftEnd)
  );
  const canApplyCustom = isCustomComplete && rangeCheck.valid;

  const handlePresetClick = (preset: DatePresetId) => {
    setCustomOpen(false);
    onChange(getISTQuickPresetRange(preset));
  };

  const handleOpenCustom = () => {
    setDraftStart(value.startDate || value.selectedDate || todayStr);
    setDraftEnd(value.endDate || value.selectedDate || todayStr);
    setCustomOpen(true);
  };

  const handleApplyCustom = () => {
    if (!canApplyCustom) return;
    onChange({
      mode: 'range',
      selectedDate: draftEnd,
      startDate: draftStart,
      endDate: draftEnd,
    });
  };

  const handleReset = () => {
    setCustomOpen(false);
    setDraftStart('');
    setDraftEnd('');
    onChange(getISTQuickPresetRange('all'));
  };

  const handleCancelCustom = () => {
    setCustomOpen(false);
    setDraftStart(value.startDate || '');
    setDraftEnd(value.endDate || '');
  };

  const handleModeCycle = () => {
    if (value.mode === 'all') {
      if (allowSingleDay) {
        setCustomOpen(false);
        onChange({ mode: 'single', selectedDate: value.selectedDate || todayStr, startDate: '', endDate: '' });
      } else if (allowCustomRange) {
        handleOpenCustom();
      }
      return;
    }
    if (value.mode === 'single') {
      if (allowCustomRange) {
        handleOpenCustom();
      } else {
        handleReset();
      }
      return;
    }
    handleReset();
  };

  const showCustomPanel = allowCustomRange && (customOpen || activePreset === 'custom');

  return (
    <div className="space-y-2.5 relative z-10 overflow-visible">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {label ? (
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            {label}
          </span>
        ) : null}

        <div className="flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-[#0D1729] p-1 rounded-xl border border-transparent dark:border-[#24344D]">
          {presets.map((preset) => {
            const active = !customOpen && activePreset === preset;
            return (
              <button
                key={preset}
                type="button"
                aria-pressed={active}
                onClick={() => handlePresetClick(preset)}
                className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-all whitespace-nowrap ${
                  active
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#E8EEF8]'
                }`}
              >
                {PRESET_LABELS[preset]}
              </button>
            );
          })}
          {allowCustomRange && (
            <button
              type="button"
              aria-pressed={showCustomPanel}
              onClick={handleOpenCustom}
              className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-all whitespace-nowrap ${
                showCustomPanel
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#E8EEF8]'
              }`}
            >
              Custom
            </button>
          )}
        </div>
      </div>

      {/* Custom Date Range Panel — always visible when Custom is clicked, including compact mode */}
      {showCustomPanel && (
        <div className="p-3 rounded-xl border border-slate-200 dark:border-[#24344D] bg-slate-50/80 dark:bg-[#0D1729]/80 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Custom Date Range
            </span>
            {!isCustomComplete && (
              <span className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                Enter both Start &amp; End Date (DD/MM/YYYY)
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto] gap-2.5 items-end">
            <ISTDateInput
              label="Start Date"
              ariaLabel={`${label} Start Date`}
              value={draftStart}
              onChange={setDraftStart}
              invalid={!rangeCheck.valid}
            />
            <ISTDateInput
              label="End Date"
              ariaLabel={`${label} End Date`}
              value={draftEnd}
              min={draftStart || undefined}
              onChange={setDraftEnd}
              invalid={!rangeCheck.valid}
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={!canApplyCustom}
                onClick={handleApplyCustom}
                className={`h-9 px-3 text-xs font-bold rounded-xl inline-flex items-center gap-1 transition-all ${
                  canApplyCustom
                    ? 'bg-brand-600 text-white hover:bg-brand-700 shadow-sm'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                }`}
              >
                <Check className="w-3.5 h-3.5" />
                <span>Apply</span>
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="h-9 px-2.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-[#24344D] bg-white dark:bg-[#17243A] text-slate-600 dark:text-[#94A3B8] hover:bg-slate-100 dark:hover:bg-[#1C2A42] inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
              <button
                type="button"
                onClick={handleCancelCustom}
                className="h-9 px-2.5 text-xs font-semibold rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 inline-flex items-center gap-1"
              >
                <X className="w-3 h-3" />
                <span>Cancel</span>
              </button>
            </div>
          </div>

          {!rangeCheck.valid && (
            <p className="text-[11px] font-medium text-red-600 dark:text-red-400">
              {rangeCheck.error}
            </p>
          )}
        </div>
      )}

      {/* Non-compact mode Single Day / All Dates bar (when custom panel isn't open) */}
      {!compact && !showCustomPanel && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-1.5">
          {(allowSingleDay || allowCustomRange) && (
            <button
              type="button"
              onClick={handleModeCycle}
              className="h-9 px-3 text-[11px] font-bold rounded-xl border border-slate-200 dark:border-[#24344D] bg-slate-50 dark:bg-[#17243A] text-slate-600 dark:text-[#94A3B8] hover:bg-slate-100 dark:hover:bg-[#1C2A42] shrink-0 transition-colors self-start sm:self-auto"
            >
              {value.mode === 'all' ? 'All Dates' : value.mode === 'single' ? '1 Day' : 'Range'}
            </button>
          )}

          {value.mode === 'all' ? (
            <div className="flex-1 w-full min-w-0 h-9 rounded-xl border border-dashed border-slate-300 dark:border-[#24344D] bg-slate-50/50 dark:bg-[#0D1729]/50 flex items-center px-3">
              <span className="text-xs text-slate-500 dark:text-[#94A3B8] truncate">{allDatesHint}</span>
            </div>
          ) : value.mode === 'single' ? (
            <ISTDateInput
              className="flex-1 w-full min-w-0"
              ariaLabel={`${label} single date`}
              value={value.selectedDate}
              onChange={(iso) =>
                onChange({
                  ...value,
                  mode: 'single',
                  selectedDate: iso,
                })
              }
            />
          ) : null}

          {showReset && value.mode !== 'all' && (
            <button
              type="button"
              onClick={handleReset}
              className="h-9 px-2.5 text-[11px] font-semibold rounded-xl border border-slate-200 dark:border-[#24344D] text-slate-600 dark:text-[#94A3B8] hover:bg-slate-100 dark:hover:bg-[#1C2A42] inline-flex items-center gap-1 shrink-0"
              title="Reset date filter"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          )}
        </div>
      )}

      {/* Compact mode quick Reset when a non-custom preset is active */}
      {compact && !showCustomPanel && showReset && value.mode !== 'all' && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleReset}
            className="text-[11px] font-semibold text-brand-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset date filter</span>
          </button>
        </div>
      )}
    </div>
  );
};
