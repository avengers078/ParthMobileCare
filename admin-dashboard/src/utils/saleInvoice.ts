import { SecondHandSale, SecondHandSaleKycRecord, ShopConfig } from '../types';

export interface SafeSaleInvoiceItem {
  srNo: number;
  description: string;
  subDetails?: string;
  imei: string;
  qty: number;
  rate: number;
  amount: number;
}

/**
 * Strictly sanitized invoice payload.
 * NEVER contains Aadhaar numbers, Aadhaar front/back images, customer photos,
 * seller KYC records, or digital signature URIs.
 */
export interface SafeSaleInvoiceData {
  saleId: string;
  invoiceNumber: string;
  saleDate: string;
  saleTime: string;
  paymentMethod: string;
  storeName: string;
  storeAddress: string;
  storePhone: string;
  storeEmail: string;
  storeGst?: string;
  buyerName: string;
  buyerPhone: string;
  buyerAddress: string;
  soldByName: string;
  soldByStaffIdText: string;
  items: SafeSaleInvoiceItem[];
  subtotal: number;
  discount: number;
  totalAmount: number;
  amountInWords: string;
  terms: string[];
}

export function numberToWordsIndianSafe(num: number): string {
  const a = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
    'Seventeen', 'Eighteen', 'Nineteen',
  ];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const convert = (n: number): string => {
    if (n === 0) return '';
    if (n < 20) return a[n] + ' ';
    if (n < 100) return b[Math.floor(n / 10)] + ' ' + a[n % 10] + ' ';
    if (n < 1000) return a[Math.floor(n / 100)] + ' Hundred ' + convert(n % 100);
    if (n < 100000) return convert(Math.floor(n / 1000)) + 'Thousand ' + convert(n % 1000);
    if (n < 10000000) return convert(Math.floor(n / 100000)) + 'Lakh ' + convert(n % 100000);
    return convert(Math.floor(n / 10000000)) + 'Crore ' + convert(n % 10000000);
  };

  const rounded = Math.round(num);
  if (rounded === 0) return 'Zero Rupees Only';
  return `Rupees ${convert(rounded).trim()} Only`;
}

export function buildSafeSaleInvoiceData(
  sale: SecondHandSale,
  shopConfig: ShopConfig | null,
  buyerKyc?: SecondHandSaleKycRecord | null
): SafeSaleInvoiceData {
  const storeName = (shopConfig?.shopName || 'PARTH MOBILE CARE').toUpperCase();
  const storeAddress =
    shopConfig?.shopAddress ||
    '4, Jay Jagnath Complex, Opp. New Laxmi Dairy, Virat Nagar Road, Odhav, Ahmedabad, Gujarat - 382415';
  const storePhone = shopConfig?.phone || '+91 98765 43210';
  const storeEmail = shopConfig?.email || 'parthmobilecare07@gmail.com';
  const configuredGst = shopConfig?.gstNumber?.trim();
  const storeGst =
    configuredGst &&
    configuredGst.length >= 10 &&
    !configuredGst.toUpperCase().includes('ABCDE')
      ? configuredGst
      : undefined;

  // Strictly resolve buyer text fields from the sale's own record / Buyer KYC record (never Seller KYC, never photos/Aadhaar)
  const buyerName = buyerKyc?.buyerName?.trim() || sale.buyerName?.trim() || 'Valued Customer';
  const buyerPhone = buyerKyc?.phone?.trim() || sale.phone?.trim() || '—';
  const buyerAddress =
    buyerKyc?.address?.trim() || sale.address?.trim() || 'In-Store Counter Purchase / Walk-In';

  const soldByName = sale.soldByStaffName?.trim() || 'Store Executive';
  const soldByStaffIdText =
    sale.soldByStaffId && sale.soldByStaffId.length > 15
      ? `Staff ID: PMC-STF-${sale.soldByStaffId.slice(-4).toUpperCase()}`
      : `Staff ID: ${sale.soldByStaffId || 'admin'}`;

  const items: SafeSaleInvoiceItem[] = [];
  if ((sale as any).items && Array.isArray((sale as any).items) && (sale as any).items.length > 0) {
    (sale as any).items.forEach((it: any, idx: number) => {
      const desc =
        it.description || `${it.brand || ''} ${it.model || ''}`.trim() || 'Handset / Accessory';
      const variant = `${it.ram ? it.ram + ' / ' : ''}${it.storage || ''}${
        it.warrantyMonths ? ` • Warranty: ${it.warrantyMonths} Months` : ''
      }`.trim();
      const qty = Number(it.qty) || 1;
      const rate = Number(it.rate ?? it.sellingAmount ?? 0);
      const amount = Number(it.amount ?? qty * rate);
      items.push({
        srNo: idx + 1,
        description: desc,
        subDetails: variant || undefined,
        imei: it.imei || '—',
        qty,
        rate,
        amount,
      });
    });
  } else {
    const variant = `${sale.ram ? sale.ram + ' / ' : ''}${sale.storage || ''}${
      sale.warrantyMonths ? ` • Warranty: ${sale.warrantyMonths} Months` : ''
    }`.trim();
    items.push({
      srNo: 1,
      description: `${sale.brand} ${sale.model}`.trim(),
      subDetails: variant || undefined,
      imei: sale.imei || '—',
      qty: 1,
      rate: Number(sale.sellingAmount) || 0,
      amount: Number(sale.sellingAmount) || 0,
    });
  }

  const subtotal = items.reduce((acc, it) => acc + it.amount, 0);
  const discount = Number((sale as any).discountAmount ?? 0);
  const totalAmount = Number(sale.sellingAmount) || subtotal - discount;

  return {
    saleId: sale.id,
    invoiceNumber: sale.invoiceNumber || sale.id.slice(-8),
    saleDate: sale.saleDate,
    saleTime: sale.saleTime || '',
    paymentMethod: sale.paymentMethod || 'Cash',
    storeName,
    storeAddress,
    storePhone,
    storeEmail,
    storeGst,
    buyerName,
    buyerPhone,
    buyerAddress,
    soldByName,
    soldByStaffIdText,
    items,
    subtotal,
    discount,
    totalAmount,
    amountInWords: numberToWordsIndianSafe(totalAmount),
    terms: [
      '1. Warranty covers internal hardware defects only for the specified period from sale date.',
      '2. Physical damage, screen breakage, liquid logging, and unauthorized repair void warranty.',
      '3. Original tax invoice must be presented for any warranty evaluation or servicing.',
      '4. Goods once sold will not be returned or exchanged.',
    ],
  };
}
