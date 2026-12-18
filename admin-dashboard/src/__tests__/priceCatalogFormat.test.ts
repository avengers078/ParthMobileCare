import { describe, it, expect } from 'vitest';
import { formatCatalogProduct, formatReadableText } from '../utils/priceCatalogFormat';

describe('Admin Dashboard Product Name Formatting', () => {
  it('formats colon-separated Apple mobile and tablet names cleanly while keeping rawItemModel', () => {
    const phone = formatCatalogProduct({
      id: 'p1',
      itemModel: 'APPLE:IPHONE 13 128 BLUE:MOBILES',
    });
    expect(phone).toEqual({
      brand: 'Apple',
      productName: 'iPhone 13',
      variant: '128 GB · Blue',
      category: 'Mobiles',
      rawItemModel: 'APPLE:IPHONE 13 128 BLUE:MOBILES',
    });

    const ipad = formatCatalogProduct({
      id: 'p2',
      itemModel: 'APPLE:9TH GEN 10.2 INCH IPAD WI-FI 654 GB SPACE GREY:TABLET',
    });
    expect(ipad).toEqual({
      brand: 'Apple',
      productName: '9th Gen 10.2-inch iPad Wi-Fi',
      variant: '654 GB · Space Grey',
      category: 'Tablet',
      rawItemModel: 'APPLE:9TH GEN 10.2 INCH IPAD WI-FI 654 GB SPACE GREY:TABLET',
    });
  });

  it('handles legacy unstructured records and special tokens', () => {
    const legacy = formatCatalogProduct({
      id: 'leg1',
      brand: 'OnePlus',
      model: 'OnePlus Nord 4 5G',
      ram: '8GB',
      storage: '128GB',
    });
    expect(legacy.brand).toBe('OnePlus');
    expect(legacy.productName).toBe('Nord 4 5G');
    expect(legacy.variant).toBe('8 GB RAM · 128 GB');
    expect(formatReadableText('WI-FI USB-C RAM')).toBe('Wi-Fi USB-C RAM');
  });
});
