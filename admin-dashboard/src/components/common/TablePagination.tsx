import React, { useEffect, useMemo } from 'react';
import { ChevronLeft, ChevronRight, ChevronDown } from 'lucide-react';
import { Button } from './Button';
import {
  DEFAULT_PAGE_SIZE_OPTIONS,
  getPaginationMeta,
  getPaginationRange,
  PaginationToken,
} from '../../utils/pagination';

export interface TablePaginationProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
}

export const TablePagination: React.FC<TablePaginationProps> = ({
  currentPage,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [...DEFAULT_PAGE_SIZE_OPTIONS],
}) => {
  const meta = getPaginationMeta(totalItems, currentPage, pageSize);
  const { totalPages, currentPage: safePage, pageSize: safePageSize, startItem, endItem } = meta;

  // Recover automatically if parent currentPage became out-of-bounds (e.g. after filtering or deletion)
  useEffect(() => {
    if (currentPage !== safePage) {
      onPageChange(safePage);
    }
  }, [currentPage, safePage, onPageChange]);

  const normalizedSizeOptions = useMemo(() => {
    const merged = pageSizeOptions.includes(safePageSize)
      ? pageSizeOptions
      : [...pageSizeOptions, safePageSize];
    return Array.from(new Set(merged)).sort((a, b) => a - b);
  }, [pageSizeOptions, safePageSize]);

  const desktopTokens = useMemo(
    () => getPaginationRange(totalPages, safePage, 2),
    [totalPages, safePage]
  );
  const mobileTokens = useMemo(
    () => getPaginationRange(totalPages, safePage, 1),
    [totalPages, safePage]
  );

  const renderTokens = (tokens: PaginationToken[], prefix: string) =>
    tokens.map((token, idx) => {
      if (token === 'ellipsis') {
        return (
          <span
            key={`${prefix}-ellipsis-${idx}`}
            aria-hidden="true"
            className="inline-flex items-center justify-center w-6 h-7 text-xs font-semibold text-slate-400 dark:text-[#71839D] select-none"
          >
            ...
          </span>
        );
      }

      const active = token === safePage;
      return (
        <button
          key={`${prefix}-page-${token}`}
          type="button"
          onClick={() => onPageChange(token)}
          aria-label={`Page ${token}`}
          aria-current={active ? 'page' : undefined}
          className={`min-w-[1.75rem] h-7 px-1.5 rounded-lg text-xs font-semibold transition-all focus:outline-none focus:ring-2 focus:ring-brand-500/40 ${
            active
              ? 'bg-brand-500 text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          {token}
        </button>
      );
    });

  return (
    <nav
      aria-label="Table pagination"
      className="flex flex-col sm:flex-row items-center justify-between gap-3 px-3 sm:px-4 py-3 bg-white dark:bg-[#0F192C] border-t border-slate-100 dark:border-[#24344D] rounded-b-2xl text-xs text-slate-600 dark:text-[#94A3B8]"
    >
      <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
        <span className="text-[11px] sm:text-xs">
          Showing <span className="font-semibold text-slate-900 dark:text-[#E8EEF8]">{startItem}</span> to{' '}
          <span className="font-semibold text-slate-900 dark:text-[#E8EEF8]">{endItem}</span> of{' '}
          <span className="font-semibold text-slate-900 dark:text-[#E8EEF8]">{meta.totalItems}</span> entries
        </span>
        {onPageSizeChange && (
          <div className="flex items-center space-x-1 sm:ml-2 sm:border-l sm:border-slate-200 dark:sm:border-[#24344D] sm:pl-2">
            <span className="text-[11px] text-slate-400 dark:text-[#71839D]">Rows:</span>
            <div className="relative inline-flex items-center">
              <select
                aria-label="Rows per page"
                value={safePageSize}
                onChange={e => onPageSizeChange(Number(e.target.value))}
                className="appearance-none bg-transparent border border-slate-200 dark:border-[#24344D] rounded-md pl-2 pr-6 py-0.5 text-xs font-medium text-slate-700 dark:text-[#E8EEF8] focus:outline-none focus:ring-1 focus:ring-brand-500 cursor-pointer"
              >
                {normalizedSizeOptions.map(size => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 w-3 h-3 text-slate-400" />
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center space-x-1 sm:space-x-1.5 max-w-full">
        <Button
          variant="outline"
          size="xs"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          icon={ChevronLeft}
          title="Previous page"
          aria-label="Previous page"
        />
        <div className="hidden sm:flex items-center space-x-1 px-1">
          {renderTokens(desktopTokens, 'desktop')}
        </div>
        <div className="flex sm:hidden items-center space-x-0.5 px-0.5">
          {renderTokens(mobileTokens, 'mobile')}
        </div>
        <Button
          variant="outline"
          size="xs"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          icon={ChevronRight}
          title="Next page"
          aria-label="Next page"
        />
      </div>
    </nav>
  );
};
