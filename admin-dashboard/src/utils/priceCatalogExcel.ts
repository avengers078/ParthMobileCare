import * as XLSX from 'xlsx';
import { MobilePriceItem, MobilePricePublicItem } from '../types';
import { getISTDateString } from './dateUtils';

export interface PriceCatalogPreviewRow {
  rowNumber: number;
  itemModel: string;
  mopOldPrice: number | null;
  nlcOldPrice: number | null;
  isDuplicate: boolean;
  duplicateReason?: string;
  existingId?: string;
  item: MobilePriceItem;
}

export interface PriceCatalogRowError {
  rowNumber: number;
  rawItemModel: string;
  reason: string;
}

export interface PriceCatalogImportPreview {
  format: 'hierarchical_mop_nlc' | 'legacy_flat';
  validRows: PriceCatalogPreviewRow[];
  duplicateRows: PriceCatalogPreviewRow[];
  invalidRows: PriceCatalogRowError[];
  totalDataRows: number;
}

function normalizeModelKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function inferBrandFromItemModel(itemModel: string): string {
  const prefix = itemModel.split(':')[0]?.trim();
  if (prefix && prefix.length <= 25 && !prefix.includes(' ')) {
    return prefix.charAt(0).toUpperCase() + prefix.slice(1).toLowerCase();
  }
  const firstWord = itemModel.trim().split(/\s+/)[0] || 'Other';
  return firstWord.charAt(0).toUpperCase() + firstWord.slice(1).toLowerCase();
}

export function resolveCatalogDisplayFields(item: MobilePriceItem): {
  itemModel: string;
  mopOldPrice: number | null;
  nlcOldPrice: number | null;
} {
  const itemModel =
    (item.itemModel && item.itemModel.trim()) ||
    [item.brand, item.model, item.ram, item.storage].filter(Boolean).join(' ').trim() ||
    item.id;

  const mopOldPrice =
    item.mopOldPrice !== undefined
      ? item.mopOldPrice
      : typeof item.sellingPrice === 'number'
      ? item.sellingPrice
      : null;

  const nlcOldPrice =
    item.nlcOldPrice !== undefined
      ? item.nlcOldPrice
      : typeof item.purchasePrice === 'number'
      ? item.purchasePrice
      : null;

  return { itemModel, mopOldPrice, nlcOldPrice };
}

export function formatOptionalINR(value: number | null | undefined, fallback = '—'): string {
  if (value === null || value === undefined || Number.isNaN(value)) return fallback;
  return `₹${Number(value).toLocaleString('en-IN')}`;
}

export function buildStaffPublicPriceProjection(item: MobilePriceItem): MobilePricePublicItem {
  const { itemModel, mopOldPrice } = resolveCatalogDisplayFields(item);
  const projection: MobilePricePublicItem = {
    id: item.id,
    itemModel,
    mopOldPrice,
    updatedAt: item.updatedAt,
  };
  if (item.brand) projection.brand = item.brand.slice(0, 50);
  if (item.model) projection.model = item.model.slice(0, 100);
  if (item.ram) projection.ram = item.ram;
  if (item.storage) projection.storage = item.storage;
  if (typeof item.sellingPrice === 'number') projection.sellingPrice = item.sellingPrice;
  else if (mopOldPrice !== null) projection.sellingPrice = mopOldPrice;
  if (typeof item.inStock === 'boolean') projection.inStock = item.inStock;
  return projection;
}

function parseOptionalPriceCell(
  raw: unknown,
  columnLabel: string
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined) {
    return { ok: true, value: null };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) {
      return { ok: false, error: `Invalid ${columnLabel} value (${raw})` };
    }
    return { ok: true, value: raw };
  }
  const str = String(raw).trim();
  if (!str) {
    return { ok: true, value: null };
  }
  // Strip currency symbol and grouping commas
  const cleaned = str.replace(/[₹,\s]/g, '');
  if (!/^\d+(\.\d+)?$/.test(cleaned)) {
    return { ok: false, error: `Invalid ${columnLabel} value "${str}"` };
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) {
    return { ok: false, error: `Invalid ${columnLabel} value "${str}"` };
  }
  return { ok: true, value: num };
}

function isHeaderPlaceholderCell(val: unknown): boolean {
  if (val === null || val === undefined) return true;
  if (val === 0) return true;
  const s = String(val).trim().toLowerCase();
  return (
    s === '' ||
    s === '0' ||
    s === 'item/model' ||
    s === 'item / model' ||
    s === 'sales price template' ||
    s === 'mop' ||
    s === 'nlc' ||
    s === 'old price'
  );
}

function detectHierarchicalHeaderStart(grid: unknown[][]): {
  isHierarchical: boolean;
  dataStartIdx: number;
  itemCol: number;
  mopCol: number;
  nlcCol: number;
} {
  const row0 = (grid[0] || []).map(c => String(c ?? '').trim().toLowerCase());
  const row1 = (grid[1] || []).map(c => String(c ?? '').trim().toLowerCase());
  const row2 = (grid[2] || []).map(c => String(c ?? '').trim().toLowerCase());

  const hasItemHeader = row0.some(c => c.includes('item/model') || c.includes('item / model') || c === 'item');
  const hasMopRow1 = row1.some(c => c === 'mop' || c.includes('mop'));
  const hasNlcRow1 = row1.some(c => c === 'nlc' || c.includes('nlc'));
  const hasOldPriceRow2 = row2.some(c => c.includes('old price'));

  if ((hasItemHeader && (hasMopRow1 || hasNlcRow1)) || (hasMopRow1 && hasNlcRow1 && hasOldPriceRow2)) {
    const itemCol = Math.max(0, row0.findIndex(c => c.includes('item')));
    const mopCol = row1.findIndex(c => c === 'mop' || c.includes('mop'));
    const nlcCol = row1.findIndex(c => c === 'nlc' || c.includes('nlc'));
    return {
      isHierarchical: true,
      dataStartIdx: 3, // Row 4 in 1-based Excel
      itemCol,
      mopCol: mopCol >= 0 ? mopCol : 1,
      nlcCol: nlcCol >= 0 ? nlcCol : 2,
    };
  }

  // Also check single-row flat Item/Model | MOP | NLC
  if (hasItemHeader && (row0.includes('mop') || row0.includes('nlc') || row0.includes('mop old price'))) {
    const itemCol = Math.max(0, row0.findIndex(c => c.includes('item')));
    const mopCol = row0.findIndex(c => c.includes('mop'));
    const nlcCol = row0.findIndex(c => c.includes('nlc'));
    return {
      isHierarchical: true,
      dataStartIdx: 1,
      itemCol,
      mopCol: mopCol >= 0 ? mopCol : 1,
      nlcCol: nlcCol >= 0 ? nlcCol : 2,
    };
  }

  return { isHierarchical: false, dataStartIdx: 1, itemCol: 0, mopCol: 1, nlcCol: 2 };
}

/**
 * Parses an uploaded .xls or .xlsx mobile price workbook into a validated preview
 * supporting the 3-row hierarchical APPLE0112 format (Item/Model | MOP -> Old Price | NLC -> Old Price)
 * as well as backward-compatible legacy flat Brand/Model sheets.
 */
export function parsePriceCatalogWorkbook(
  buffer: ArrayBuffer,
  existingItems: MobilePriceItem[],
  updatedBy = 'Admin'
): PriceCatalogImportPreview {
  const wb = XLSX.read(new Uint8Array(buffer), { type: 'array' });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) {
    return {
      format: 'hierarchical_mop_nlc',
      validRows: [],
      duplicateRows: [],
      invalidRows: [],
      totalDataRows: 0,
    };
  }

  const ws = wb.Sheets[firstSheet];
  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: null });
  const headerInfo = detectHierarchicalHeaderStart(grid);

  const existingKeyMap = new Map<string, MobilePriceItem>();
  for (const ex of existingItems) {
    const { itemModel } = resolveCatalogDisplayFields(ex);
    existingKeyMap.set(normalizeModelKey(itemModel), ex);
    if (ex.model) {
      existingKeyMap.set(normalizeModelKey(`${ex.brand || ''} ${ex.model}`), ex);
    }
  }

  const seenInFile = new Set<string>();
  const validRows: PriceCatalogPreviewRow[] = [];
  const duplicateRows: PriceCatalogPreviewRow[] = [];
  const invalidRows: PriceCatalogRowError[] = [];
  let totalDataRows = 0;
  const now = new Date().toISOString();
  const istDate = getISTDateString();

  if (headerInfo.isHierarchical) {
    for (let idx = headerInfo.dataStartIdx; idx < grid.length; idx++) {
      const row = grid[idx] || [];
      const rawItem = row[headerInfo.itemCol];
      const rawMop = row[headerInfo.mopCol];
      const rawNlc = row[headerInfo.nlcCol];

      const isEmptyRow =
        (rawItem === null || rawItem === undefined || String(rawItem).trim() === '') &&
        (rawMop === null || rawMop === undefined || String(rawMop).trim() === '') &&
        (rawNlc === null || rawNlc === undefined || String(rawNlc).trim() === '');
      if (isEmptyRow) continue;

      totalDataRows++;
      const rowNumber = idx + 1;
      const itemModel = String(rawItem ?? '').trim();

      if (!itemModel || isHeaderPlaceholderCell(rawItem)) {
        invalidRows.push({
          rowNumber,
          rawItemModel: itemModel || '—',
          reason: 'Missing or invalid Item/Model name.',
        });
        continue;
      }

      const mopRes = parseOptionalPriceCell(rawMop, 'MOP Old Price');
      if (!mopRes.ok) {
        invalidRows.push({ rowNumber, rawItemModel: itemModel, reason: mopRes.error });
        continue;
      }

      const nlcRes = parseOptionalPriceCell(rawNlc, 'NLC Old Price');
      if (!nlcRes.ok) {
        invalidRows.push({ rowNumber, rawItemModel: itemModel, reason: nlcRes.error });
        continue;
      }

      const key = normalizeModelKey(itemModel);
      const existingMatch = existingKeyMap.get(key);
      const isFileDup = seenInFile.has(key);
      const isCatalogDup = Boolean(existingMatch);
      const isDuplicate = isFileDup || isCatalogDup;

      if (!isFileDup) {
        seenInFile.add(key);
      }

      const stableSlug = key.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
      const id = existingMatch?.id || `price_${stableSlug || 'item'}_${rowNumber}`;
      const brand = (existingMatch?.brand || inferBrandFromItemModel(itemModel)).slice(0, 50);

      const item: MobilePriceItem = {
        id,
        itemModel: itemModel.slice(0, 200),
        mopOldPrice: mopRes.value,
        nlcOldPrice: nlcRes.value,
        brand,
        model: itemModel.slice(0, 100),
        purchasePrice: nlcRes.value,
        sellingPrice: mopRes.value,
        inStock: existingMatch?.inStock ?? true,
        importSource: 'excel_mop_nlc',
        updatedAt: now,
        priceHistory: [
          {
            date: istDate,
            mopOldPrice: mopRes.value,
            nlcOldPrice: nlcRes.value,
            purchasePrice: nlcRes.value,
            sellingPrice: mopRes.value,
            updatedBy,
          },
          ...(existingMatch?.priceHistory || []),
        ].slice(0, 30),
      };

      const previewRow: PriceCatalogPreviewRow = {
        rowNumber,
        itemModel,
        mopOldPrice: mopRes.value,
        nlcOldPrice: nlcRes.value,
        isDuplicate,
        duplicateReason: isFileDup
          ? 'Duplicate within uploaded file'
          : isCatalogDup
          ? 'Already exists in catalog'
          : undefined,
        existingId: existingMatch?.id,
        item,
      };

      if (isDuplicate) {
        duplicateRows.push(previewRow);
      } else {
        validRows.push(previewRow);
      }
    }

    return {
      format: 'hierarchical_mop_nlc',
      validRows,
      duplicateRows,
      invalidRows,
      totalDataRows,
    };
  }

  // Backward-compatible legacy flat Brand/Model sheet
  const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws);
  jsonRows.forEach((row, idx) => {
    totalDataRows++;
    const rowNumber = idx + 2;
    const brand = String(row.Brand ?? row.brand ?? row.BRAND ?? '').trim();
    const model = String(row.Model ?? row.model ?? row.MODEL ?? row['Model Name'] ?? '').trim();
    if (!model) {
      invalidRows.push({ rowNumber, rawItemModel: brand || '—', reason: 'Missing Model name.' });
      return;
    }

    const mopRes = parseOptionalPriceCell(
      row['MOP Old Price'] ?? row['Selling Price'] ?? row.sellingPrice ?? row.mop ?? row.Price,
      'MOP / Selling Price'
    );
    if (!mopRes.ok) {
      invalidRows.push({ rowNumber, rawItemModel: `${brand} ${model}`.trim(), reason: mopRes.error });
      return;
    }
    const nlcRes = parseOptionalPriceCell(
      row['NLC Old Price'] ?? row['Purchase Price'] ?? row.purchasePrice ?? row.cost,
      'NLC / Purchase Price'
    );
    if (!nlcRes.ok) {
      invalidRows.push({ rowNumber, rawItemModel: `${brand} ${model}`.trim(), reason: nlcRes.error });
      return;
    }

    const ram = String(row.RAM ?? row.ram ?? '').trim();
    const storage = String(row.Storage ?? row.storage ?? '').trim();
    const itemModel = [brand, model, ram, storage].filter(Boolean).join(' ').trim();
    const key = normalizeModelKey(itemModel);
    const existingMatch = existingKeyMap.get(key);
    const isFileDup = seenInFile.has(key);
    const isDuplicate = isFileDup || Boolean(existingMatch);
    if (!isFileDup) seenInFile.add(key);

    const id = existingMatch?.id || `price_${key.replace(/[^a-z0-9]+/g, '_').slice(0, 60)}_${rowNumber}`;
    const item: MobilePriceItem = {
      id,
      itemModel,
      mopOldPrice: mopRes.value,
      nlcOldPrice: nlcRes.value,
      brand: (brand || inferBrandFromItemModel(itemModel)).slice(0, 50),
      model: model.slice(0, 100),
      ram: ram || undefined,
      storage: storage || undefined,
      purchasePrice: nlcRes.value,
      sellingPrice: mopRes.value,
      inStock: String(row.Stock ?? row.inStock ?? row['In Stock'] ?? 'YES').toUpperCase() !== 'NO',
      importSource: 'excel_legacy_flat',
      updatedAt: now,
      priceHistory: [
        {
          date: istDate,
          mopOldPrice: mopRes.value,
          nlcOldPrice: nlcRes.value,
          purchasePrice: nlcRes.value,
          sellingPrice: mopRes.value,
          updatedBy,
        },
        ...(existingMatch?.priceHistory || []),
      ].slice(0, 30),
    };

    const previewRow: PriceCatalogPreviewRow = {
      rowNumber,
      itemModel,
      mopOldPrice: mopRes.value,
      nlcOldPrice: nlcRes.value,
      isDuplicate,
      duplicateReason: isFileDup
        ? 'Duplicate within uploaded file'
        : existingMatch
        ? 'Already exists in catalog'
        : undefined,
      existingId: existingMatch?.id,
      item,
    };

    if (isDuplicate) duplicateRows.push(previewRow);
    else validRows.push(previewRow);
  });

  return {
    format: 'legacy_flat',
    validRows,
    duplicateRows,
    invalidRows,
    totalDataRows,
  };
}

/**
 * Builds an .xlsx sample template matching the 3-row hierarchical workbook structure:
 * Row 1: Item/Model | Sales Price Template | ''
 * Row 2: ''         | MOP                  | NLC
 * Row 3: ''         | Old Price            | Old Price
 */
export function buildSamplePriceCatalogWorkbook(): XLSX.WorkBook {
  const aoa: (string | number | null)[][] = [
    ['Item/Model', 'Sales Price Template', ''],
    ['', 'MOP', 'NLC'],
    ['', 'Old Price', 'Old Price'],
    ['APPLE:IPHONE 15 128 BLACK:MOBILES', 74900, 72739],
    ['APPLE:IPHONE 13 128 BLUE:MOBILES', 46400, 45144],
    ['APPLE:9TH GEN 10.2 INCH IPAD WI-FI 64 GB SPACE GREY:TABLET', 34999, null],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 52 }, { wch: 16 }, { wch: 16 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  return wb;
}

export function downloadSamplePriceCatalogTemplate(): void {
  const wb = buildSamplePriceCatalogWorkbook();
  XLSX.writeFile(wb, `Mobile_Price_Catalog_Template_${getISTDateString()}.xlsx`);
}
