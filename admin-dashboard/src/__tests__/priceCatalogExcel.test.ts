import fs from 'node:fs';
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import {
  buildSamplePriceCatalogWorkbook,
  buildStaffPublicPriceProjection,
  formatOptionalINR,
  parsePriceCatalogWorkbook,
  resolveCatalogDisplayFields,
} from '../utils/priceCatalogExcel';
import { MobilePriceItem } from '../types';

function workbookToArrayBuffer(wb: XLSX.WorkBook, bookType: 'xlsx' | 'xls' = 'xlsx'): ArrayBuffer {
  const buf = XLSX.write(wb, { type: 'buffer', bookType });
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

describe('Mobile Price Catalog Excel Import & Role-Based Projection', () => {
  it('parses 3-row hierarchical .xlsx workbook, ignores header rows, and preserves blank prices as null', () => {
    const aoa: (string | number | null)[][] = [
      ['Item/Model', 'Sales Price Template', ''],
      ['', 'MOP', 'NLC'],
      ['', 'Old Price', 'Old Price'],
      ['APPLE:9TH GEN 10.2 INCH IPAD WI-FI 654 GB SPACE GREY:TABLET', 34999, null],
      ['APPLE:IPHONE 13 128 BLUE:MOBILES', 46400, 45144],
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');

    const preview = parsePriceCatalogWorkbook(workbookToArrayBuffer(wb), []);
    expect(preview.format).toBe('hierarchical_mop_nlc');
    expect(preview.totalDataRows).toBe(2);
    expect(preview.validRows).toHaveLength(2);
    expect(preview.invalidRows).toHaveLength(0);

    expect(preview.validRows[0].itemModel).toBe('APPLE:9TH GEN 10.2 INCH IPAD WI-FI 654 GB SPACE GREY:TABLET');
    expect(preview.validRows[0].mopOldPrice).toBe(34999);
    expect(preview.validRows[0].nlcOldPrice).toBeNull();
    expect(formatOptionalINR(preview.validRows[0].nlcOldPrice)).toBe('—');

    expect(preview.validRows[1].itemModel).toBe('APPLE:IPHONE 13 128 BLUE:MOBILES');
    expect(preview.validRows[1].mopOldPrice).toBe(46400);
    expect(preview.validRows[1].nlcOldPrice).toBe(45144);
  });

  it('parses the supplied APPLE0112 (1).xls workbook accurately when present', () => {
    const xlsPath = '/Users/chetan/Downloads/APPLE0112 (1).xls';
    if (!fs.existsSync(xlsPath)) return;

    const raw = fs.readFileSync(xlsPath);
    const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    const preview = parsePriceCatalogWorkbook(buffer, []);

    expect(preview.format).toBe('hierarchical_mop_nlc');
    expect(preview.totalDataRows).toBe(47);
    expect(preview.validRows).toHaveLength(47);
    expect(preview.invalidRows).toHaveLength(0);
    expect(preview.validRows[0].mopOldPrice).toBe(34999);
    expect(preview.validRows[0].nlcOldPrice).toBeNull();
    expect(preview.validRows[1].mopOldPrice).toBe(46400);
    expect(preview.validRows[1].nlcOldPrice).toBe(45144);
  });

  it('rejects malformed prices with row-level errors and detects in-file and catalog duplicates', () => {
    const aoa: (string | number | null)[][] = [
      ['Item/Model', 'Sales Price Template', ''],
      ['', 'MOP', 'NLC'],
      ['', 'Old Price', 'Old Price'],
      ['APPLE:IPHONE 15 128 BLACK:MOBILES', 74900, 72739], // duplicate of existing
      ['APPLE:IPHONE 15 128 BLACK:MOBILES', 74900, 72739], // duplicate in file
      ['APPLE:BAD PRICE MODEL', 'not-a-number', 50000],     // invalid MOP
      ['APPLE:NEGATIVE NLC MODEL', 50000, -100],            // invalid NLC
      ['0', 10000, 9000],                                   // placeholder 0 item
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');

    const existing: MobilePriceItem[] = [
      {
        id: 'existing_iphone_15',
        itemModel: 'APPLE:IPHONE 15 128 BLACK:MOBILES',
        mopOldPrice: 73900,
        nlcOldPrice: 71000,
        updatedAt: '2026-12-01T00:00:00.000Z',
        priceHistory: [],
      },
    ];

    const preview = parsePriceCatalogWorkbook(workbookToArrayBuffer(wb), existing);
    expect(preview.validRows).toHaveLength(0);
    expect(preview.duplicateRows).toHaveLength(2);
    expect(preview.duplicateRows[0].existingId).toBe('existing_iphone_15');
    expect(preview.invalidRows).toHaveLength(3);
    expect(preview.invalidRows[0].rowNumber).toBe(6);
    expect(preview.invalidRows[1].rowNumber).toBe(7);
    expect(preview.invalidRows[2].rowNumber).toBe(8);
  });

  it('generates a Sample Template workbook directly compatible with the parser', () => {
    const wb = buildSamplePriceCatalogWorkbook();
    const preview = parsePriceCatalogWorkbook(workbookToArrayBuffer(wb), []);
    expect(preview.format).toBe('hierarchical_mop_nlc');
    expect(preview.validRows.length).toBeGreaterThanOrEqual(3);
    expect(preview.invalidRows).toHaveLength(0);
    // Includes a blank NLC example preserved as null
    expect(preview.validRows.some(r => r.nlcOldPrice === null)).toBe(true);
  });

  it('builds Staff-safe projection without NLC, purchasePrice, or priceHistory', () => {
    const adminItem: MobilePriceItem = {
      id: 'price_iphone_13',
      itemModel: 'APPLE:IPHONE 13 128 BLUE:MOBILES',
      mopOldPrice: 46400,
      nlcOldPrice: 45144,
      brand: 'Apple',
      model: 'APPLE:IPHONE 13 128 BLUE:MOBILES',
      purchasePrice: 45144,
      sellingPrice: 46400,
      inStock: true,
      updatedAt: '2026-12-16T10:00:00.000Z',
      priceHistory: [{ date: '2026-12-16', mopOldPrice: 46400, nlcOldPrice: 45144, updatedBy: 'Admin' }],
    };

    const staffProjection = buildStaffPublicPriceProjection(adminItem) as unknown as Record<string, unknown>;
    expect(staffProjection.itemModel).toBe('APPLE:IPHONE 13 128 BLUE:MOBILES');
    expect(staffProjection.mopOldPrice).toBe(46400);
    expect(staffProjection).not.toHaveProperty('nlcOldPrice');
    expect(staffProjection).not.toHaveProperty('purchasePrice');
    expect(staffProjection).not.toHaveProperty('priceHistory');

    const resolved = resolveCatalogDisplayFields(adminItem);
    expect(resolved.mopOldPrice).toBe(46400);
    expect(resolved.nlcOldPrice).toBe(45144);
  });
});
