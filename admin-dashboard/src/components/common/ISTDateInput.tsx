import React, { useEffect, useRef, useState } from 'react';
import { Calendar } from 'lucide-react';
import { formatISOToDDMMYYYY, parseDDMMYYYYToISO } from '../../utils/dateUtils';

interface ISTDateInputProps {
  label?: string;
  ariaLabel?: string;
  value: string; // Canonical YYYY-MM-DD or ''
  onChange: (isoDate: string) => void;
  min?: string; // Canonical YYYY-MM-DD
  max?: string; // Canonical YYYY-MM-DD
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
  inputClassName?: string;
  id?: string;
}

/**
 * Controlled DD/MM/YYYY date input with an integrated calendar picker button.
 * Guarantees DD/MM/YYYY presentation regardless of browser/OS locale while
 * emitting canonical YYYY-MM-DD values.
 */
export const ISTDateInput: React.FC<ISTDateInputProps> = ({
  label,
  ariaLabel,
  value,
  onChange,
  min,
  max,
  placeholder = 'DD/MM/YYYY',
  disabled = false,
  invalid = false,
  className = '',
  inputClassName = '',
  id,
}) => {
  const [text, setText] = useState<string>(() => formatISOToDDMMYYYY(value));
  const [localError, setLocalError] = useState<string | null>(null);
  const pickerRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const formatted = formatISOToDDMMYYYY(value);
    setText(formatted);
    if (value) {
      setLocalError(null);
    }
  }, [value]);

  const handleTextChange = (raw: string) => {
    // Allow digits and slashes, auto-insert slashes for smooth DD/MM/YYYY typing
    const cleaned = raw.replace(/[^\d/]/g, '').slice(0, 10);
    let next = cleaned;
    if (/^\d{2}$/.test(cleaned) && text.length < cleaned.length) {
      next = `${cleaned}/`;
    } else if (/^\d{2}\/\d{2}$/.test(cleaned) && text.length < cleaned.length) {
      next = `${cleaned}/`;
    }
    setText(next);

    if (!next.trim()) {
      setLocalError(null);
      onChange('');
      return;
    }

    if (next.length === 10) {
      const iso = parseDDMMYYYYToISO(next);
      if (!iso) {
        setLocalError('Enter a valid DD/MM/YYYY date');
        return;
      }
      setLocalError(null);
      onChange(iso);
    } else {
      setLocalError(null);
    }
  };

  const handleBlur = () => {
    if (!text.trim()) {
      setLocalError(null);
      return;
    }
    const iso = parseDDMMYYYYToISO(text);
    if (!iso) {
      setLocalError('Enter a valid DD/MM/YYYY date');
    } else {
      setLocalError(null);
      setText(formatISOToDDMMYYYY(iso));
      if (iso !== value) {
        onChange(iso);
      }
    }
  };

  const handleOpenPicker = () => {
    if (disabled || !pickerRef.current) return;
    const el = pickerRef.current as HTMLInputElement & { showPicker?: () => void };
    if (typeof el.showPicker === 'function') {
      try {
        el.showPicker();
        return;
      } catch {
        // Fallback below
      }
    }
    el.focus();
    el.click();
  };

  const hasError = invalid || Boolean(localError);

  return (
    <div className={`min-w-0 ${className}`}>
      {label && (
        <label
          htmlFor={id}
          className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1"
        >
          {label}
        </label>
      )}
      <div className="relative flex items-center">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          aria-label={ariaLabel || label || 'Date (DD/MM/YYYY)'}
          placeholder={placeholder}
          value={text}
          disabled={disabled}
          onChange={(e) => handleTextChange(e.target.value)}
          onBlur={handleBlur}
          className={`w-full min-w-0 h-9 rounded-xl border bg-white dark:bg-[#0D1729] text-xs pl-3 pr-9 text-slate-900 dark:text-[#E8EEF8] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/20 ${
            hasError
              ? 'border-red-400 dark:border-red-500'
              : 'border-slate-200 dark:border-[#24344D]'
          } ${inputClassName}`}
        />
        <button
          type="button"
          onClick={handleOpenPicker}
          disabled={disabled}
          aria-label={`Open calendar for ${ariaLabel || label || 'date'}`}
          title="Pick date from calendar"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-brand-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          <Calendar className="w-3.5 h-3.5" />
        </button>
        <input
          ref={pickerRef}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          min={min}
          max={max}
          value={/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ''}
          onChange={(e) => {
            const iso = e.target.value;
            if (iso) {
              setLocalError(null);
              setText(formatISOToDDMMYYYY(iso));
              onChange(iso);
            }
          }}
          className="sr-only"
        />
      </div>
      {localError && (
        <p className="text-[10px] font-medium text-red-600 dark:text-red-400 mt-1">
          {localError}
        </p>
      )}
    </div>
  );
};
