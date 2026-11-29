import { ShopConfig } from '../types';

export const BRANDS = [
  'All',
  'Vivo',
  'Oppo',
  'Samsung',
  'Apple',
  'Xiaomi',
  'Realme',
  'OnePlus',
  'Motorola',
  'Nothing',
  'Tecno',
  'Infinix',
  'Others',
] as const;

export const DEFAULT_SHOP_CONFIG: ShopConfig = {
  shopName: 'Parth Mobile Care',
  tagline: 'Staff & Customer Management System',
  shopAddress: 'Parth Mobile Care, Ahmedabad, Gujarat',
  phone: '+91 98765 43210',
  alternatePhone: '+91 98765 43211',
  email: 'parthmobilecare@gmail.com',
  gstNumber: '24ABCDE1234F1Z5',
  // Store Attendance Geofence Coordinates
  latitude: 23.032588,
  longitude: 72.661115,
  allowedRadiusMeters: 30, // 30 meters per PDF requirements
  openingTime: '10:00', // 10:00 AM
  closingTime: '21:00', // 09:00 PM
};

// Re-export canonical THEME_COLORS from central theme system for backward compatibility
export { THEME_COLORS } from '../theme/colors';

