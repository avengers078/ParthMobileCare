import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Smartphone,
  Plus,
  Search,
  Eye,
  ShoppingBag,
  TrendingUp,
  Shield,
  FileText,
  User,
  Calendar,
  DollarSign,
  Download,
  RotateCcw,
  Lock,
  Printer,
  CheckCircle2,
  Camera,
  ExternalLink,
  EyeOff,
  PenLine,
  AlertTriangle,
  ChevronDown,
} from 'lucide-react';
import { ApiService } from '../services/api';
import {
  DateFilterState,
  DEFAULT_DATE_FILTER_STATE,
  formatDateIST,
  getISTDateString,
  matchesDateFilter,
} from '../utils/dateUtils';
import { CloudinaryService } from '../services/cloudinaryService';
import {
  extractDeviceInspectionPhotos,
  extractCustomerPhoto,
  maskAadhaarNumber,
  classifyImageUri,
  maskPhoneNumber,
  maskImeiNumber,
} from '../utils/purchasePhotos';
import {
  enrichPurchasesWithKycAndSales,
  computeSecondHandStats,
  filterEligibleCompletedSales,
  filterEnrichedPurchases,
  linkSaleToPurchase,
  matchesAssigneeFilter,
  resolveTransactionAttribution,
  validateAdminPurchaseInput,
  validateAdminSaleInput,
} from '../utils/secondHandModule';
import { buildSafeSaleInvoiceData } from '../utils/saleInvoice';
import { SaleInvoiceDocument } from '../components/SaleInvoiceDocument';
import { ResilientImage } from '../components/ResilientImage';
import { useToast } from '../context/ToastContext';
import {
  Modal,
  Badge,
  EmptyState,
  Button,
  ActionButton,
  Input,
  Select,
  Card,
  StatCard,
  ExportDropdown,
  TablePagination,
  RefreshButton,
  DateFilterBar,
} from '../components/common';
import { useAuth } from '../context/AuthContext';
import { generateSaleInvoicePdf } from '../utils/exportUtils';
import { SecondHandPurchase, SecondHandSale, ShopConfig, SecondHandKycRecord, SecondHandSaleKycRecord, User as StaffUser } from '../types';
import { NavigationParams } from '../utils/notificationRouter';
import { DEFAULT_PAGE_SIZE, paginateItems } from '../utils/pagination';
import { getFriendlyAdminErrorMessage } from '../utils/errorHandler';

interface SecondHandPageProps {
  initialParams?: NavigationParams | null;
  onClearParams?: () => void;
}

export const SecondHandPage: React.FC<SecondHandPageProps> = ({ initialParams, onClearParams }) => {
  const { currentUser } = useAuth();
  const { showSuccess, showError } = useToast();

  // Synchronously seed from valid in-memory cache so revisiting this tab renders instantly
  const initialCache = useMemo(() => {
    const cachedPurchases = ApiService.getStaleCache<SecondHandPurchase[]>('purchases');
    const cachedSales = ApiService.getStaleCache<SecondHandSale[]>('sales');
    const cachedShopConfig = ApiService.getStaleCache<ShopConfig>('shopConfig');
    const cachedKycMap = cachedPurchases
      ? ApiService.getCachedPurchaseKycMap(cachedPurchases.map((p) => p.id))
      : {};
    const allReady =
      Boolean(cachedPurchases && cachedSales) &&
      (cachedPurchases ?? []).every((p) => p.id in cachedKycMap);
    return { cachedPurchases, cachedSales, cachedShopConfig, cachedKycMap, allReady };
  }, []);

  const [activeTab, setActiveTab] = useState<'purchases' | 'sales'>('purchases');
  const [purchases, setPurchases] = useState<SecondHandPurchase[]>(() => initialCache.cachedPurchases ?? []);
  const [sales, setSales] = useState<SecondHandSale[]>(() => initialCache.cachedSales ?? []);
  const [kycByPurchaseId, setKycByPurchaseId] = useState<Record<string, SecondHandKycRecord | null>>(
    () => initialCache.cachedKycMap
  );
  const [shopConfig, setShopConfig] = useState<ShopConfig | null>(() => initialCache.cachedShopConfig ?? null);
  const [users, setUsers] = useState<StaffUser[]>([]);
  const [loading, setLoading] = useState(() => !initialCache.allReady);
  const [refreshing, setRefreshing] = useState(false);

  // Search, Filters & Pagination
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'in_stock' | 'sold'>('all');
  const [kycFilter, setKycFilter] = useState<'all' | 'complete' | 'incomplete'>('all');
  const [inspectionFilter, setInspectionFilter] = useState<'all' | 'complete' | 'incomplete'>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<DateFilterState>(DEFAULT_DATE_FILTER_STATE);
  const [saleDateFilter, setSaleDateFilter] = useState<DateFilterState>(DEFAULT_DATE_FILTER_STATE);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  // Modals
  const [addPurchaseModal, setAddPurchaseModalOpen] = useState(false);
  const [addSaleModal, setAddSaleModalOpen] = useState(false);
  const [viewPurchase, setViewPurchase] = useState<SecondHandPurchase | null>(null);
  const [viewPurchaseKyc, setViewPurchaseKyc] = useState<SecondHandKycRecord | null>(null);
  const [loadingPurchaseKyc, setLoadingPurchaseKyc] = useState(false);
  const [showRawAadhaar, setShowRawAadhaar] = useState(false);
  const [showRawPurchaseImei, setShowRawPurchaseImei] = useState(false);
  const [viewSale, setViewSale] = useState<SecondHandSale | null>(null);
  const [viewSaleKyc, setViewSaleKyc] = useState<SecondHandSaleKycRecord | null>(null);
  const [viewSaleLinkedPurchase, setViewSaleLinkedPurchase] = useState<SecondHandPurchase | null>(null);
  const [viewSaleSellerKyc, setViewSaleSellerKyc] = useState<SecondHandKycRecord | null>(null);
  const [loadingSaleSellerKyc, setLoadingSaleSellerKyc] = useState(false);
  const [showRawSaleAadhaar, setShowRawSaleAadhaar] = useState(false);
  const [showRawSellerAadhaarInSale, setShowRawSellerAadhaarInSale] = useState(false);
  const [printSale, setPrintSale] = useState<{
    sale: SecondHandSale;
    buyerKyc: SecondHandSaleKycRecord | null;
  } | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<{ url: string; title: string; publicId?: string } | null>(null);

  const getSignatureSvgViewBox = (pathData: string): string => {
    const nums = pathData.match(/-?\d+(?:\.\d+)?/g)?.map(Number).filter((n) => !Number.isNaN(n)) || [];
    if (nums.length < 4) return '0 0 360 160';
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i + 1 < nums.length; i += 2) {
      const x = nums[i];
      const y = nums[i + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const pad = 12;
    const width = Math.max(80, maxX - minX + pad * 2);
    const height = Math.max(60, maxY - minY + pad * 2);
    return `${Math.max(0, minX - pad)} ${Math.max(0, minY - pad)} ${width} ${height}`;
  };

  const handleOpenPurchaseDetails = async (p: SecondHandPurchase) => {
    setViewPurchase(p);
    const cachedKyc = kycByPurchaseId[p.id] ?? null;
    setViewPurchaseKyc(cachedKyc);
    setShowRawAadhaar(false);
    setShowRawPurchaseImei(false);
    setLoadingPurchaseKyc(true);
    try {
      const kyc = await ApiService.getSecondHandPurchaseKyc(p.id);
      setViewPurchaseKyc(kyc);
      setKycByPurchaseId((prev) => ({ ...prev, [p.id]: kyc }));
    } catch (e) {
      console.warn('Could not load KYC for purchase:', e);
    } finally {
      setLoadingPurchaseKyc(false);
    }
  };

  const handleOpenSaleDetails = async (s: SecondHandSale) => {
    setViewSale(s);
    setViewSaleKyc(null);
    setViewSaleLinkedPurchase(null);
    setViewSaleSellerKyc(null);
    setShowRawSaleAadhaar(false);
    setShowRawSellerAadhaarInSale(false);

    // Deterministic source purchase resolution:
    // 1) Exact purchaseRecordId reference
    // 2) Only if purchaseRecordId is missing, unique IMEI match (never guess by name/phone)
    let linkedPurchase: SecondHandPurchase | null = null;
    if (s.purchaseRecordId) {
      linkedPurchase = purchases.find((p) => p.id === s.purchaseRecordId) || null;
    } else if (s.imei) {
      const imeiMatches = purchases.filter((p) => p.imei === s.imei);
      if (imeiMatches.length === 1) {
        linkedPurchase = imeiMatches[0];
      }
    }
    setViewSaleLinkedPurchase(linkedPurchase);
    if (linkedPurchase) {
      const cachedSellerKyc = kycByPurchaseId[linkedPurchase.id] ?? null;
      setViewSaleSellerKyc(cachedSellerKyc);
      setLoadingSaleSellerKyc(true);
    } else {
      setLoadingSaleSellerKyc(false);
    }

    try {
      const [saleKyc, sellerKyc] = await Promise.all([
        ApiService.getSecondHandSaleKyc(s.id),
        linkedPurchase
          ? ApiService.getSecondHandPurchaseKyc(linkedPurchase.id)
          : Promise.resolve(null),
      ]);
      setViewSaleKyc(saleKyc);
      if (linkedPurchase) {
        setViewSaleSellerKyc(sellerKyc);
        setKycByPurchaseId((prev) => ({ ...prev, [linkedPurchase!.id]: sellerKyc }));
      }
    } catch (e) {
      console.warn('Could not load KYC for sale:', e);
    } finally {
      setLoadingSaleSellerKyc(false);
    }
  };

  // Form states - Purchase
  const [purchaseForm, setPurchaseForm] = useState({
    customerName: '',
    phone: '',
    address: '',
    aadhaarNumber: '',
    brand: 'Apple',
    model: 'iPhone 13',
    ram: '4GB',
    storage: '128GB',
    imei: '',
    condition: 'Good',
    purchaseAmount: 28000,
  });

  // Form states - Sale
  const [saleForm, setSaleForm] = useState({
    purchaseRecordId: '',
    buyerName: '',
    phone: '',
    address: '',
    aadhaarNumber: '',
    brand: 'Apple',
    model: 'iPhone 13',
    imei: '',
    purchaseAmount: 28000,
    sellingAmount: 32999,
    paymentMethod: 'UPI' as const,
    warrantyMonths: 3,
  });

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [purchaseFrontFile, setPurchaseFrontFile] = useState<File | null>(null);
  const [purchaseBackFile, setPurchaseBackFile] = useState<File | null>(null);
  const [saleAadhaarFile, setSaleAadhaarFile] = useState<File | null>(null);

  // Track whether initial real-time data has been received
  const purchasesReceivedRef = useRef(false);
  const salesReceivedRef = useRef(false);
  const kycByPurchaseIdRef = useRef<Record<string, SecondHandKycRecord | null>>(kycByPurchaseId);
  kycByPurchaseIdRef.current = kycByPurchaseId;

  const hydrateMissingPurchaseKyc = useCallback(async (purchaseList: SecondHandPurchase[]) => {
    const missingIds = purchaseList
      .map((p) => p.id)
      .filter((id) => !(id in kycByPurchaseIdRef.current));
    if (missingIds.length === 0) return {};

    const results = await Promise.allSettled(
      missingIds.map(async (id) => ({
        id,
        kyc: await ApiService.getSecondHandPurchaseKyc(id),
      }))
    );
    const resolved: Record<string, SecondHandKycRecord | null> = {};
    for (const res of results) {
      if (res.status === 'fulfilled') {
        resolved[res.value.id] = res.value.kyc;
      }
    }
    return resolved;
  }, []);

  const loadData = useCallback(async (isManual = false) => {
    if (isManual && refreshing) return;
    if (isManual) {
      setRefreshing(true);
    } else if (!initialCache.allReady) {
      setLoading(true);
    }
    try {
      const [p, s, cfg, u] = await Promise.all([
        ApiService.getSecondHandPurchases(true),
        ApiService.getSecondHandSales(true),
        ApiService.getShopConfig(),
        ApiService.getUsers(isManual),
      ]);
      const resolvedKyc = await hydrateMissingPurchaseKyc(p);
      if (Object.keys(resolvedKyc).length > 0) {
        setKycByPurchaseId((prev) => ({ ...prev, ...resolvedKyc }));
      }
      setPurchases(p);
      setSales(s);
      setShopConfig(cfg);
      setUsers(u);
      if (isManual) {
        showSuccess('Second-hand inventory and sales refreshed successfully.');
      }
    } catch (err) {
      console.warn('Second hand load error:', err);
      showError(err, "We couldn't refresh the second-hand records. Please try again.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [hydrateMissingPurchaseKyc, initialCache.allReady, refreshing, showError, showSuccess]);

  // Initial data load + real-time Firestore listeners for live sync
  useEffect(() => {
    let isMounted = true;

    // Load shop config and users (not real-time, rarely changes)
    ApiService.getShopConfig().then(cfg => {
      if (isMounted) setShopConfig(cfg);
    }).catch(() => {});
    ApiService.getUsers().then(u => {
      if (isMounted) setUsers(u);
    }).catch(() => {});

    // Subscribe to real-time purchase updates from Firestore and atomically hydrate missing KYC before revealing rows
    const unsubPurchases = ApiService.subscribeToSecondHandPurchases(
      async (livePurchases) => {
        const resolvedKyc = await hydrateMissingPurchaseKyc(livePurchases);
        if (!isMounted) return;
        if (Object.keys(resolvedKyc).length > 0) {
          setKycByPurchaseId((prev) => ({ ...prev, ...resolvedKyc }));
        }
        setPurchases(livePurchases);
        purchasesReceivedRef.current = true;
        if (salesReceivedRef.current) setLoading(false);
      },
      (err) => {
        console.warn('[SecondHandPage] Purchase listener error, falling back to fetch:', err);
        ApiService.getSecondHandPurchases(true).then(async p => {
          const resolvedKyc = await hydrateMissingPurchaseKyc(p);
          if (!isMounted) return;
          if (Object.keys(resolvedKyc).length > 0) {
            setKycByPurchaseId((prev) => ({ ...prev, ...resolvedKyc }));
          }
          setPurchases(p);
          purchasesReceivedRef.current = true;
          if (salesReceivedRef.current) setLoading(false);
        }).catch(() => {
          if (isMounted) setLoading(false);
        });
      }
    );

    // Subscribe to real-time sale updates from Firestore
    const unsubSales = ApiService.subscribeToSecondHandSales(
      (liveSales) => {
        if (!isMounted) return;
        setSales(liveSales);
        salesReceivedRef.current = true;
        if (purchasesReceivedRef.current) setLoading(false);
      },
      (err) => {
        console.warn('[SecondHandPage] Sale listener error, falling back to fetch:', err);
        ApiService.getSecondHandSales(true).then(s => {
          if (!isMounted) return;
          setSales(s);
          salesReceivedRef.current = true;
          if (purchasesReceivedRef.current) setLoading(false);
        }).catch(() => {
          if (isMounted) setLoading(false);
        });
      }
    );

    // Safety timeout: if real-time data hasn't arrived in 8 seconds, fall back
    const safetyTimeout = setTimeout(() => {
      if (!purchasesReceivedRef.current || !salesReceivedRef.current) {
        loadData();
      }
    }, 8000);

    return () => {
      isMounted = false;
      unsubPurchases();
      unsubSales();
      clearTimeout(safetyTimeout);
    };
  }, [hydrateMissingPurchaseKyc, loadData]);

  // Hydrate Admin-only KYC metadata for purchase rows so customer names, masked phones,
  // and document completion statuses are visible directly in the Buy & Sell listing.
  useEffect(() => {
    const missingIds = purchases
      .map((p) => p.id)
      .filter((id) => !(id in kycByPurchaseId));
    if (missingIds.length === 0) return;

    let cancelled = false;
    Promise.allSettled(
      missingIds.map(async (id) => ({
        id,
        kyc: await ApiService.getSecondHandPurchaseKyc(id),
      }))
    ).then((results) => {
      if (cancelled) return;
      setKycByPurchaseId((prev) => {
        const next = { ...prev };
        for (const res of results) {
          if (res.status === 'fulfilled') {
            next[res.value.id] = res.value.kyc;
          }
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [purchases, kycByPurchaseId]);

  useEffect(() => {
    if (!initialParams || loading) return;

    const targetId = initialParams.recordId;
    const subTab = initialParams.subTab || initialParams.type;

    if (subTab === 'sales' || initialParams.type === 'sale') {
      setActiveTab('sales');
      if (targetId) {
        const target = sales.find(s => s.id === targetId || s.invoiceNumber === targetId);
        if (target) {
          handleOpenSaleDetails(target);
          onClearParams?.();
        } else if (sales.length > 0) {
          showError(new Error('Record unavailable'), 'This record is no longer available.');
          onClearParams?.();
        }
      } else {
        onClearParams?.();
      }
    } else if (subTab === 'purchases' || initialParams.type === 'purchase') {
      setActiveTab('purchases');
      if (targetId) {
        const target = purchases.find(p => p.id === targetId || p.imei === targetId);
        if (target) {
          handleOpenPurchaseDetails(target);
          onClearParams?.();
        } else if (purchases.length > 0) {
          showError(new Error('Record unavailable'), 'This record is no longer available.');
          onClearParams?.();
        }
      } else {
        onClearParams?.();
      }
    }
  }, [initialParams, sales, purchases, loading]);

  const handleCreatePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (currentUser?.role !== 'admin') {
      setErrorMsg('Only an authenticated Admin can record purchases from the Admin Dashboard.');
      return;
    }

    const validationError = validateAdminPurchaseInput(
      {
        customerName: purchaseForm.customerName,
        model: purchaseForm.model,
        imei: purchaseForm.imei,
        purchaseAmount: Number(purchaseForm.purchaseAmount),
      },
      purchases
    );
    if (validationError) {
      setErrorMsg(validationError);
      return;
    }

    setSubmitting(true);
    try {
      const now = new Date();
      const id = `purchase_${Date.now()}`;

      let aadhaarFrontUri: string | undefined = undefined;
      let aadhaarBackUri: string | undefined = undefined;
      let aadhaarFrontPublicId: string | undefined = undefined;
      let aadhaarBackPublicId: string | undefined = undefined;

      if (purchaseFrontFile) {
        try {
          const res = await CloudinaryService.uploadKycDocument(purchaseFrontFile, {
            folder: 'kyc',
            tags: ['pmc_kyc', 'aadhaar_front', purchaseForm.brand],
          });
          if (res.success && res.secureUrl) {
            aadhaarFrontUri = res.secureUrl;
            aadhaarFrontPublicId = res.publicId;
          }
        } catch (err) {
          console.warn('[Admin] Front Aadhaar upload error:', err);
        }
      }

      if (purchaseBackFile) {
        try {
          const res = await CloudinaryService.uploadKycDocument(purchaseBackFile, {
            folder: 'kyc',
            tags: ['pmc_kyc', 'aadhaar_back', purchaseForm.brand],
          });
          if (res.success && res.secureUrl) {
            aadhaarBackUri = res.secureUrl;
            aadhaarBackPublicId = res.publicId;
          }
        } catch (err) {
          console.warn('[Admin] Back Aadhaar upload error:', err);
        }
      }

      const payload: SecondHandPurchase = {
        id,
        customerName: purchaseForm.customerName.trim(),
        phone: purchaseForm.phone.trim(),
        address: purchaseForm.address.trim(),
        aadhaarNumber: purchaseForm.aadhaarNumber.trim(),
        rawAadhaarNumber: purchaseForm.aadhaarNumber.trim(),
        aadhaarFrontUri,
        aadhaarBackUri,
        aadhaarFrontPublicId,
        aadhaarBackPublicId,
        brand: purchaseForm.brand,
        model: purchaseForm.model.trim(),
        ram: purchaseForm.ram,
        storage: purchaseForm.storage,
        imei: purchaseForm.imei.trim(),
        condition: purchaseForm.condition,
        purchaseAmount: Number(purchaseForm.purchaseAmount),
        digitalSignatureUri: 'signature_stored_securely',
        purchaseDate: getISTDateString(now),
        purchaseTime: now.toTimeString().slice(0, 8),
        purchasedByStaffId: currentUser?.id || 'admin',
        purchasedByStaffName: currentUser?.name || 'Administrator',
        status: 'in_stock',
      };

      await ApiService.saveSecondHandPurchase(payload, {
        id: currentUser.id,
        name: currentUser.name,
      });
      showSuccess(`Recorded purchase of ${purchaseForm.brand} ${purchaseForm.model} into inventory.`);
      setPurchaseFrontFile(null);
      setPurchaseBackFile(null);
      setAddPurchaseModalOpen(false);
      await loadData();
    } catch (err: any) {
      const friendly = getFriendlyAdminErrorMessage(err, 'We could not record this purchase. Please try again.', {
        module: 'SecondHandPage',
        action: 'recordPurchase',
      });
      setErrorMsg(friendly);
      showError(err, friendly);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (currentUser?.role !== 'admin') {
      setErrorMsg('Only an authenticated Admin can record sales from the Admin Dashboard.');
      return;
    }

    // Identify linked purchase record
    const inStockMatch = purchases.find(
      p => p.imei.trim().toLowerCase() === saleForm.imei.trim().toLowerCase() && p.status === 'in_stock'
    );
    const purchaseRecordId = saleForm.purchaseRecordId || inStockMatch?.id;

    const saleValidationError = validateAdminSaleInput(
      {
        purchaseRecordId,
        buyerName: saleForm.buyerName,
        model: saleForm.model,
        imei: saleForm.imei,
        purchaseAmount: Number(saleForm.purchaseAmount),
        sellingAmount: Number(saleForm.sellingAmount),
      },
      purchases,
      sales
    );
    if (saleValidationError) {
      setErrorMsg(saleValidationError);
      return;
    }

    setSubmitting(true);
    try {
      const now = new Date();
      const id = `sale_${Date.now()}`;
      const profit = Number(saleForm.sellingAmount) - Number(saleForm.purchaseAmount);
      const margin =
        Number(saleForm.purchaseAmount) > 0
          ? Math.round((profit / Number(saleForm.purchaseAmount)) * 100)
          : 0;

      let aadhaarPhotoUri: string | undefined = undefined;
      let aadhaarPhotoPublicId: string | undefined = undefined;

      if (saleAadhaarFile) {
        try {
          const res = await CloudinaryService.uploadKycDocument(saleAadhaarFile, {
            folder: 'kyc',
            tags: ['pmc_kyc', 'buyer_aadhaar', saleForm.brand],
          });
          if (res.success && res.secureUrl) {
            aadhaarPhotoUri = res.secureUrl;
            aadhaarPhotoPublicId = res.publicId;
          }
        } catch (err) {
          console.warn('[Admin] Buyer Aadhaar upload error:', err);
        }
      }

      const payload: SecondHandSale = {
        id,
        purchaseRecordId,
        buyerName: saleForm.buyerName.trim(),
        phone: saleForm.phone.trim(),
        address: saleForm.address.trim(),
        aadhaarNumber: saleForm.aadhaarNumber.trim(),
        rawAadhaarNumber: saleForm.aadhaarNumber.trim(),
        aadhaarPhotoUri,
        aadhaarPhotoPublicId,
        brand: saleForm.brand,
        model: saleForm.model.trim(),
        imei: saleForm.imei.trim(),
        purchaseAmount: Number(saleForm.purchaseAmount),
        sellingAmount: Number(saleForm.sellingAmount),
        profitAmount: profit,
        marginPercent: margin,
        invoiceNumber: `INV-${Date.now().toString().slice(-6)}`,
        digitalSignatureUri: 'signature_stored_securely',
        saleDate: getISTDateString(now),
        saleTime: now.toTimeString().slice(0, 8),
        soldByStaffId: currentUser?.id || 'admin',
        soldByStaffName: currentUser?.name || 'Administrator',
        paymentMethod: saleForm.paymentMethod,
        warrantyMonths: Number(saleForm.warrantyMonths),
      };

      await ApiService.saveSecondHandSale(payload, {
        id: currentUser.id,
        name: currentUser.name,
      });
      setSaleAadhaarFile(null);

      showSuccess(`Recorded sale for ${saleForm.brand} ${saleForm.model}. Tax invoice created.`);
      setAddSaleModalOpen(false);
      await loadData();
    } catch (err: any) {
      const friendly = getFriendlyAdminErrorMessage(err, 'We could not record this sale. Please try again.', {
        module: 'SecondHandPage',
        action: 'recordSale',
      });
      setErrorMsg(friendly);
      showError(err, friendly);
    } finally {
      setSubmitting(false);
    }
  };

  const maskAadhaar = (num?: string) => {
    if (!num) return '—';
    const clean = num.replace(/\D/g, '');
    if (clean.length < 4) return '••••';
    return `•••• •••• ${clean.slice(-4)}`;
  };

  const enrichedPurchases = useMemo(
    () => enrichPurchasesWithKycAndSales(purchases, sales, kycByPurchaseId),
    [purchases, sales, kycByPurchaseId]
  );

  const moduleStats = useMemo(
    () => computeSecondHandStats(enrichedPurchases, sales),
    [enrichedPurchases, sales]
  );

  const adminUserIds = useMemo(
    () => new Set(users.filter((u) => u.role === 'admin').map((u) => u.id)),
    [users]
  );

  const eligibleStaffUsers = useMemo(
    () => users.filter((u) => u.isActive !== false && u.role === 'staff'),
    [users]
  );

  const filteredPurchases = useMemo(
    () =>
      filterEnrichedPurchases(enrichedPurchases, {
        search,
        status: statusFilter,
        kycStatus: kycFilter,
        inspectionStatus: inspectionFilter,
        dateFilter,
        todayIso: getISTDateString(),
        assigneeFilter,
        adminUserIds,
      }),
    [enrichedPurchases, search, statusFilter, kycFilter, inspectionFilter, dateFilter, assigneeFilter, adminUserIds]
  );

  const filteredSales = useMemo(() => {
    const q = search.toLowerCase().trim();
    return filterEligibleCompletedSales(sales)
      .filter((s) => {
        if (!matchesDateFilter(s.saleDate, saleDateFilter)) return false;
        if (!matchesAssigneeFilter(s.soldByStaffId, s.soldByStaffName, assigneeFilter, adminUserIds)) {
          return false;
        }
        if (!q) return true;
        const linked = linkSaleToPurchase(s, enrichedPurchases);
        return (
          s.buyerName?.toLowerCase().includes(q) ||
          s.phone?.toLowerCase().includes(q) ||
          s.brand?.toLowerCase().includes(q) ||
          s.model?.toLowerCase().includes(q) ||
          s.imei?.toLowerCase().includes(q) ||
          s.invoiceNumber?.toLowerCase().includes(q) ||
          (linked?.customerName || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => String(b.saleDate || b.id || '').localeCompare(String(a.saleDate || a.id || '')));
  }, [sales, search, enrichedPurchases, saleDateFilter, assigneeFilter, adminUserIds]);

  const paginatedPurchases = useMemo(
    () => paginateItems(filteredPurchases, currentPage, pageSize),
    [filteredPurchases, currentPage, pageSize]
  );

  const paginatedSales = useMemo(
    () => paginateItems(filteredSales, currentPage, pageSize),
    [filteredSales, currentPage, pageSize]
  );

  // Prepared Export Data
  const purchaseExportData = useMemo(() => {
    return filteredPurchases.map(item => {
      const p = item.purchase;
      return {
        Purchase_ID: p.id,
        Customer_Name: item.customerName,
        Phone_Masked: item.maskedPhone,
        Brand: p.brand,
        Model: p.model,
        Variant: `${p.ram || ''}/${p.storage || ''}`,
        IMEI_Masked: item.maskedImei,
        Condition: p.condition || 'Good',
        Purchase_Amount: p.purchaseAmount,
        Purchase_Date: formatDateIST(p.purchaseDate),
        Purchased_By: resolveTransactionAttribution(p.purchasedByStaffId, p.purchasedByStaffName, adminUserIds).label,
        Inspection_Photos: `${item.inspectionPhotoCount}/4`,
        KYC_Status: item.kycStatusLabel,
        Masked_Aadhaar: maskAadhaar(item.kyc?.rawAadhaarNumber || item.kyc?.aadhaarNumber || p.aadhaarNumber),
        Status: p.status === 'in_stock' ? 'IN_STOCK' : 'SOLD',
      };
    });
  }, [filteredPurchases]);

  const saleExportData = useMemo(() => {
    return filteredSales.map(s => {
      const linked = linkSaleToPurchase(s, enrichedPurchases);
      return {
        Invoice_Number: s.invoiceNumber,
        Buyer_Name: s.buyerName,
        Phone_Masked: maskPhoneNumber(s.phone),
        Purchased_From_Seller: linked?.customerName || 'Not linked',
        Brand: s.brand,
        Model: s.model,
        IMEI_Masked: maskImeiNumber(s.imei),
        Cost_Price: s.purchaseAmount,
        Selling_Price: s.sellingAmount,
        Profit_Amount: s.profitAmount,
        Margin_Percent: `${s.marginPercent}%`,
        Payment_Method: s.paymentMethod,
        Warranty_Months: s.warrantyMonths,
        Sale_Date: formatDateIST(s.saleDate),
        Staff_Name: resolveTransactionAttribution(s.soldByStaffId, s.soldByStaffName, adminUserIds).label,
      };
    });
  }, [filteredSales, enrichedPurchases, adminUserIds]);

  const resolveBuyerKycForInvoice = async (
    sale: SecondHandSale
  ): Promise<SecondHandSaleKycRecord | null> => {
    if (viewSale?.id === sale.id && viewSaleKyc) return viewSaleKyc;
    try {
      return await ApiService.getSecondHandSaleKyc(sale.id);
    } catch {
      return null;
    }
  };

  const handleDownloadInvoice = async (sale: SecondHandSale) => {
    const buyerKyc = await resolveBuyerKycForInvoice(sale);
    await generateSaleInvoicePdf(sale, shopConfig, buyerKyc);
  };

  const handlePrintInvoice = async (sale: SecondHandSale) => {
    const buyerKyc = await resolveBuyerKycForInvoice(sale);
    setPrintSale({ sale, buyerKyc });
    const previousTitle = typeof document !== 'undefined' ? document.title : '';
    const invoiceTitle = `Invoice_${sale.invoiceNumber || sale.id.slice(-8)}`;
    if (typeof document !== 'undefined') {
      document.title = invoiceTitle;
    }
    const restoreTitle = () => {
      if (typeof document !== 'undefined' && previousTitle) {
        document.title = previousTitle;
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('afterprint', restoreTitle);
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('afterprint', restoreTitle);
    }
    setTimeout(() => {
      window.print();
      setTimeout(restoreTitle, 1000);
    }, 50);
  };

  return (
    <div className="space-y-6">
      {/* Module Summary Counts */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Device Purchase Records"
          value={moduleStats.totalDeviceEntries}
          subtitle={`${moduleStats.inStockCount} in stock • ${moduleStats.soldCount} sold`}
          icon={Smartphone}
          color="blue"
        />
        <StatCard
          title="Unique Seller Customers"
          value={moduleStats.uniqueSellerCustomers}
          subtitle="Distinct sellers from linked KYC"
          icon={User}
          color="purple"
        />
        <StatCard
          title="Sale Invoices (Buyers)"
          value={moduleStats.totalSalesCount}
          subtitle={`${moduleStats.uniqueBuyerCustomers} unique buyers`}
          icon={ShoppingBag}
          color="green"
        />
        <StatCard
          title="Incomplete KYC / Photos"
          value={moduleStats.incompleteRecordsCount}
          subtitle="Missing Aadhaar or <4 device photos"
          icon={AlertTriangle}
          color={moduleStats.incompleteRecordsCount > 0 ? 'amber' : 'green'}
        />
      </div>

      {/* Top Header & Actions Card */}
      <Card noPadding>
        {/* Navigation Tabs */}
        <div className="px-5 pt-4 pb-2 border-b border-slate-100 dark:border-slate-800 flex items-center space-x-2 overflow-x-auto">
          <button
            onClick={() => {
              setActiveTab('purchases');
              setCurrentPage(1);
            }}
            className={`flex items-center space-x-2 px-3.5 py-2 text-xs font-semibold rounded-xl whitespace-nowrap transition-all ${
              activeTab === 'purchases'
                ? 'bg-brand-500 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <span>Purchase Records &amp; Second-Hand Inventory</span>
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                activeTab === 'purchases'
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
              }`}
            >
              {purchases.length}
            </span>
          </button>

          <button
            onClick={() => {
              setActiveTab('sales');
              setCurrentPage(1);
            }}
            className={`flex items-center space-x-2 px-3.5 py-2 text-xs font-semibold rounded-xl whitespace-nowrap transition-all ${
              activeTab === 'sales'
                ? 'bg-brand-500 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <span>Sales History &amp; Sale Invoices</span>
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                activeTab === 'sales'
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
              }`}
            >
              {sales.length}
            </span>
          </button>
        </div>

        {/* Filter & Action Row */}
        <div className="p-4 sm:p-5 space-y-3 border-b border-slate-100 dark:border-slate-800/60">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="w-full sm:w-96">
              <Input
                placeholder="Search customer, mobile, brand, model, IMEI, or ID..."
                icon={Search}
                value={search}
                onChange={e => {
                  setSearch(e.target.value);
                  setCurrentPage(1);
                }}
                onClear={() => setSearch('')}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <ExportDropdown
                data={activeTab === 'purchases' ? purchaseExportData : saleExportData}
                filename={activeTab === 'purchases' ? 'SecondHand_Purchases' : 'SecondHand_Sales'}
                sheetName={activeTab === 'purchases' ? 'Purchases' : 'Sales'}
                disabled={
                  (activeTab === 'purchases' ? filteredPurchases.length : filteredSales.length) === 0
                }
              />

              {activeTab === 'purchases' ? (
                <Button
                  variant="primary"
                  size="sm"
                  icon={Plus}
                  onClick={() => {
                    setErrorMsg('');
                    setAddPurchaseModalOpen(true);
                  }}
                >
                  Buy Device
                </Button>
              ) : (
                <Button
                  variant="success"
                  size="sm"
                  icon={Plus}
                  onClick={() => {
                    setErrorMsg('');
                    setAddSaleModalOpen(true);
                  }}
                >
                  Sell Device
                </Button>
              )}

              <RefreshButton
                refreshing={refreshing}
                onRefresh={() => loadData(true)}
                title="Refresh Data"
              />
            </div>
          </div>

          {activeTab === 'purchases' && (
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative inline-flex items-center">
                <select
                  aria-label="Filter by inventory status"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value as any);
                    setCurrentPage(1);
                  }}
                  className="appearance-none pl-3 pr-8 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-[#194D9C] cursor-pointer"
                >
                  <option value="all">All Inventory</option>
                  <option value="in_stock">Second-Hand Inventory (In Stock)</option>
                  <option value="sold">Sold</option>
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
              </div>

              <div className="relative inline-flex items-center">
                <select
                  aria-label="Filter by KYC status"
                  value={kycFilter}
                  onChange={(e) => {
                    setKycFilter(e.target.value as any);
                    setCurrentPage(1);
                  }}
                  className="appearance-none pl-3 pr-8 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-[#194D9C] cursor-pointer"
                >
                  <option value="all">All KYC States</option>
                  <option value="complete">KYC Complete</option>
                  <option value="incomplete">KYC Incomplete</option>
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
              </div>

              <div className="relative inline-flex items-center">
                <select
                  aria-label="Filter by inspection photos"
                  value={inspectionFilter}
                  onChange={(e) => {
                    setInspectionFilter(e.target.value as any);
                    setCurrentPage(1);
                  }}
                  className="appearance-none pl-3 pr-8 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-[#194D9C] cursor-pointer"
                >
                  <option value="all">All Inspection Photos</option>
                  <option value="complete">4/4 Photos or Exception</option>
                  <option value="incomplete">Missing Inspection Photos</option>
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
              </div>

              <div className="relative inline-flex items-center">
                <select
                  aria-label="Filter by assignee"
                  value={assigneeFilter}
                  onChange={(e) => {
                    setAssigneeFilter(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="appearance-none pl-3 pr-8 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-[#194D9C] cursor-pointer"
                >
                  <option value="all">All Assignees</option>
                  <option value="admin">Admin</option>
                  {eligibleStaffUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
              </div>

              {(statusFilter !== 'all' || kycFilter !== 'all' || inspectionFilter !== 'all' || assigneeFilter !== 'all' || dateFilter.mode !== 'all' || search) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setStatusFilter('all');
                    setKycFilter('all');
                    setInspectionFilter('all');
                    setAssigneeFilter('all');
                    setDateFilter(DEFAULT_DATE_FILTER_STATE);
                    setCurrentPage(1);
                  }}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-brand-600 dark:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Clear filters
                </button>
              )}

              <div className="w-full pt-2 border-t border-slate-100 dark:border-slate-800">
                <DateFilterBar
                  label="Purchase Date"
                  value={dateFilter}
                  onChange={(next) => {
                    setDateFilter(next);
                    setCurrentPage(1);
                  }}
                  presets={['all', 'today', 'yesterday', 'week', 'month', 'last_7_days', 'last_30_days']}
                  allowSingleDay
                  allowCustomRange
                  showReset
                  compact
                  allDatesHint="All purchase dates (IST)"
                />
              </div>
            </div>
          )}

          {activeTab === 'sales' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative inline-flex items-center">
                  <select
                    aria-label="Filter sales by assignee"
                    value={assigneeFilter}
                    onChange={(e) => {
                      setAssigneeFilter(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="appearance-none pl-3 pr-8 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-[#194D9C] cursor-pointer"
                  >
                    <option value="all">All Assignees</option>
                    <option value="admin">Admin</option>
                    {eligibleStaffUsers.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                </div>

                {(assigneeFilter !== 'all' || saleDateFilter.mode !== 'all' || search) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setAssigneeFilter('all');
                      setSaleDateFilter(DEFAULT_DATE_FILTER_STATE);
                      setCurrentPage(1);
                    }}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-brand-600 dark:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Clear filters
                  </button>
                )}
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <DateFilterBar
                  label="Sale Date"
                  value={saleDateFilter}
                  onChange={(next) => {
                    setSaleDateFilter(next);
                    setCurrentPage(1);
                  }}
                  presets={['all', 'today', 'yesterday', 'week', 'month']}
                  allowCustomRange
                  showReset
                  compact
                  allDatesHint="All sale dates (IST)"
                />
              </div>
            </div>
          )}
        </div>

        {/* Data Table */}
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-400">Loading second-hand records...</div>
        ) : activeTab === 'purchases' ? (
          filteredPurchases.length === 0 ? (
            <div className="p-8">
              <EmptyState
                title="No Purchase Records Found"
                description="No pre-owned phone purchases match the current filters."
                icon={Smartphone}
                actionText="Record First Purchase"
                onAction={() => setAddPurchaseModalOpen(true)}
              />
            </div>
          ) : (
            <div className="overflow-x-auto min-w-0">
              <table className="w-full text-left text-xs min-w-[960px]">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider text-[10px] border-b border-slate-100 dark:border-slate-800 select-none">
                  <tr>
                    <th className="py-3 px-4 w-12">#</th>
                    <th className="py-3 px-4">Customer & Ref</th>
                    <th className="py-3 px-4">Device & IMEI</th>
                    <th className="py-3 px-4">Purchase Cost</th>
                    <th className="py-3 px-4">Purchase Date</th>
                    <th className="py-3 px-4">Photos & KYC</th>
                    <th className="py-3 px-4">Inventory Status</th>
                    <th className="py-3 px-4 text-right sticky right-0 bg-slate-50 dark:bg-slate-800/95 z-10 shadow-[-6px_0_10px_-4px_rgba(0,0,0,0.08)]">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {paginatedPurchases.map((item, idx) => {
                    const p = item.purchase;
                    const serialNo = (currentPage - 1) * pageSize + idx + 1;
                    return (
                    <tr
                      key={p.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3.5 px-4 font-mono font-bold text-slate-400 dark:text-slate-500">
                        {serialNo}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className={`font-bold leading-tight block ${item.hasCustomerInfo ? 'text-slate-900 dark:text-white' : 'text-amber-600 dark:text-amber-400'}`}>
                          {item.customerName}
                        </span>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5 font-mono">
                          {item.maskedPhone} • Ref: {p.id.slice(-8)}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="font-semibold text-slate-800 dark:text-slate-200 block">
                          {p.brand} {p.model}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 block mt-0.5">
                          IMEI: {item.maskedImei}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-extrabold text-slate-900 dark:text-white">
                        {typeof p.purchaseAmount === 'number' && Number.isFinite(p.purchaseAmount)
                          ? `₹${p.purchaseAmount.toLocaleString('en-IN')}`
                          : '—'}
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300">
                        <span className="block">{formatDateIST(p.purchaseDate)}</span>
                        <span className="text-[10px] text-slate-400 block mt-0.5">
                          By: {resolveTransactionAttribution(p.purchasedByStaffId, p.purchasedByStaffName, adminUserIds).label}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-col gap-1 items-start">
                          <Badge
                            variant={item.hasKycComplete ? 'success' : 'warning'}
                            size="xs"
                          >
                            {item.kycStatusLabel}
                          </Badge>
                          <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                            {item.inspectionPhotoCount}/4 Inspection Photos
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-col gap-1 items-start">
                          <Badge
                            variant={p.status === 'in_stock' ? 'primary' : 'neutral'}
                            size="xs"
                            dot
                          >
                            {p.status === 'in_stock' ? 'In Stock' : 'Sold'}
                          </Badge>
                          {item.linkedSale && (
                            <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                              Inv: {item.linkedSale.invoiceNumber || item.linkedSale.id.slice(-8)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap sticky right-0 bg-white dark:bg-[#0F192C] z-10 shadow-[-6px_0_10px_-4px_rgba(0,0,0,0.08)]">
                        <div className="inline-flex items-center justify-end">
                          <ActionButton
                            icon={Eye}
                            label="View Device & KYC Details"
                            onClick={() => handleOpenPurchaseDetails(p)}
                            variant="ghost"
                          />
                        </div>
                      </td>
                    </tr>
                  );})}
                </tbody>
              </table>
            </div>
          )
        ) : filteredSales.length === 0 ? (
          <div className="p-8">
            <EmptyState
              title="No Sale Invoices Found"
              description="No second-hand sales have been finalized yet."
              icon={ShoppingBag}
              actionText="Record First Sale"
              onAction={() => setAddSaleModalOpen(true)}
            />
          </div>
        ) : (
          <div className="overflow-x-auto min-w-0">
            <table className="w-full text-left text-xs min-w-[920px]">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider text-[10px] border-b border-slate-100 dark:border-slate-800 select-none">
                <tr>
                  <th className="py-3 px-4 w-12">#</th>
                  <th className="py-3 px-4">Invoice #</th>
                  <th className="py-3 px-4">Buyer Name</th>
                  <th className="py-3 px-4">Device, IMEI & Linked Seller</th>
                  <th className="py-3 px-4">Selling Price</th>
                  <th className="py-3 px-4">Gross Margin</th>
                  <th className="py-3 px-4">Payment</th>
                  <th className="py-3 px-4">Sale Date</th>
                  <th className="py-3 px-4 text-right sticky right-0 bg-slate-50 dark:bg-slate-800/95 z-10 shadow-[-6px_0_10px_-4px_rgba(0,0,0,0.08)]">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedSales.map((s, idx) => {
                  const linkedPurchase = linkSaleToPurchase(s, enrichedPurchases);
                  const serialNo = (currentPage - 1) * pageSize + idx + 1;
                  return (
                  <tr
                    key={s.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3.5 px-4 font-mono font-bold text-slate-400 dark:text-slate-500">
                      {serialNo}
                    </td>
                    <td className="py-3.5 px-4 font-mono font-extrabold text-brand-600 dark:text-blue-400">
                      {s.invoiceNumber || s.id.slice(-8)}
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="font-bold text-slate-900 dark:text-white leading-tight block">
                        {s.buyerName || 'Customer information unavailable'}
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono block mt-0.5">
                        {maskPhoneNumber(s.phone)}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="font-semibold text-slate-800 dark:text-slate-200 block">
                        {s.brand} {s.model}
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono block">
                        IMEI: {maskImeiNumber(s.imei)}
                      </span>
                      {linkedPurchase ? (
                        <button
                          type="button"
                          onClick={() => handleOpenPurchaseDetails(linkedPurchase.purchase)}
                          className="text-[10px] font-semibold text-brand-600 dark:text-blue-400 hover:underline mt-0.5 block"
                        >
                          Seller: {linkedPurchase.customerName}
                        </button>
                      ) : (
                        <span className="text-[10px] text-slate-400 italic block mt-0.5">
                          No linked purchase record
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-extrabold text-slate-900 dark:text-white">
                      ₹{s.sellingAmount.toLocaleString('en-IN')}
                    </td>
                    <td className="py-3.5 px-4">
                      {typeof s.profitAmount === 'number' && Number.isFinite(s.profitAmount) ? (
                        <div className="flex items-center space-x-1.5">
                          <span className="font-bold text-emerald-600 dark:text-emerald-400">
                            +₹{s.profitAmount.toLocaleString('en-IN')}
                          </span>
                          {typeof s.marginPercent === 'number' && Number.isFinite(s.marginPercent) && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                              {s.marginPercent}%
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <Badge variant="neutral" size="xs">
                        {s.paymentMethod}
                      </Badge>
                    </td>
                    <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300">
                      <span className="block">{formatDateIST(s.saleDate)}</span>
                      <span className="text-[10px] text-slate-400 block mt-0.5">
                        By: {resolveTransactionAttribution(s.soldByStaffId, s.soldByStaffName, adminUserIds).label}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap sticky right-0 bg-white dark:bg-[#0F192C] z-10 shadow-[-6px_0_10px_-4px_rgba(0,0,0,0.08)]">
                      <div className="inline-flex items-center justify-end gap-1">
                        <ActionButton
                          icon={Download}
                          label="Download Tax Invoice PDF"
                          onClick={() => handleDownloadInvoice(s)}
                          variant="ghost"
                        />
                        <ActionButton
                          icon={Eye}
                          label="View Sale & KYC Details"
                          onClick={() => handleOpenSaleDetails(s)}
                          variant="ghost"
                        />
                      </div>
                    </td>
                  </tr>
                );})}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {(activeTab === 'purchases' ? filteredPurchases.length : filteredSales.length) > 0 && (
          <TablePagination
            currentPage={currentPage}
            totalItems={activeTab === 'purchases' ? filteredPurchases.length : filteredSales.length}
            pageSize={pageSize}
            onPageChange={page => setCurrentPage(page)}
            onPageSizeChange={size => {
              setPageSize(size);
              setCurrentPage(1);
            }}
          />
        )}
      </Card>

      {/* Record Purchase Modal */}
      <Modal
        isOpen={addPurchaseModal}
        onClose={() => setAddPurchaseModalOpen(false)}
        title="Record Second-Hand Mobile Purchase"
        subtitle="Intake customer device into pre-owned inventory"
      >
        <form onSubmit={handleCreatePurchase} className="space-y-4">
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-xl font-medium">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Seller / Customer Name"
              required
              value={purchaseForm.customerName}
              onChange={e => setPurchaseForm({ ...purchaseForm, customerName: e.target.value })}
              placeholder="e.g. Rahul Patel"
            />
            <Input
              label="Contact Number"
              value={purchaseForm.phone}
              onChange={e => setPurchaseForm({ ...purchaseForm, phone: e.target.value })}
              placeholder="10-digit mobile"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="Brand"
              value={purchaseForm.brand}
              onChange={e => setPurchaseForm({ ...purchaseForm, brand: e.target.value })}
            >
              {['Apple', 'Samsung', 'OnePlus', 'Vivo', 'Oppo', 'Xiaomi', 'Realme', 'Other'].map(b => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </Select>

            <div className="sm:col-span-2">
              <Input
                label="Model Name"
                required
                value={purchaseForm.model}
                onChange={e => setPurchaseForm({ ...purchaseForm, model: e.target.value })}
                placeholder="e.g. iPhone 13 128GB Midnight"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              label="Device IMEI"
              required
              value={purchaseForm.imei}
              onChange={e => setPurchaseForm({ ...purchaseForm, imei: e.target.value })}
              placeholder="15-digit IMEI number"
            />
            <Input
              label="Purchase Cost (₹)"
              type="number"
              required
              value={purchaseForm.purchaseAmount}
              onChange={e => setPurchaseForm({ ...purchaseForm, purchaseAmount: Number(e.target.value) })}
            />
            <Select
              label="Physical Condition"
              value={purchaseForm.condition}
              onChange={e => setPurchaseForm({ ...purchaseForm, condition: e.target.value })}
            >
              <option value="Like New (Mint)">Like New (Mint)</option>
              <option value="Good (Minor Scratches)">Good (Minor Scratches)</option>
              <option value="Fair (Visible Wear)">Fair (Visible Wear)</option>
              <option value="Screen Replaced">Screen Replaced</option>
            </Select>
          </div>

          <Input
            label="Aadhaar / Gov ID Number (Admin Encrypted)"
            value={purchaseForm.aadhaarNumber}
            onChange={e => setPurchaseForm({ ...purchaseForm, aadhaarNumber: e.target.value })}
            placeholder="12-digit Aadhaar number for KYC records"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-200/80 dark:border-slate-700/80">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Aadhaar Front Photo (Cloudinary)
              </label>
              <input
                type="file"
                accept="image/*"
                onChange={e => setPurchaseFrontFile(e.target.files?.[0] || null)}
                className="w-full text-xs text-slate-500 file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Aadhaar Back Photo (Cloudinary)
              </label>
              <input
                type="file"
                accept="image/*"
                onChange={e => setPurchaseBackFile(e.target.files?.[0] || null)}
                className="w-full text-xs text-slate-500 file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100"
              />
            </div>
          </div>

          <div className="flex justify-end space-x-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={() => setAddPurchaseModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              type="submit"
              loading={submitting}
            >
              Record Purchase
            </Button>
          </div>
        </form>
      </Modal>

      {/* Record Sale Modal */}
      <Modal
        isOpen={addSaleModal}
        onClose={() => setAddSaleModalOpen(false)}
        title="Record Second-Hand Mobile Sale"
        subtitle="Generate sale receipt and mark in-stock phone as sold"
      >
        <form onSubmit={handleCreateSale} className="space-y-4">
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-xl font-medium">
              {errorMsg}
            </div>
          )}

          {/* Quick Select from Active Stock */}
          <div className="p-3.5 bg-blue-50/60 dark:bg-blue-950/30 rounded-2xl border border-blue-100 dark:border-blue-900">
            <label className="block text-xs font-bold text-blue-900 dark:text-blue-300 mb-1.5">
              Select Device from Second-Hand Inventory
            </label>
            <div className="relative">
              <select
                aria-label="Select device from second-hand inventory"
                value={saleForm.purchaseRecordId}
                onChange={e => {
                  const selectedId = e.target.value;
                  const matched = purchases.find(p => p.id === selectedId);
                  if (matched) {
                    setSaleForm(prev => ({
                      ...prev,
                      purchaseRecordId: matched.id,
                      brand: matched.brand,
                      model: matched.model,
                      imei: matched.imei,
                      purchaseAmount: typeof matched.purchaseAmount === 'number' ? matched.purchaseAmount : 0,
                      sellingAmount: typeof matched.purchaseAmount === 'number' ? Math.round(matched.purchaseAmount * 1.15) : prev.sellingAmount,
                    }));
                  } else {
                    setSaleForm(prev => ({ ...prev, purchaseRecordId: '' }));
                  }
                }}
                className="w-full appearance-none pl-3.5 pr-9 py-2 text-xs bg-white dark:bg-slate-800 border border-blue-200 dark:border-blue-800 rounded-xl text-slate-800 dark:text-slate-200 font-semibold focus:outline-none focus:ring-2 focus:ring-brand-500/20 cursor-pointer"
              >
                <option value="">— Choose Second-Hand Inventory Device or Enter Manually —</option>
              {purchases
                .filter(p => p.status === 'in_stock')
                .map(p => (
                  <option key={p.id} value={p.id}>
                    {p.brand} {p.model} ({p.storage || '128GB'}) • IMEI: {p.imei} • Cost:{' '}
                    {typeof p.purchaseAmount === 'number' && Number.isFinite(p.purchaseAmount)
                      ? `₹${p.purchaseAmount.toLocaleString('en-IN')}`
                      : '—'}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Buyer / Customer Name"
              required
              value={saleForm.buyerName}
              onChange={e => setSaleForm({ ...saleForm, buyerName: e.target.value })}
              placeholder="e.g. Vikram Mehta"
            />
            <Input
              label="Buyer Mobile Number"
              value={saleForm.phone}
              onChange={e => setSaleForm({ ...saleForm, phone: e.target.value })}
              placeholder="10-digit mobile"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              label="Brand"
              value={saleForm.brand}
              onChange={e => setSaleForm({ ...saleForm, brand: e.target.value })}
            />
            <div className="sm:col-span-2">
              <Input
                label="Model Name"
                required
                value={saleForm.model}
                onChange={e => setSaleForm({ ...saleForm, model: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              label="Device IMEI"
              required
              value={saleForm.imei}
              onChange={e => setSaleForm({ ...saleForm, imei: e.target.value })}
            />
            <Input
              label="Cost Price (₹)"
              type="number"
              value={saleForm.purchaseAmount}
              onChange={e => setSaleForm({ ...saleForm, purchaseAmount: Number(e.target.value) })}
            />
            <Input
              label="Selling Price (₹)"
              type="number"
              required
              value={saleForm.sellingAmount}
              onChange={e => setSaleForm({ ...saleForm, sellingAmount: Number(e.target.value) })}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Payment Method"
              value={saleForm.paymentMethod}
              onChange={e => setSaleForm({ ...saleForm, paymentMethod: e.target.value as any })}
            >
              <option value="UPI">UPI / QR Code</option>
              <option value="Cash">Cash</option>
              <option value="Card">Debit / Credit Card</option>
              <option value="Bank Transfer">Bank Transfer</option>
            </Select>

            <Input
              label="Store Warranty (Months)"
              type="number"
              value={saleForm.warrantyMonths}
              onChange={e => setSaleForm({ ...saleForm, warrantyMonths: Number(e.target.value) })}
            />
          </div>

          <div className="p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-200/80 dark:border-slate-700/80">
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              Buyer Aadhaar Card Photo (Cloudinary)
            </label>
            <input
              type="file"
              accept="image/*"
              onChange={e => setSaleAadhaarFile(e.target.files?.[0] || null)}
              className="w-full text-xs text-slate-500 file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100"
            />
          </div>

          <div className="flex justify-end space-x-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={() => setAddSaleModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="success"
              size="sm"
              type="submit"
              loading={submitting}
            >
              Finalize Sale Invoice
            </Button>
          </div>
        </form>
      </Modal>

      {/* View Purchase Modal */}
      <Modal
        isOpen={Boolean(viewPurchase)}
        onClose={() => {
          setViewPurchase(null);
          setViewPurchaseKyc(null);
          setLoadingPurchaseKyc(false);
          setShowRawAadhaar(false);
          setShowRawPurchaseImei(false);
        }}
        title="Purchase Record & KYC Verification"
        subtitle={viewPurchase && <span>Purchase ID: {viewPurchase.id}</span>}
      >
        {viewPurchase && (() => {
          const modalCustomerName =
            viewPurchaseKyc?.customerName ||
            (viewPurchase.customerName && viewPurchase.customerName !== 'Verified Seller (KYC)'
              ? viewPurchase.customerName
              : '') ||
            'Customer information unavailable';
          const modalPhone = viewPurchaseKyc?.phone || (viewPurchase.phone !== '—' ? viewPurchase.phone : '') || '';

          return (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl">
                <span className="text-[10px] uppercase font-bold text-slate-400">1. Customer Information</span>
                <p className="font-bold text-xs mt-0.5 text-slate-900 dark:text-white">
                  {modalCustomerName}
                </p>
                <p className="text-slate-500 text-xs font-mono">
                  {modalPhone ? maskPhoneNumber(modalPhone) : 'Phone unavailable'}
                </p>
              </div>
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl">
                <span className="text-[10px] uppercase font-bold text-slate-400">2. Device Information</span>
                <p className="font-bold text-xs mt-0.5 text-slate-900 dark:text-white">
                  {viewPurchase.brand} {viewPurchase.model}
                </p>
                <div className="flex items-center justify-between gap-2 mt-0.5">
                  <p className="font-mono text-[10px] text-slate-500">
                    IMEI: {showRawPurchaseImei ? viewPurchase.imei : maskImeiNumber(viewPurchase.imei)}
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowRawPurchaseImei((prev) => !prev)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold text-slate-600 dark:text-slate-300 bg-slate-200/60 dark:bg-slate-700/60 hover:bg-slate-200"
                  >
                    {showRawPurchaseImei ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl">
                <span className="text-[10px] uppercase font-bold text-slate-400">Purchase Amount</span>
                <p className="text-base font-extrabold text-brand-600 dark:text-blue-400 mt-0.5">
                  {typeof viewPurchase.purchaseAmount === 'number' && Number.isFinite(viewPurchase.purchaseAmount)
                    ? `₹${viewPurchase.purchaseAmount.toLocaleString('en-IN')}`
                    : '—'}
                </p>
              </div>
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl">
                <span className="text-[10px] uppercase font-bold text-slate-400 flex items-center space-x-1">
                  <Shield className="w-3 h-3 text-blue-600" />
                  <span>Aadhaar Card Number</span>
                </span>
                {(() => {
                  const rawAadhaar =
                    viewPurchaseKyc?.rawAadhaarNumber ||
                    viewPurchaseKyc?.aadhaarNumber ||
                    viewPurchase.rawAadhaarNumber ||
                    viewPurchase.aadhaarNumber ||
                    '';
                  return (
                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <p className="font-mono text-xs font-extrabold text-slate-900 dark:text-white tracking-wide">
                        {rawAadhaar
                          ? showRawAadhaar
                            ? rawAadhaar
                            : maskAadhaarNumber(rawAadhaar)
                          : 'Not Provided'}
                      </p>
                      {rawAadhaar && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setShowRawAadhaar((prev) => !prev)}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold text-slate-600 dark:text-slate-300 bg-slate-200/60 dark:bg-slate-700/60 hover:bg-slate-200"
                            title={showRawAadhaar ? 'Mask Aadhaar Number' : 'Show Full Aadhaar Number'}
                          >
                            {showRawAadhaar ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                            <span>{showRawAadhaar ? 'Hide' : 'Show'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const raw = rawAadhaar.replace(/\s+/g, '');
                              navigator.clipboard.writeText(raw);
                              showSuccess('Aadhaar number copied to clipboard');
                            }}
                            className="px-1.5 py-0.5 rounded text-[10px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 bg-slate-200/60 dark:bg-slate-700/60 hover:bg-slate-200"
                            title="Copy Aadhaar Number"
                          >
                            Copy
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })()}
                <span className="text-[10px] font-semibold text-emerald-600">
                  Verified Seller KYC • Restricted Admin View
                </span>
              </div>
            </div>

            {/* Restricted Seller KYC & Legal Documents */}
            {(() => {
              const frontUri = viewPurchaseKyc?.aadhaarFrontUri || viewPurchase.aadhaarFrontUri || (viewPurchaseKyc as any)?.aadhaarPhotoFront || (viewPurchase as any)?.aadhaarPhotoFront || (viewPurchaseKyc as any)?.aadhaarCardPhotoUri || (viewPurchase as any)?.aadhaarCardPhotoUri;
              const backUri = viewPurchaseKyc?.aadhaarBackUri || viewPurchase.aadhaarBackUri || (viewPurchaseKyc as any)?.aadhaarPhotoBack || (viewPurchase as any)?.aadhaarPhotoBack;
              const frontPublicId = viewPurchaseKyc?.aadhaarFrontPublicId || viewPurchase.aadhaarFrontPublicId;
              const backPublicId = viewPurchaseKyc?.aadhaarBackPublicId || viewPurchase.aadhaarBackPublicId;
              const rawCustomerPhotoUri = viewPurchaseKyc?.customerPhotoUri || viewPurchase.customerPhotoUri;
              const customerPhotoUrl = extractCustomerPhoto(viewPurchase, viewPurchaseKyc);
              const customerPhotoSrcForRender =
                customerPhotoUrl ||
                (typeof rawCustomerPhotoUri === 'string' && !rawCustomerPhotoUri.trim().startsWith('[')
                  ? rawCustomerPhotoUri
                  : null);
              const signatureUri = viewPurchaseKyc?.digitalSignatureUri || viewPurchase.digitalSignatureUri;
              const billUri = viewPurchaseKyc?.billImageUri || viewPurchase.billImageUri;
              const billStatus = classifyImageUri(billUri);
              const isSvgSignature = Boolean(signatureUri && /^[Mm]\s*[-\d]/.test(signatureUri.trim()));

              return (
                <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200/80 dark:border-slate-700/80 space-y-3.5">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                      <Shield className="w-3.5 h-3.5 text-blue-600" />
                      3. Seller KYC Documents
                    </span>
                    <span className="text-[10px] text-blue-600 dark:text-blue-400 font-semibold bg-blue-50 dark:bg-blue-950/40 px-2 py-0.5 rounded-full border border-blue-200 dark:border-blue-900">
                      Admin-Only KYC Record
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* Front Photo */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase text-slate-500">Aadhaar Front Side</span>
                        {frontPublicId && (
                          <span className="text-[9px] font-mono text-slate-400 truncate max-w-[130px]" title={frontPublicId}>
                            ID: {frontPublicId.split('/').pop()}
                          </span>
                        )}
                      </div>
                      <ResilientImage
                        src={frontUri}
                        alt="Aadhaar Front Side"
                        emptyLabel="Front photo not recorded"
                        onClick={
                          classifyImageUri(frontUri) === 'valid'
                            ? () =>
                                setPreviewPhoto({
                                  url: frontUri!,
                                  title: `${modalCustomerName} - Aadhaar Front Side`,
                                  publicId: frontPublicId,
                                })
                            : undefined
                        }
                      />
                    </div>

                    {/* Back Photo */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase text-slate-500">Aadhaar Back Side</span>
                        {backPublicId && (
                          <span className="text-[9px] font-mono text-slate-400 truncate max-w-[130px]" title={backPublicId}>
                            ID: {backPublicId.split('/').pop()}
                          </span>
                        )}
                      </div>
                      <ResilientImage
                        src={backUri}
                        alt="Aadhaar Back Side"
                        emptyLabel="Back photo not recorded"
                        onClick={
                          classifyImageUri(backUri) === 'valid'
                            ? () =>
                                setPreviewPhoto({
                                  url: backUri!,
                                  title: `${modalCustomerName} - Aadhaar Back Side`,
                                  publicId: backPublicId,
                                })
                            : undefined
                        }
                      />
                    </div>
                  </div>

                  {/* Customer Photo & Digital Signature */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                    {/* Customer Photo */}
                    <div className="space-y-1.5">
                      <span className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1">
                        <User className="w-3 h-3 text-blue-600" />
                        Customer Photo
                      </span>
                      <ResilientImage
                        src={customerPhotoSrcForRender}
                        alt="Customer KYC Portrait"
                        emptyLabel="Customer photo not recorded"
                        onClick={
                          customerPhotoUrl
                            ? () =>
                                setPreviewPhoto({
                                  url: customerPhotoUrl,
                                  title: `${modalCustomerName} - Customer Photo`,
                                })
                            : undefined
                        }
                      />
                    </div>

                    {/* Customer Digital Signature */}
                    <div className="space-y-1.5">
                      <span className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1">
                        <PenLine className="w-3 h-3 text-blue-600" />
                        Customer Digital Signature
                      </span>
                      {signatureUri ? (
                        isSvgSignature ? (
                          <div className="aspect-[16/10] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center p-2">
                            <svg
                              viewBox={getSignatureSvgViewBox(signatureUri)}
                              className="w-full h-full"
                              preserveAspectRatio="xMidYMid meet"
                            >
                              <path
                                d={signatureUri}
                                stroke="#194D9C"
                                strokeWidth={3}
                                fill="none"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          </div>
                        ) : (
                          <ResilientImage
                            src={signatureUri}
                            alt="Customer Digital Signature"
                            emptyLabel="Digital signature not recorded"
                            onClick={
                              classifyImageUri(signatureUri) === 'valid'
                                ? () =>
                                    setPreviewPhoto({
                                      url: signatureUri,
                                      title: `${modalCustomerName} - Digital Signature`,
                                    })
                                : undefined
                            }
                          />
                        )
                      ) : (
                        <div className="aspect-[16/10] rounded-lg border border-dashed border-slate-300 dark:border-slate-700 flex flex-col items-center justify-center text-slate-400 text-xs p-3 text-center bg-white dark:bg-slate-800/40">
                          <PenLine className="w-5 h-5 mb-1 text-slate-300 dark:text-slate-600" />
                          <span>Digital signature not recorded</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Original Purchase Bill (inside Restricted KYC section) */}
                  {billUri && (
                    <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/70 flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-brand-600" />
                        4. Purchase Bill
                      </span>
                      {billStatus === 'valid' ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setPreviewPhoto({ url: billUri, title: `${modalCustomerName} - Original Purchase Bill` })}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-brand-600 dark:text-blue-400 bg-white dark:bg-slate-900 hover:bg-slate-50"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Preview Bill
                          </button>
                          <a
                            href={billUri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 hover:bg-slate-50"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Open CDN
                          </a>
                        </div>
                      ) : (
                        <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                          {billStatus === 'local_file_uri'
                            ? 'Bill unavailable (local device file not uploaded)'
                            : 'Bill unavailable (invalid URI)'}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Device Inspection Photos Gallery */}
            {(() => {
              const inspectionPhotos = extractDeviceInspectionPhotos(viewPurchase, viewPurchaseKyc);
              const inspectionSlotLabels = ['Front View', 'Back Panel', 'Display / Screen', 'Ports & Edges'];

              return (
                <>
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                        <Camera className="w-3.5 h-3.5 text-brand-600" />
                        5. Device Inspection Photos ({inspectionPhotos.length})
                      </span>
                      <span className="text-[10px] text-emerald-600 font-semibold bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full">
                        Cloudinary CDN
                      </span>
                    </div>

                    {viewPurchase.inspectionExceptionReason && (
                      <div className="mb-2.5 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        <div className="text-xs text-amber-900 dark:text-amber-200">
                          <span className="font-bold">Staff Inspection Exception: </span>
                          <span>{viewPurchase.inspectionExceptionReason}</span>
                        </div>
                      </div>
                    )}

                    {loadingPurchaseKyc && inspectionPhotos.length === 0 ? (
                      <p className="text-xs text-slate-400 italic">Loading device inspection photos...</p>
                    ) : inspectionPhotos.length > 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                        {inspectionPhotos.map((imgUrl, idx) => {
                          const slotLabel = inspectionSlotLabels[idx] || `Angle #${idx + 1}`;
                          return (
                            <ResilientImage
                              key={`${imgUrl}-${idx}`}
                              src={imgUrl}
                              displaySrc={CloudinaryService.getDeviceThumbnailUrl(imgUrl)}
                              alt={slotLabel}
                              aspectClass="aspect-square"
                              overlayLabel="View Full"
                              badgeLabel={slotLabel}
                              onClick={() =>
                                setPreviewPhoto({
                                  url: imgUrl,
                                  title: `${viewPurchase.brand} ${viewPurchase.model} — ${slotLabel}`,
                                })
                              }
                            />
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400 italic">No inspection photos attached to this device.</p>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
          );
        })()}
      </Modal>

      {/* View Sale Modal / Interactive Tax Invoice Preview */}
      <Modal
        isOpen={Boolean(viewSale)}
        onClose={() => {
          setViewSale(null);
          setViewSaleKyc(null);
          setViewSaleLinkedPurchase(null);
          setViewSaleSellerKyc(null);
          setLoadingSaleSellerKyc(false);
          setShowRawSaleAadhaar(false);
          setShowRawSellerAadhaarInSale(false);
        }}
        title="Sale Invoice &amp; KYC Verification"
        subtitle={viewSale && <span>Invoice No: {viewSale.invoiceNumber}</span>}
        size="3xl"
      >
        {viewSale && (
          <div className="space-y-4">
            {/* Modal Top Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Badge variant="primary" size="sm">
                  Sale Invoice
                </Badge>
                <Badge variant="success" size="sm">
                  PAID • {viewSale.paymentMethod?.toUpperCase()}
                </Badge>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  icon={Printer}
                  onClick={() => handlePrintInvoice(viewSale)}
                  title="Print isolated tax invoice (excludes KYC documents)"
                >
                  Print Invoice
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  icon={Download}
                  onClick={() => handleDownloadInvoice(viewSale)}
                  title="Download Official Sale Invoice PDF"
                >
                  Download PDF
                </Button>
              </div>
            </div>

            {/* Seller KYC & Source Purchase Verification (Admin-only, NEVER included in Invoice/Print) */}
            {(() => {
              const linkedPurchase = viewSaleLinkedPurchase;
              const sellerKyc = viewSaleSellerKyc;
              const sellerName =
                sellerKyc?.customerName ||
                (linkedPurchase?.customerName && linkedPurchase.customerName !== 'Verified Seller (KYC)'
                  ? linkedPurchase.customerName
                  : '') ||
                'Seller information unavailable';
              const sellerPhone = sellerKyc?.phone || (linkedPurchase?.phone !== '—' ? linkedPurchase?.phone : '') || '';
              const sellerAadhaar =
                sellerKyc?.rawAadhaarNumber ||
                sellerKyc?.aadhaarNumber ||
                linkedPurchase?.rawAadhaarNumber ||
                linkedPurchase?.aadhaarNumber ||
                '';
              const sellerFront =
                sellerKyc?.aadhaarFrontUri ||
                linkedPurchase?.aadhaarFrontUri ||
                (sellerKyc as any)?.aadhaarPhotoFront ||
                (linkedPurchase as any)?.aadhaarPhotoFront;
              const sellerBack =
                sellerKyc?.aadhaarBackUri ||
                linkedPurchase?.aadhaarBackUri ||
                (sellerKyc as any)?.aadhaarPhotoBack ||
                (linkedPurchase as any)?.aadhaarPhotoBack;
              const sellerPhoto = linkedPurchase ? extractCustomerPhoto(linkedPurchase, sellerKyc) : null;
              const sellerInspectionPhotos = linkedPurchase
                ? extractDeviceInspectionPhotos(linkedPurchase, sellerKyc)
                : [];
              const sellerBill = sellerKyc?.billImageUri || linkedPurchase?.billImageUri;
              const sellerSig = sellerKyc?.digitalSignatureUri || linkedPurchase?.digitalSignatureUri;
              const isSellerSvgSig = Boolean(sellerSig && /^[Mm]\s*[-\d]/.test(sellerSig.trim()));

              return (
                <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700/80 space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <Shield className="w-3.5 h-3.5 text-blue-600" />
                      Seller KYC &amp; Source Purchase Verification
                    </span>
                    {linkedPurchase ? (
                      <button
                        type="button"
                        onClick={() => handleOpenPurchaseDetails(linkedPurchase)}
                        className="text-[10px] font-semibold text-brand-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40 px-2.5 py-0.5 rounded-full border border-blue-200 dark:border-blue-900 hover:underline"
                      >
                        Purchase Ref: {linkedPurchase.id}
                      </button>
                    ) : (
                      <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-0.5 rounded-full border border-amber-200 dark:border-amber-800">
                        Source Purchase Record Not Linked
                      </span>
                    )}
                  </div>

                  {!linkedPurchase ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      This sale record does not have a matching <code>purchaseRecordId</code> or unique IMEI link to an existing purchase record.
                    </p>
                  ) : loadingSaleSellerKyc && !sellerKyc ? (
                    <p className="text-xs text-slate-400 italic">Loading seller KYC from purchase record...</p>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="p-2.5 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                          <span className="text-[10px] uppercase font-bold text-slate-400">Seller</span>
                          <p className="text-xs font-bold text-slate-900 dark:text-white mt-0.5">{sellerName}</p>
                          <p className="text-[10px] font-mono text-slate-500">
                            {sellerPhone ? maskPhoneNumber(sellerPhone) : 'Phone unavailable'}
                          </p>
                        </div>

                        <div className="p-2.5 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 sm:col-span-2">
                          <span className="text-[10px] uppercase font-bold text-slate-400">Seller Aadhaar Number</span>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <p className="font-mono text-xs font-extrabold text-slate-900 dark:text-white">
                              {sellerAadhaar
                                ? showRawSellerAadhaarInSale
                                  ? sellerAadhaar
                                  : maskAadhaarNumber(sellerAadhaar)
                                : 'Not Provided'}
                            </p>
                            {sellerAadhaar && (
                              <button
                                type="button"
                                onClick={() => setShowRawSellerAadhaarInSale((prev) => !prev)}
                                className="px-1.5 py-0.5 rounded text-[10px] font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800"
                              >
                                {showRawSellerAadhaarInSale ? 'Hide' : 'Show'}
                              </button>
                            )}
                          </div>
                          <span className="text-[10px] text-slate-400 block mt-0.5">
                            Excluded from Invoice PDF &amp; Print
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <ResilientImage
                          src={sellerFront}
                          alt="Seller Aadhaar Front"
                          aspectClass="aspect-[16/10]"
                          emptyLabel="Front not recorded"
                          badgeLabel="Seller Front"
                          onClick={
                            classifyImageUri(sellerFront) === 'valid'
                              ? () => setPreviewPhoto({ url: sellerFront!, title: `${sellerName} - Seller Aadhaar Front` })
                              : undefined
                          }
                        />
                        <ResilientImage
                          src={sellerBack}
                          alt="Seller Aadhaar Back"
                          aspectClass="aspect-[16/10]"
                          emptyLabel="Back not recorded"
                          badgeLabel="Seller Back"
                          onClick={
                            classifyImageUri(sellerBack) === 'valid'
                              ? () => setPreviewPhoto({ url: sellerBack!, title: `${sellerName} - Seller Aadhaar Back` })
                              : undefined
                          }
                        />
                        <ResilientImage
                          src={sellerPhoto}
                          alt="Seller Customer Photo"
                          aspectClass="aspect-[16/10]"
                          emptyLabel="Seller photo not recorded"
                          badgeLabel="Seller Photo"
                          onClick={
                            sellerPhoto
                              ? () => setPreviewPhoto({ url: sellerPhoto, title: `${sellerName} - Seller Photo` })
                              : undefined
                          }
                        />
                        {sellerSig && isSellerSvgSig ? (
                          <div className="aspect-[16/10] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center p-1.5 relative">
                            <svg
                              viewBox={getSignatureSvgViewBox(sellerSig)}
                              className="w-full h-full"
                              preserveAspectRatio="xMidYMid meet"
                            >
                              <path
                                d={sellerSig}
                                stroke="#194D9C"
                                strokeWidth={3}
                                fill="none"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                            <span className="absolute bottom-1 left-1 right-1 truncate rounded bg-black/65 px-1.5 py-0.5 text-[9px] font-semibold text-white text-center">
                              Seller Signature
                            </span>
                          </div>
                        ) : (
                          <ResilientImage
                            src={sellerSig}
                            alt="Seller Digital Signature"
                            aspectClass="aspect-[16/10]"
                            emptyLabel="Signature not recorded"
                            badgeLabel="Seller Signature"
                          />
                        )}
                      </div>

                      {sellerInspectionPhotos.length > 0 && (
                        <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                          <span className="text-[10px] font-bold uppercase text-slate-500 block mb-1.5">
                            Source Device Inspection Photos ({sellerInspectionPhotos.length})
                          </span>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {sellerInspectionPhotos.map((imgUrl, idx) => (
                              <ResilientImage
                                key={`${imgUrl}-${idx}`}
                                src={imgUrl}
                                displaySrc={CloudinaryService.getDeviceThumbnailUrl(imgUrl)}
                                alt={`Inspection #${idx + 1}`}
                                aspectClass="aspect-square"
                                badgeLabel={`Angle #${idx + 1}`}
                                onClick={() =>
                                  setPreviewPhoto({
                                    url: imgUrl,
                                    title: `${linkedPurchase.brand} ${linkedPurchase.model} — Inspection #${idx + 1}`,
                                  })
                                }
                              />
                            ))}
                          </div>
                        </div>
                      )}

                      {sellerBill && classifyImageUri(sellerBill) === 'valid' && (
                        <div className="flex items-center justify-between pt-1 text-xs">
                          <span className="text-[10px] font-bold uppercase text-slate-500">Source Purchase Bill</span>
                          <button
                            type="button"
                            onClick={() => setPreviewPhoto({ url: sellerBill, title: `${sellerName} - Source Purchase Bill` })}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-brand-600 dark:text-blue-400 bg-white dark:bg-slate-900"
                          >
                            <Eye className="w-3 h-3" />
                            View Purchase Bill
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })()}

            {/* Buyer Information & KYC Verification Section for Admin (outside invoice) */}
            {(() => {
              const buyerDisplayName = viewSaleKyc?.buyerName?.trim() || viewSale.buyerName?.trim() || 'Buyer information unavailable';
              const buyerDisplayPhone = viewSaleKyc?.phone?.trim() || viewSale.phone?.trim() || '';
              const buyerDisplayAddress = viewSaleKyc?.address?.trim() || viewSale.address?.trim() || '';
              const buyerAadhaarNum = viewSaleKyc?.rawAadhaarNumber || viewSaleKyc?.aadhaarNumber || viewSale.rawAadhaarNumber || viewSale.aadhaarNumber;
              const buyerAadhaarFront = viewSaleKyc?.aadhaarFrontUri || viewSaleKyc?.aadhaarPhotoUri || viewSale.aadhaarFrontUri || viewSale.aadhaarPhotoUri;
              const buyerAadhaarBack = viewSaleKyc?.aadhaarBackUri || viewSale.aadhaarBackUri;
              const buyerPhoto = viewSaleKyc?.buyerPhotoUri || viewSale.buyerPhotoUri;
              const buyerAadhaarFrontPublicId = viewSaleKyc?.aadhaarFrontPublicId || viewSaleKyc?.aadhaarPhotoPublicId || viewSale.aadhaarFrontPublicId || viewSale.aadhaarPhotoPublicId;
              const buyerAadhaarBackPublicId = viewSaleKyc?.aadhaarBackPublicId || viewSale.aadhaarBackPublicId;
              const buyerAadhaarPublicId = buyerAadhaarFrontPublicId;
              const buyerAadhaarPhoto = buyerAadhaarFront;

              return (
                <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700/80 space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <Shield className="w-3.5 h-3.5 text-emerald-600" />
                      Buyer Information &amp; KYC Verification
                    </span>
                    <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800">
                      Admin-Only • Excluded from Invoice
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 space-y-0.5">
                      <span className="text-[10px] uppercase font-bold text-slate-400">Buyer Details</span>
                      <p className="text-xs font-bold text-slate-900 dark:text-white">{buyerDisplayName}</p>
                      <p className="text-[11px] font-mono text-slate-500">
                        {buyerDisplayPhone ? maskPhoneNumber(buyerDisplayPhone) : 'Phone unavailable'}
                      </p>
                      {buyerDisplayAddress && (
                        <p className="text-[11px] text-slate-500 leading-snug">{buyerDisplayAddress}</p>
                      )}
                    </div>

                    <div className="p-3 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                      <span className="text-[10px] uppercase font-bold text-slate-400">Buyer Aadhaar Number</span>
                      <div className="flex items-center justify-between gap-1 mt-0.5">
                        <p className="font-mono text-xs font-extrabold text-slate-900 dark:text-white">
                          {buyerAadhaarNum
                            ? showRawSaleAadhaar
                              ? buyerAadhaarNum
                              : maskAadhaarNumber(buyerAadhaarNum)
                            : 'Not Provided'}
                        </p>
                        {buyerAadhaarNum && (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setShowRawSaleAadhaar((prev) => !prev)}
                              className="px-1.5 py-0.5 rounded text-[10px] font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800"
                              title={showRawSaleAadhaar ? 'Mask Aadhaar' : 'Show Full Aadhaar'}
                            >
                              {showRawSaleAadhaar ? 'Hide' : 'Show'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(buyerAadhaarNum.replace(/\s+/g, ''));
                                showSuccess('Buyer Aadhaar copied');
                              }}
                              className="px-1.5 py-0.5 rounded text-[10px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 bg-slate-100 dark:bg-slate-800"
                              title="Copy Aadhaar"
                            >
                              Copy
                            </button>
                          </div>
                        )}
                      </div>
                      <span className="text-[10px] text-slate-400 mt-1 block">Masked by default • Admin-only</span>
                    </div>
                  </div>

                  <div className="p-3 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                    <span className="text-[10px] uppercase font-bold text-slate-400 block mb-2">
                      Buyer Customer Photo &amp; Aadhaar Card (Front &amp; Back)
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <ResilientImage
                        src={buyerPhoto}
                        alt="Buyer Customer Photo"
                        aspectClass="aspect-[16/10] w-full"
                        emptyLabel="Buyer photo not recorded"
                        overlayLabel="Inspect Photo"
                        badgeLabel="Buyer Photo"
                        onClick={
                          classifyImageUri(buyerPhoto) === 'valid'
                            ? () =>
                                setPreviewPhoto({
                                  url: buyerPhoto!,
                                  title: `${buyerDisplayName} - Buyer Customer Photo`,
                                })
                            : undefined
                        }
                      />

                      <ResilientImage
                        src={buyerAadhaarFront}
                        alt="Buyer Aadhaar Front"
                        aspectClass="aspect-[16/10] w-full"
                        emptyLabel="Front not recorded"
                        overlayLabel="Inspect Front"
                        badgeLabel="Aadhaar Front"
                        onClick={
                          classifyImageUri(buyerAadhaarFront) === 'valid'
                            ? () =>
                                setPreviewPhoto({
                                  url: buyerAadhaarFront!,
                                  title: `${buyerDisplayName} - Buyer Aadhaar Front`,
                                  publicId: buyerAadhaarFrontPublicId,
                                })
                            : undefined
                        }
                      />

                      <ResilientImage
                        src={buyerAadhaarBack}
                        alt="Buyer Aadhaar Back"
                        aspectClass="aspect-[16/10] w-full"
                        emptyLabel="Back not recorded"
                        overlayLabel="Inspect Back"
                        badgeLabel="Aadhaar Back"
                        onClick={
                          classifyImageUri(buyerAadhaarBack) === 'valid'
                            ? () =>
                                setPreviewPhoto({
                                  url: buyerAadhaarBack!,
                                  title: `${buyerDisplayName} - Buyer Aadhaar Back`,
                                  publicId: buyerAadhaarBackPublicId,
                                })
                            : undefined
                        }
                      />
                    </div>

                    <div className="mt-2.5 text-xs text-slate-500 space-y-0.5 min-w-0">
                      {buyerAadhaarPublicId ? (
                        <p className="font-mono text-[10px] text-slate-400 truncate max-w-[240px]" title={buyerAadhaarPublicId}>
                          Cloudinary ID: {buyerAadhaarPublicId}
                        </p>
                      ) : (
                        <p className="text-[10px] text-slate-400">
                          Cloudinary: {buyerAadhaarPhoto ? 'Uploaded' : 'Pending'}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Isolated Sale Invoice Document (Buyer-only, includes Buyer Photo, zero Seller KYC/Aadhaar) */}
            <SaleInvoiceDocument
              invoice={buildSafeSaleInvoiceData(viewSale, shopConfig, viewSaleKyc)}
            />
          </div>
        )}
      </Modal>
      {/* High-Resolution Document Inspection Modal */}
      {previewPhoto && (
        <Modal
          isOpen={Boolean(previewPhoto)}
          onClose={() => setPreviewPhoto(null)}
          title={previewPhoto.title}
          subtitle={previewPhoto.publicId ? `Cloudinary Public ID: ${previewPhoto.publicId}` : 'High-Resolution KYC Inspection'}
          size="2xl"
        >
          <div className="space-y-3">
            <div className="max-h-[70vh] overflow-auto rounded-xl bg-slate-950 flex items-center justify-center p-2 border border-slate-800">
              <img
                src={previewPhoto.url}
                alt={previewPhoto.title}
                className="max-h-[65vh] w-auto object-contain rounded"
              />
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
              <span className="font-mono text-slate-400 text-[11px] truncate max-w-md">
                {previewPhoto.url}
              </span>
              <a
                href={previewPhoto.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 hover:bg-blue-100 font-semibold text-xs border border-blue-200 dark:border-blue-900"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Full Size in New Tab
              </a>
            </div>
          </div>
        </Modal>
      )}
      {/* Isolated Print-Only Invoice Portal (renders ONLY Buyer-only invoice data, never KYC/Aadhaar/Seller) */}
      {printSale &&
        typeof document !== 'undefined' &&
        createPortal(
          <div id="printable-invoice-root" className="hidden print:block">
            <SaleInvoiceDocument
              invoice={buildSafeSaleInvoiceData(printSale.sale, shopConfig, printSale.buyerKyc)}
            />
          </div>,
          document.body
        )}
    </div>
  );
};
