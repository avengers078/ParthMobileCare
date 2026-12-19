import React, { useEffect, useState } from 'react';
import { Eye, ImageOff, Loader2, RotateCcw } from 'lucide-react';
import { classifyImageUri } from '../utils/purchasePhotos';

interface ResilientImageProps {
  src?: string | null;
  displaySrc?: string | null;
  alt: string;
  aspectClass?: string;
  emptyLabel?: string;
  overlayLabel?: string;
  badgeLabel?: string;
  onClick?: () => void;
  className?: string;
}

export const ResilientImage: React.FC<ResilientImageProps> = ({
  src,
  displaySrc,
  alt,
  aspectClass = 'aspect-[16/10]',
  emptyLabel = 'Not recorded',
  overlayLabel = 'Inspect Full Photo',
  badgeLabel,
  onClick,
  className = '',
}) => {
  const uriStatus = classifyImageUri(src);
  const resolvedSrc = (displaySrc || src || '').trim();

  const [loadState, setLoadState] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    setLoadState('loading');
    setRetryCount(0);
  }, [src, displaySrc]);

  if (uriStatus !== 'valid') {
    const reason =
      uriStatus === 'local_file_uri'
        ? 'Local device file (not uploaded to cloud)'
        : uriStatus === 'invalid_uri'
        ? 'Invalid image URI'
        : emptyLabel;

    return (
      <div
        className={`${aspectClass} overflow-hidden rounded-lg border border-dashed border-slate-300 dark:border-slate-700 flex flex-col items-center justify-center text-slate-500 dark:text-slate-400 text-[10px] p-2 text-center bg-white dark:bg-slate-800/40 ${className}`}
      >
        <ImageOff className="w-3.5 h-3.5 mb-0.5 text-slate-400 dark:text-slate-500 shrink-0" />
        <span className="font-semibold leading-tight truncate max-w-full">Image unavailable</span>
        <span className="text-[9px] text-slate-400 mt-0.5 leading-tight line-clamp-2">{reason}</span>
        {badgeLabel && (
          <span className="mt-1 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700/60 text-[9px] font-semibold text-slate-500 dark:text-slate-300 shrink-0">
            {badgeLabel}
          </span>
        )}
      </div>
    );
  }

  const effectiveUrl =
    retryCount > 0 && /^https?:\/\//i.test(resolvedSrc)
      ? `${resolvedSrc}${resolvedSrc.includes('?') ? '&' : '?'}_retry=${retryCount}`
      : resolvedSrc;

  if (loadState === 'error') {
    return (
      <div
        className={`${aspectClass} rounded-lg border border-dashed border-rose-300 dark:border-rose-800/70 flex flex-col items-center justify-center text-slate-600 dark:text-slate-300 text-[11px] p-2.5 text-center bg-rose-50/40 dark:bg-rose-950/20 ${className}`}
      >
        <ImageOff className="w-4 h-4 mb-1 text-rose-500" />
        <span className="font-semibold leading-tight">Image unavailable</span>
        <span className="text-[10px] text-slate-400 mt-0.5 leading-tight">Failed to load from CDN</span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setLoadState('loading');
            setRetryCount((c) => c + 1);
          }}
          className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
        >
          <RotateCcw className="w-3 h-3" />
          Retry
        </button>
      </div>
    );
  }

  return (
    <div
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={loadState === 'loaded' ? onClick : undefined}
      onKeyDown={(e) => {
        if (onClick && loadState === 'loaded' && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onClick();
        }
      }}
      className={`group relative ${aspectClass} rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 ${
        onClick && loadState === 'loaded' ? 'cursor-pointer hover:border-blue-500' : ''
      } transition-all shadow-sm ${className}`}
    >
      {loadState === 'loading' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-100 dark:bg-slate-800/80 text-slate-400 text-[10px] z-10">
          <Loader2 className="w-4 h-4 animate-spin mb-1 text-blue-500" />
          <span>Loading...</span>
        </div>
      )}
      <img
        key={effectiveUrl}
        src={effectiveUrl}
        alt={alt}
        className={`w-full h-full object-cover ${
          loadState === 'loaded' ? 'opacity-100 group-hover:scale-105' : 'opacity-0'
        } transition-all duration-200`}
        onLoad={() => setLoadState('loaded')}
        onError={() => setLoadState('error')}
      />
      {badgeLabel && (
        <span className="absolute bottom-1 left-1 right-1 truncate rounded bg-black/65 px-1.5 py-0.5 text-[9px] font-semibold text-white text-center z-10">
          {badgeLabel}
        </span>
      )}
      {onClick && loadState === 'loaded' && (
        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-white text-xs font-bold gap-1 z-20">
          <Eye className="w-4 h-4" />
          <span>{overlayLabel}</span>
        </div>
      )}
    </div>
  );
};
