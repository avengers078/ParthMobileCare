import { formatCatalogProduct, formatReadableText } from '../src/utils/priceCatalogFormat';

describe('Staff Mobile Price Catalog Product Name Formatting', () => {
  it('formats standard colon-separated mobile names cleanly', () => {
    const res = formatCatalogProduct({
      id: 'price_iphone_13_blue',
      itemModel: 'APPLE:IPHONE 13 128 BLUE:MOBILES',
    });

    expect(res.brand).toBe('Apple');
    expect(res.productName).toBe('iPhone 13');
    expect(res.variant).toBe('128 GB · Blue');
    expect(res.category).toBe('Mobiles');
    expect(res.rawItemModel).toBe('APPLE:IPHONE 13 128 BLUE:MOBILES');
  });

  it('formats iPad with generation, inch, Wi-Fi, storage, colour, and category without altering numbers', () => {
    const res = formatCatalogProduct({
      id: 'price_ipad_9th',
      itemModel: 'APPLE:9TH GEN 10.2 INCH IPAD WI-FI 654 GB SPACE GREY:TABLET',
    });

    expect(res.brand).toBe('Apple');
    expect(res.productName).toBe('9th Gen 10.2-inch iPad Wi-Fi');
    expect(res.variant).toBe('654 GB · Space Grey');
    expect(res.category).toBe('Tablet');
  });

  it('handles attached storage units, Pro Max, iPhone 16e, and iPhone Air', () => {
    const proMax = formatCatalogProduct({
      id: '1',
      itemModel: 'APPLE:IPHONE 16 PRO MAX 256GB WHITE TITANIUM:MOBILES',
    });
    expect(proMax.productName).toBe('iPhone 16 Pro Max');
    expect(proMax.variant).toBe('256 GB · White Titanium');

    const iphone16e = formatCatalogProduct({
      id: '2',
      itemModel: 'APPLE:IPHONE 16E 128 WHITE:MOBILES',
    });
    expect(iphone16e.productName).toBe('iPhone 16e');
    expect(iphone16e.variant).toBe('128 GB · White');

    const iphoneAir = formatCatalogProduct({
      id: '3',
      itemModel: 'APPLE:IPHONE AIR 256GB SPACE BLACK:MOBILES',
    });
    expect(iphoneAir.productName).toBe('iPhone Air');
    expect(iphoneAir.variant).toBe('256 GB · Space Black');
  });

  it('handles unstructured legacy brand/model/ram/storage records without splitting incorrectly', () => {
    const legacy = formatCatalogProduct({
      id: 'legacy_vivo',
      brand: 'Vivo',
      model: 'V50 Pro 5G',
      ram: '8GB',
      storage: '256GB',
    });

    expect(legacy.brand).toBe('Vivo');
    expect(legacy.productName).toBe('V50 Pro 5G');
    expect(legacy.variant).toBe('8 GB RAM · 256 GB');
    expect(legacy.category).toBeNull();
  });

  it('strips duplicated brand text and handles missing brand/category safely', () => {
    const dupBrand = formatCatalogProduct({
      id: 'dup_1',
      brand: 'Samsung',
      itemModel: 'Samsung Galaxy S24 Ultra 512GB Titanium Gray',
    });
    expect(dupBrand.brand).toBe('Samsung');
    expect(dupBrand.productName).toBe('Galaxy S24 Ultra');
    expect(dupBrand.variant).toBe('512 GB · Titanium Gray');
    expect(dupBrand.category).toBeNull();

    const noBrand = formatCatalogProduct({
      id: 'no_brand',
      itemModel: 'NOTHING PHONE 2A 128GB BLACK',
    });
    expect(noBrand.brand).toBeNull();
    expect(noBrand.productName).toBe('Nothing Phone 2a');
    expect(noBrand.variant).toBe('128 GB · Black');
  });

  it('preserves special tokens like USB-C, RAM, Wi-Fi, 5G', () => {
    expect(formatReadableText('IPAD WI-FI USB-C 5G RAM')).toBe('iPad Wi-Fi USB-C 5G RAM');
  });
});
