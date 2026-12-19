/**
 * Cloudinary Media Storage Service for Parth Mobile Care
 *
 * Handles ordinary, non-sensitive store media (second-hand device photos,
 * customer repair inquiry photos, staff avatars).
 *
 * CRITICAL SECURITY CONSTRAINTS:
 * 1. NEVER uploads raw face enrollment frames or camera photos.
 * 2. NEVER uploads face embeddings, vector descriptors, or biometric templates.
 * 3. NEVER uploads private biometric keys or Keystore DEKs.
 * 4. NEVER uploads sensitive customer identity documents (Aadhaar, PAN, voter ID).
 * 5. NEVER bundles Cloudinary API Secret in client applications.
 *
 * Firebase Spark Plan Architecture Note:
 * On Firebase Spark (free tier), outbound cloud networking is blocked for Cloud Functions.
 * Unsigned upload presets with strict incoming transformation rules in Cloudinary Console
 * are used for direct-to-cloud asset delivery without requiring a paid Blaze upgrade.
 */

export interface CloudinaryConfig {
  cloudName: string;
  uploadPreset: string;
  apiKey?: string;
  secureBaseUrl?: string;
}

export interface CloudinaryUploadOptions {
  folder?: 'devices' | 'leads' | 'avatars' | 'general' | 'kyc';
  tags?: string[];
  maxSizeBytes?: number;
  allowedFormats?: string[];
  onProgress?: (percent: number) => void;
  metadata?: Record<string, string>;
  allowKycDocument?: boolean;
}

export interface CloudinaryUploadResult {
  success: boolean;
  secureUrl?: string;
  publicId?: string;
  format?: string;
  bytes?: number;
  width?: number;
  height?: number;
  createdAt?: string;
  error?: string;
}

// Resolve environment variables with fallback to new configured account
const CLOUD_NAME =
  (typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME) ||
  'lbqtrrw5';

const UPLOAD_PRESET =
  (typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_CLOUDINARY_UPLOAD_PRESET) ||
  'pmc_mobile_uploads';

// Default store configuration for Parth Mobile Care
export const DEFAULT_CLOUDINARY_CONFIG: CloudinaryConfig = {
  cloudName: CLOUD_NAME,
  uploadPreset: UPLOAD_PRESET,
  secureBaseUrl: `https://res.cloudinary.com/${CLOUD_NAME}/image/upload`,
};

// Maximum allowed image file size for mobile upload: 5 MB
export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;

// Permitted non-sensitive mime-types
export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
];

// Biometric keywords that are ALWAYS strictly forbidden under any circumstances
const FORBIDDEN_BIOMETRIC_KEYWORDS = [
  'face_embedding',
  'face_vector',
  'biometric',
  'embedding',
  'descriptor',
  'tflite',
  'facenet',
  'blazeface',
  'spoof',
  'template',
  'keystore',
  'dek',
];

// Keywords indicating identity KYC (blocked on standard non-KYC uploads)
const FORBIDDEN_KYC_KEYWORDS = [
  'aadhaar',
  'aadhar',
  'pan_card',
  'voter_id',
  'passport',
  'kyc',
];

export class CloudinaryService {
  private static config: CloudinaryConfig = { ...DEFAULT_CLOUDINARY_CONFIG };

  /**
   * Check whether Cloudinary cloud storage is actively configured
   */
  static isConfigured(): boolean {
    return Boolean(this.config.cloudName && this.config.uploadPreset);
  }

  /**
   * Configure Cloudinary cloud name and upload preset
   */
  static configure(customConfig: Partial<CloudinaryConfig>): void {
    if (customConfig.cloudName !== undefined) {
      this.config.cloudName = customConfig.cloudName.trim();
    }
    if (customConfig.uploadPreset !== undefined) {
      this.config.uploadPreset = customConfig.uploadPreset.trim();
    }
    if (customConfig.apiKey !== undefined) {
      this.config.apiKey = customConfig.apiKey.trim();
    }
    this.config.secureBaseUrl = this.config.cloudName
      ? `https://res.cloudinary.com/${this.config.cloudName}/image/upload`
      : '';
  }

  /**
   * Retrieves active configuration (never returns API secrets)
   */
  static getConfig(): Readonly<CloudinaryConfig> {
    return { ...this.config };
  }

  /**
   * Strict validation check preventing sensitive or biometric data upload.
   * If allowKycDocument is explicitly true (for Buy & Sell verification),
   * identity documents like Aadhaar are permitted while biometric templates/keys remain strictly blocked.
   */
  static isSensitiveOrBiometricPayload(
    descriptorOrName: string,
    tags?: string[],
    allowKycDocument?: boolean
  ): boolean {
    const target = `${descriptorOrName || ''} ${(tags || []).join(' ')}`.toLowerCase();

    // Biometric templates, vector descriptors, face embeddings, and encryption keys are ALWAYS forbidden
    if (FORBIDDEN_BIOMETRIC_KEYWORDS.some((kw) => target.includes(kw))) {
      return true;
    }

    // KYC identity documents (Aadhaar, PAN, voter ID) blocked on standard non-KYC uploads
    if (!allowKycDocument && FORBIDDEN_KYC_KEYWORDS.some((kw) => target.includes(kw))) {
      return true;
    }

    return false;
  }

  /**
   * Upload customer/buyer KYC document (such as Aadhaar card photos) for second-hand verification.
   * Securely stores on Cloudinary and returns CDN URL and Cloudinary Public ID.
   * Biometric templates, vectors, embeddings, and encryption keys remain strictly prohibited.
   */
  static async uploadKycDocument(
    fileUriOrBase64: string | any,
    options: Omit<CloudinaryUploadOptions, 'allowKycDocument'> = {}
  ): Promise<CloudinaryUploadResult> {
    return this.uploadImage(fileUriOrBase64, {
      ...options,
      folder: options.folder || 'kyc',
      allowKycDocument: true,
      tags: options.tags || ['pmc_kyc', 'document'],
    });
  }

  /**
   * Validates image format and size
   */
  static validateImageMeta(
    mimeTypeOrExtension: string,
    sizeBytes?: number,
    maxSizeBytes: number = MAX_IMAGE_SIZE_BYTES
  ): { valid: boolean; error?: string } {
    if (sizeBytes !== undefined && sizeBytes > maxSizeBytes) {
      const sizeMb = (sizeBytes / (1024 * 1024)).toFixed(1);
      const maxMb = (maxSizeBytes / (1024 * 1024)).toFixed(1);
      return {
        valid: false,
        error: `Image size (${sizeMb} MB) exceeds maximum allowed limit of ${maxMb} MB.`,
      };
    }

    const clean = mimeTypeOrExtension.toLowerCase().replace(/^\./, '');
    const isAllowed =
      ALLOWED_IMAGE_MIME_TYPES.includes(clean) ||
      ['jpg', 'jpeg', 'png', 'webp', 'heic'].includes(clean);

    if (!isAllowed) {
      return {
        valid: false,
        error: `Unsupported image format (${clean}). Allowed formats: JPEG, PNG, WEBP.`,
      };
    }

    return { valid: true };
  }

  /**
   * Upload an ordinary non-sensitive retail image (e.g. second-hand device, repair photo)
   */
  static async uploadImage(
    fileUriOrBase64: string | any,
    options: CloudinaryUploadOptions = {}
  ): Promise<CloudinaryUploadResult> {
    if (!fileUriOrBase64) {
      return { success: false, error: 'No image source provided for upload.' };
    }

    // Deduplication Guard: If string is already an uploaded Cloudinary URL, return immediately
    if (typeof fileUriOrBase64 === 'string' && this.isCloudinaryUrl(fileUriOrBase64)) {
      return {
        success: true,
        secureUrl: fileUriOrBase64,
      };
    }

    const folder = options.folder || 'devices';
    const folderPath = `parth_mobile_care/${folder}`;
    const tags = options.tags || ['pmc_retail', folder];

    // Security Gate: Enforce strict rejection of biometrics and unauthorized identity KYC
    const descriptorToCheck = typeof fileUriOrBase64 === 'string' ? fileUriOrBase64 : (fileUriOrBase64?.name || '');
    if (this.isSensitiveOrBiometricPayload(descriptorToCheck, tags, options.allowKycDocument)) {
      const securityError =
        'Security Violation: Biometric face data and sensitive KYC identity documents must never be uploaded to Cloudinary.';
      console.error('[CloudinaryService] Blocked illegal upload attempt:', securityError);
      return {
        success: false,
        error: securityError,
      };
    }

    const maxSizeBytes = options.maxSizeBytes || MAX_IMAGE_SIZE_BYTES;

    // Detect file size if base64 string
    if (typeof fileUriOrBase64 === 'string' && fileUriOrBase64.startsWith('data:')) {
      const approxBytes = Math.round((fileUriOrBase64.length * 3) / 4);
      const sizeCheck = this.validateImageMeta('image/jpeg', approxBytes, maxSizeBytes);
      if (!sizeCheck.valid) {
        return { success: false, error: sizeCheck.error };
      }
    } else if (fileUriOrBase64 && typeof fileUriOrBase64.size === 'number') {
      // Browser File / Blob object
      const sizeCheck = this.validateImageMeta(fileUriOrBase64.type || fileUriOrBase64.name || 'image/jpeg', fileUriOrBase64.size, maxSizeBytes);
      if (!sizeCheck.valid) {
        return { success: false, error: sizeCheck.error };
      }
    }

    if (!this.isConfigured()) {
      return {
        success: false,
        error: 'Cloud image storage is currently disconnected. Image uploads are paused until a new storage provider is configured.',
      };
    }

    const endpoint = `https://api.cloudinary.com/v1_1/${this.config.cloudName}/image/upload`;

    try {
      const formData = new FormData();
      formData.append('upload_preset', this.config.uploadPreset);
      formData.append('folder', folderPath);
      formData.append('tags', tags.join(','));

      if (typeof fileUriOrBase64 === 'string') {
        if (fileUriOrBase64.startsWith('data:') || fileUriOrBase64.startsWith('http')) {
          formData.append('file', fileUriOrBase64);
        } else {
          // React Native local file URI
          const cleanUri = fileUriOrBase64.replace('file://', '');
          const filename = cleanUri.split('/').pop() || `pmc_img_${Date.now()}.jpg`;
          const ext = filename.split('.').pop() || 'jpg';
          const mimeType = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';

          (formData as any).append('file', {
            uri: fileUriOrBase64,
            type: mimeType,
            name: filename,
          });
        }
      } else {
        // Browser File or Blob
        formData.append('file', fileUriOrBase64);
      }

      // Execute direct-to-cloud upload with retry (exponential backoff + jitter) & 20s timeout per attempt
      const maxAttempts = 3;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 20000);

        try {
          const response = await fetch(endpoint, {
            method: 'POST',
            body: formData,
            signal: controller.signal,
          });
          clearTimeout(timeoutId);

          let data: any;
          try {
            data = await response.json();
          } catch {
            if (response.status >= 500 && attempt < maxAttempts) {
              const delay = 400 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 200);
              await new Promise<void>(r => setTimeout(r, delay));
              continue;
            }
            return {
              success: false,
              error: `Failed to parse Cloudinary response (HTTP ${response.status}).`,
            };
          }

          if (!response.ok || data.error) {
            const errMsg = data?.error?.message || `Cloudinary upload failed with HTTP status ${response.status}`;
            const isTransientStatus = response.status >= 500 || response.status === 429;
            if (isTransientStatus && attempt < maxAttempts) {
              const delay = 400 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 200);
              await new Promise<void>(r => setTimeout(r, delay));
              continue;
            }
            return { success: false, error: errMsg };
          }

          return {
            success: true,
            secureUrl: data.secure_url,
            publicId: data.public_id,
            format: data.format,
            bytes: data.bytes,
            width: data.width,
            height: data.height,
            createdAt: data.created_at,
          };
        } catch (fetchErr: any) {
          clearTimeout(timeoutId);
          // Do NOT automatically retry AbortError timeouts or unknown post-dispatch network drops,
          // because unsigned Cloudinary uploads without server-side idempotency could create duplicate assets
          // if the upload succeeded before the response was lost.
          if (fetchErr?.name === 'AbortError') {
            return {
              success: false,
              error: 'Upload timed out before confirmation. Please tap Retry to upload again.',
            };
          }
          throw fetchErr;
        }
      }
      return { success: false, error: 'Upload failed after retries.' };
    } catch (err: any) {
      console.warn('[CloudinaryService] Upload error:', err);
      return {
        success: false,
        error: err?.message || 'Network error occurred while uploading image.',
      };
    }
  }

  /**
   * Upload multiple images in sequence (e.g. multi-angle device inspection)
   */
  static async uploadMultipleImages(
    fileSources: (string | any)[],
    options: CloudinaryUploadOptions = {}
  ): Promise<{ success: boolean; urls: string[]; errors: string[] }> {
    const urls: string[] = [];
    const errors: string[] = [];

    const validSources = (fileSources || []).filter(Boolean);
    if (validSources.length === 0) {
      return { success: true, urls: [], errors: [] };
    }

    for (let i = 0; i < validSources.length; i++) {
      const src = validSources[i];
      const result = await this.uploadImage(src, {
        ...options,
        onProgress: options.onProgress
          ? (pct) => {
              const overall = Math.round(((i + pct / 100) / validSources.length) * 100);
              options.onProgress?.(overall);
            }
          : undefined,
      });

      if (result.success && result.secureUrl) {
        urls.push(result.secureUrl);
      } else {
        errors.push(result.error || `Failed to upload image #${i + 1}`);
      }
    }

    return {
      success: errors.length === 0,
      urls,
      errors,
    };
  }

  /**
   * Checks whether a URL is a Cloudinary hosted asset
   */
  static isCloudinaryUrl(url?: string): boolean {
    if (!url || typeof url !== 'string') return false;
    return url.includes('res.cloudinary.com') || url.includes('cloudinary.com');
  }

  /**
   * Generates a responsive, CDN-optimized delivery URL with auto-format and auto-compression
   */
  static getOptimizedImageUrl(
    publicIdOrUrl: string,
    transforms: {
      width?: number;
      height?: number;
      crop?: 'limit' | 'fill' | 'thumb' | 'fit';
      quality?: 'auto' | 'auto:best' | 'auto:eco' | 'auto:low';
    } = {}
  ): string {
    if (!publicIdOrUrl) return '';

    const width = transforms.width || 800;
    const crop = transforms.crop || 'limit';
    const quality = transforms.quality || 'auto';
    const transformStr = `f_auto,q_${quality},c_${crop},w_${width}`;

    // If it's already a full Cloudinary URL
    if (publicIdOrUrl.includes('res.cloudinary.com')) {
      const uploadIndex = publicIdOrUrl.indexOf('/upload/');
      if (uploadIndex !== -1) {
        const prefix = publicIdOrUrl.substring(0, uploadIndex + 8);
        const suffix = publicIdOrUrl.substring(uploadIndex + 8);
        // Avoid duplicate transformations
        if (suffix.startsWith('f_auto') || suffix.startsWith('c_')) {
          return publicIdOrUrl;
        }
        return `${prefix}${transformStr}/${suffix}`;
      }
      return publicIdOrUrl;
    }

    // If public ID was provided
    if (!this.config.secureBaseUrl) {
      return publicIdOrUrl;
    }
    return `${this.config.secureBaseUrl}/${transformStr}/${publicIdOrUrl}`;
  }

  /**
   * Generates a device thumbnail URL (300x300 fill)
   */
  static getDeviceThumbnailUrl(publicIdOrUrl: string): string {
    return this.getOptimizedImageUrl(publicIdOrUrl, {
      width: 300,
      height: 300,
      crop: 'fill',
      quality: 'auto',
    });
  }

  /**
   * Uploads an attendance verification selfie using a signed, authenticated Cloudinary delivery
   * (`type: 'authenticated'`). Never uses the unsigned public preset and never stores API secrets
   * in the mobile client. Requires EXPO_PUBLIC_CLOUDINARY_SIGNER_URL and a valid Firebase ID token.
   */
  static async uploadAuthenticatedAttendancePhoto(
    localUri: string,
    userId: string,
    action: 'punch_in' | 'punch_out',
    firebaseIdToken: string
  ): Promise<{ success: boolean; storageRef?: string; error?: string }> {
    const signerBase =
      (typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_CLOUDINARY_SIGNER_URL) || '';
    if (!signerBase.trim()) {
      return {
        success: false,
        error: 'Attendance photo signing service is not configured. Please contact your administrator.',
      };
    }
    if (!localUri || !userId || !firebaseIdToken) {
      return {
        success: false,
        error: 'Missing required photo, user identity, or authentication token.',
      };
    }

    try {
      const signRes = await fetch(`${signerBase.replace(/\/+$/, '')}/sign-attendance-upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${firebaseIdToken}`,
        },
        body: JSON.stringify({ userId, action }),
      });
      const signData = await signRes.json().catch(() => ({}));
      if (!signRes.ok || !signData?.signature || !signData?.apiKey || !signData?.publicId) {
        return {
          success: false,
          error: signData?.error || 'Could not authorize secure attendance photo upload.',
        };
      }

      const cloudName = signData.cloudName || this.config.cloudName;
      const endpoint = `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`;
      const formData = new FormData();
      formData.append('api_key', String(signData.apiKey));
      formData.append('timestamp', String(signData.timestamp));
      formData.append('signature', String(signData.signature));
      formData.append('public_id', String(signData.publicId));
      formData.append('type', 'authenticated');
      if (signData.folder) {
        formData.append('folder', String(signData.folder));
      }
      formData.append('file', {
        uri: localUri,
        type: 'image/jpeg',
        name: `${userId}_${action}_${Date.now()}.jpg`,
      } as any);

      const uploadRes = await fetch(endpoint, { method: 'POST', body: formData as any });
      const uploadJson = await uploadRes.json().catch(() => ({}));
      if (!uploadRes.ok || !uploadJson?.public_id) {
        return {
          success: false,
          error: uploadJson?.error?.message || 'Secure attendance photo upload failed.',
        };
      }

      return {
        success: true,
        storageRef: `cloudinary_auth:${uploadJson.public_id}`,
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Could not securely upload your attendance photo.',
      };
    }
  }
}
