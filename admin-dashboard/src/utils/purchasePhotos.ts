/**
 * Utilities for normalizing and extracting device inspection photos from
 * SecondHandPurchase and SecondHandKycRecord documents while keeping
 * customer KYC / Aadhaar images strictly separate.
 */

export function isValidDisplayImageUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return /^https?:\/\//i.test(trimmed) || /^data:image\//i.test(trimmed);
}

function extractUrlFromItem(item: unknown): string | null {
  if (typeof item === 'string') {
    const trimmed = item.trim();
    return isValidDisplayImageUrl(trimmed) ? trimmed : null;
  }
  if (item && typeof item === 'object') {
    const obj = item as Record<string, unknown>;
    const candidate = obj.secureUrl ?? obj.secure_url ?? obj.url ?? obj.uri;
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      return isValidDisplayImageUrl(trimmed) ? trimmed : null;
    }
  }
  return null;
}

/**
 * Parse a photo field that may be an array of URLs/objects, a JSON-encoded
 * array string, a comma-separated URL string, or a single URL string.
 */
export function parsePhotoField(raw: unknown): string[] {
  if (!raw) return [];

  if (Array.isArray(raw)) {
    const out: string[] = [];
    for (const item of raw) {
      const url = extractUrlFromItem(item);
      if (url) out.push(url);
    }
    return out;
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];

    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsePhotoField(parsed);
        }
      } catch {
        // Fall through to comma/single URL handling
      }
    }

    if (trimmed.includes(',') && /^https?:\/\//i.test(trimmed)) {
      return trimmed
        .split(',')
        .map((part) => part.trim())
        .filter((part) => isValidDisplayImageUrl(part));
    }

    return isValidDisplayImageUrl(trimmed) ? [trimmed] : [];
  }

  const single = extractUrlFromItem(raw);
  return single ? [single] : [];
}

/**
 * Extract all valid, deduplicated device inspection photo URLs from a purchase
 * record and its optional KYC subcollection record, excluding customer Aadhaar
 * and signature URLs.
 */
export function extractDeviceInspectionPhotos(
  purchase?: Record<string, any> | null,
  kycRecord?: Record<string, any> | null
): string[] {
  const kycExcludedUrls = new Set<string>();
  const addExcluded = (val: unknown) => {
    for (const u of parsePhotoField(val)) {
      kycExcludedUrls.add(u);
    }
  };

  for (const source of [purchase, kycRecord]) {
    if (!source) continue;
    addExcluded(source.aadhaarFrontUri);
    addExcluded(source.aadhaarBackUri);
    addExcluded(source.aadhaarPhotoFront);
    addExcluded(source.aadhaarPhotoBack);
    addExcluded(source.aadhaarCardPhotoUri);
    addExcluded(source.digitalSignatureUri);
  }

  // Only treat customerPhotoUri as device inspection photos when it is a legacy JSON array
  // (historical storageService format). Single-URL customerPhotoUri belongs to Customer Photo.
  const isLegacyArrayString = (val: unknown): boolean =>
    typeof val === 'string' && val.trim().startsWith('[');

  const candidates: unknown[] = [
    purchase?.deviceInspectionPhotos,
    purchase?.devicePhotos,
    purchase?.inspectionPhotos,
    purchase?.images,
    purchase?.photos,
    ...(isLegacyArrayString(purchase?.customerPhotoUri) ? [purchase?.customerPhotoUri] : []),
    kycRecord?.deviceInspectionPhotos,
    kycRecord?.devicePhotos,
    kycRecord?.inspectionPhotos,
    ...(isLegacyArrayString(kycRecord?.customerPhotoUri) ? [kycRecord?.customerPhotoUri] : []),
  ];

  const seen = new Set<string>();
  const result: string[] = [];

  for (const candidate of candidates) {
    for (const url of parsePhotoField(candidate)) {
      if (kycExcludedUrls.has(url) || seen.has(url)) continue;
      seen.add(url);
      result.push(url);
    }
  }

  return result;
}

/**
 * Extract the dedicated Customer Photo URL from purchase / kycRecord.
 * Ignores legacy JSON-array device inspection payloads stored in customerPhotoUri,
 * and excludes Aadhaar/signature/device-inspection URLs.
 */
export function extractCustomerPhoto(
  purchase?: Record<string, any> | null,
  kycRecord?: Record<string, any> | null
): string | null {
  const excluded = new Set<string>(extractDeviceInspectionPhotos(purchase, kycRecord));
  for (const source of [purchase, kycRecord]) {
    if (!source) continue;
    for (const u of [
      source.aadhaarFrontUri,
      source.aadhaarBackUri,
      source.aadhaarPhotoFront,
      source.aadhaarPhotoBack,
      source.aadhaarCardPhotoUri,
      source.digitalSignatureUri,
    ]) {
      if (typeof u === 'string' && u.trim()) excluded.add(u.trim());
    }
  }

  for (const raw of [kycRecord?.customerPhotoUri, purchase?.customerPhotoUri]) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('[')) continue;
    if (isValidDisplayImageUrl(trimmed) && !excluded.has(trimmed)) {
      return trimmed;
    }
  }
  return null;
}

/**
 * Mask an Aadhaar number so only the last 4 digits are visible by default.
 */
export function maskAadhaarNumber(raw?: string | null): string {
  const value = (raw || '').trim();
  if (!value) return 'Not Provided';
  const digits = value.replace(/[^0-9]/g, '');
  if (digits.length >= 4) {
    return `XXXX-XXXX-${digits.slice(-4)}`;
  }
  return value.startsWith('XXXX') ? value : 'XXXX-XXXX-XXXX';
}

export type ImageUriStatus = 'valid' | 'missing' | 'local_file_uri' | 'invalid_uri';

/**
 * Classify a stored image URI so the Admin UI can show an accurate reason
 * when an image cannot be displayed instead of rendering a blank black box.
 */
export function classifyImageUri(value: unknown): ImageUriStatus {
  if (typeof value !== 'string') return 'missing';
  const trimmed = value.trim();
  if (!trimmed) return 'missing';
  if (/^file:\/\//i.test(trimmed) || /^content:\/\//i.test(trimmed)) return 'local_file_uri';
  if (isValidDisplayImageUrl(trimmed)) return 'valid';
  return 'invalid_uri';
}

/**
 * Mask a customer mobile number so only the last 4 digits are visible by default.
 */
export function maskPhoneNumber(raw?: string | null): string {
  const value = (raw || '').trim();
  if (!value || value === '—') return '—';
  const digits = value.replace(/\D/g, '');
  if (digits.length < 4) return '—';
  return `${'X'.repeat(Math.max(2, digits.length - 4))}${digits.slice(-4)}`;
}

/**
 * Mask a 15-digit IMEI number by default, revealing only the last 4 digits.
 */
export function maskImeiNumber(raw?: string | null): string {
  const value = (raw || '').trim();
  if (!value) return '—';
  const digits = value.replace(/\D/g, '');
  if (digits.length >= 4) {
    return `${'•'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
  }
  return value;
}

const PLACEHOLDER_CUSTOMER_NAMES = new Set([
  'verified seller (kyc)',
  'verified customer',
  'name unavailable',
  'customer information unavailable',
]);

export function isRealCustomerName(name?: string | null): boolean {
  const trimmed = (name || '').trim();
  if (!trimmed) return false;
  return !PLACEHOLDER_CUSTOMER_NAMES.has(trimmed.toLowerCase());
}
