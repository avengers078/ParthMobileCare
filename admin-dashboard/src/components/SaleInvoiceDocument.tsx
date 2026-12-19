import React from 'react';
import { SafeSaleInvoiceData } from '../utils/saleInvoice';

interface SaleInvoiceDocumentProps {
  invoice: SafeSaleInvoiceData;
}

/**
 * Pure, isolated Buyer-only invoice document component.
 * Renders ONLY SafeSaleInvoiceData — zero Buyer/Seller photos, zero Aadhaar numbers/images,
 * and zero KYC verification sections.
 */
export const SaleInvoiceDocument: React.FC<SaleInvoiceDocumentProps> = ({ invoice }) => {
  return (
    <div
      data-testid="isolated-sale-invoice"
      className="bg-white text-slate-900 rounded-xl border border-slate-200 p-5 sm:p-7 space-y-5 print:border-0 print:rounded-none print:p-6"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-200">
        <div className="space-y-1">
          <h3 className="text-lg font-extrabold text-[#194D9C] tracking-tight">
            {invoice.storeName}
          </h3>
          <p className="text-xs text-slate-500 max-w-md">{invoice.storeAddress}</p>
          <p className="text-xs text-slate-500">
            Phone: {invoice.storePhone} &nbsp;|&nbsp; Email: {invoice.storeEmail}
          </p>
          {invoice.storeGst && (
            <p className="text-xs font-bold text-slate-800">GSTIN: {invoice.storeGst}</p>
          )}
        </div>

        <div className="sm:text-right space-y-1">
          <p className="text-sm font-extrabold text-[#194D9C] uppercase tracking-wide">
            TAX INVOICE / CASH MEMO
          </p>
          <p className="text-xs text-slate-500">
            Invoice No:{' '}
            <span className="font-mono font-bold text-slate-900">{invoice.invoiceNumber}</span>
          </p>
          <p className="text-xs text-slate-500">
            Invoice Date: <span className="text-slate-900">{invoice.saleDate}</span>
          </p>
          {invoice.saleTime && (
            <p className="text-xs text-slate-500">
              Invoice Time: <span className="text-slate-900">{invoice.saleTime}</span>
            </p>
          )}
          <p className="text-xs text-slate-500">
            Payment Status:{' '}
            <span className="font-bold text-slate-900">Paid ({invoice.paymentMethod})</span>
          </p>
        </div>
      </div>

      {/* Bill To & Sold By */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-4 border-b border-slate-200">
        <div className="space-y-0.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#194D9C]">BILL TO</p>
          <p className="text-sm font-bold text-slate-900">{invoice.buyerName}</p>
          <p className="text-xs text-slate-700">Mobile: {invoice.buyerPhone}</p>
          <p className="text-xs text-slate-500">Address: {invoice.buyerAddress}</p>
        </div>

        <div className="space-y-0.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#194D9C]">SOLD BY</p>
          <p className="text-sm font-bold text-slate-900">{invoice.soldByName}</p>
          <p className="text-xs text-slate-700">{invoice.soldByStaffIdText}</p>
          <p className="text-xs text-slate-500">Store: {invoice.storeName}</p>
        </div>
      </div>

      {/* Items Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs border border-slate-200 rounded-lg overflow-hidden">
          <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200">
            <tr>
              <th className="py-2.5 px-3 text-center w-14">Sr. No.</th>
              <th className="py-2.5 px-3">Product Description</th>
              <th className="py-2.5 px-3">IMEI / Serial No.</th>
              <th className="py-2.5 px-3 text-center w-12">Qty</th>
              <th className="py-2.5 px-3 text-right">Rate</th>
              <th className="py-2.5 px-3 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {invoice.items.map((item) => (
              <tr key={`${item.srNo}-${item.imei}`}>
                <td className="py-2.5 px-3 text-center font-semibold">{item.srNo}</td>
                <td className="py-2.5 px-3">
                  <p className="font-bold text-slate-900">{item.description}</p>
                  {item.subDetails && (
                    <p className="text-[11px] text-slate-500">{item.subDetails}</p>
                  )}
                </td>
                <td className="py-2.5 px-3 font-mono text-[11px]">{item.imei}</td>
                <td className="py-2.5 px-3 text-center">{item.qty}</td>
                <td className="py-2.5 px-3 text-right">
                  {Number(item.rate).toLocaleString('en-IN')}
                </td>
                <td className="py-2.5 px-3 text-right font-bold">
                  {Number(item.amount).toLocaleString('en-IN')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Summary & Amount in Words */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
        <div>
          <p className="text-xs font-bold text-slate-800">Amount in Words:</p>
          <p className="text-xs italic text-slate-500 mt-0.5">{invoice.amountInWords}</p>
        </div>

        <div className="space-y-1.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-500">Subtotal:</span>
            <span className="font-semibold text-slate-900">
              INR {invoice.subtotal.toLocaleString('en-IN')}
            </span>
          </div>
          {invoice.discount > 0 && (
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Discount:</span>
              <span className="font-semibold text-slate-900">
                INR {invoice.discount.toLocaleString('en-IN')}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between">
            <span className="text-slate-500">Taxable Value / GST:</span>
            <span className="text-slate-800">Inclusive (Margin Scheme)</span>
          </div>
          <div className="pt-2 border-t border-b border-slate-200 py-1.5 flex items-center justify-between">
            <span className="text-sm font-extrabold text-[#194D9C]">TOTAL AMOUNT:</span>
            <span className="text-sm font-extrabold text-[#194D9C]">
              INR {invoice.totalAmount.toLocaleString('en-IN')}
            </span>
          </div>
          <p className="text-[11px] text-slate-500 text-right">
            Payment Method: {invoice.paymentMethod} (Completed)
          </p>
        </div>
      </div>

      {/* Terms & Signatory */}
      <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-bold text-slate-800">Terms &amp; Conditions:</p>
          {invoice.terms.map((term) => (
            <p key={term} className="text-[11px] text-slate-500 leading-snug">
              {term}
            </p>
          ))}
        </div>

        <div className="sm:text-right shrink-0 pt-4 sm:pt-0">
          <p className="text-xs font-bold text-slate-800">For {invoice.storeName}</p>
          <div className="mt-8 border-t border-slate-300 pt-1 w-40 sm:ml-auto text-center">
            <span className="text-[11px] text-slate-500">Authorized Signatory</span>
          </div>
        </div>
      </div>
    </div>
  );
};
