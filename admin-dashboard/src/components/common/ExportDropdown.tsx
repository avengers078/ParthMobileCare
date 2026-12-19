import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Download, FileSpreadsheet, FileText, ChevronDown } from 'lucide-react';
import { exportToExcel, exportToCsv } from '../../utils/exportUtils';
import { useOptionalToast } from '../../context/ToastContext';

export interface ExportDropdownProps {
  data: Record<string, any>[];
  filename: string;
  sheetName?: string;
  disabled?: boolean;
  size?: 'xs' | 'sm' | 'md';
}

export interface MenuPosition {
  top: number;
  left: number;
  width: number;
  openUpward: boolean;
}

export function computeExportMenuPosition(
  rect: { left: number; right: number; top: number; bottom: number },
  viewportW: number,
  viewportH: number
): MenuPosition {
  const margin = 8;
  const desiredWidth = Math.min(208, Math.max(140, viewportW - margin * 2));
  const estimatedMenuHeight = 124;

  // Prefer right-aligning on desktop when space allows on the left; otherwise clamp safely within viewport
  let left = rect.right - desiredWidth;
  if (left < margin) {
    left = Math.max(margin, rect.left);
  }
  if (left + desiredWidth > viewportW - margin) {
    left = Math.max(margin, viewportW - desiredWidth - margin);
  }

  const spaceBelow = viewportH - rect.bottom;
  const spaceAbove = rect.top;
  const openUpward = spaceBelow < estimatedMenuHeight + margin && spaceAbove > spaceBelow;
  const top = openUpward
    ? Math.max(margin, rect.top - estimatedMenuHeight - 6)
    : Math.min(viewportH - estimatedMenuHeight - margin, rect.bottom + 6);

  return {
    top,
    left,
    width: desiredWidth,
    openUpward,
  };
}

export const ExportDropdown: React.FC<ExportDropdownProps> = ({
  data,
  filename,
  sheetName = 'Data',
  disabled = false,
  size = 'sm',
}) => {
  const toast = useOptionalToast();
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const computePosition = useCallback(() => {
    if (!triggerRef.current || typeof window === 'undefined') return;
    const rect = triggerRef.current.getBoundingClientRect();
    setMenuPos(computeExportMenuPosition(rect, window.innerWidth, window.innerHeight));
  }, []);

  useEffect(() => {
    if (!open) return;

    computePosition();

    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleReposition = () => {
      computePosition();
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [open, computePosition]);

  const handleExportExcel = () => {
    setOpen(false);
    try {
      exportToExcel(data, filename, sheetName);
      toast?.showSuccess('Excel spreadsheet downloaded successfully.');
    } catch (err) {
      toast?.showError(err, 'The spreadsheet could not be exported. Please try again.');
    }
  };

  const handleExportCsv = () => {
    setOpen(false);
    try {
      exportToCsv(data, filename);
      toast?.showSuccess('CSV file downloaded successfully.');
    } catch (err) {
      toast?.showError(err, 'The CSV file could not be exported. Please try again.');
    }
  };

  const sizeClasses = {
    xs: 'h-7 px-2.5 text-[11px] rounded-lg gap-1.5',
    sm: 'h-8 px-3 text-xs rounded-lg gap-1.5',
    md: 'h-9.5 px-3.5 text-xs rounded-xl gap-2',
  }[size];

  const iconSizes = {
    xs: 'w-3 h-3',
    sm: 'w-3.5 h-3.5',
    md: 'w-4 h-4',
  }[size];

  return (
    <div className="relative inline-flex flex-row items-center shrink-0 flex-nowrap" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen(prev => !prev)}
        className={`inline-flex flex-row items-center justify-center flex-nowrap font-semibold rounded-lg border transition-all select-none shadow-sm disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap focus:outline-none focus:ring-2 focus:ring-brand-500/20 active:scale-[0.98] ${
          open
            ? 'border-brand-500 bg-brand-50/70 text-brand-700 dark:border-brand-500 dark:bg-[#142D50] dark:text-white'
            : 'border-slate-200 dark:border-[#24344D] bg-white dark:bg-[#0D1729] text-slate-700 dark:text-[#E8EEF8] hover:bg-slate-50 dark:hover:bg-[#17243A]'
        } ${sizeClasses}`}
      >
        <Download className={`${iconSizes} shrink-0 ${open ? 'text-brand-600 dark:text-blue-300' : 'text-slate-500 dark:text-[#94A3B8]'}`} />
        <span className="whitespace-nowrap shrink-0">Export</span>
        <ChevronDown
          className={`${iconSizes} shrink-0 opacity-70 ml-0.5 transition-transform duration-200 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && menuPos && (
        <div
          ref={menuRef}
          role="menu"
          style={{
            position: 'fixed',
            top: `${menuPos.top}px`,
            left: `${menuPos.left}px`,
            width: `${menuPos.width}px`,
          }}
          className="bg-white dark:bg-[#17243A] rounded-xl border border-slate-200 dark:border-[#24344D] shadow-xl py-1 z-[70] animate-in fade-in zoom-in-95 duration-100"
        >
          <div className="px-3 py-1.5 border-b border-slate-100 dark:border-[#24344D]">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-[#71839D]">
              Export {data.length} Records
            </p>
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={handleExportExcel}
            className="w-full text-left px-3.5 py-2.5 text-xs font-medium text-slate-700 dark:text-[#E8EEF8] hover:bg-slate-50 dark:hover:bg-[#1C2A42] flex items-center gap-2 transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="truncate">Excel Spreadsheet (.xlsx)</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={handleExportCsv}
            className="w-full text-left px-3.5 py-2.5 text-xs font-medium text-slate-700 dark:text-[#E8EEF8] hover:bg-slate-50 dark:hover:bg-[#1C2A42] flex items-center gap-2 transition-colors"
          >
            <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="truncate">CSV File (.csv)</span>
          </button>
        </div>
      )}
    </div>
  );
};
