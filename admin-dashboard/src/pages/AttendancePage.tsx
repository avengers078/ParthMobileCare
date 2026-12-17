import React, { useEffect, useState, useMemo } from 'react';
import { onSnapshot, query, collection, orderBy, limit, doc, updateDoc } from 'firebase/firestore';
import { getDownloadURL, ref } from 'firebase/storage';
import { db, storage, auth, FIRESTORE_COLLECTIONS } from '../services/firebase';
import { CloudinaryService } from '../services/cloudinaryService';
import {
  CalendarCheck,
  Search,
  Filter,
  Clock,
  MapPin,
  ShieldCheck,
  AlertTriangle,
  Edit3,
  CheckCircle,
  XCircle,
  RotateCcw,
} from 'lucide-react';
import { ApiService } from '../services/api';
import { useToast } from '../context/ToastContext';
import {
  Modal,
  Badge,
  EmptyState,
  StatCard,
  Button,
  ActionButton,
  Input,
  Select,
  Card,
  ExportDropdown,
  TablePagination,
  RefreshButton,
  ISTDateInput,
} from '../components/common';
import { useAuth } from '../context/AuthContext';
import { AttendanceRecord, User, AttendanceStatus, LeaveRequest } from '../types';
import { LEAVE_TYPE_LABELS, mergeApprovedLeavesIntoAttendance } from '../utils/leaveUtils';
import { NavigationParams } from '../utils/notificationRouter';
import { getFriendlyAdminErrorMessage } from '../utils/errorHandler';
import { formatDateIST, getISTDateString, shiftISTDateString, validateDateRange } from '../utils/dateUtils';
import { DEFAULT_PAGE_SIZE, paginateItems } from '../utils/pagination';

export function formatLocalDate(date: Date = new Date()): string {
  return getISTDateString(date);
}

export function getAttendanceQuickPresetRange(
  type: 'all' | 'today' | 'yesterday' | 'week' | 'month',
  referenceDate: Date = new Date()
): { dateMode: 'single' | 'range' | 'all'; selectedDate?: string; startDate?: string; endDate?: string } {
  const todayStr = getISTDateString(referenceDate);
  if (type === 'all') {
    return { dateMode: 'all' };
  }
  if (type === 'today') {
    return { dateMode: 'single', selectedDate: todayStr };
  }
  if (type === 'yesterday') {
    return { dateMode: 'single', selectedDate: shiftISTDateString(todayStr, -1) };
  }
  if (type === 'week') {
    const [y, m, d] = todayStr.split('-').map(Number);
    const dayOfWeek = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    return { dateMode: 'range', startDate: shiftISTDateString(todayStr, diffToMonday), endDate: todayStr };
  }
  return { dateMode: 'range', startDate: `${todayStr.slice(0, 7)}-01`, endDate: todayStr };
}

export function resolveActiveAttendancePreset(params: {
  dateMode: 'single' | 'range' | 'all';
  selectedDate: string;
  startDate: string;
  endDate: string;
  referenceDate?: Date;
}): 'all' | 'today' | 'yesterday' | 'week' | 'month' | 'custom' {
  const ref = params.referenceDate || new Date();
  if (params.dateMode === 'all') return 'all';

  if (params.dateMode === 'single') {
    if (params.selectedDate === getAttendanceQuickPresetRange('today', ref).selectedDate) return 'today';
    if (params.selectedDate === getAttendanceQuickPresetRange('yesterday', ref).selectedDate) return 'yesterday';
    return 'custom';
  }

  const weekRange = getAttendanceQuickPresetRange('week', ref);
  if (params.startDate === weekRange.startDate && params.endDate === weekRange.endDate) return 'week';

  const monthRange = getAttendanceQuickPresetRange('month', ref);
  if (params.startDate === monthRange.startDate && params.endDate === monthRange.endDate) return 'month';

  return 'custom';
}

interface AttendancePageProps {
  initialParams?: NavigationParams | null;
  onClearParams?: () => void;
}

export const AttendancePage: React.FC<AttendancePageProps> = ({ initialParams, onClearParams }) => {
  const { currentUser } = useAuth();
  const { showSuccess, showError } = useToast();
  const cachedRecords = ApiService.getStaleCache<AttendanceRecord[]>('attendance_300');
  const cachedUsers = ApiService.getStaleCache<User[]>('users');
  const hasCachedAttendance = Boolean(cachedRecords && cachedUsers);

  const [records, setRecords] = useState<AttendanceRecord[]>(() => cachedRecords ?? []);
  const [users, setUsers] = useState<User[]>(() => cachedUsers ?? []);
  const [loading, setLoading] = useState(!hasCachedAttendance);
  const [refreshing, setRefreshing] = useState(false);

  const getLocalDateString = () => formatLocalDate(new Date());

  // Filters: Default to 'all' so all attendance records are immediately visible
  const [dateMode, setDateMode] = useState<'single' | 'range' | 'all'>('all');
  const [selectedDate, setSelectedDate] = useState<string>(getLocalDateString);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [selectedStaffId, setSelectedStaffId] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [search, setSearch] = useState('');

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  // Manual Correction Modal
  const [correctionModalOpen, setCorrectionModalOpen] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<AttendanceRecord | null>(null);
  const [photoReviewRecord, setPhotoReviewRecord] = useState<AttendanceRecord | null>(null);
  const [photoUrls, setPhotoUrls] = useState<{ punchIn?: string; punchOut?: string }>({});
  const [correctionStatus, setCorrectionStatus] = useState<AttendanceStatus>('present');
  const [correctionPunchIn, setCorrectionPunchIn] = useState('');
  const [correctionPunchOut, setCorrectionPunchOut] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [correctionLoading, setCorrectionLoading] = useState(false);
  const [correctionError, setCorrectionError] = useState('');

  // Leave Requests State
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [leaveActionId, setLeaveActionId] = useState<string | null>(null);
  const [rejectLeaveModalReq, setRejectLeaveModalReq] = useState<LeaveRequest | null>(null);
  const [leaveRejectionReason, setLeaveRejectionReason] = useState('');

  const loadData = async (forceRefresh = false) => {
    if (forceRefresh && refreshing) return;
    if (forceRefresh) {
      setRefreshing(true);
    } else if (records.length === 0) {
      setLoading(true);
    }
    try {
      const [r, u] = await Promise.all([
        ApiService.getAttendanceRecords(300, forceRefresh),
        ApiService.getUsers(forceRefresh),
      ]);
      setRecords(r);
      setUsers(u);
      if (forceRefresh) {
        showSuccess('Attendance records updated successfully.');
      }
    } catch (err) {
      console.warn('Attendance load error:', err);
      showError(err, "We couldn't refresh the attendance records. Please try again.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadData();

    // Real-time Firestore sync listener for instant mobile punch detection & cache population
    const unsubscribe = ApiService.subscribeToAttendanceRecords(
      300,
      (liveRecords) => {
        setRecords(liveRecords);
        setLoading(false);
      },
      (err) => {
        console.warn('[AttendancePage] Real-time listener note:', err?.message);
      }
    );

    const unsubscribeLeaves = ApiService.subscribeToLeaveRequests(
      (liveLeaves) => {
        setLeaveRequests(liveLeaves);
      },
      (err) => {
        console.warn('[AttendancePage] Leave requests listener note:', err?.message);
      }
    );

    return () => {
      unsubscribe();
      unsubscribeLeaves();
    };
  }, []);

  useEffect(() => {
    if (!initialParams || loading) return;

    if (initialParams.staffId) {
      setSelectedStaffId(initialParams.staffId);
    }
    if (initialParams.date) {
      setDateMode('single');
      setSelectedDate(initialParams.date);
    }
    if (initialParams.recordId && records.length > 0) {
      const match = records.find(r => r.id === initialParams.recordId);
      if (match) {
        handleOpenCorrection(match);
      }
    }
    onClearParams?.();
  }, [initialParams, records, loading]);

  // Quick Date Shortcut Helpers
  const setQuickDate = (type: 'all' | 'today' | 'yesterday' | 'week' | 'month') => {
    const range = getAttendanceQuickPresetRange(type);
    setDateMode(range.dateMode);
    if (range.selectedDate !== undefined) setSelectedDate(range.selectedDate);
    if (range.startDate !== undefined) setStartDate(range.startDate);
    if (range.endDate !== undefined) setEndDate(range.endDate);
    setCurrentPage(1);
  };

  const activePreset = resolveActiveAttendancePreset({
    dateMode,
    selectedDate,
    startDate,
    endDate,
  });

  const handleOpenCorrection = (record: AttendanceRecord) => {
    setSelectedRecord(record);
    setCorrectionStatus(record.status);
    setCorrectionPunchIn(record.punchInTime || '');
    setCorrectionPunchOut(record.punchOutTime || '');
    setCorrectionReason('');
    setCorrectionError('');
    setCorrectionModalOpen(true);
  };

  const handleSaveCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRecord) return;
    if (!correctionReason.trim()) {
      setCorrectionError('A valid administrative reason is required for audit logs.');
      return;
    }

    setCorrectionLoading(true);
    try {
      await ApiService.correctAttendanceRecord(
        selectedRecord.id,
        {
          status: correctionStatus,
          punchInTime: correctionPunchIn || undefined,
          punchOutTime: correctionPunchOut || undefined,
          isLate: correctionStatus === 'late',
        },
        currentUser?.name || 'Administrator',
        correctionReason.trim()
      );
      showSuccess('Attendance correction saved successfully.');
      setCorrectionModalOpen(false);
      await loadData();
    } catch (err: any) {
      const friendly = getFriendlyAdminErrorMessage(
        err,
        'We could not save the attendance correction. Please try again.',
        { module: 'AttendancePage', action: 'correctAttendance' }
      );
      setCorrectionError(friendly);
      showError(err, friendly);
    } finally {
      setCorrectionLoading(false);
    }
  };

  const dateRangeError = useMemo(() => {
    if (dateMode !== 'range') return null;
    return validateDateRange(startDate, endDate).error ?? null;
  }, [dateMode, startDate, endDate]);

  useEffect(() => {
    let active = true;
    const loadPhotos = async () => {
      if (!photoReviewRecord) { setPhotoUrls({}); return; }
      const adminToken = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => '') : '';
      const resolvePhoto = async (photoPath?: string): Promise<string> => {
        if (!photoPath) return '';
        if (photoPath.startsWith('cloudinary_auth:')) {
          return CloudinaryService.getSignedAttendancePhotoUrl(photoPath, adminToken);
        }
        return getDownloadURL(ref(storage, photoPath)).catch(() => '');
      };
      const [punchIn, punchOut] = await Promise.all([
        resolvePhoto(photoReviewRecord.punchInFacePhotoPath),
        resolvePhoto(photoReviewRecord.punchOutFacePhotoPath),
      ]);
      if (active) setPhotoUrls({ punchIn, punchOut });
    };
    loadPhotos();
    return () => { active = false; };
  }, [photoReviewRecord]);

  const reviewPhotos = async (status: 'approved' | 'flagged') => {
    if (!photoReviewRecord) return;
    try {
      await updateDoc(doc(db, FIRESTORE_COLLECTIONS.ATTENDANCE, photoReviewRecord.id), {
        facePhotoReviewStatus: status,
        facePhotoReviewedAt: new Date().toISOString(),
        facePhotoReviewedBy: currentUser?.name || 'Administrator',
      });
      showSuccess(status === 'approved' ? 'Attendance photos approved.' : 'Attendance photos flagged for follow-up.');
      setPhotoReviewRecord(null);
      await loadData(true);
    } catch (err) {
      showError(err, 'Could not save the photo review.');
    }
  };

  const mergedRecords = useMemo(
    () => mergeApprovedLeavesIntoAttendance(records, leaveRequests),
    [records, leaveRequests]
  );

  const filtered = useMemo(() => {
    return mergedRecords.filter(r => {
      let matchDate = true;
      if (dateMode === 'single') {
        matchDate = !selectedDate || r.date === selectedDate;
      } else if (dateMode === 'range') {
        if (dateRangeError) return false;
        if (startDate && r.date < startDate) matchDate = false;
        if (endDate && r.date > endDate) matchDate = false;
      }
      const matchStaff = selectedStaffId === 'all' || r.userId === selectedStaffId;
      const matchStatus = selectedStatus === 'all' || r.status === selectedStatus;
      const matchSearch =
        !search.trim() ||
        r.userName.toLowerCase().includes(search.toLowerCase()) ||
        r.userId.toLowerCase().includes(search.toLowerCase()) ||
        r.date.includes(search);

      return matchDate && matchStaff && matchStatus && matchSearch;
    });
  }, [mergedRecords, dateMode, selectedDate, startDate, endDate, dateRangeError, selectedStaffId, selectedStatus, search]);

  const presentCount = filtered.filter(r => r.status === 'present').length;
  const lateCount = filtered.filter(r => r.status === 'late' || r.isLate).length;
  const halfDayCount = filtered.filter(r => r.status === 'half_day').length;
  const totalHoursSum = filtered.reduce((acc, r) => acc + (r.totalHours || 0), 0);

  // Paginated records
  const paginatedRecords = useMemo(
    () => paginateItems(filtered, currentPage, pageSize),
    [filtered, currentPage, pageSize]
  );

  // Export prepared data
  const exportData = useMemo(() => {
    return filtered.map(r => ({
      Staff_Name: r.userName,
      Staff_ID: r.userId,
      Date: formatDateIST(r.date),
      Status: r.status.toUpperCase(),
      Punch_In: r.punchInTime || '—',
      Punch_In_Distance: r.punchInCoords ? `${r.punchInCoords.distanceMeters}m` : '—',
      Punch_Out: r.punchOutTime || '—',
      Punch_Out_Distance: r.punchOutCoords ? `${r.punchOutCoords.distanceMeters}m` : '—',
      Total_Hours: r.totalHours || 0,
      Verification_Method: r.verificationMethod || 'device_binding',
      Audited_Correction: r.isCorrected ? 'YES' : 'NO',
      Correction_Reason: r.correctionReason || '—',
    }));
  }, [filtered]);

  const dateLabel =
    dateMode === 'single'
      ? selectedDate || 'All'
      : `${startDate || 'Start'}_to_${endDate || 'End'}`;

  return (
    <div className="space-y-6">
      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Present Records"
          value={presentCount}
          subtitle={`Out of ${filtered.length} matching entries`}
          icon={CalendarCheck}
          color="green"
        />
        <StatCard
          title="Late Arrivals"
          value={lateCount}
          subtitle="Store grace period exceeded"
          icon={AlertTriangle}
          color="amber"
        />
        <StatCard
          title="Half Day Shifts"
          value={halfDayCount}
          subtitle="Partial shifts completed"
          icon={Clock}
          color="purple"
        />
        <StatCard
          title="Duty Hours Logged"
          value={`${totalHoursSum.toFixed(1)} hrs`}
          subtitle={`Average: ${filtered.length > 0 ? (totalHoursSum / filtered.length).toFixed(1) : 0} hrs/record`}
          icon={ShieldCheck}
          color="blue"
        />
      </div>

      {/* Filter and Control Card */}
      <Card noPadding>
        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            {/* Search Input */}
            <div className="w-full lg:w-80">
              <Input
                placeholder="Search staff name or ID..."
                icon={Search}
                value={search}
                onChange={e => {
                  setSearch(e.target.value);
                  setCurrentPage(1);
                }}
                onClear={() => setSearch('')}
              />
            </div>

            {/* Quick Date Presets and Export */}
            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 min-w-0">
              <div className="flex items-center space-x-1 bg-slate-100 dark:bg-[#0D1729] p-1 rounded-xl border border-transparent dark:border-[#24344D] overflow-x-auto scrollbar-none max-w-full">
                {(
                  [
                    { id: 'all', label: 'All Records' },
                    { id: 'today', label: 'Today' },
                    { id: 'yesterday', label: 'Yesterday' },
                    { id: 'week', label: 'This Week' },
                    { id: 'month', label: 'This Month' },
                  ] as const
                ).map(preset => {
                  const isActive = activePreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setQuickDate(preset.id)}
                      className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-all ${
                        isActive
                          ? 'bg-brand-500 text-white shadow-sm'
                          : 'text-slate-600 dark:text-[#94A3B8] hover:bg-white dark:hover:bg-[#1C2A42] hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 self-start sm:self-auto">
                <ExportDropdown
                  data={exportData}
                  filename={`Attendance_${dateLabel}`}
                  sheetName="Attendance"
                  disabled={filtered.length === 0}
                />

                <RefreshButton
                  refreshing={refreshing}
                  onRefresh={() => loadData(true)}
                  title="Reload Attendance Records"
                />
              </div>
            </div>
          </div>

          {/* Detailed Filters Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3.5 pt-2">
            {/* Mode & Date Picker */}
            <div className="sm:col-span-2 lg:col-span-5">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Date Filter
              </label>
              <div className="flex flex-col sm:flex-row sm:items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setDateMode(dateMode === 'all' ? 'single' : dateMode === 'single' ? 'range' : 'all')}
                  className="h-10 px-3 text-[11px] font-bold rounded-xl border border-slate-200 dark:border-[#24344D] bg-slate-50 dark:bg-[#17243A] text-slate-600 dark:text-[#94A3B8] hover:bg-slate-100 dark:hover:bg-[#1C2A42] shrink-0 transition-colors self-start sm:self-auto"
                >
                  {dateMode === 'all' ? 'All Dates' : dateMode === 'single' ? '1 Day' : 'Range'}
                </button>
                {dateMode === 'all' ? (
                  <div className="flex-1 w-full min-w-0 h-10 rounded-xl border border-dashed border-slate-300 dark:border-[#24344D] bg-slate-50/50 dark:bg-[#0D1729]/50 flex items-center px-3">
                    <span className="text-xs text-slate-500 dark:text-[#94A3B8]">Showing attendance records across all dates</span>
                  </div>
                ) : dateMode === 'single' ? (
                  <ISTDateInput
                    className="flex-1 w-full min-w-0"
                    ariaLabel="Attendance single date"
                    value={selectedDate}
                    onChange={iso => {
                      setSelectedDate(iso);
                      setCurrentPage(1);
                    }}
                  />
                ) : (
                  <div className="flex-1 w-full min-w-0 space-y-1">
                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
                      <ISTDateInput
                        ariaLabel="Attendance start date"
                        value={startDate}
                        onChange={iso => {
                          setStartDate(iso);
                          setCurrentPage(1);
                        }}
                        invalid={Boolean(dateRangeError)}
                      />
                      <span className="text-slate-400 dark:text-[#71839D] text-xs shrink-0">–</span>
                      <ISTDateInput
                        ariaLabel="Attendance end date"
                        value={endDate}
                        min={startDate || undefined}
                        onChange={iso => {
                          setEndDate(iso);
                          setCurrentPage(1);
                        }}
                        invalid={Boolean(dateRangeError)}
                      />
                    </div>
                    {dateRangeError && (
                      <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                        {dateRangeError}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Staff Filter */}
            <div className="sm:col-span-1 lg:col-span-3">
              <Select
                label="Staff Member"
                value={selectedStaffId}
                onChange={e => {
                  setSelectedStaffId(e.target.value);
                  setCurrentPage(1);
                }}
              >
                <option value="all">All Staff Members ({users.length})</option>
                {users.map(u => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.designation || u.role})
                  </option>
                ))}
              </Select>
            </div>

            {/* Status Filter */}
            <div className="sm:col-span-1 lg:col-span-2">
              <Select
                label="Attendance Status"
                value={selectedStatus}
                onChange={e => {
                  setSelectedStatus(e.target.value);
                  setCurrentPage(1);
                }}
              >
                <option value="all">All Statuses</option>
                <option value="present">Present</option>
                <option value="late">Late Arrival</option>
                <option value="half_day">Half Day</option>
                <option value="absent">Absent</option>
                <option value="leave">Leave</option>
              </Select>
            </div>

            {/* Reset Filters */}
            <div className="sm:col-span-2 lg:col-span-2">
              <label className="hidden sm:block text-xs font-semibold text-transparent mb-1.5 select-none" aria-hidden="true">
                &nbsp;
              </label>
              <Button
                variant="outline"
                size="md"
                className="w-full h-10"
                onClick={() => {
                  setDateMode('all');
                  setSelectedDate(getLocalDateString());
                  setStartDate('');
                  setEndDate('');
                  setSelectedStaffId('all');
                  setSelectedStatus('all');
                  setSearch('');
                  setCurrentPage(1);
                }}
              >
                Reset All Filters
              </Button>
            </div>
          </div>
        </div>

        {/* Data Table */}
        {loading && records.length === 0 ? (
          <div className="p-6 space-y-3 animate-pulse">
            {[1, 2, 3, 4].map(i => (
              <div key={i} className="h-12 bg-slate-100 dark:bg-slate-800/60 rounded-xl w-full" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-8">
            <EmptyState
              title="No Attendance Records Found"
              description="No attendance events match your active filters or date criteria."
              actionText="Reset Filters"
              onAction={() => {
                setSelectedDate(getISTDateString());
                setSelectedStaffId('all');
                setSelectedStatus('all');
                setSearch('');
              }}
            />
          </div>
        ) : (
          <div className="overflow-x-auto min-w-0">
            <table className="w-full text-left text-xs min-w-[880px]">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider text-[10px] border-b border-slate-100 dark:border-slate-800 select-none">
                <tr>
                  <th className="py-3 px-4">Staff Member</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Punch In</th>
                  <th className="py-3 px-4">Punch Out</th>
                  <th className="py-3 px-4">Hours</th>
                  <th className="py-3 px-4">Verification</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right sticky right-0 bg-slate-50 dark:bg-slate-800/95 z-10 shadow-[-6px_0_10px_-4px_rgba(0,0,0,0.08)]">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedRecords.map(rec => (
                  <tr
                    key={rec.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3.5 px-4">
                      <p className="font-bold text-slate-900 dark:text-white leading-tight">
                        {rec.userName}
                      </p>
                      <span className="text-[10px] text-slate-400 font-mono">{rec.userId}</span>
                    </td>
                    <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300 font-medium">
                      {formatDateIST(rec.date)}
                    </td>
                    <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300">
                      <div className="flex items-center space-x-1.5 font-semibold text-slate-800 dark:text-slate-200">
                        <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{rec.punchInTime || '—'}</span>
                      </div>
                      {rec.punchInCoords && (
                        <span className="text-[10px] text-slate-400 flex items-center space-x-1 mt-0.5">
                          <MapPin className="w-3 h-3 shrink-0" />
                          <span
                            className={
                              rec.punchInCoords.distanceMeters <= 50
                                ? 'text-emerald-600 font-medium'
                                : 'text-amber-600 font-medium'
                            }
                          >
                            {rec.punchInCoords.distanceMeters}m from shop
                          </span>
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300">
                      <div className="flex items-center space-x-1.5 font-semibold text-slate-800 dark:text-slate-200">
                        <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{rec.punchOutTime || '—'}</span>
                      </div>
                      {rec.punchOutCoords && (
                        <span className="text-[10px] text-slate-400 flex items-center space-x-1 mt-0.5">
                          <MapPin className="w-3 h-3 shrink-0" />
                          <span
                            className={
                              rec.punchOutCoords.distanceMeters <= 50
                                ? 'text-emerald-600 font-medium'
                                : 'text-amber-600 font-medium'
                            }
                          >
                            {rec.punchOutCoords.distanceMeters}m from shop
                          </span>
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-bold text-slate-800 dark:text-slate-200">
                      {rec.totalHours ? `${rec.totalHours} hrs` : '—'}
                    </td>
                    <td className="py-3.5 px-4">
                      {rec.verificationMethod === 'manual_override' ? (
                        <Badge variant="warning" size="xs">
                          Manual Correction
                        </Badge>
                      ) : rec.faceVerificationScore ? (
                        <Badge variant="info" size="xs">
                          Biometric Face Verified
                        </Badge>
                      ) : (
                        <Badge variant="neutral" size="xs">
                          Device Geofence
                        </Badge>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <Badge
                        variant={
                          rec.status === 'present'
                            ? 'success'
                            : rec.status === 'late'
                            ? 'warning'
                            : rec.status === 'leave'
                            ? 'info'
                            : 'neutral'
                        }
                        size="xs"
                        dot
                      >
                        {rec.status.toUpperCase()}
                      </Badge>
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap sticky right-0 bg-white dark:bg-[#0F192C] z-10 shadow-[-6px_0_10px_-4px_rgba(0,0,0,0.08)]">
                      <div className="inline-flex items-center justify-end">
                        {(rec.punchInFacePhotoPath || rec.punchOutFacePhotoPath) && (
                          <ActionButton icon={ShieldCheck} label={`Review Photos${rec.facePhotoReviewStatus === 'pending' ? ' · Pending' : ''}`} onClick={() => setPhotoReviewRecord(rec)} variant="ghost" />
                        )}
                        {!String(rec.id || '').startsWith('leave_') && (
                          <ActionButton
                            icon={Edit3}
                            label="Manual Correction"
                            onClick={() => handleOpenCorrection(rec)}
                            variant="ghost"
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Controls */}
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

      {/* Leave Requests Section */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-100 dark:border-[#1E2E48]">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Leave Requests</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Review staff leave applications and update approval status
            </p>
          </div>
          <Badge variant="warning" size="xs">
            {leaveRequests.filter(r => r.status === 'pending').length} Pending
          </Badge>
        </div>

        {leaveRequests.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No leave requests submitted yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[780px]">
              <thead>
                <tr className="border-b border-slate-100 dark:border-[#1E2E48] text-slate-500 dark:text-slate-400 uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-4 font-semibold">Staff &amp; Branch</th>
                  <th className="py-3 px-4 font-semibold">Leave Type</th>
                  <th className="py-3 px-4 font-semibold">Dates</th>
                  <th className="py-3 px-4 font-semibold">Reason</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#1E2E48]">
                {leaveRequests.map(req => (
                  <tr key={req.id} className="hover:bg-slate-50/70 dark:hover:bg-[#132038]">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900 dark:text-white">{req.staffName}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {req.branchName || 'Store Staff'}
                      </p>
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-700 dark:text-slate-200">
                      {LEAVE_TYPE_LABELS[req.leaveType] || req.leaveType}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-slate-700 dark:text-slate-200">
                      {formatDateIST(req.fromDate)} — {formatDateIST(req.toDate)}
                    </td>
                    <td className="py-3 px-4 max-w-[240px]">
                      <p className="text-slate-700 dark:text-slate-200 break-words">{req.reason}</p>
                      {req.status === 'rejected' && req.rejectionReason && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-0.5">
                          Rejected: {req.rejectionReason}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <Badge
                        variant={
                          req.status === 'approved'
                            ? 'success'
                            : req.status === 'pending'
                            ? 'warning'
                            : 'danger'
                        }
                        size="xs"
                        dot
                      >
                        {req.status.toUpperCase()}
                      </Badge>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {req.status === 'pending' ? (
                        <div className="inline-flex items-center gap-1.5">
                          <ActionButton
                            icon={CheckCircle}
                            label="Approve"
                            variant="primary"
                            disabled={leaveActionId === req.id}
                            onClick={async () => {
                              if (!currentUser) return;
                              setLeaveActionId(req.id);
                              try {
                                await ApiService.reviewLeaveRequest(req.id, 'approved', {
                                  id: currentUser.id,
                                  name: currentUser.name,
                                });
                                showSuccess(`Approved leave for ${req.staffName}.`);
                              } catch (err: any) {
                                showError(err, err?.message || 'Could not approve leave request.');
                              } finally {
                                setLeaveActionId(null);
                              }
                            }}
                          />
                          <ActionButton
                            icon={XCircle}
                            label="Reject"
                            variant="danger"
                            disabled={leaveActionId === req.id}
                            onClick={() => {
                              setRejectLeaveModalReq(req);
                              setLeaveRejectionReason('');
                            }}
                          />
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          {req.reviewedByName ? `By ${req.reviewedByName}` : 'Processed'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Reject Leave Reason Modal */}
      <Modal
        isOpen={Boolean(rejectLeaveModalReq)}
        onClose={() => setRejectLeaveModalReq(null)}
        title="Reject Leave Request"
      >
        {rejectLeaveModalReq && (
          <form
            className="space-y-4"
            onSubmit={async e => {
              e.preventDefault();
              if (!currentUser) return;
              setLeaveActionId(rejectLeaveModalReq.id);
              try {
                await ApiService.reviewLeaveRequest(
                  rejectLeaveModalReq.id,
                  'rejected',
                  { id: currentUser.id, name: currentUser.name },
                  leaveRejectionReason
                );
                showSuccess(`Rejected leave for ${rejectLeaveModalReq.staffName}.`);
                setRejectLeaveModalReq(null);
                setLeaveRejectionReason('');
              } catch (err: any) {
                showError(err, err?.message || 'Could not reject leave request.');
              } finally {
                setLeaveActionId(null);
              }
            }}
          >
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Rejecting {LEAVE_TYPE_LABELS[rejectLeaveModalReq.leaveType]} for{' '}
              <strong>{rejectLeaveModalReq.staffName}</strong> ({formatDateIST(rejectLeaveModalReq.fromDate)} —{' '}
              {formatDateIST(rejectLeaveModalReq.toDate)}).
            </p>
            <Input
              label="Rejection Reason (Optional)"
              placeholder="e.g. Store peak day, reschedule leave"
              value={leaveRejectionReason}
              onChange={e => setLeaveRejectionReason(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" type="button" onClick={() => setRejectLeaveModalReq(null)}>
                Cancel
              </Button>
              <Button variant="danger" type="submit" disabled={leaveActionId === rejectLeaveModalReq.id}>
                {leaveActionId === rejectLeaveModalReq.id ? 'Rejecting...' : 'Reject Leave'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {photoReviewRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Review attendance photos">
          <div className="w-full max-w-3xl rounded-xl bg-white p-6 shadow-xl dark:bg-slate-900">
            <div className="mb-4 flex items-start justify-between"><div><h2 className="text-lg font-bold">Attendance photo review</h2><p className="text-sm text-slate-500">{photoReviewRecord.userName} · {photoReviewRecord.date} · {photoReviewRecord.facePhotoReviewStatus || 'Pending review'}</p></div><button onClick={() => setPhotoReviewRecord(null)} className="rounded px-3 py-1 text-slate-500 hover:bg-slate-100">Close</button></div>
            <div className="grid gap-4 sm:grid-cols-2">
              {photoReviewRecord.punchInFacePhotoPath && <div><p className="mb-2 text-sm font-semibold">Punch in · {photoReviewRecord.punchInTime}</p>{photoUrls.punchIn ? <img src={photoUrls.punchIn} alt={`Punch in face for ${photoReviewRecord.userName}`} className="max-h-80 w-full rounded-lg bg-slate-100 object-contain" /> : <p className="text-sm text-slate-500">Loading or photo unavailable</p>}</div>}
              {photoReviewRecord.punchOutFacePhotoPath && <div><p className="mb-2 text-sm font-semibold">Punch out · {photoReviewRecord.punchOutTime}</p>{photoUrls.punchOut ? <img src={photoUrls.punchOut} alt={`Punch out face for ${photoReviewRecord.userName}`} className="max-h-80 w-full rounded-lg bg-slate-100 object-contain" /> : <p className="text-sm text-slate-500">Loading or photo unavailable</p>}</div>}
            </div>
            <div className="mt-6 flex justify-end gap-3"><Button variant="secondary" onClick={() => reviewPhotos('flagged')}>Flag for follow-up</Button><Button onClick={() => reviewPhotos('approved')}>Confirm staff identity</Button></div>
          </div>
        </div>
      )}

      {/* Manual Correction Modal */}
      <Modal
        isOpen={correctionModalOpen}
        onClose={() => setCorrectionModalOpen(false)}
        title="Administrative Attendance Correction"
        subtitle={
          selectedRecord && (
            <span>
              Modifying shift record for <strong className="text-slate-800 dark:text-white">{selectedRecord.userName}</strong> on {formatDateIST(selectedRecord.date)}
            </span>
          )
        }
      >
        {selectedRecord && (
          <form onSubmit={handleSaveCorrection} className="space-y-4">
            {correctionError && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-xl font-medium">
                {correctionError}
              </div>
            )}

            <Select
              label="Shift Status"
              value={correctionStatus}
              onChange={e => setCorrectionStatus(e.target.value as AttendanceStatus)}
            >
              <option value="present">Present (On-Time)</option>
              <option value="late">Late Arrival</option>
              <option value="half_day">Half Day Shift</option>
              <option value="absent">Mark Absent</option>
            </Select>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Punch In Time"
                value={correctionPunchIn}
                onChange={e => setCorrectionPunchIn(e.target.value)}
                placeholder="e.g. 10:00:00"
              />
              <Input
                label="Punch Out Time"
                value={correctionPunchOut}
                onChange={e => setCorrectionPunchOut(e.target.value)}
                placeholder="e.g. 20:30:00"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Audit Reason *
              </label>
              <textarea
                required
                rows={3}
                value={correctionReason}
                onChange={e => setCorrectionReason(e.target.value)}
                placeholder="Explain why this manual attendance override is being applied (required for security audit trail)..."
                className="w-full rounded-xl border border-slate-200 dark:border-[#24344D] bg-white dark:bg-[#0D1729] p-3 text-xs text-slate-900 dark:text-[#E8EEF8] placeholder-slate-400 dark:placeholder-[#71839D] focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-[#194D9C]"
              />
            </div>

            <div className="flex justify-end space-x-2.5 pt-3 border-t border-slate-100 dark:border-[#24344D]">
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={() => setCorrectionModalOpen(false)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                type="submit"
                loading={correctionLoading}
              >
                Apply Correction
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
