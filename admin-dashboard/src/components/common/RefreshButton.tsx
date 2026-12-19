import React from 'react';
import { RefreshCw } from 'lucide-react';

export interface RefreshButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  refreshing?: boolean;
  onRefresh: () => void;
  label?: string;
  size?: 'xs' | 'sm' | 'md';
  variant?: 'outline' | 'secondary' | 'ghost';
}

export const RefreshButton: React.FC<RefreshButtonProps> = ({
  refreshing = false,
  onRefresh,
  label,
  size = 'sm',
  variant = 'outline',
  title = 'Refresh Data',
  className = '',
  disabled,
  ...props
}) => {
  const variantStyles = {
    outline:
      'bg-white hover:bg-slate-50 active:bg-slate-100 text-slate-700 border border-slate-200 dark:bg-[#0D1729] dark:hover:bg-[#17243A] dark:text-[#E8EEF8] dark:border-[#24344D] shadow-sm',
    secondary:
      'bg-slate-100 hover:bg-slate-200 active:bg-slate-300 text-slate-700 dark:bg-[#17243A] dark:hover:bg-[#1C2A42] dark:text-[#E8EEF8] border border-transparent',
    ghost:
      'bg-transparent hover:bg-slate-100 active:bg-slate-200 text-slate-600 dark:text-[#94A3B8] dark:hover:bg-[#17243A] dark:hover:text-[#E8EEF8] border border-transparent',
  }[variant];

  const iconOnlySize = {
    xs: 'h-7 w-7 p-0 rounded-lg',
    sm: 'h-8 w-8 p-0 rounded-lg',
    md: 'h-9.5 w-9.5 p-0 rounded-xl',
  }[size];

  const withLabelSize = {
    xs: 'h-7 px-2.5 text-[11px] font-medium rounded-lg gap-1.5',
    sm: 'h-8 px-3 text-xs font-semibold rounded-lg gap-1.5',
    md: 'h-9.5 px-3.5 text-xs font-semibold rounded-xl gap-2',
  }[size];

  const iconSize = {
    xs: 'w-3.5 h-3.5',
    sm: 'w-3.5 h-3.5',
    md: 'w-4 h-4',
  }[size];

  const isDisabled = Boolean(disabled || refreshing);

  return (
    <button
      type="button"
      disabled={isDisabled}
      aria-busy={refreshing}
      aria-label={props['aria-label'] || title}
      title={refreshing ? 'Refreshing...' : title}
      onClick={() => {
        if (!isDisabled) {
          onRefresh();
        }
      }}
      className={`inline-flex items-center justify-center shrink-0 transition-all select-none focus:outline-none focus:ring-2 focus:ring-brand-500/20 active:scale-[0.97] disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap ${variantStyles} ${
        label ? withLabelSize : iconOnlySize
      } ${className}`}
      {...props}
    >
      <RefreshCw
        className={`${iconSize} shrink-0 transition-transform duration-300 ${
          refreshing ? 'animate-spin text-brand-500 dark:text-blue-400' : ''
        }`}
      />
      {label && <span>{refreshing ? 'Refreshing...' : label}</span>}
    </button>
  );
};
