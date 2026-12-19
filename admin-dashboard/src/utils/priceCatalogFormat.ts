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
  if (/^\d+(st|nd|rd|th)$/i.test(word)) {
    return lower;
  }
  const storageAttached = /^(\d+)(gb|tb|mb)$/i.exec(word);
  if (storageAttached) {
    return `${storageAttached[1]} ${storageAttached[2].toUpperCase()}`;
  }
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

function extractModelAndVariant(rawBody: string): {
  productName: string;
  variant: string | null;
} {
  const cleaned = rawBody.trim().replace(/\s+/g, ' ');
  if (!cleaned) return { productName: '', variant: null };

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

  if (rawBrand) {
    const escaped = rawBrand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const leadingBrandRe = new RegExp(`^${escaped}\\s+`, 'i');
    while (leadingBrandRe.test(rawBody)) {
      rawBody = rawBody.replace(leadingBrandRe, '').trim();
    }
  }

  const { productName, variant: extractedVariant } = extractModelAndVariant(rawBody);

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
