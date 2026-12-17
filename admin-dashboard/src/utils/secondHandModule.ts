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
  assigneeFilter?: string;
  adminUserIds?: Set<string>;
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
  const assigneeFilter = options.assigneeFilter || 'all';
  const adminUserIds = options.adminUserIds;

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
    if (!matchesAssigneeFilter(p.purchasedByStaffId, p.purchasedByStaffName, assigneeFilter, adminUserIds)) {
      return false;
    }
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

const EXCLUDED_SALE_STATUSES = new Set([
  'pending',
  'cancelled',
  'canceled',
  'rejected',
  'draft',
  'void',
  'voided',
  'refunded',
  'reversed',
]);

/**
 * Filters second-hand sales to only eligible completed sales, excluding
 * pending/cancelled/rejected/draft/voided/refunded/reversed and duplicate records.
 * Matches Staff Mobile App `filterEligibleCompletedSales` for financial consistency.
 */
export function filterEligibleCompletedSales<T extends SecondHandSale>(sales: T[]): T[] {
  if (!Array.isArray(sales) || sales.length === 0) return [];

  const seenKeys = new Set<string>();
  const eligible: T[] = [];

  for (const sale of sales) {
    if (!sale) continue;
    const raw = sale as Record<string, any>;
    const status = String(raw.status || '').trim().toLowerCase();
    if (
      raw.isReversed === true ||
      raw.isCancelled === true ||
      raw.isRefunded === true ||
      raw.isVoided === true ||
      (status && EXCLUDED_SALE_STATUSES.has(status))
    ) {
      continue;
    }

    if (
      (sale.id && seenKeys.has(`id:${sale.id}`)) ||
      (sale.invoiceNumber && seenKeys.has(`inv:${sale.invoiceNumber}`))
    ) {
      continue;
    }
    if (sale.id) seenKeys.add(`id:${sale.id}`);
    if (sale.invoiceNumber) seenKeys.add(`inv:${sale.invoiceNumber}`);

    const amount = Number(sale.sellingAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      continue;
    }

    eligible.push(sale);
  }

  return eligible;
}

export function calculateSecondHandFinancials(sales: SecondHandSale[]): {
  totalRevenue: number;
  totalCost: number;
  grossProfit: number;
  avgMarginPercent: number;
  eligibleCount: number;
  unverifiedCostCount: number;
} {
  const eligible = filterEligibleCompletedSales(sales);
  const totalRevenue = eligible.reduce((sum, s) => sum + Number(s.sellingAmount || 0), 0);
  const totalCost = eligible.reduce((sum, s) => {
    const cost = s.purchaseAmount;
    return sum + (typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? cost : 0);
  }, 0);
  const grossProfit = eligible.reduce((sum, s) => {
    const hasLinkedPurchase = Boolean(s.purchaseRecordId && String(s.purchaseRecordId).trim());
    const hasValidCost =
      typeof s.purchaseAmount === 'number' && Number.isFinite(s.purchaseAmount) && s.purchaseAmount >= 0;
    if (hasLinkedPurchase && !hasValidCost) {
      return sum;
    }
    if (Number.isFinite(s.profitAmount)) {
      return sum + Number(s.profitAmount);
    }
    if (hasValidCost) {
      return sum + (Number(s.sellingAmount || 0) - Number(s.purchaseAmount));
    }
    return sum;
  }, 0);
  const unverifiedCostCount = eligible.filter((s) => {
    const hasLinkedPurchase = Boolean(s.purchaseRecordId && String(s.purchaseRecordId).trim());
    if (!hasLinkedPurchase) return false;
    const hasValidCost =
      typeof s.purchaseAmount === 'number' && Number.isFinite(s.purchaseAmount) && s.purchaseAmount >= 0;
    const hasValidProfit = typeof s.profitAmount === 'number' && Number.isFinite(s.profitAmount);
    return !hasValidCost || !hasValidProfit;
  }).length;
  const avgMarginPercent = totalCost > 0 ? Math.round((grossProfit / totalCost) * 100) : 0;

  return {
    totalRevenue,
    totalCost,
    grossProfit,
    avgMarginPercent,
    eligibleCount: eligible.length,
    unverifiedCostCount,
  };
}

export function formatUnverifiedCostNotice(unverifiedCostCount: number): string | null {
  if (!Number.isFinite(unverifiedCostCount) || unverifiedCostCount <= 0) return null;
  return unverifiedCostCount === 1
    ? '1 sale has unverified purchase cost'
    : `${unverifiedCostCount} sales have unverified purchase costs`;
}

export interface TransactionAttribution {
  id: string;
  label: string;
  isAdmin: boolean;
  isLegacyUnknown: boolean;
}

/**
 * Resolves purchaser or seller attribution safely without assigning missing legacy attribution to Admin.
 */
export function resolveTransactionAttribution(
  staffId?: string,
  staffName?: string,
  adminUserIds?: Set<string>
): TransactionAttribution {
  const cleanId = String(staffId || '').trim();
  const cleanName = String(staffName || '').trim();

  if (!cleanId && !cleanName) {
    return {
      id: '',
      label: 'Unknown / Legacy',
      isAdmin: false,
      isLegacyUnknown: true,
    };
  }

  const isAdminActor =
    cleanId === 'admin' || (Boolean(cleanId) && Boolean(adminUserIds?.has(cleanId)));

  if (isAdminActor) {
    return {
      id: cleanId || 'admin',
      label: cleanName || 'Admin',
      isAdmin: true,
      isLegacyUnknown: false,
    };
  }

  return {
    id: cleanId,
    label: cleanName || 'Unknown / Legacy',
    isAdmin: false,
    isLegacyUnknown: !cleanName && !cleanId,
  };
}

/**
 * Matches a purchase or sale record against the selected All Assignees filter value.
 */
export function matchesAssigneeFilter(
  staffId?: string,
  staffName?: string,
  assigneeFilter = 'all',
  adminUserIds?: Set<string>
): boolean {
  if (!assigneeFilter || assigneeFilter === 'all') return true;
  const attr = resolveTransactionAttribution(staffId, staffName, adminUserIds);
  if (attr.isLegacyUnknown) return false;
  if (assigneeFilter === 'admin') return attr.isAdmin;
  return attr.id === assigneeFilter;
}

export function validateAdminPurchaseInput(
  input: {
    customerName: string;
    model: string;
    imei: string;
    purchaseAmount: number;
  },
  existingPurchases: SecondHandPurchase[]
): string | null {
  if (!input.customerName.trim() || !input.model.trim() || !input.imei.trim()) {
    return 'Customer name, model, and IMEI are required.';
  }
  if (!Number.isFinite(Number(input.purchaseAmount)) || Number(input.purchaseAmount) <= 0) {
    return 'Purchase cost must be a valid amount greater than zero.';
  }
  const cleanImei = input.imei.trim().toLowerCase();
  const duplicate = existingPurchases.find(
    (p) => p.imei.trim().toLowerCase() === cleanImei && p.status === 'in_stock'
  );
  if (duplicate) {
    return `Device with IMEI "${input.imei}" is already registered in active inventory (ID: ${duplicate.id}). Duplicate in-stock purchases are prevented.`;
  }
  return null;
}

export function validateAdminSaleInput(
  input: {
    purchaseRecordId?: string;
    buyerName: string;
    model: string;
    imei: string;
    purchaseAmount: number;
    sellingAmount: number;
  },
  existingPurchases: SecondHandPurchase[],
  existingSales: SecondHandSale[]
): string | null {
  if (!input.buyerName.trim() || !input.model.trim() || !input.imei.trim()) {
    return 'Buyer name, model, and IMEI are required.';
  }
  if (!Number.isFinite(Number(input.sellingAmount)) || Number(input.sellingAmount) <= 0) {
    return 'Selling price must be a valid amount greater than zero.';
  }
  if (!Number.isFinite(Number(input.purchaseAmount)) || Number(input.purchaseAmount) < 0) {
    return 'Purchase cost cannot be negative.';
  }

  const eligibleSales = filterEligibleCompletedSales(existingSales);

  if (input.purchaseRecordId) {
    const linked = existingPurchases.find((p) => p.id === input.purchaseRecordId);
    if (!linked) {
      return 'Selected inventory device could not be found.';
    }
    if (linked.status !== 'in_stock') {
      return `Device "${linked.brand} ${linked.model}" is already marked as ${linked.status} and cannot be sold twice.`;
    }
    const alreadySold = eligibleSales.some((s) => s.purchaseRecordId === input.purchaseRecordId);
    if (alreadySold) {
      return `A completed sale already exists for inventory record ${input.purchaseRecordId}.`;
    }
  } else {
    const cleanImei = input.imei.trim().toLowerCase();
    const inStockMatches = existingPurchases.filter(
      (p) => p.imei.trim().toLowerCase() === cleanImei && p.status === 'in_stock'
    );
    const soldMatches = existingPurchases.filter(
      (p) => p.imei.trim().toLowerCase() === cleanImei && p.status === 'sold'
    );
    if (soldMatches.length > 0 && inStockMatches.length === 0) {
      return `Device with IMEI "${input.imei}" has already been sold and is no longer in stock.`;
    }
  }

  return null;
}
