import { SecondHandKycRecord, SecondHandPurchase, SecondHandSale } from '../types';
import { DateFilterState, matchesDateFilter } from './dateUtils';
import {
  classifyImageUri,
  extractDeviceInspectionPhotos,
  isRealCustomerName,
  maskImeiNumber,
  maskPhoneNumber,
} from './purchasePhotos';

export interface EnrichedPurchaseSummary {
  purchase: SecondHandPurchase;
  kyc: SecondHandKycRecord | null;
  customerName: string;
  hasCustomerInfo: boolean;
  maskedPhone: string;
  rawPhone: string;
  maskedImei: string;
  inspectionPhotoCount: number;
  hasCompleteInspection: boolean;
  hasValidAadhaarFront: boolean;
  hasValidAadhaarBack: boolean;
  hasKycComplete: boolean;
  kycStatusLabel: 'KYC Complete' | 'KYC Incomplete' | 'Customer Missing';
  linkedSale: SecondHandSale | null;
}

export interface SecondHandModuleStats {
  totalDeviceEntries: number;
  inStockCount: number;
  soldCount: number;
  uniqueSellerCustomers: number;
  totalSalesCount: number;
  uniqueBuyerCustomers: number;
  incompleteRecordsCount: number;
}

export interface PurchaseFilterOptions {
  search?: string;
  status?: 'all' | 'in_stock' | 'sold';
  kycStatus?: 'all' | 'complete' | 'incomplete';
  inspectionStatus?: 'all' | 'complete' | 'incomplete';
  dateFilter?: DateFilterState | 'all' | 'today' | '7d' | '30d';
  todayIso?: string;
}

export function resolvePurchaseCustomer(
  purchase: SecondHandPurchase,
  kyc?: SecondHandKycRecord | null
): { customerName: string; hasCustomerInfo: boolean; rawPhone: string; maskedPhone: string } {
  const candidates = [
    kyc?.customerName,
    purchase.customerName,
    (purchase as any).sellerName,
    (purchase as any).name,
  ];
  const realName = candidates.find((c) => isRealCustomerName(c));
  const rawPhone = String(
    kyc?.phone || purchase.phone || (purchase as any).sellerPhone || ''
  ).trim();
  const cleanPhone = rawPhone === '—' ? '' : rawPhone;

  return {
    customerName: realName ? realName.trim() : 'Customer information unavailable',
    hasCustomerInfo: Boolean(realName),
    rawPhone: cleanPhone,
    maskedPhone: maskPhoneNumber(cleanPhone),
  };
}

export function enrichPurchasesWithKycAndSales(
  purchases: SecondHandPurchase[],
  sales: SecondHandSale[],
  kycByPurchaseId: Record<string, SecondHandKycRecord | null>
): EnrichedPurchaseSummary[] {
  const saleByPurchaseId = new Map<string, SecondHandSale>();
  const saleByImei = new Map<string, SecondHandSale>();
  for (const s of sales) {
    if (s.purchaseRecordId) saleByPurchaseId.set(s.purchaseRecordId, s);
    if (s.imei) saleByImei.set(s.imei, s);
  }

  return purchases
    .map((purchase) => {
      const kyc = kycByPurchaseId[purchase.id] ?? null;
      const { customerName, hasCustomerInfo, rawPhone, maskedPhone } = resolvePurchaseCustomer(
        purchase,
        kyc
      );
      const inspectionPhotos = extractDeviceInspectionPhotos(purchase, kyc);
      const inspectionPhotoCount = inspectionPhotos.length;
      const hasCompleteInspection =
        inspectionPhotoCount >= 4 || Boolean(purchase.inspectionExceptionReason?.trim());

      const frontUri =
        kyc?.aadhaarFrontUri ||
        purchase.aadhaarFrontUri ||
        (kyc as any)?.aadhaarPhotoFront ||
        (purchase as any)?.aadhaarPhotoFront ||
        (kyc as any)?.aadhaarCardPhotoUri ||
        (purchase as any)?.aadhaarCardPhotoUri;
      const backUri =
        kyc?.aadhaarBackUri ||
        purchase.aadhaarBackUri ||
        (kyc as any)?.aadhaarPhotoBack ||
        (purchase as any)?.aadhaarPhotoBack;

      const hasValidAadhaarFront = classifyImageUri(frontUri) === 'valid';
      const hasValidAadhaarBack = classifyImageUri(backUri) === 'valid';
      const hasKycComplete = hasCustomerInfo && hasValidAadhaarFront && hasValidAadhaarBack;

      const kycStatusLabel: EnrichedPurchaseSummary['kycStatusLabel'] = !hasCustomerInfo
        ? 'Customer Missing'
        : hasKycComplete
        ? 'KYC Complete'
        : 'KYC Incomplete';

      const linkedSale =
        saleByPurchaseId.get(purchase.id) || (purchase.imei ? saleByImei.get(purchase.imei) || null : null);

      return {
        purchase,
        kyc,
        customerName,
        hasCustomerInfo,
        maskedPhone,
        rawPhone,
        maskedImei: maskImeiNumber(purchase.imei),
        inspectionPhotoCount,
        hasCompleteInspection,
        hasValidAadhaarFront,
        hasValidAadhaarBack,
        hasKycComplete,
        kycStatusLabel,
        linkedSale,
      };
    })
    .sort((a, b) => {
      const da = String(a.purchase.purchaseDate || a.purchase.id || '');
      const db = String(b.purchase.purchaseDate || b.purchase.id || '');
      if (da !== db) return db.localeCompare(da);
      return String(b.purchase.id).localeCompare(String(a.purchase.id));
    });
}

export function computeSecondHandStats(
  enrichedPurchases: EnrichedPurchaseSummary[],
  sales: SecondHandSale[]
): SecondHandModuleStats {
  const uniqueSellers = new Set<string>();
  let inStockCount = 0;
  let soldCount = 0;
  let incompleteRecordsCount = 0;

  for (const item of enrichedPurchases) {
    if (item.purchase.status === 'in_stock') inStockCount++;
    else soldCount++;

    if (!item.hasKycComplete || !item.hasCompleteInspection) {
      incompleteRecordsCount++;
    }

    if (item.hasCustomerInfo) {
      const phoneDigits = item.rawPhone.replace(/\D/g, '');
      const key = phoneDigits.length >= 6 ? phoneDigits : item.customerName.toLowerCase();
      uniqueSellers.add(key);
    }
  }

  const uniqueBuyers = new Set<string>();
  for (const s of sales) {
    const phoneDigits = String(s.phone || '').replace(/\D/g, '');
    const name = (s.buyerName || '').trim().toLowerCase();
    if (phoneDigits.length >= 6) uniqueBuyers.add(phoneDigits);
    else if (name) uniqueBuyers.add(name);
  }

  return {
    totalDeviceEntries: enrichedPurchases.length,
    inStockCount,
    soldCount,
    uniqueSellerCustomers: uniqueSellers.size,
    totalSalesCount: sales.length,
    uniqueBuyerCustomers: uniqueBuyers.size,
    incompleteRecordsCount,
  };
}

export function filterEnrichedPurchases(
  items: EnrichedPurchaseSummary[],
  options: PurchaseFilterOptions
): EnrichedPurchaseSummary[] {
  const q = (options.search || '').toLowerCase().trim();
  const status = options.status || 'all';
  const kycStatus = options.kycStatus || 'all';
  const inspectionStatus = options.inspectionStatus || 'all';
  const dateFilter = options.dateFilter || 'all';
  const todayIso = options.todayIso || new Date().toISOString().slice(0, 10);

  let minDateIso = '';
  if (typeof dateFilter === 'string') {
    if (dateFilter === 'today') {
      minDateIso = todayIso;
    } else if (dateFilter === '7d' || dateFilter === '30d') {
      const base = new Date(`${todayIso}T00:00:00Z`);
      const days = dateFilter === '7d' ? 7 : 30;
      base.setUTCDate(base.getUTCDate() - days);
      minDateIso = base.toISOString().slice(0, 10);
    }
  }

  return items.filter((item) => {
    const p = item.purchase;
    if (status !== 'all' && p.status !== status) return false;
    if (kycStatus === 'complete' && !item.hasKycComplete) return false;
    if (kycStatus === 'incomplete' && item.hasKycComplete) return false;
    if (inspectionStatus === 'complete' && !item.hasCompleteInspection) return false;
    if (inspectionStatus === 'incomplete' && item.hasCompleteInspection) return false;
    if (typeof dateFilter === 'object') {
      if (!matchesDateFilter(p.purchaseDate, dateFilter)) return false;
    } else if (minDateIso && String(p.purchaseDate || '') < minDateIso) {
      return false;
    }

    if (!q) return true;
    return (
      item.customerName.toLowerCase().includes(q) ||
      item.rawPhone.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q) ||
      (p.brand || '').toLowerCase().includes(q) ||
      (p.model || '').toLowerCase().includes(q) ||
      `${p.brand || ''} ${p.model || ''}`.toLowerCase().includes(q) ||
      (p.imei || '').toLowerCase().includes(q)
    );
  });
}

export function linkSaleToPurchase(
  sale: SecondHandSale,
  enrichedPurchases: EnrichedPurchaseSummary[]
): EnrichedPurchaseSummary | null {
  return (
    enrichedPurchases.find((item) => item.purchase.id === sale.purchaseRecordId) ||
    enrichedPurchases.find((item) => Boolean(sale.imei) && item.purchase.imei === sale.imei) ||
    null
  );
}
