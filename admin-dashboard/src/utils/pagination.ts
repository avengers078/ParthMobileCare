export const DEFAULT_PAGE_SIZE = 10;
export const DEFAULT_PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

export type PaginationToken = number | 'ellipsis';

export interface PaginationMeta {
  totalItems: number;
  pageSize: number;
  totalPages: number;
  currentPage: number;
  startIndex: number;
  endIndex: number;
  startItem: number;
  endItem: number;
}

/**
 * Computes validated pagination metadata, clamping currentPage into [1, totalPages].
 */
export function getPaginationMeta(
  totalItems: number,
  currentPage: number,
  pageSize: number
): PaginationMeta {
  const safeTotalItems = Math.max(0, Math.floor(Number.isFinite(totalItems) ? totalItems : 0));
  const safePageSize = Math.max(1, Math.floor(Number.isFinite(pageSize) && pageSize > 0 ? pageSize : DEFAULT_PAGE_SIZE));
  const totalPages = Math.max(1, Math.ceil(safeTotalItems / safePageSize));
  const rawPage = Math.floor(Number.isFinite(currentPage) ? currentPage : 1);
  const safePage = safeTotalItems === 0 ? 1 : Math.min(Math.max(1, rawPage), totalPages);
  const startIndex = (safePage - 1) * safePageSize;
  const endIndex = Math.min(safeTotalItems, startIndex + safePageSize);
  const startItem = safeTotalItems === 0 ? 0 : startIndex + 1;
  const endItem = endIndex;

  return {
    totalItems: safeTotalItems,
    pageSize: safePageSize,
    totalPages,
    currentPage: safePage,
    startIndex,
    endIndex,
    startItem,
    endItem,
  };
}

/**
 * Slices an already filtered and sorted array for the clamped current page.
 */
export function paginateItems<T>(
  items: readonly T[],
  currentPage: number,
  pageSize: number
): T[] {
  const meta = getPaginationMeta(items.length, currentPage, pageSize);
  return items.slice(meta.startIndex, meta.endIndex);
}

/**
 * Generates a deduplicated sequence of page numbers and 'ellipsis' tokens.
 * - Always returns unique ascending page numbers within [1, totalPages].
 * - Never includes duplicates or out-of-range page numbers.
 */
export function getPaginationRange(
  totalPages: number,
  currentPage: number,
  siblingCount = 2
): PaginationToken[] {
  const safeTotalPages = Math.max(1, Math.floor(Number.isFinite(totalPages) ? totalPages : 1));
  const safePage = Math.min(Math.max(1, Math.floor(Number.isFinite(currentPage) ? currentPage : 1)), safeTotalPages);
  const safeSiblings = Math.max(1, Math.floor(siblingCount));

  // Show all pages without ellipses when total page count is small enough
  const maxVisibleWithoutDots = 3 + safeSiblings * 2;
  if (safeTotalPages <= maxVisibleWithoutDots) {
    return Array.from({ length: safeTotalPages }, (_, idx) => idx + 1);
  }

  const leftSiblingIndex = Math.max(safePage - safeSiblings, 1);
  const rightSiblingIndex = Math.min(safePage + safeSiblings, safeTotalPages);

  const showLeftDots = leftSiblingIndex > 2;
  const showRightDots = rightSiblingIndex < safeTotalPages - 1;

  if (!showLeftDots && showRightDots) {
    const leftItemCount = Math.max(3 + safeSiblings, rightSiblingIndex);
    const leftRange = Array.from({ length: leftItemCount }, (_, idx) => idx + 1);
    return [...leftRange, 'ellipsis', safeTotalPages];
  }

  if (showLeftDots && !showRightDots) {
    const rightItemCount = Math.max(2 + safeSiblings, safeTotalPages - leftSiblingIndex + 1);
    const start = safeTotalPages - rightItemCount + 1;
    const rightRange = Array.from({ length: rightItemCount }, (_, idx) => start + idx);
    return [1, 'ellipsis', ...rightRange];
  }

  const middleRange = Array.from(
    { length: rightSiblingIndex - leftSiblingIndex + 1 },
    (_, idx) => leftSiblingIndex + idx
  );
  return [1, 'ellipsis', ...middleRange, 'ellipsis', safeTotalPages];
}
