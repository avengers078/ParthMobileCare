import React, { useEffect, useState } from 'react';
import {
  Settings,
  Store,
  MapPin,
  Clock,
  Phone,
  Mail,
  Shield,
  Save,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Navigation,
  Building2,
  Plus,
  Edit2,
  Trash2,
} from 'lucide-react';
import { ApiService } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useExitConfirmation } from '../context/ExitConfirmationContext';
import { Card } from '../components/common/Card';
import { Button } from '../components/common/Button';
import { Input } from '../components/common/Input';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import { ShopConfig, Branch, User } from '../types';
import { getFriendlyAdminErrorMessage } from '../utils/errorHandler';
import { MAX_CONFIGURED_BRANCHES, validateBranchGeofence } from '../utils/staffValidation';

export const SettingsPage: React.FC = () => {
  const { currentUser } = useAuth();
  const { showSuccess, showError } = useToast();
  const { registerUnsavedChanges, clearUnsavedChanges } = useExitConfirmation();
  const cachedConfig = ApiService.getStaleCache<ShopConfig>('shopConfig');
  const initialConfig: ShopConfig = cachedConfig ?? {
    shopName: 'Parth Mobile Care',
    tagline: 'Your Trusted Smartphone Store',
    shopAddress: 'Parth Mobile Care, Ahmedabad, Gujarat',
    phone: '+91 98765 43210',
    alternatePhone: '+91 98765 43211',
    email: 'info@parthmobilecare.com',
    gstNumber: '24ABCDE1234F1Z5',
    latitude: 23.032588,
    longitude: 72.661115,
    allowedRadiusMeters: 30,
    openingTime: '10:00',
    closingTime: '21:00',
  };
  const initialConfigRef = React.useRef<string>(cachedConfig ? JSON.stringify(cachedConfig) : '');

  const [config, setConfig] = useState<ShopConfig>(initialConfig);

  const [loading, setLoading] = useState(!cachedConfig);
  const [saving, setSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Centralized Store Branches (Max 3)
  const [branches, setBranches] = useState<Branch[]>(() => ApiService.getStaleCache<Branch[]>('branches') ?? []);
  const [staffUsers, setStaffUsers] = useState<User[]>(() => ApiService.getStaleCache<User[]>('users') ?? []);
  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [branchSaving, setBranchSaving] = useState(false);
  const [branchError, setBranchError] = useState('');
  const [branchForm, setBranchForm] = useState({
    branchName: '',
    completeAddress: '',
    city: '',
    state: '',
    pinCode: '',
    latitude: '',
    longitude: '',
    allowedRadiusMeters: '50',
    isActive: true,
  });

  const loadSettings = async () => {
    if (!cachedConfig) setLoading(true);
    try {
      const data = await ApiService.getShopConfig();
      if (data) {
        setConfig(data);
        initialConfigRef.current = JSON.stringify(data);
      }
    } catch (err) {
      console.warn('Shop config load error:', err);
      showError(err, 'We could not load shop settings. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSettings();
    const unsubBranches = ApiService.subscribeToBranches(
      liveBranches => setBranches(liveBranches),
      () => {}
    );
    ApiService.getBranches().then(b => setBranches(b)).catch(() => {});
    ApiService.getUsers().then(u => setStaffUsers(u)).catch(() => {});
    return () => {
      unsubBranches();
      clearUnsavedChanges();
    };
  }, []);

  const openAddBranchModal = (prefillFromShopConfig = false) => {
    setEditingBranch(null);
    setBranchForm({
      branchName: prefillFromShopConfig ? (config.shopName || '') : '',
      completeAddress: prefillFromShopConfig ? (config.shopAddress || '') : '',
      city: '',
      state: '',
      pinCode: '',
      latitude: prefillFromShopConfig && config.latitude ? String(config.latitude) : '',
      longitude: prefillFromShopConfig && config.longitude ? String(config.longitude) : '',
      allowedRadiusMeters: String(config.allowedRadiusMeters || 50),
      isActive: true,
    });
    setBranchError('');
    setBranchModalOpen(true);
  };

  const openEditBranchModal = (b: Branch) => {
    setEditingBranch(b);
    setBranchForm({
      branchName: b.branchName,
      completeAddress: b.completeAddress,
      city: b.city,
      state: b.state,
      pinCode: b.pinCode,
      latitude: b.latitude !== undefined ? String(b.latitude) : '',
      longitude: b.longitude !== undefined ? String(b.longitude) : '',
      allowedRadiusMeters: String(b.allowedRadiusMeters ?? config.allowedRadiusMeters ?? 50),
      isActive: b.isActive,
    });
    setBranchError('');
    setBranchModalOpen(true);
  };

  const handleSaveBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = branchForm.branchName.trim();
    const addr = branchForm.completeAddress.trim();
    const city = branchForm.city.trim();
    const state = branchForm.state.trim();
    const pin = branchForm.pinCode.trim();

    if (name.length < 2) return setBranchError('Branch name must be at least 2 characters.');
    if (addr.length < 5) return setBranchError('Complete branch address is required.');
    if (city.length < 2) return setBranchError('City is required.');
    if (state.length < 2) return setBranchError('State is required.');
    if (!/^\d{6}$/.test(pin)) return setBranchError('PIN code must be a valid 6-digit number.');
    const geoCheck = validateBranchGeofence(
      branchForm.latitude,
      branchForm.longitude,
      branchForm.allowedRadiusMeters
    );
    if (!geoCheck.valid) return setBranchError(geoCheck.error || 'Valid branch GPS coordinates and radius are required.');

    setBranchSaving(true);
    setBranchError('');
    try {
      const id = editingBranch?.id || '';
      await ApiService.saveBranch(
        {
          id,
          branchName: name,
          completeAddress: addr,
          city,
          state,
          pinCode: pin,
          latitude: geoCheck.value.latitude,
          longitude: geoCheck.value.longitude,
          allowedRadiusMeters: geoCheck.value.allowedRadiusMeters,
          isActive: branchForm.isActive,
          createdAt: editingBranch?.createdAt,
        },
        currentUser ? { id: currentUser.id, name: currentUser.name } : undefined
      );
      showSuccess(editingBranch ? `Branch "${name}" updated.` : `Branch "${name}" created.`);
      setBranchModalOpen(false);
    } catch (err: any) {
      setBranchError(getFriendlyAdminErrorMessage(err, err?.message || 'Unable to save branch.'));
    } finally {
      setBranchSaving(false);
    }
  };

  const handleDeleteBranch = async (b: Branch) => {
    try {
      await ApiService.deleteBranch(b.id, currentUser ? { id: currentUser.id, name: currentUser.name } : undefined);
      showSuccess(`Branch "${b.branchName}" removed.`);
    } catch (err: any) {
      showError(err, err?.message || 'Unable to delete branch.');
    }
  };

  // Track unsaved configuration changes
  useEffect(() => {
    if (!initialConfigRef.current || loading) return;
    const isDirty = JSON.stringify(config) !== initialConfigRef.current;
    registerUnsavedChanges('shop_settings', isDirty);
  }, [config, loading, registerUnsavedChanges]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg('');
    setSuccessMsg('');

    // Validation
    const lat = Number(config.latitude);
    const lng = Number(config.longitude);
    const radius = Number(config.allowedRadiusMeters);

    if (isNaN(lat) || lat < -90 || lat > 90) {
      setErrorMsg('Invalid latitude. Must be a valid number between -90 and 90.');
      setSaving(false);
      return;
    }

    if (isNaN(lng) || lng < -180 || lng > 180) {
      setErrorMsg('Invalid longitude. Must be a valid number between -180 and 180.');
      setSaving(false);
      return;
    }

    if (isNaN(radius) || radius <= 0 || radius > 5000) {
      setErrorMsg('Allowed radius must be between 1 and 5000 meters.');
      setSaving(false);
      return;
    }

    try {
      const payload: ShopConfig = {
        shopName: config.shopName?.trim() || 'Parth Mobile Care',
        tagline: config.tagline?.trim() || '',
        shopAddress: config.shopAddress?.trim() || '',
        phone: config.phone?.trim() || '',
        alternatePhone: config.alternatePhone?.trim() || '',
        email: config.email?.trim() || 'info@parthmobilecare.com',
        gstNumber: config.gstNumber?.trim() || '',
        latitude: lat,
        longitude: lng,
        allowedRadiusMeters: radius,
        openingTime: config.openingTime?.trim() || '10:00',
        closingTime: config.closingTime?.trim() || '21:00',
        _syncedAt: new Date().toISOString(),
      };

      await ApiService.saveShopConfig(payload, {
        id: currentUser?.id || 'admin',
        name: currentUser?.name || 'Administrator',
      });
      initialConfigRef.current = JSON.stringify(payload);
      clearUnsavedChanges();
      showSuccess('Shop settings and store location updated successfully.');
      setSuccessMsg('Shop settings and store location updated successfully.');
      setTimeout(() => setSuccessMsg(''), 5000);
    } catch (err: any) {
      const friendly = getFriendlyAdminErrorMessage(
        err,
        'We could not save your shop settings. Please try again.',
        { module: 'SettingsPage', action: 'saveShopConfig' }
      );
      setErrorMsg(friendly);
      showError(err, friendly);
    } finally {
      setSaving(false);
    }
  };

  const openInGoogleMaps = () => {
    if (config.latitude && config.longitude) {
      window.open(
        `https://www.google.com/maps/search/?api=1&query=${config.latitude},${config.longitude}`,
        '_blank'
      );
    }
  };

  return (
    <div className="space-y-6 min-w-0">
      {/* Top Banner */}
      <Card
        title="Store & Geofence Settings"
        subtitle="Configure business profile, operational hours, and GPS geofence validation coordinates for staff mobile attendance"
      />

      {successMsg && (
        <div className="p-4 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 rounded-2xl text-xs text-emerald-800 dark:text-emerald-200 flex items-center space-x-2.5 animate-in fade-in duration-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span className="font-medium">{successMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-4 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 rounded-2xl text-xs text-rose-800 dark:text-rose-200 flex items-center space-x-2.5 animate-in fade-in duration-200">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span className="font-medium">{errorMsg}</span>
        </div>
      )}

      {loading ? (
        <Card>
          <div className="p-12 text-center">
            <div className="w-8 h-8 border-2 border-brand-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
            <p className="text-xs text-slate-500">Loading shop configuration...</p>
          </div>
        </Card>
      ) : (
        <form onSubmit={handleSave} className="space-y-6">
          {/* Business Profile */}
          <Card
            title="Business Identity & Contact"
            subtitle="Details displayed on invoices, export sheets, and customer communications"
          >
            <div className="space-y-4 pt-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="Store Legal Name"
                  required
                  value={config.shopName}
                  onChange={e => setConfig({ ...config, shopName: e.target.value })}
                  placeholder="Parth Mobile Care"
                />
                <Input
                  label="Tagline / Slogan"
                  value={config.tagline || ''}
                  onChange={e => setConfig({ ...config, tagline: e.target.value })}
                  placeholder="Your Trusted Smartphone Store"
                />
              </div>

              <Input
                label="Physical Store Address"
                required
                value={config.shopAddress}
                onChange={e => setConfig({ ...config, shopAddress: e.target.value })}
                placeholder="Main Market Road, Near City Center, Surat, Gujarat - 395001"
              />

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Input
                  label="Primary Phone"
                  required
                  value={config.phone}
                  onChange={e => setConfig({ ...config, phone: e.target.value })}
                  placeholder="+91 98765 43210"
                />
                <Input
                  label="Alternate Phone"
                  value={config.alternatePhone || ''}
                  onChange={e => setConfig({ ...config, alternatePhone: e.target.value })}
                  placeholder="+91 98765 43211"
                />
                <Input
                  label="Store Official Email"
                  type="email"
                  value={config.email || ''}
                  onChange={e => setConfig({ ...config, email: e.target.value })}
                  placeholder="info@parthmobilecare.com"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="GSTIN Number"
                  value={config.gstNumber || ''}
                  onChange={e => setConfig({ ...config, gstNumber: e.target.value })}
                  placeholder="24ABCDE1234F1Z5"
                  helper="Format: 15 alphanumeric characters (24 for Gujarat state)"
                />
              </div>
            </div>
          </Card>

          {/* Operating Hours */}
          <Card
            title="Store Operating Hours"
            subtitle="Standard operating shifts used for attendance punctuality and reporting"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <Input
                label="Opening / Shift Start Time (24h HH:mm)"
                value={config.openingTime || '10:00'}
                onChange={e => setConfig({ ...config, openingTime: e.target.value })}
                placeholder="10:00"
                icon={Clock}
                helper="Staff punching in after this time will be flagged as late"
              />
              <Input
                label="Closing / Shift End Time (24h HH:mm)"
                value={config.closingTime || '21:00'}
                onChange={e => setConfig({ ...config, closingTime: e.target.value })}
                placeholder="21:00"
                icon={Clock}
                helper="Standard shop closing time for shift completion"
              />
            </div>
          </Card>

          {/* Geofence Parameters */}
          <Card
            title="Attendance Geofence Coordinates"
            subtitle="GPS parameters required by staff mobile application to validate physical shop presence during Punch In"
            headerAction={
              <Button
                variant="outline"
                size="xs"
                icon={ExternalLink}
                onClick={openInGoogleMaps}
                type="button"
              >
                View on Google Maps
              </Button>
            }
          >
            <div className="space-y-4 pt-2">
              <div className="p-3.5 bg-blue-50/70 dark:bg-blue-950/40 rounded-xl border border-blue-100 dark:border-blue-900/40 text-xs text-blue-800 dark:text-blue-300 flex items-start space-x-2.5">
                <Navigation className="w-4 h-4 text-brand-500 shrink-0 mt-0.5" />
                <span>
                  The mobile app computes the Haversine distance between the staff device's GPS fix and these coordinates.
                  If the calculated distance exceeds the allowed radius, Punch In is rejected.
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Input
                  label="Store Latitude"
                  type="number"
                  step="any"
                  required
                  value={config.latitude}
                  onChange={e => setConfig({ ...config, latitude: Number(e.target.value) })}
                  icon={MapPin}
                />
                <Input
                  label="Store Longitude"
                  type="number"
                  step="any"
                  required
                  value={config.longitude}
                  onChange={e => setConfig({ ...config, longitude: Number(e.target.value) })}
                  icon={MapPin}
                />
                <Input
                  label="Allowed Radius (Meters)"
                  type="number"
                  min="5"
                  max="5000"
                  required
                  value={config.allowedRadiusMeters}
                  onChange={e => setConfig({ ...config, allowedRadiusMeters: Number(e.target.value) })}
                  helper="Recommended: 50–100m to account for GPS drift"
                />
              </div>
            </div>
          </Card>

          {/* Form Action Footer Card */}
          <div className="bg-white dark:bg-[#0F192C] p-5 sm:p-6 rounded-2xl border border-slate-200/80 dark:border-[#24344D] shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3 text-slate-500 dark:text-[#94A3B8] text-xs">
              <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-[#17243A] text-brand-600 dark:text-blue-400 flex items-center justify-center shrink-0 border border-blue-100 dark:border-blue-900/40">
                <Store className="w-4 h-4" />
              </div>
              <p className="leading-relaxed">
                Updating these parameters immediately synchronizes store address, invoice metadata, and live GPS geofence rules across all staff mobile applications.
              </p>
            </div>
            <div className="w-full sm:w-auto shrink-0 flex items-center justify-end">
              <Button
                type="submit"
                variant="primary"
                size="lg"
                icon={Save}
                loading={saving}
                disabled={saving}
                className="w-full sm:w-auto h-11 px-7 text-sm font-bold shadow-md shadow-[#194D9C]/20"
              >
                {saving ? 'Saving Configuration...' : 'Save Configuration'}
              </Button>
            </div>
          </div>
        </form>
      )}

      {/* Centralized Store Branches (Max 3) */}
      <Card
        title="Store Branches"
        subtitle={`Centralized branch directory & geofences (${branches.length}/${MAX_CONFIGURED_BRANCHES} configured) used across Staff Management and attendance`}
        headerAction={
          branches.length < MAX_CONFIGURED_BRANCHES ? (
            <div className="flex items-center gap-2">
              {!branches.some(b => b.id === 'branch_1') && Boolean(config.latitude && config.longitude) && (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => openAddBranchModal(true)}
                >
                  Initialize Branch 1 from Shop Settings
                </Button>
              )}
              <Button
                type="button"
                variant="primary"
                size="xs"
                icon={Plus}
                onClick={() => openAddBranchModal(false)}
              >
                Add Branch
              </Button>
            </div>
          ) : (
            <Badge variant="info" size="sm">3 / 3 Branches Configured</Badge>
          )
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {(['branch_1', 'branch_2', 'branch_3'] as const).map((slotId, slotIdx) => {
            const branch = branches.find(b => b.id === slotId);
            if (!branch) {
              return (
                <div
                  key={slotId}
                  className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-[#17243A]/30 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                        Branch {slotIdx + 1} ({slotId})
                      </span>
                      <Badge variant="neutral" size="sm">Not Configured</Badge>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Slot is available. Configure store address and GPS geofence coordinates.
                    </p>
                  </div>
                  <div className="flex justify-end pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      icon={Plus}
                      onClick={() => openAddBranchModal(slotId === 'branch_1' && Boolean(config.latitude && config.longitude))}
                    >
                      Configure Slot
                    </Button>
                  </div>
                </div>
              );
            }

            const assignedStaff = staffUsers.filter(u => u.branchId === branch.id && u.role !== 'admin');
            const hasGeo = typeof branch.latitude === 'number' && typeof branch.longitude === 'number';

            return (
              <div
                key={branch.id}
                className="p-4 rounded-xl border border-slate-200/80 dark:border-[#24344D] bg-slate-50/70 dark:bg-[#17243A]/60 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Building2 className="w-4 h-4 text-brand-500 shrink-0" />
                      <h4 className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {branch.branchName}
                      </h4>
                    </div>
                    <Badge variant={branch.isActive ? 'success' : 'neutral'} size="sm">
                      {branch.isActive ? 'Active' : 'Inactive'}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {branch.completeAddress}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {branch.city}, {branch.state} — {branch.pinCode}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                    {hasGeo
                      ? `${branch.latitude?.toFixed(6)}, ${branch.longitude?.toFixed(6)} • ${branch.allowedRadiusMeters ?? 50}m`
                      : 'Geofence coordinates not set'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Assigned Staff: <span className="font-semibold text-slate-700 dark:text-slate-200">{assignedStaff.length}</span>
                    {assignedStaff.length > 0 && ` (${assignedStaff.slice(0, 3).map(s => s.name).join(', ')}${assignedStaff.length > 3 ? ` +${assignedStaff.length - 3}` : ''})`}
                  </p>
                  <p className="text-[10px] font-mono text-slate-400">Slot ID: {branch.id}</p>
                </div>
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-[#24344D]">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    icon={Edit2}
                    onClick={() => openEditBranchModal(branch)}
                  >
                    Edit
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    icon={Trash2}
                    onClick={() => handleDeleteBranch(branch)}
                    className="text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                  >
                    Delete
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Modal
        isOpen={branchModalOpen}
        onClose={() => setBranchModalOpen(false)}
        title={editingBranch ? `Edit Branch — ${editingBranch.branchName}` : 'Add Store Branch'}
        subtitle="Official branch address and GPS geofence are shared across Admin Dashboard and Staff Mobile App."
      >
        <form onSubmit={handleSaveBranch} className="space-y-3.5">
          {branchError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {branchError}
            </div>
          )}
          <Input
            label="Branch Name"
            required
            value={branchForm.branchName}
            onChange={e => setBranchForm({ ...branchForm, branchName: e.target.value })}
            placeholder="e.g. Nikol Main Branch"
          />
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Complete Address <span className="text-rose-500 ml-0.5">*</span>
            </label>
            <textarea
              required
              rows={2}
              value={branchForm.completeAddress}
              onChange={e => setBranchForm({ ...branchForm, completeAddress: e.target.value })}
              placeholder="Shop no., building, road, landmark..."
              className="w-full px-3.5 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              label="City"
              required
              value={branchForm.city}
              onChange={e => setBranchForm({ ...branchForm, city: e.target.value })}
            />
            <Input
              label="State"
              required
              value={branchForm.state}
              onChange={e => setBranchForm({ ...branchForm, state: e.target.value })}
            />
            <Input
              label="PIN Code"
              required
              maxLength={6}
              value={branchForm.pinCode}
              onChange={e => setBranchForm({ ...branchForm, pinCode: e.target.value.replace(/\D/g, '') })}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              label="Latitude"
              type="number"
              step="any"
              required
              placeholder="e.g. 23.032588"
              value={branchForm.latitude}
              onChange={e => setBranchForm({ ...branchForm, latitude: e.target.value })}
            />
            <Input
              label="Longitude"
              type="number"
              step="any"
              required
              placeholder="e.g. 72.661115"
              value={branchForm.longitude}
              onChange={e => setBranchForm({ ...branchForm, longitude: e.target.value })}
            />
            <Input
              label="Allowed Radius (m)"
              type="number"
              min="5"
              max="5000"
              required
              value={branchForm.allowedRadiusMeters}
              onChange={e => setBranchForm({ ...branchForm, allowedRadiusMeters: e.target.value })}
            />
          </div>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={branchForm.isActive}
              onChange={e => setBranchForm({ ...branchForm, isActive: e.target.checked })}
              className="rounded border-slate-300 text-brand-500"
            />
            <span>Branch is Active (available for new staff assignments)</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setBranchModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={branchSaving}>
              {editingBranch ? 'Save Branch' : 'Create Branch'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
