import React, { useEffect, useState, useMemo } from 'react';
import {
  Tag,
  Plus,
  Search,
  Edit2,
  Trash2,
  TrendingUp,
  History,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Download,
  Upload,
  FileSpreadsheet,
  RotateCcw,
  HelpCircle,
} from 'lucide-react';
import { ApiService } from '../services/api';
import {
  Modal,
  Badge,
  ConfirmDialog,
  EmptyState,
  Button,
  ActionButton,
  Input,
  Select,
  Card,
  ExportDropdown,
  TablePagination,
  RefreshButton,
} from '../components/common';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { exportToExcel, parseExcelFile } from '../utils/exportUtils';
import { getFriendlyAdminErrorMessage } from '../utils/errorHandler';
import { MobilePriceItem } from '../types';
import { DEFAULT_PAGE_SIZE, paginateItems } from '../utils/pagination';
import { formatDateIST } from '../utils/dateUtils';
import {
  downloadSamplePriceCatalogTemplate,
  formatOptionalINR,
  parsePriceCatalogWorkbook,
  PriceCatalogImportPreview,
  resolveCatalogDisplayFields,
} from '../utils/priceCatalogExcel';
import { formatCatalogProduct } from '../utils/priceCatalogFormat';

export const PriceListPage: React.FC = () => {
  const { currentUser } = useAuth();
  const { showSuccess, showError } = useToast();
  const cachedPrices = ApiService.getStaleCache<MobilePriceItem[]>('prices');
  const hasCachedPrices = Boolean(cachedPrices);

  const [prices, setPrices] = useState<MobilePriceItem[]>(() => cachedPrices ?? []);
  const [loading, setLoading] = useState(!hasCachedPrices);
  const [refreshing, setRefreshing] = useState(false);

  // Filters & Search
  const [search, setSearch] = useState('');
  const [selectedBrand, setSelectedBrand] = useState('all');

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  // Modals
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [deleteConfirmPrice, setDeleteConfirmPrice] = useState<MobilePriceItem | null>(null);
  const [historyModalItem, setHistoryModalItem] = useState<MobilePriceItem | null>(null);
  const [selectedPrice, setSelectedPrice] = useState<MobilePriceItem | null>(null);

  // Import Modal states
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importPreview, setImportPreview] = useState<PriceCatalogImportPreview | null>(null);
  const [overwriteDuplicates, setOverwriteDuplicates] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [importLoading, setImportLoading] = useState(false);
  const [importError, setImportError] = useState('');

  // Form states (blank strings preserve null prices; never coerced to 0)
  const [formData, setFormData] = useState({
    itemModel: '',
    brand: 'Apple',
    mopOldPrice: '',
    nlcOldPrice: '',
    inStock: true,
  });
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [pendingPublicSyncItems, setPendingPublicSyncItems] = useState<MobilePriceItem[]>([]);
  const [pendingPublicDeleteIds, setPendingPublicDeleteIds] = useState<string[]>([]);
  const [publicSyncWarning, setPublicSyncWarning] = useState<string | null>(null);
  const [retryingSync, setRetryingSync] = useState(false);

  const BRANDS = ['all', 'Vivo', 'Oppo', 'Samsung', 'Apple', 'OnePlus', 'Xiaomi', 'Realme', 'Motorola'];

  const loadPrices = async (isManual = false) => {
    if (isManual && refreshing) return;
    if (isManual) {
      setRefreshing(true);
    } else if (!hasCachedPrices) {
      setLoading(true);
    }
    try {
      const data = await ApiService.getMobilePrices(isManual);
      setPrices(data);
      if (isManual) {
        showSuccess('Mobile price catalog refreshed successfully.');
      }

      // Reload-safe dry-run check for Staff projection drift
      const diff = await ApiService.getPublicPriceCatalogDiff(data);
      if (!diff.accessible) {
        if (diff.errorCode === 'permission-denied') {
          setPublicSyncWarning(
            'Staff catalog projection (mobile_prices_public) is not accessible yet — deploy updated firestore.rules to enable Staff MOP sync.'
          );
        }
      } else {
        const toSync = [...diff.missingPublicItems, ...diff.outdatedPublicItems];
        if (toSync.length > 0 || diff.orphanedPublicIds.length > 0) {
          setPendingPublicSyncItems(toSync);
          setPendingPublicDeleteIds(diff.orphanedPublicIds);
          setPublicSyncWarning(
            `Staff projection out of sync: ${diff.missingPublicItems.length} missing, ${diff.outdatedPublicItems.length} outdated, ${diff.orphanedPublicIds.length} orphaned. Click Retry Staff Sync to reconcile.`
          );
        } else {
          setPendingPublicSyncItems([]);
          setPendingPublicDeleteIds([]);
          setPublicSyncWarning(null);
        }
      }
    } catch (err) {
      console.warn('Price list load error:', err);
      showError(err, "We couldn't refresh the price catalog. Please try again.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    // Initial fetch fallback
    loadPrices();

    // Real-time listener for mobile prices catalog
    const unsubPrices = ApiService.subscribeToMobilePrices(
      (livePrices) => {
        setPrices(livePrices);
        setLoading(false);
      },
      (err) => console.warn('[PriceListPage] Prices listener fallback:', err)
    );

    return () => {
      unsubPrices();
    };
  }, []);

  const handleOpenAdd = () => {
    setFormData({
      itemModel: '',
      brand: 'Apple',
      mopOldPrice: '',
      nlcOldPrice: '',
      inStock: true,
    });
    setErrorMsg('');
    setAddModalOpen(true);
  };

  const parseFormPrice = (raw: string, label: string): { ok: true; value: number | null } | { ok: false; error: string } => {
    const trimmed = raw.trim();
    if (!trimmed) return { ok: true, value: null };
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0) {
      return { ok: false, error: `${label} must be a valid non-negative number or left blank.` };
    }
    return { ok: true, value: num };
  };

  const handleSaveNewPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedModel = formData.itemModel.trim();
    if (!trimmedModel) {
      setErrorMsg('Item / Model name is required.');
      return;
    }

    const mopParsed = parseFormPrice(formData.mopOldPrice, 'MOP Old Price');
    if (!mopParsed.ok) {
      setErrorMsg(mopParsed.error);
      return;
    }
    const nlcParsed = parseFormPrice(formData.nlcOldPrice, 'NLC Old Price');
    if (!nlcParsed.ok) {
      setErrorMsg(nlcParsed.error);
      return;
    }

    setSubmitting(true);
    try {
      const now = new Date().toISOString();
      const newId = `price_${trimmedModel.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 60)}_${Date.now()}`;

      const payload: MobilePriceItem = {
        id: newId,
        itemModel: trimmedModel.slice(0, 200),
        mopOldPrice: mopParsed.value,
        nlcOldPrice: nlcParsed.value,
        brand: formData.brand.slice(0, 50),
        model: trimmedModel.slice(0, 100),
        purchasePrice: nlcParsed.value,
        sellingPrice: mopParsed.value,
        inStock: formData.inStock,
        updatedAt: now,
        priceHistory: [
          {
            date: now.slice(0, 10),
            mopOldPrice: mopParsed.value,
            nlcOldPrice: nlcParsed.value,
            purchasePrice: nlcParsed.value,
            sellingPrice: mopParsed.value,
            updatedBy: currentUser?.name || 'Administrator',
          },
        ],
      };

      const syncRes = await ApiService.saveMobilePrice(payload, currentUser ? { id: currentUser.id, name: currentUser.name } : undefined);
      if (syncRes.publicSyncStatus === 'synced') {
        showSuccess('Price item added to catalog and synced to Staff app.');
      } else {
        setPendingPublicSyncItems(prev => [...prev.filter(p => p.id !== payload.id), payload]);
        const msg = `Saved to Admin catalog, but Staff projection sync failed (${syncRes.publicSyncErrorCode || 'sync-failed'}). Deploy updated Firestore Rules and click Retry Staff Sync.`;
        setPublicSyncWarning(msg);
        showError(new Error(syncRes.publicSyncErrorMessage || msg), msg);
      }
      setAddModalOpen(false);
      await loadPrices();
    } catch (err: any) {
      const friendly = getFriendlyAdminErrorMessage(err, 'We could not save the price item. Please try again.', {
        module: 'PriceListPage',
        action: 'addPrice',
      });
      setErrorMsg(friendly);
      showError(err, friendly);
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenEdit = (item: MobilePriceItem) => {
    const display = resolveCatalogDisplayFields(item);
    setSelectedPrice(item);
    setFormData({
      itemModel: display.itemModel,
      brand: item.brand || 'Apple',
      mopOldPrice: display.mopOldPrice !== null ? String(display.mopOldPrice) : '',
      nlcOldPrice: display.nlcOldPrice !== null ? String(display.nlcOldPrice) : '',
      inStock: item.inStock !== false,
    });
    setErrorMsg('');
    setEditModalOpen(true);
  };

  const handleUpdatePrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPrice) return;
    const trimmedModel = formData.itemModel.trim();
    if (!trimmedModel) {
      setErrorMsg('Item / Model name is required.');
      return;
    }

    const mopParsed = parseFormPrice(formData.mopOldPrice, 'MOP Old Price');
    if (!mopParsed.ok) {
      setErrorMsg(mopParsed.error);
      return;
    }
    const nlcParsed = parseFormPrice(formData.nlcOldPrice, 'NLC Old Price');
    if (!nlcParsed.ok) {
      setErrorMsg(nlcParsed.error);
      return;
    }

    setSubmitting(true);
    try {
      const now = new Date().toISOString();
      const updatedHistory = [...(selectedPrice.priceHistory || [])];
      const prevDisplay = resolveCatalogDisplayFields(selectedPrice);

      if (mopParsed.value !== prevDisplay.mopOldPrice || nlcParsed.value !== prevDisplay.nlcOldPrice) {
        updatedHistory.unshift({
          date: now.slice(0, 10),
          mopOldPrice: mopParsed.value,
          nlcOldPrice: nlcParsed.value,
          purchasePrice: nlcParsed.value,
          sellingPrice: mopParsed.value,
          updatedBy: currentUser?.name || 'Administrator',
        });
      }

      const updatedPayload: MobilePriceItem = {
        ...selectedPrice,
        itemModel: trimmedModel.slice(0, 200),
        mopOldPrice: mopParsed.value,
        nlcOldPrice: nlcParsed.value,
        brand: formData.brand.slice(0, 50),
        model: trimmedModel.slice(0, 100),
        purchasePrice: nlcParsed.value,
        sellingPrice: mopParsed.value,
        inStock: formData.inStock,
        updatedAt: now,
        priceHistory: updatedHistory.slice(0, 30),
      };

      const syncRes = await ApiService.saveMobilePrice(updatedPayload, currentUser ? { id: currentUser.id, name: currentUser.name } : undefined);
      if (syncRes.publicSyncStatus === 'synced') {
        showSuccess('Price item updated and synced to Staff app.');
      } else {
        setPendingPublicSyncItems(prev => [...prev.filter(p => p.id !== updatedPayload.id), updatedPayload]);
        const msg = `Updated Admin catalog, but Staff projection sync failed (${syncRes.publicSyncErrorCode || 'sync-failed'}). Deploy updated Firestore Rules and click Retry Staff Sync.`;
        setPublicSyncWarning(msg);
        showError(new Error(syncRes.publicSyncErrorMessage || msg), msg);
      }
      setEditModalOpen(false);
      await loadPrices();
    } catch (err: any) {
      const friendly = getFriendlyAdminErrorMessage(err, 'We could not update the price item. Please try again.', {
        module: 'PriceListPage',
        action: 'updatePrice',
      });
      setErrorMsg(friendly);
      showError(err, friendly);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeletePrice = async () => {
    if (!deleteConfirmPrice) return;
    setSubmitting(true);
    try {
      const deletedId = deleteConfirmPrice.id;
      const syncRes = await ApiService.deleteMobilePrice(
        deletedId,
        currentUser ? { id: currentUser.id, name: currentUser.name } : undefined
      );
      if (syncRes.publicSyncStatus === 'synced') {
        showSuccess('Price item removed from Admin and Staff catalogs.');
      } else {
        setPendingPublicSyncItems(prev => prev.filter(p => p.id !== deletedId));
        setPendingPublicDeleteIds(prev => (prev.includes(deletedId) ? prev : [...prev, deletedId]));
        const msg = `Deleted from Admin catalog, but Staff projection removal failed (${syncRes.publicSyncErrorCode || 'sync-failed'}). Deploy updated Firestore Rules and click Retry Staff Sync.`;
        setPublicSyncWarning(msg);
        showError(new Error(syncRes.publicSyncErrorMessage || msg), msg);
      }
      setDeleteConfirmPrice(null);
      await loadPrices();
    } catch (err: any) {
      showError(err, 'Failed to delete price item.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImportError('');
    setImportPreview(null);
    setOverwriteDuplicates(false);
    setImportFileName(file.name);
    try {
      const buffer = await file.arrayBuffer();
      const preview = parsePriceCatalogWorkbook(buffer, prices, currentUser?.name || 'Admin');
      if (preview.totalDataRows === 0) {
        setImportError('The selected spreadsheet contains no product data rows.');
        return;
      }
      setImportPreview(preview);
    } catch (err: any) {
      setImportError(
        getFriendlyAdminErrorMessage(
          err,
          'We could not read this spreadsheet. Please check that it is a valid .xls or .xlsx Excel file.',
          { module: 'PriceListPage', action: 'parseImportFile' }
        )
      );
    }
  };

  const itemsToImport = useMemo(() => {
    if (!importPreview) return [];
    const base = importPreview.validRows.map(r => r.item);
    if (!overwriteDuplicates) return base;
    const seenIds = new Set(base.map(b => b.id));
    for (const dup of importPreview.duplicateRows) {
      if (dup.existingId && !seenIds.has(dup.item.id)) {
        seenIds.add(dup.item.id);
        base.push(dup.item);
      }
    }
    return base;
  }, [importPreview, overwriteDuplicates]);

  const handleExecuteImport = async () => {
    if (itemsToImport.length === 0) return;
    setImportLoading(true);
    setImportError('');
    try {
      const adminContext = currentUser
        ? { id: currentUser.id, name: currentUser.name }
        : undefined;
      const syncRes = await ApiService.saveBulkMobilePrices(itemsToImport, adminContext);
      if (syncRes.publicSyncStatus === 'synced') {
        showSuccess(`Successfully imported ${syncRes.primaryCount} price catalog items and synced to Staff app.`);
      } else {
        const failedSet = new Set(syncRes.publicFailedIds);
        const failedItems = itemsToImport.filter(it => failedSet.has(it.id));
        setPendingPublicSyncItems(prev => {
          const map = new Map(prev.map(p => [p.id, p]));
          failedItems.forEach(f => map.set(f.id, f));
          return Array.from(map.values());
        });
        const msg = `Imported ${syncRes.primaryCount} items to Admin catalog, but Staff projection sync failed for ${syncRes.publicFailedIds.length} item(s) (${syncRes.publicSyncErrorCode || 'sync-failed'}). Deploy updated Firestore Rules and click Retry Staff Sync.`;
        setPublicSyncWarning(msg);
        showError(new Error(syncRes.publicSyncErrorMessage || msg), msg);
      }
      setImportModalOpen(false);
      setImportPreview(null);
      setOverwriteDuplicates(false);
      setImportFileName('');
      await loadPrices();
    } catch (err: any) {
      const friendly = getFriendlyAdminErrorMessage(
        err,
        'We could not import these prices. Please check the file and try again.',
        { module: 'PriceListPage', action: 'executeImport' }
      );
      setImportError(friendly);
      showError(err, friendly);
    } finally {
      setImportLoading(false);
    }
  };

  const handleDownloadSampleTemplate = () => {
    downloadSamplePriceCatalogTemplate();
  };

  const filtered = useMemo(() => {
    return prices.filter(p => {
      const display = resolveCatalogDisplayFields(p);
      const formatted = formatCatalogProduct(p);
      const q = search.toLowerCase().trim();
      const matchSearch =
        !q ||
        display.itemModel.toLowerCase().includes(q) ||
        formatted.productName.toLowerCase().includes(q) ||
        (formatted.variant && formatted.variant.toLowerCase().includes(q)) ||
        (formatted.category && formatted.category.toLowerCase().includes(q)) ||
        p.model?.toLowerCase().includes(q) ||
        p.brand?.toLowerCase().includes(q) ||
        p.ram?.toLowerCase().includes(q) ||
        p.storage?.toLowerCase().includes(q);

      const effectiveBrand = formatted.brand || p.brand || '';
      const matchBrand = selectedBrand === 'all' || effectiveBrand.toLowerCase() === selectedBrand.toLowerCase();

      return matchSearch && matchBrand;
    });
  }, [prices, search, selectedBrand]);

  const paginatedPrices = useMemo(
    () => paginateItems(filtered, currentPage, pageSize),
    [filtered, currentPage, pageSize]
  );

  // Export prepared data (Admin-visible columns)
  const exportData = useMemo(() => {
    return filtered.map(p => {
      const display = resolveCatalogDisplayFields(p);
      return {
        Item_Model: display.itemModel,
        MOP_Old_Price: display.mopOldPrice !== null ? display.mopOldPrice : '—',
        NLC_Old_Price: display.nlcOldPrice !== null ? display.nlcOldPrice : '—',
        Brand: p.brand || '—',
        In_Stock: p.inStock !== false ? 'YES' : 'NO',
        Last_Updated: formatDateIST(p.updatedAt),
      };
    });
  }, [filtered]);

  return (
    <div className="space-y-6">
      {/* Controls Card */}
      <Card noPadding>
        {/* Brand Tabs */}
        <div className="px-5 pt-4 pb-2 border-b border-slate-100 dark:border-slate-800 flex items-center space-x-1.5 overflow-x-auto">
          {BRANDS.map(brand => {
            const count =
              brand === 'all'
                ? prices.length
                : prices.filter(p => (p.brand || '').toLowerCase() === brand.toLowerCase()).length;
            const active = selectedBrand === brand;
            return (
              <button
                key={brand}
                onClick={() => {
                  setSelectedBrand(brand);
                  setCurrentPage(1);
                }}
                className={`flex items-center space-x-2 px-3.5 py-1.5 text-xs font-semibold rounded-xl whitespace-nowrap transition-all ${
                  active
                    ? 'bg-brand-500 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span>{brand === 'all' ? 'All Brands' : brand}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                    active ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search & Actions Bar */}
        <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="w-full sm:w-80">
            <Input
              placeholder="Search item / model or brand..."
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
            <Button
              variant="outline"
              size="sm"
              icon={Upload}
              onClick={() => {
                setImportPreview(null);
                setOverwriteDuplicates(false);
                setImportFileName('');
                setImportError('');
                setImportModalOpen(true);
              }}
            >
              Import Excel
            </Button>

            <ExportDropdown
              data={exportData}
              filename={`Mobile_Price_Catalog_${selectedBrand}`}
              sheetName="Prices"
              disabled={filtered.length === 0}
            />

            <Button
              variant="primary"
              size="sm"
              icon={Plus}
              onClick={handleOpenAdd}
            >
              Add Device Price
            </Button>

            <RefreshButton
              refreshing={refreshing}
              onRefresh={() => loadPrices(true)}
              title="Refresh Prices"
            />
          </div>
        </div>

        {/* Informational Callout */}
        <div className="px-5 py-2.5 bg-blue-50/50 dark:bg-blue-950/20 border-t border-b border-blue-100/60 dark:border-blue-900/40 flex items-center justify-between text-xs text-blue-800 dark:text-blue-300">
          <div className="flex items-center space-x-2">
            <HelpCircle className="w-4 h-4 text-brand-500 shrink-0" />
            <span>
              <strong>MOP (Old Price)</strong> is synchronized to the Staff Mobile App catalog. <strong>NLC (Old Price)</strong> is restricted to Admin only.
            </span>
          </div>
        </div>

        {/* Staff Projection Sync Reconciliation Banner */}
        {publicSyncWarning && (
          <div className="px-5 py-3 bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <span>{publicSyncWarning}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="outline"
                size="xs"
                icon={RotateCcw}
                loading={retryingSync}
                onClick={async () => {
                  setRetryingSync(true);
                  try {
                    const res = await ApiService.reconcilePublicPriceCatalog(
                      pendingPublicSyncItems,
                      pendingPublicDeleteIds
                    );
                    if (res.publicFailedIds.length === 0) {
                      setPendingPublicSyncItems([]);
                      setPendingPublicDeleteIds([]);
                      setPublicSyncWarning(null);
                      showSuccess(`Staff projection synchronized (${res.publicSyncedCount} item(s)).`);
                    } else {
                      const failedSet = new Set(res.publicFailedIds);
                      setPendingPublicSyncItems(prev => prev.filter(p => failedSet.has(p.id)));
                      setPendingPublicDeleteIds(prev => prev.filter(id => failedSet.has(id)));
                      const retryMsg = `Staff projection sync still failing for ${res.publicFailedIds.length} item(s) (${res.publicSyncErrorCode || 'sync-failed'}).`;
                      setPublicSyncWarning(retryMsg);
                      showError(new Error(res.publicSyncErrorMessage || retryMsg), retryMsg);
                    }
                  } finally {
                    setRetryingSync(false);
                  }
                }}
              >
                Retry Staff Sync
              </Button>
              <button
                type="button"
                onClick={() => setPublicSyncWarning(null)}
                className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 hover:underline px-1.5"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Prices Table */}
        {filtered.length === 0 ? (
          <div className="p-8">
            <EmptyState
              title="No Device Prices Found"
              description="No mobile models match your selected brand filter or search term."
              actionText="Add New Device"
              onAction={handleOpenAdd}
            />
          </div>
        ) : (
          <div className="overflow-x-auto min-w-0">
            <table className="w-full text-left text-xs min-w-[780px]">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider text-[10px] border-b border-slate-100 dark:border-slate-800 select-none">
                <tr>
                  <th rowSpan={2} className="py-2.5 px-4 align-middle">Item / Model</th>
                  <th className="pt-2.5 pb-1 px-4 border-b border-slate-200/70 dark:border-slate-700/70">MOP</th>
                  <th className="pt-2.5 pb-1 px-4 border-b border-slate-200/70 dark:border-slate-700/70">NLC</th>
                  <th rowSpan={2} className="py-2.5 px-4 align-middle">Status</th>
                  <th rowSpan={2} className="py-2.5 px-4 text-right align-middle sticky right-0 bg-slate-50 dark:bg-slate-800/95 z-10 shadow-[-6px_0_10px_-4px_rgba(0,0,0,0.08)]">Actions</th>
                </tr>
                <tr className="text-[9px] text-slate-400 dark:text-slate-500">
                  <th className="pb-2 pt-1 px-4 font-semibold">Old Price</th>
                  <th className="pb-2 pt-1 px-4 font-semibold">Old Price</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedPrices.map(item => {
                  const display = resolveCatalogDisplayFields(item);
                  const formatted = formatCatalogProduct(item);
                  const metaParts = [
                    formatted.brand,
                    formatted.variant,
                    formatted.category,
                    `Updated: ${formatDateIST(item.updatedAt)}`,
                  ].filter(Boolean);
                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3.5 px-4">
                        <span className="font-bold text-slate-900 dark:text-white" title={display.itemModel}>
                          {formatted.productName}
                        </span>
                        <span className="text-[10px] text-slate-400 block mt-0.5">
                          {metaParts.join(' • ')}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 font-extrabold text-slate-900 dark:text-white">
                        {formatOptionalINR(display.mopOldPrice)}
                      </td>

                      <td className="py-3.5 px-4 font-semibold text-slate-700 dark:text-slate-300">
                        {formatOptionalINR(display.nlcOldPrice)}
                      </td>

                      <td className="py-3.5 px-4">
                        <Badge variant={item.inStock !== false ? 'success' : 'neutral'} size="xs" dot>
                          {item.inStock !== false ? 'In Stock' : 'Out of Stock'}
                        </Badge>
                      </td>

                      <td className="py-3.5 px-4 text-right whitespace-nowrap sticky right-0 bg-white dark:bg-[#0F192C] z-10 shadow-[-6px_0_10px_-4px_rgba(0,0,0,0.08)]">
                        <div className="inline-flex items-center justify-end gap-1">
                          {item.priceHistory && item.priceHistory.length > 0 && (
                            <ActionButton
                              icon={History}
                              label="Price Revision History"
                              onClick={() => setHistoryModalItem(item)}
                              variant="ghost"
                            />
                          )}

                          <ActionButton
                            icon={Edit2}
                            label="Edit Price Item"
                            onClick={() => handleOpenEdit(item)}
                            variant="ghost"
                          />

                          <ActionButton
                            icon={Trash2}
                            label="Delete Price Item"
                            onClick={() => setDeleteConfirmPrice(item)}
                            variant="danger"
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {filtered.length > 0 && (
          <TablePagination
            currentPage={currentPage}
            totalItems={filtered.length}
            pageSize={pageSize}
            onPageChange={page => setCurrentPage(page)}
            onPageSizeChange={size => {
              setPageSize(size);
              setCurrentPage(1);
            }}
          />
        )}
      </Card>

      {/* Add Price Item Modal */}
      <Modal
        isOpen={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="Add Device Price to Catalog"
        subtitle="Add a model with MOP Old Price (Staff-visible) and NLC Old Price (Admin-only)"
      >
        <form onSubmit={handleSaveNewPrice} className="space-y-4">
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-xl font-medium">
              {errorMsg}
            </div>
          )}

          <Input
            label="Item / Model *"
            required
            value={formData.itemModel}
            onChange={e => setFormData({ ...formData, itemModel: e.target.value })}
            placeholder="e.g. APPLE:IPHONE 15 128 BLACK:MOBILES"
          />

          <Select
            label="Brand Category"
            value={formData.brand}
            onChange={e => setFormData({ ...formData, brand: e.target.value })}
          >
            {['Apple', 'Vivo', 'Oppo', 'Samsung', 'OnePlus', 'Xiaomi', 'Realme', 'Motorola', 'Other'].map(b => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </Select>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="MOP → Old Price (₹)"
              type="number"
              min="0"
              value={formData.mopOldPrice}
              onChange={e => setFormData({ ...formData, mopOldPrice: e.target.value })}
              placeholder="Leave blank if unavailable"
            />
            <Input
              label="NLC → Old Price (₹)"
              type="number"
              min="0"
              value={formData.nlcOldPrice}
              onChange={e => setFormData({ ...formData, nlcOldPrice: e.target.value })}
              placeholder="Leave blank if unavailable"
            />
          </div>

          <div className="flex items-center space-x-2">
            <input
              type="checkbox"
              id="inStockCheck"
              checked={formData.inStock}
              onChange={e => setFormData({ ...formData, inStock: e.target.checked })}
              className="w-4 h-4 rounded text-brand-500 focus:ring-brand-500 border-slate-300"
            />
            <label htmlFor="inStockCheck" className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              In Stock / Available for Sale
            </label>
          </div>

          <div className="flex justify-end space-x-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={() => setAddModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              type="submit"
              loading={submitting}
            >
              Save Price Item
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Price Item Modal */}
      <Modal
        isOpen={editModalOpen}
        onClose={() => setEditModalOpen(false)}
        title="Update Device Price"
        subtitle={selectedPrice && <span>Item ID: {selectedPrice.id}</span>}
      >
        <form onSubmit={handleUpdatePrice} className="space-y-4">
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-xl font-medium">
              {errorMsg}
            </div>
          )}

          <Input
            label="Item / Model *"
            required
            value={formData.itemModel}
            onChange={e => setFormData({ ...formData, itemModel: e.target.value })}
          />

          <Select
            label="Brand Category"
            value={formData.brand}
            onChange={e => setFormData({ ...formData, brand: e.target.value })}
          >
            {['Apple', 'Vivo', 'Oppo', 'Samsung', 'OnePlus', 'Xiaomi', 'Realme', 'Motorola', 'Other'].map(b => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </Select>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="MOP → Old Price (₹)"
              type="number"
              min="0"
              value={formData.mopOldPrice}
              onChange={e => setFormData({ ...formData, mopOldPrice: e.target.value })}
              placeholder="Leave blank if unavailable"
            />
            <Input
              label="NLC → Old Price (₹)"
              type="number"
              min="0"
              value={formData.nlcOldPrice}
              onChange={e => setFormData({ ...formData, nlcOldPrice: e.target.value })}
              placeholder="Leave blank if unavailable"
            />
          </div>

          <div className="flex items-center space-x-2">
            <input
              type="checkbox"
              id="editInStockCheck"
              checked={formData.inStock}
              onChange={e => setFormData({ ...formData, inStock: e.target.checked })}
              className="w-4 h-4 rounded text-brand-500 focus:ring-brand-500 border-slate-300"
            />
            <label htmlFor="editInStockCheck" className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              In Stock / Available for Sale
            </label>
          </div>

          <div className="flex justify-end space-x-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={() => setEditModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              type="submit"
              loading={submitting}
            >
              Update Price
            </Button>
          </div>
        </form>
      </Modal>

      {/* Price Revision History Modal */}
      <Modal
        isOpen={Boolean(historyModalItem)}
        onClose={() => setHistoryModalItem(null)}
        title="Price Revision History"
        subtitle={historyModalItem && <span>{resolveCatalogDisplayFields(historyModalItem).itemModel}</span>}
      >
        <div className="space-y-3">
          <p className="text-xs text-slate-500">
            Audit history of past price revisions and updates for this device.
          </p>

          <div className="divide-y divide-slate-100 dark:divide-[#24344D] border border-slate-100 dark:border-[#24344D] rounded-xl overflow-hidden">
            {historyModalItem?.priceHistory?.map((entry, idx) => {
              const mopVal = entry.mopOldPrice !== undefined ? entry.mopOldPrice : entry.sellingPrice;
              const nlcVal = entry.nlcOldPrice !== undefined ? entry.nlcOldPrice : entry.purchasePrice;
              return (
                <div key={idx} className="p-3 flex items-center justify-between text-xs bg-white dark:bg-[#0F192C]">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-[#E8EEF8]">
                      MOP: {formatOptionalINR(mopVal)}{' '}
                      <span className="text-[11px] text-slate-400 font-normal">
                        (NLC: {formatOptionalINR(nlcVal)})
                      </span>
                    </p>
                    <p className="text-[10px] text-slate-400 mt-0.5">
                      Updated by {entry.updatedBy || 'Administrator'}
                    </p>
                  </div>
                  <Badge variant="neutral" size="xs">
                    {formatDateIST(entry.date)}
                  </Badge>
                </div>
              );
            })}
          </div>
        </div>
      </Modal>

      {/* Bulk Excel Import Modal */}
      <Modal
        isOpen={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title="Bulk Import Mobile Prices from Excel"
        subtitle="Upload an .xls or .xlsx file matching the 3-column MOP / NLC template"
      >
        <div className="space-y-4">
          <div className="p-3 bg-blue-50/60 dark:bg-blue-950/40 rounded-xl border border-blue-100 dark:border-blue-900 text-xs text-blue-800 dark:text-blue-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="font-bold">Supported Excel Structure (3 header rows, data from Row 4):</p>
              <p className="text-[11px] mt-0.5">
                Item/Model &nbsp;|&nbsp; MOP → Old Price &nbsp;|&nbsp; NLC → Old Price
              </p>
            </div>
            <Button
              variant="outline"
              size="xs"
              icon={Download}
              onClick={handleDownloadSampleTemplate}
            >
              Download Sample Excel Template
            </Button>
          </div>

          {importError && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-xl font-medium">
              {importError}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Select Spreadsheet File (.xls, .xlsx)
            </label>
            <input
              type="file"
              accept=".xls,.xlsx"
              onChange={handleFileChange}
              className="w-full text-xs text-slate-500 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-brand-50 file:text-brand-700 hover:file:bg-brand-100"
            />
            {importFileName && (
              <p className="text-[11px] text-slate-500 mt-1">Selected: {importFileName}</p>
            )}
          </div>

          {importPreview && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="success" size="sm">
                  Valid (New): {importPreview.validRows.length}
                </Badge>
                <Badge variant="warning" size="sm">
                  Duplicates: {importPreview.duplicateRows.length}
                </Badge>
                <Badge variant={importPreview.invalidRows.length > 0 ? 'danger' : 'neutral'} size="sm">
                  Invalid: {importPreview.invalidRows.length}
                </Badge>
              </div>

              {importPreview.duplicateRows.length > 0 && (
                <label className="flex items-center gap-2 text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 p-2.5 rounded-xl border border-amber-200 dark:border-amber-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={overwriteDuplicates}
                    onChange={e => setOverwriteDuplicates(e.target.checked)}
                    className="w-4 h-4 rounded text-brand-500"
                  />
                  <span>
                    Overwrite existing catalog prices for {importPreview.duplicateRows.length} duplicate item(s)
                  </span>
                </label>
              )}

              {importPreview.invalidRows.length > 0 && (
                <div className="p-2.5 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-xl max-h-28 overflow-y-auto space-y-1">
                  <p className="text-[11px] font-bold text-rose-700 dark:text-rose-300">
                    Row Validation Errors (rejected):
                  </p>
                  {importPreview.invalidRows.map((err, i) => (
                    <p key={i} className="text-[11px] text-rose-600 dark:text-rose-400">
                      Row {err.rowNumber} ({err.rawItemModel}): {err.reason}
                    </p>
                  ))}
                </div>
              )}

              {(importPreview.validRows.length > 0 || importPreview.duplicateRows.length > 0) && (
                <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden max-h-48 overflow-y-auto">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500 font-bold uppercase text-[10px]">
                      <tr>
                        <th className="py-2 px-3">Row</th>
                        <th className="py-2 px-3">Item / Model</th>
                        <th className="py-2 px-3">MOP Old</th>
                        <th className="py-2 px-3">NLC Old</th>
                        <th className="py-2 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {[...importPreview.validRows, ...importPreview.duplicateRows].slice(0, 50).map(r => (
                        <tr key={r.rowNumber} className="bg-white dark:bg-[#0F192C]">
                          <td className="py-1.5 px-3 text-slate-400">{r.rowNumber}</td>
                          <td className="py-1.5 px-3 font-medium text-slate-800 dark:text-slate-200">{r.itemModel}</td>
                          <td className="py-1.5 px-3 font-semibold">{formatOptionalINR(r.mopOldPrice)}</td>
                          <td className="py-1.5 px-3 text-slate-600 dark:text-slate-300">{formatOptionalINR(r.nlcOldPrice)}</td>
                          <td className="py-1.5 px-3">
                            {r.isDuplicate ? (
                              <span className="text-amber-600 font-semibold">Duplicate</span>
                            ) : (
                              <span className="text-emerald-600 font-semibold">Valid</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end space-x-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setImportModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={itemsToImport.length === 0}
              loading={importLoading}
              onClick={handleExecuteImport}
            >
              Import {itemsToImport.length} Models
            </Button>
          </div>
        </div>
      </Modal>

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        isOpen={Boolean(deleteConfirmPrice)}
        onClose={() => setDeleteConfirmPrice(null)}
        onConfirm={handleDeletePrice}
        title="Delete Mobile Price Item"
        message={
          deleteConfirmPrice && (
            <span>
              Are you sure you want to permanently delete{' '}
              <strong className="text-slate-900 dark:text-white">
                {resolveCatalogDisplayFields(deleteConfirmPrice).itemModel}
              </strong>{' '}
              from the price catalog?
            </span>
          )
        }
        confirmText="Delete Price Item"
        isDestructive
        loading={submitting}
      />
    </div>
  );
};
