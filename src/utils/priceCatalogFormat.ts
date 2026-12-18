import { MobilePriceItem } from '../types';

export interface FormattedCatalogProduct {
  brand: string | null;
  productName: string;
  variant: string | null;
  category: string | null;
  rawItemModel: string;
}

const CANONICAL_TOKENS: Record<string, string> = {
  apple: 'Apple',
  samsung: 'Samsung',
  oneplus: 'OnePlus',
  xiaomi: 'Xiaomi',
  realme: 'Realme',
  vivo: 'Vivo',
  oppo: 'Oppo',
  motorola: 'Motorola',
  iqoo: 'iQOO',
  iphone: 'iPhone',
  ipad: 'iPad',
  ipod: 'iPod',
  imac: 'iMac',
  macbook: 'MacBook',
  airpods: 'AirPods',
  'wi-fi': 'Wi-Fi',
  wifi: 'Wi-Fi',
  'usb-c': 'USB-C',
  usbc: 'USB-C',
  ram: 'RAM',
  gb: 'GB',
  tb: 'TB',
  mb: 'MB',
  '5g': '5G',
  '4g': '4G',
  lte: 'LTE',
  '16e': '16e',
  '17e': '17e',
  se: 'SE',
  inch: 'inch',
};

function formatSingleWord(word: string): string {
  const lower = word.toLowerCase();
  if (CANONICAL_TOKENS[lower]) {
    return CANONICAL_TOKENS[lower];
  }
  // Ordinals like 9TH -> 9th, 10TH -> 10th, 1ST -> 1st, 2ND -> 2nd, 3RD -> 3rd
  if (/^\d+(st|nd|rd|th)$/i.test(word)) {
    return lower;
  }
  // Storage attached to number like 256GB -> 256 GB, 1TB -> 1 TB
  const storageAttached = /^(\d+)(gb|tb|mb)$/i.exec(word);
  if (storageAttached) {
    return `${storageAttached[1]} ${storageAttached[2].toUpperCase()}`;
  }
  // Hyphenated tokens like SPACE-GREY or 10.2-INCH
  if (word.includes('-')) {
    return word
      .split('-')
      .map(part => formatSingleWord(part))
      .join('-');
  }
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function formatReadableText(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed) return '';
  // Normalize "10.2 INCH" -> "10.2-inch" before token formatting
  const withInches = trimmed.replace(/(\d+(?:\.\d+)?)\s+inch\b/gi, '$1-inch');
  return withInches
    .split(' ')
    .map(token => formatSingleWord(token))
    .join(' ');
}

function normalizeStorageToken(token: string): string {
  const compact = token.trim().replace(/\s+/g, '').toUpperCase();
  if (compact.endsWith('TB')) {
    return `${compact.slice(0, -2)} TB`;
  }
  if (compact.endsWith('GB')) {
    return `${compact.slice(0, -2)} GB`;
  }
  if (compact.endsWith('MB')) {
    return `${compact.slice(0, -2)} MB`;
  }
  return `${compact} GB`;
}

/**
 * Splits a product body into clean Product Name + Variant (Storage · Colour)
 * without fabricating or altering imported values.
 */
function extractModelAndVariant(rawBody: string): {
  productName: string;
  variant: string | null;
} {
  const cleaned = rawBody.trim().replace(/\s+/g, ' ');
  if (!cleaned) return { productName: '', variant: null };

  // Match explicit storage with unit (e.g. 256GB, 654 GB, 1TB) OR standalone storage tier
  // (e.g. 64, 128, 256, 512, 654, 1024) not preceded by GEN/INCH and followed by colour/end.
  const storageRegex =
    /(?:^|\s)((?:\d+(?:\.\d+)?\s*(?:GB|TB|MB))|(?:64|128|256|512|654|1024))(?=$|\s)/i;
  const match = storageRegex.exec(cleaned);

  if (!match || match.index === undefined) {
    return { productName: formatReadableText(cleaned), variant: null };
  }

  const tokenStart = match.index + (cleaned[match.index] === ' ' ? 1 : 0);
  const before = cleaned.slice(0, tokenStart).trim();
  const storageRaw = match[1];
  const after = cleaned.slice(tokenStart + storageRaw.length).trim();

  // Guard against false-positive bare numbers after "Gen" or "Inch"
  if (/^\d+$/.test(storageRaw) && /\b(?:gen|inch)$/i.test(before)) {
    return { productName: formatReadableText(cleaned), variant: null };
  }

  const productName = formatReadableText(before || cleaned);
  const variantParts: string[] = [normalizeStorageToken(storageRaw)];
  if (after) {
    variantParts.push(formatReadableText(after));
  }

  return {
    productName: productName || formatReadableText(cleaned),
    variant: variantParts.join(' · '),
  };
}

/**
 * Formats a catalog item for presentation only (never mutates stored fields).
 */
export function formatCatalogProduct(
  item: Pick<MobilePriceItem, 'id' | 'itemModel' | 'brand' | 'model' | 'ram' | 'storage'>
): FormattedCatalogProduct {
  const rawItemModel =
    (item.itemModel && item.itemModel.trim()) ||
    [item.brand, item.model].filter(Boolean).join(' ').trim() ||
    item.id;

  const segments = rawItemModel
    .split(':')
    .map(s => s.trim())
    .filter(Boolean);

  let rawBrand = (item.brand || '').trim();
  let rawCategory = '';
  let rawBody = rawItemModel;

  if (segments.length >= 3) {
    rawBrand = segments[0];
    rawCategory = segments[segments.length - 1];
    rawBody = segments.slice(1, -1).join(' ');
  } else if (segments.length === 2) {
    rawBrand = segments[0];
    rawBody = segments[1];
  }

  // Strip duplicated leading brand from product body (e.g. "Samsung Galaxy S24" with brand "Samsung")
  if (rawBrand) {
    const escaped = rawBrand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const leadingBrandRe = new RegExp(`^${escaped}\\s+`, 'i');
    while (leadingBrandRe.test(rawBody)) {
      rawBody = rawBody.replace(leadingBrandRe, '').trim();
    }
  }

  const { productName, variant: extractedVariant } = extractModelAndVariant(rawBody);

  // Merge legacy ram/storage if variant wasn't extracted from itemModel
  let variant = extractedVariant;
  if (!variant && (item.ram || item.storage)) {
    const parts: string[] = [];
    if (item.ram) parts.push(`${formatReadableText(item.ram)} RAM`);
    if (item.storage) parts.push(formatReadableText(item.storage));
    variant = parts.join(' · ');
  }

  return {
    brand: rawBrand ? formatReadableText(rawBrand) : null,
    productName: productName || formatReadableText(rawItemModel) || item.id,
    variant,
    category: rawCategory ? formatReadableText(rawCategory) : null,
    rawItemModel,
  };
}
