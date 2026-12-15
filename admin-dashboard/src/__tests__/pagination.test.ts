import { describe, it, expect } from 'vitest';
import {
  DEFAULT_PAGE_SIZE,
  DEFAULT_PAGE_SIZE_OPTIONS,
  getPaginationMeta,
  getPaginationRange,
  paginateItems,
} from '../utils/pagination';

describe('Shared Pagination Calculations & Range Generation', () => {
  it('exposes consistent default page size and options', () => {
    expect(DEFAULT_PAGE_SIZE).toBe(10);
    expect(DEFAULT_PAGE_SIZE_OPTIONS).toEqual([10, 25, 50, 100]);
  });

  it('handles 0 records, 1 record, exact boundary (10/10), and 11/10 records safely', () => {
    expect(getPaginationMeta(0, 1, 10)).toMatchObject({
      totalPages: 1,
      currentPage: 1,
      startItem: 0,
      endItem: 0,
    });
    expect(paginateItems([], 3, 10)).toEqual([]);

    expect(getPaginationMeta(1, 1, 10)).toMatchObject({
      totalPages: 1,
      currentPage: 1,
      startItem: 1,
      endItem: 1,
    });

    expect(getPaginationMeta(10, 1, 10)).toMatchObject({
      totalPages: 1,
      currentPage: 1,
      startItem: 1,
      endItem: 10,
    });

    expect(getPaginationMeta(11, 2, 10)).toMatchObject({
      totalPages: 2,
      currentPage: 2,
      startItem: 11,
      endItem: 11,
    });
  });

  it('computes exact ranges for 83 records with pageSize 10 and pageSize 25', () => {
    expect(getPaginationMeta(83, 1, 10)).toMatchObject({
      totalPages: 9,
      currentPage: 1,
      startItem: 1,
      endItem: 10,
    });
    expect(getPaginationMeta(83, 5, 10)).toMatchObject({
      totalPages: 9,
      currentPage: 5,
      startItem: 41,
      endItem: 50,
    });
    expect(getPaginationMeta(83, 9, 10)).toMatchObject({
      totalPages: 9,
      currentPage: 9,
      startItem: 81,
      endItem: 83,
    });

    expect(getPaginationMeta(83, 1, 25)).toMatchObject({
      totalPages: 4,
      currentPage: 1,
      startItem: 1,
      endItem: 25,
    });
    expect(getPaginationMeta(83, 4, 25)).toMatchObject({
      totalPages: 4,
      currentPage: 4,
      startItem: 76,
      endItem: 83,
    });
  });

  it('matches standard ellipsis layouts for 9 pages at first, middle, and last page', () => {
    expect(getPaginationRange(9, 1, 2)).toEqual([1, 2, 3, 4, 5, 'ellipsis', 9]);
    expect(getPaginationRange(9, 5, 2)).toEqual([1, 'ellipsis', 3, 4, 5, 6, 7, 'ellipsis', 9]);
    expect(getPaginationRange(9, 9, 2)).toEqual([1, 'ellipsis', 6, 7, 8, 9]);
  });

  it('never generates duplicate or out-of-range page numbers for any totalPages or currentPage', () => {
    for (const siblingCount of [1, 2]) {
      for (let totalPages = 1; totalPages <= 25; totalPages++) {
        for (let currentPage = 0; currentPage <= totalPages + 2; currentPage++) {
          const tokens = getPaginationRange(totalPages, currentPage, siblingCount);
          const pageNums = tokens.filter((t): t is number => typeof t === 'number');

          // Strictly unique
          expect(new Set(pageNums).size).toBe(pageNums.length);
          // Strictly ascending and within [1, totalPages]
          for (let i = 0; i < pageNums.length; i++) {
            expect(pageNums[i]).toBeGreaterThanOrEqual(1);
            expect(pageNums[i]).toBeLessThanOrEqual(totalPages);
            if (i > 0) {
              expect(pageNums[i]).toBeGreaterThan(pageNums[i - 1]);
            }
          }
          // First and last pages always present when totalPages > 1
          expect(pageNums[0]).toBe(1);
          expect(pageNums[pageNums.length - 1]).toBe(totalPages);
        }
      }
    }
  });

  it('recovers invalid currentPage after filtering or deleting records on the last page', () => {
    const dataset = Array.from({ length: 83 }, (_, idx) => ({ id: idx + 1 }));

    // Simulate user on page 9, then records are filtered down to 25 items
    const filtered = dataset.slice(0, 25);
    const metaAfterFilter = getPaginationMeta(filtered.length, 9, 10);
    expect(metaAfterFilter.totalPages).toBe(3);
    expect(metaAfterFilter.currentPage).toBe(3);
    expect(paginateItems(filtered, 9, 10).map(item => item.id)).toEqual([21, 22, 23, 24, 25]);

    // Simulate deleting the sole item on page 9 (81 -> 80 items)
    const afterDelete = dataset.slice(0, 80);
    const metaAfterDelete = getPaginationMeta(afterDelete.length, 9, 10);
    expect(metaAfterDelete.totalPages).toBe(8);
    expect(metaAfterDelete.currentPage).toBe(8);
    expect(paginateItems(afterDelete, 9, 10)).toHaveLength(10);
  });

  it('handles large datasets cleanly without duplicates', () => {
    const large = Array.from({ length: 500 }, (_, i) => i + 1);
    const meta = getPaginationMeta(large.length, 25, 10);
    expect(meta.totalPages).toBe(50);
    expect(meta.startItem).toBe(241);
    expect(meta.endItem).toBe(250);
    expect(getPaginationRange(50, 25, 2)).toEqual([1, 'ellipsis', 23, 24, 25, 26, 27, 'ellipsis', 50]);
  });
});
