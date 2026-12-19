import { describe, it, expect } from 'vitest';
import {
  extractDeviceInspectionPhotos,
  extractCustomerPhoto,
  maskAadhaarNumber,
  parsePhotoField,
  isValidDisplayImageUrl,
} from '../utils/purchasePhotos';

describe('Purchase Record Device Inspection Photo Extraction', () => {
  it('extracts multiple device photos saved as JSON string in kyc_sensitive.customerPhotoUri', () => {
    const purchase = {
      id: 'pur_123',
      deviceInspectionPhotos: [],
      devicePhotos: [],
    };
    const kycRecord = {
      id: 'record',
      purchaseId: 'pur_123',
      aadhaarFrontUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/front.jpg',
      aadhaarBackUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/back.jpg',
      customerPhotoUri: JSON.stringify([
        'https://res.cloudinary.com/demo/image/upload/v1/devices/photo1.jpg',
        'https://res.cloudinary.com/demo/image/upload/v1/devices/photo2.jpg',
        'https://res.cloudinary.com/demo/image/upload/v1/devices/photo3.jpg',
      ]),
    };

    const photos = extractDeviceInspectionPhotos(purchase, kycRecord);
    expect(photos).toEqual([
      'https://res.cloudinary.com/demo/image/upload/v1/devices/photo1.jpg',
      'https://res.cloudinary.com/demo/image/upload/v1/devices/photo2.jpg',
      'https://res.cloudinary.com/demo/image/upload/v1/devices/photo3.jpg',
    ]);
    expect(photos).toHaveLength(3);
  });

  it('falls back to devicePhotos when deviceInspectionPhotos is an empty array', () => {
    const purchase = {
      id: 'pur_124',
      deviceInspectionPhotos: [],
      devicePhotos: [
        'https://res.cloudinary.com/demo/image/upload/v1/devices/slot1.jpg',
        'https://res.cloudinary.com/demo/image/upload/v1/devices/slot2.jpg',
      ],
    };

    const photos = extractDeviceInspectionPhotos(purchase, null);
    expect(photos).toEqual([
      'https://res.cloudinary.com/demo/image/upload/v1/devices/slot1.jpg',
      'https://res.cloudinary.com/demo/image/upload/v1/devices/slot2.jpg',
    ]);
  });

  it('supports pre-parsed arrays, object items, and whitespace-padded JSON strings in customerPhotoUri', () => {
    expect(
      parsePhotoField([
        { secureUrl: 'https://res.cloudinary.com/demo/image/upload/v1/devices/a.jpg' },
        { url: 'https://res.cloudinary.com/demo/image/upload/v1/devices/b.jpg' },
      ])
    ).toEqual([
      'https://res.cloudinary.com/demo/image/upload/v1/devices/a.jpg',
      'https://res.cloudinary.com/demo/image/upload/v1/devices/b.jpg',
    ]);

    expect(
      parsePhotoField('  ["https://res.cloudinary.com/demo/image/upload/v1/devices/c.jpg"]  ')
    ).toEqual(['https://res.cloudinary.com/demo/image/upload/v1/devices/c.jpg']);
  });

  it('never mixes Aadhaar front/back or signature photos into device inspection photos', () => {
    const aadhaarFront = 'https://res.cloudinary.com/demo/image/upload/v1/kyc/front.jpg';
    const aadhaarBack = 'https://res.cloudinary.com/demo/image/upload/v1/kyc/back.jpg';
    const signature = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';

    const purchase = {
      id: 'pur_125',
      aadhaarFrontUri: aadhaarFront,
      aadhaarBackUri: aadhaarBack,
      digitalSignatureUri: signature,
    };
    const kycRecord = {
      aadhaarFrontUri: aadhaarFront,
      aadhaarBackUri: aadhaarBack,
      digitalSignatureUri: signature,
      customerPhotoUri: aadhaarFront,
    };

    expect(extractDeviceInspectionPhotos(purchase, kycRecord)).toEqual([]);
  });

  it('returns empty array when no device photos exist', () => {
    const purchase = {
      id: 'pur_126',
      aadhaarFrontUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/front.jpg',
      aadhaarBackUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/back.jpg',
    };
    expect(extractDeviceInspectionPhotos(purchase, { customerPhotoUri: '' })).toEqual([]);
  });

  it('filters out empty slots, local file:// URIs, and invalid strings without throwing', () => {
    const purchase = {
      id: 'pur_127',
      deviceInspectionPhotos: [
        '',
        '   ',
        'file:///data/user/0/com.parthmobilecare/cache/img.jpg',
        'not-a-url',
        'https://res.cloudinary.com/demo/image/upload/v1/devices/valid.jpg',
      ],
    };
    const kycRecord = {
      customerPhotoUri: '[invalid json',
    };

    expect(isValidDisplayImageUrl('file:///tmp/x.jpg')).toBe(false);
    expect(extractDeviceInspectionPhotos(purchase, kycRecord)).toEqual([
      'https://res.cloudinary.com/demo/image/upload/v1/devices/valid.jpg',
    ]);
  });

  it('deduplicates identical URLs across parent purchase and kyc_sensitive record', () => {
    const url1 = 'https://res.cloudinary.com/demo/image/upload/v1/devices/1.jpg';
    const url2 = 'https://res.cloudinary.com/demo/image/upload/v1/devices/2.jpg';

    const purchase = {
      deviceInspectionPhotos: [url1],
      devicePhotos: [url1, url2],
    };
    const kycRecord = {
      customerPhotoUri: JSON.stringify([url1, url2]),
    };

    expect(extractDeviceInspectionPhotos(purchase, kycRecord)).toEqual([url1, url2]);
  });

  it('keeps single-URL customerPhotoUri separate from deviceInspectionPhotos and extracts customer photo cleanly', () => {
    const customerPortrait = 'https://res.cloudinary.com/demo/image/upload/v1/kyc/customer_portrait.jpg';
    const deviceUrls = [
      'https://res.cloudinary.com/demo/image/upload/v1/devices/front.jpg',
      'https://res.cloudinary.com/demo/image/upload/v1/devices/back.jpg',
      'https://res.cloudinary.com/demo/image/upload/v1/devices/screen.jpg',
      'https://res.cloudinary.com/demo/image/upload/v1/devices/ports.jpg',
    ];

    const purchase = {
      id: 'pur_sep_1',
      deviceInspectionPhotos: deviceUrls,
    };
    const kycRecord = {
      customerPhotoUri: customerPortrait,
      aadhaarFrontUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/front.jpg',
      aadhaarBackUri: 'https://res.cloudinary.com/demo/image/upload/v1/kyc/back.jpg',
      digitalSignatureUri: 'M 10 20 L 40 50',
    };

    expect(extractDeviceInspectionPhotos(purchase, kycRecord)).toEqual(deviceUrls);
    expect(extractCustomerPhoto(purchase, kycRecord)).toBe(customerPortrait);
  });

  it('returns null for extractCustomerPhoto when customerPhotoUri holds a legacy JSON array or invalid file:// URI', () => {
    expect(
      extractCustomerPhoto(
        {},
        {
          customerPhotoUri: JSON.stringify([
            'https://res.cloudinary.com/demo/image/upload/v1/devices/1.jpg',
          ]),
        }
      )
    ).toBeNull();

    expect(
      extractCustomerPhoto({}, { customerPhotoUri: 'file:///local/customer.jpg' })
    ).toBeNull();
  });

  it('masks Aadhaar numbers by default while preserving last 4 digits', () => {
    expect(maskAadhaarNumber('123456859632')).toBe('XXXX-XXXX-9632');
    expect(maskAadhaarNumber('1234 5678 9012')).toBe('XXXX-XXXX-9012');
    expect(maskAadhaarNumber('')).toBe('Not Provided');
  });
});
