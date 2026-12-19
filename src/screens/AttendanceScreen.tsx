import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  AppState,
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  Share,
  ActivityIndicator,
} from 'react-native';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useAlert } from '../context/AlertContext';
import { useShopConfig } from '../context/ShopConfigContext';
import {
  ScreenContainer,
  AppHeader,
  AppCard,
  StatusBadge,
  SectionHeader,
  AppIcon,
  EmptyState,
  FaceVerificationModal,
  FaceRegistrationModal,
  ModalCard,
  Input,
  FilterChip,
  PrimaryButton,
  CalendarDatePickerField,
} from '../components';
import { DeviceBindingModal } from '../components/DeviceBindingModal';
import { StorageService } from '../services/storageService';
import { AttendanceService } from '../services/attendanceService';
import { LeaveService } from '../services/leaveService';
import { FaceRecognitionService } from '../services/faceRecognitionService';
import { DeviceBindingService, DeviceBindingCheckResult } from '../services/deviceBindingService';
import { LocationService } from '../services/locationService';
import { FirestoreSyncService } from '../services/firestoreSync';
import { resolveAssignedBranchGeofence } from '../utils/staffValidation';
import { calculateDistanceMeters, checkBusinessHours } from '../utils/geo';
import { formatDateIST, toStorageDate, getTodayDisplayDate } from '../utils/format';
import { AttendanceRecord, Branch, GeoPoint, FaceVerificationToken, LeaveRequest, LeaveType } from '../types';
import { LEAVE_TYPE_LABELS, mergeApprovedLeavesIntoAttendance } from '../utils/leaveUtils';
import { clampDateRange } from '../utils/calendarDateUtils';
import { formatDate, formatTime, getTodayDateString } from '../utils/format';
import { RADIUS, SPACING, TYPOGRAPHY, SHADOWS } from '../theme';
import {
  ShieldCheck,
  Clock,
  Download,
  MapPin,
  CheckCircle2,
  RotateCw,
  Smartphone,
  Navigation,
  ChevronDown,
  ChevronUp,
  ShieldAlert,
} from 'lucide-react-native';

export const AttendanceScreen: React.FC<{ navigation?: any }> = ({ navigation }) => {
  const { currentUser } = useAuth();
  const { colors, isDark } = useTheme();
  const { showSuccess, showError, showWarning, showInfo } = useAlert();
  const { config } = useShopConfig();

  const [selectedPeriod, setSelectedPeriod] = useState<'daily' | 'weekly' | 'monthly'>('monthly');
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchesLoading, setBranchesLoading] = useState<boolean>(true);
  const [branchesError, setBranchesError] = useState<boolean>(false);

  // GPS & Punch State
  const initialKnownPos = LocationService.getLastKnownPosition();
  const [currentCoords, setCurrentCoords] = useState<GeoPoint | null>(initialKnownPos);
  const [distanceMeters, setDistanceMeters] = useState<number | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [isLocating, setIsLocating] = useState<boolean>(!initialKnownPos);
  const [, setLastLocationUpdateTime] = useState<number | null>(null);
  const [showDiagnostics, setShowDiagnostics] = useState<boolean>(false);
  const gpsRequestIdRef = useRef<number>(0);
  const [isPunching, setIsPunching] = useState<boolean>(false);
  const isPunchingRef = useRef(false);
  const [todayRecord, setTodayRecord] = useState<AttendanceRecord | null>(null);

  // Face Recognition Modal State
  const [faceModalVisible, setFaceModalVisible] = useState(false);
  const [faceModalAction, setFaceModalAction] = useState<'punch_in' | 'punch_out'>('punch_in');
  const [faceRecoveryModalVisible, setFaceRecoveryModalVisible] = useState(false);
  const [bioEnrollmentStatus, setBioEnrollmentStatus] = useState<any>(null);

  // Device Binding State
  const [deviceModalVisible, setDeviceModalVisible] = useState(false);
  const [deviceStatus, setDeviceStatus] = useState<DeviceBindingCheckResult | null>(null);

  // Leave Management State
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [applyLeaveModalVisible, setApplyLeaveModalVisible] = useState(false);
  const [leaveType, setLeaveType] = useState<LeaveType>('casual');
  const [leaveFromDate, setLeaveFromDate] = useState(getTodayDisplayDate());
  const [leaveToDate, setLeaveToDate] = useState(getTodayDisplayDate());
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveFormError, setLeaveFormError] = useState('');
  const [isSubmittingLeave, setIsSubmittingLeave] = useState(false);

  const [stats, setStats] = useState({
    totalDays: 0,
    presentCount: 0,
    lateCount: 0,
    halfDayCount: 0,
    earlyExitCount: 0,
    totalWorkingHours: 0,
  });

  const branchGeofence = useMemo(
    () => resolveAssignedBranchGeofence(currentUser?.branchId, branches),
    [currentUser?.branchId, branches]
  );

  const shopCoords: GeoPoint = useMemo(() => (
    branchGeofence.valid
      ? branchGeofence.coords
      : { latitude: 0, longitude: 0 }
  ), [branchGeofence]);

  const effectiveAllowedRadius = branchGeofence.valid ? branchGeofence.allowedRadiusMeters : 0;

  const locationState = useMemo(() => LocationService.evaluateLocationState(
    currentCoords,
    shopCoords,
    effectiveAllowedRadius,
    isLocating,
    gpsError,
    60
  ), [currentCoords, shopCoords, effectiveAllowedRadius, isLocating, gpsError]);

  const fetchLiveLocation = async (isManualRefresh: boolean = false): Promise<GeoPoint | null> => {
    const reqId = ++gpsRequestIdRef.current;
    setIsLocating(true);
    setGpsError(null);

    try {
      const pos = await AttendanceService.getCurrentPosition({
        freshOnly: isManualRefresh,
        timeoutMs: isManualRefresh ? 8000 : 6000,
      });

      if (reqId !== gpsRequestIdRef.current) return null;

      setCurrentCoords(pos);
      setLastLocationUpdateTime(pos.timestamp || Date.now());

      const dist = branchGeofence.valid ? calculateDistanceMeters(pos, shopCoords) : null;
      setDistanceMeters(dist);
      return pos;
    } catch (e: any) {
      if (reqId !== gpsRequestIdRef.current) return null;
      if (__DEV__) console.warn('GPS location error:', e);
      setGpsError(e.message || 'Could not acquire GPS position.');
      setCurrentCoords(null);
      setDistanceMeters(null);
      return null;
    } finally {
      if (reqId === gpsRequestIdRef.current) {
        setIsLocating(false);
      }
    }
  };

  const loadAttendance = async () => {
    if (!currentUser?.id) return;

    if (typeof AttendanceService?.syncPendingAttendanceOperations === 'function') {
      await AttendanceService.syncPendingAttendanceOperations().catch(() => {});
    }
    const allRecords = await StorageService.getAttendanceRecords(currentUser.id);
    const today = getTodayDateString();
    const currentMonth = today.substring(0, 7);

    const todayRec = allRecords.find(r => r.date === today && r.userId === currentUser.id);
    setTodayRecord(todayRec || null);

    let filtered = allRecords;
    if (selectedPeriod === 'daily') {
      filtered = allRecords.filter(r => r.date === today);
    } else if (selectedPeriod === 'weekly') {
      const d = new Date();
      d.setDate(d.getDate() - 7);
      const weekAgo = formatDateIST(d);
      filtered = allRecords.filter(r => r.date >= weekAgo);
    } else {
      filtered = allRecords.filter(r => r.date.startsWith(currentMonth));
    }

    setRecords(filtered);

    // Calculate stats
    const present = filtered.filter(r => r.status === 'present' || r.status === 'late').length;
    const late = filtered.filter(r => r.isLate).length;
    const halfDay = filtered.filter(r => r.status === 'half_day').length;
    const early = filtered.filter(r => r.isEarlyExit).length;
    const hours = filtered.reduce((sum, r) => sum + (r.totalHours || 0), 0);

    setStats({
      totalDays: filtered.length,
      presentCount: present,
      lateCount: late,
      halfDayCount: halfDay,
      earlyExitCount: early,
      totalWorkingHours: Math.round(hours * 10) / 10,
    });

    if (currentUser) {
      try {
        const dCheck = await DeviceBindingService.checkDeviceStatus(currentUser);
        setDeviceStatus(dCheck);
      } catch {
        // ignore
      }
      try {
        const bCheck = await FaceRecognitionService.getBiometricEnrollmentStatus(currentUser);
        setBioEnrollmentStatus(bCheck);
      } catch {
        // ignore
      }
    }
  };

  useEffect(() => {
    let active = true;
    const isAdmin = currentUser?.role === 'admin';
    if (!isAdmin && !currentUser?.branchId) {
      setBranches([]);
      setBranchesLoading(false);
      setBranchesError(false);
    } else {
      setBranchesLoading(true);
      setBranchesError(false);
      const fetchPromise = isAdmin
        ? FirestoreSyncService.fetchBranches()
        : FirestoreSyncService.fetchBranches({ branchId: currentUser!.branchId });
      fetchPromise
        .then(list => {
          if (active) setBranches(list as Branch[]);
        })
        .catch(() => {
          if (active) setBranchesError(true);
        })
        .finally(() => {
          if (active) setBranchesLoading(false);
        });
    }

    fetchLiveLocation(false);
    loadAttendance();
    if (currentUser?.id) {
      LeaveService.getMyLeaveRequests(currentUser.id)
        .then(list => { if (active) setLeaveRequests(list); })
        .catch(() => {});
    }
    const unsubscribeLeaves = currentUser?.id
      ? LeaveService.subscribeToMyLeaveRequests(
          currentUser.id,
          list => { if (active) setLeaveRequests(list); },
          () => {}
        )
      : () => {};
    return () => {
      active = false;
      unsubscribeLeaves();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    currentUser?.branchId,
    selectedPeriod,
    currentUser?.id,
    currentUser?.deviceId,
    currentUser?.deviceBindingStatus,
    currentUser?.faceEnrollmentStatus,
    currentUser?.faceApprovedAt,
  ]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        fetchLiveLocation(false);
        loadAttendance();
      }
    });
    return () => {
      subscription.remove();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id]);

  const handlePunchIn = async () => {
    if (!currentUser || isPunching || isPunchingRef.current) return;
    isPunchingRef.current = true;

    try {
      // 0. Hardware Device Binding Validation
      const dCheck = await DeviceBindingService.checkDeviceStatus(currentUser);
      setDeviceStatus(dCheck);
      if (!dCheck.canPunch) {
        if (
          dCheck.status === 'DEVICE_MISMATCH' ||
          dCheck.status === 'UNREGISTERED' ||
          dCheck.status === 'PENDING_APPROVAL' ||
          dCheck.status === 'REJECTED'
        ) {
          setDeviceModalVisible(true);
        } else {
          showError('Device Verification Failed', dCheck.message);
        }
        return;
      }

      // 1. Business Hours Validation
      const hoursCheck = checkBusinessHours(config.openingTime, config.closingTime);
      if (!hoursCheck.canPunchIn) {
        showWarning('Store Closed', hoursCheck.message);
        return;
      }

      // 2. GPS Location & Geofence Verification (always revalidate fresh location immediately before Punch In)
      if (isLocating) {
        showInfo('Acquiring Location', 'Please wait a moment while your GPS position is being acquired.');
        return;
      }

      if (branchesLoading) {
        showWarning('Loading Branch', 'Verifying your assigned store branch. Please wait a moment.');
        return;
      }
      if (branchesError) {
        showWarning('Branch Verification Failed', 'Unable to load your assigned branch. Check your internet connection and retry.');
        return;
      }
      if (!branchGeofence.valid) {
        showWarning('Branch Geofence Required', branchGeofence.message);
        return;
      }

      const coordsToUse = await fetchLiveLocation(true);

      const activeLocState = coordsToUse
        ? LocationService.evaluateLocationState(
            coordsToUse,
            shopCoords,
            effectiveAllowedRadius,
            false,
            null,
            60
          )
        : locationState;

      if (!activeLocState.canPunch) {
        if (activeLocState.status === 'LOW_ACCURACY') {
          showWarning('Weak GPS Signal', activeLocState.message);
        } else if (activeLocState.status === 'OUTSIDE_GEOFENCE') {
          showWarning('Outside Shop Area', activeLocState.message);
        } else if (activeLocState.status === 'LOCATION_DISABLED') {
          showWarning('Location Turned Off', `${activeLocState.message} Tap Enable Location in Device Settings.`);
          await LocationService.openLocationSettings();
        } else if (activeLocState.status === 'PERMISSION_DENIED') {
          const perm = await LocationService.requestLocationPermissions();
          if (!perm.granted && !perm.canAskAgain) {
            showWarning('Permission Required', perm.message || 'Please enable Location in Android App Settings.');
            await LocationService.openAppSettings();
          } else {
            showWarning('Permission Required', perm.message || activeLocState.message);
          }
        } else {
          showWarning('GPS Signal Notice', activeLocState.message);
        }
        return;
      }

      // 3. Biometric Registration & Approval Check
      const bioStatus = await FaceRecognitionService.getBiometricEnrollmentStatus(currentUser);
      setBioEnrollmentStatus(bioStatus);
      if (!bioStatus.canVerify) {
        if (bioStatus.state === 'REJECTED' || bioStatus.state === 'ENROLLMENT_REJECTED') {
          showError('Enrollment Rejected', bioStatus.message);
        } else if (bioStatus.state === 'ENROLLMENT_PENDING' || bioStatus.state === 'ENROLLMENT_PENDING_REVIEW') {
          showWarning('Enrollment Pending Approval', bioStatus.message);
        } else if (
          bioStatus.state === 'APPROVED_TEMPLATE_MISSING' ||
          bioStatus.state === 'APPROVED_BUT_TEMPLATE_MISSING' ||
          bioStatus.state === 'ENROLLMENT_DATA_MISSING' ||
          bioStatus.state === 'VERSION_MISMATCH' ||
          bioStatus.state === 'RE_ENROLLMENT_REQUIRED'
        ) {
          setFaceRecoveryModalVisible(true);
        } else {
          setFaceRecoveryModalVisible(true);
        }
        return;
      }

      // 4. Open Face Verification Viewfinder
      setFaceModalAction('punch_in');
      setFaceModalVisible(true);
    } finally {
      isPunchingRef.current = false;
    }
  };

  const handlePunchOut = async () => {
    if (!currentUser || isPunching || isPunchingRef.current) return;
    isPunchingRef.current = true;

    try {
      // 0. Hardware Device Binding Validation
      const dCheck = await DeviceBindingService.checkDeviceStatus(currentUser);
      setDeviceStatus(dCheck);
      if (!dCheck.canPunch) {
        if (
          dCheck.status === 'DEVICE_MISMATCH' ||
          dCheck.status === 'UNREGISTERED' ||
          dCheck.status === 'PENDING_APPROVAL' ||
          dCheck.status === 'REJECTED'
        ) {
          setDeviceModalVisible(true);
        } else {
          showError('Device Verification Failed', dCheck.message);
        }
        return;
      }

      if (!todayRecord || !todayRecord.punchInTime) {
        showWarning('No Punch In Record', 'You must Punch In first before you can Punch Out.');
        return;
      }

      if (todayRecord.punchOutTime) {
        showInfo('Already Punched Out', `You have already punched out today at ${todayRecord.punchOutTime}.`);
        return;
      }

      // 1. Business Hours Validation
      const hoursCheck = checkBusinessHours(config.openingTime, config.closingTime);
      if (!hoursCheck.canPunchOut) {
        showWarning('Store Closed', hoursCheck.message);
        return;
      }

      // 2. GPS Location & Geofence Verification (always revalidate fresh location immediately before Punch In)
      if (isLocating) {
        showInfo('Acquiring Location', 'Please wait a moment while your GPS position is being acquired.');
        return;
      }

      if (branchesLoading) {
        showWarning('Loading Branch', 'Verifying your assigned store branch. Please wait a moment.');
        return;
      }
      if (branchesError) {
        showWarning('Branch Verification Failed', 'Unable to load your assigned branch. Check your internet connection and retry.');
        return;
      }
      if (!branchGeofence.valid) {
        showWarning('Branch Geofence Required', branchGeofence.message);
        return;
      }

      const coordsToUse = await fetchLiveLocation(true);

      const activeLocState = coordsToUse
        ? LocationService.evaluateLocationState(
            coordsToUse,
            shopCoords,
            effectiveAllowedRadius,
            false,
            null,
            60
          )
        : locationState;

      if (!activeLocState.canPunch) {
        if (activeLocState.status === 'LOW_ACCURACY') {
          showWarning('Weak GPS Signal', activeLocState.message);
        } else if (activeLocState.status === 'OUTSIDE_GEOFENCE') {
          showWarning('Outside Shop Area', activeLocState.message);
        } else if (activeLocState.status === 'LOCATION_DISABLED') {
          showWarning('Location Turned Off', `${activeLocState.message} Tap Enable Location in Device Settings.`);
          await LocationService.openLocationSettings();
        } else if (activeLocState.status === 'PERMISSION_DENIED') {
          const perm = await LocationService.requestLocationPermissions();
          if (!perm.granted && !perm.canAskAgain) {
            showWarning('Permission Required', perm.message || 'Please enable Location in Android App Settings.');
            await LocationService.openAppSettings();
          } else {
            showWarning('Permission Required', perm.message || activeLocState.message);
          }
        } else {
          showWarning('GPS Signal Notice', activeLocState.message);
        }
        return;
      }

      // 3. Biometric Registration & Approval Check
      const bioStatus = await FaceRecognitionService.getBiometricEnrollmentStatus(currentUser);
      setBioEnrollmentStatus(bioStatus);
      if (!bioStatus.canVerify) {
        if (bioStatus.state === 'REJECTED' || bioStatus.state === 'ENROLLMENT_REJECTED') {
          showError('Enrollment Rejected', bioStatus.message);
        } else if (bioStatus.state === 'ENROLLMENT_PENDING' || bioStatus.state === 'ENROLLMENT_PENDING_REVIEW') {
          showWarning('Enrollment Pending Approval', bioStatus.message);
        } else if (
          bioStatus.state === 'APPROVED_TEMPLATE_MISSING' ||
          bioStatus.state === 'APPROVED_BUT_TEMPLATE_MISSING' ||
          bioStatus.state === 'ENROLLMENT_DATA_MISSING' ||
          bioStatus.state === 'VERSION_MISMATCH' ||
          bioStatus.state === 'RE_ENROLLMENT_REQUIRED'
        ) {
          setFaceRecoveryModalVisible(true);
        } else {
          setFaceRecoveryModalVisible(true);
        }
        return;
      }

      // 4. Open Face Verification Viewfinder
      setFaceModalAction('punch_out');
      setFaceModalVisible(true);
    } finally {
      isPunchingRef.current = false;
    }
  };

  const handleVerificationSuccess = async (token: FaceVerificationToken) => {
    setFaceModalVisible(false);
    if (!currentUser) return;

    setIsPunching(true);
    try {
      if (token.action === 'punch_in') {
        const result = await AttendanceService.punchIn(
          currentUser,
          config,
          currentCoords || undefined,
          token,
          branches
        );

        if (result.success && result.record) {
          setTodayRecord(result.record);
          loadAttendance();
          const punchTime = result.record.punchInTime ? formatTime(result.record.punchInTime) : 'Now';
          showSuccess('Attendance Recorded', `Punch In Successful — ${punchTime}`);
        } else {
          showError('Punch In Blocked', result.message);
        }
      } else {
        const result = await AttendanceService.punchOut(
          currentUser,
          config,
          currentCoords || undefined,
          token,
          branches
        );

        if (result.success && result.record) {
          setTodayRecord(result.record);
          loadAttendance();
          const punchTime = result.record.punchOutTime ? formatTime(result.record.punchOutTime) : 'Now';
          showSuccess(
            'Attendance Recorded',
            `Punch Out Successful — ${punchTime}\nTotal Working Time: ${result.record.totalHours} hrs`
          );
        } else {
          showError('Punch Out Blocked', result.message);
        }
      }
    } catch (e: any) {
      showError('Error', e.message || 'Failed to process biometric attendance.');
    } finally {
      setIsPunching(false);
    }
  };

  const displayedRecords = useMemo(() => {
    const today = getTodayDateString();
    let startDate = today;
    let endDate = today;
    if (selectedPeriod === 'weekly') {
      const d = new Date();
      d.setDate(d.getDate() - 7);
      startDate = formatDateIST(d);
      endDate = today;
    } else if (selectedPeriod === 'monthly') {
      const monthPrefix = today.substring(0, 7);
      startDate = `${monthPrefix}-01`;
      endDate = `${monthPrefix}-31`;
    }
    return mergeApprovedLeavesIntoAttendance(records, leaveRequests, {
      userRole: currentUser?.role,
      startDate,
      endDate,
    });
  }, [records, leaveRequests, selectedPeriod, currentUser?.role]);

  const normalizeDateInputToIso = (raw: string): string => {
    const trimmed = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) {
      return toStorageDate(trimmed.replace(/\//g, '-'));
    }
    if (/^\d{2}-\d{2}-\d{4}$/.test(trimmed)) {
      return toStorageDate(trimmed);
    }
    return trimmed;
  };

  const handleSubmitLeaveRequest = async () => {
    if (!currentUser || isSubmittingLeave) return;
    setLeaveFormError('');
    setIsSubmittingLeave(true);
    try {
      const fromIso = normalizeDateInputToIso(leaveFromDate);
      const toIso = normalizeDateInputToIso(leaveToDate);
      const created = await LeaveService.submitLeaveRequest({
        staffId: currentUser.id,
        staffName: currentUser.name,
        branchId: currentUser.branchId,
        branchName: branchGeofence.branch?.branchName,
        leaveType,
        fromDate: fromIso,
        toDate: toIso,
        reason: leaveReason,
      });
      setLeaveRequests(prev => [created, ...prev.filter(r => r.id !== created.id)]);
      setApplyLeaveModalVisible(false);
      setLeaveReason('');
      setLeaveFromDate(getTodayDisplayDate());
      setLeaveToDate(getTodayDisplayDate());
      showSuccess('Leave Applied', 'Your leave request has been submitted for Admin approval.');
    } catch (err: any) {
      setLeaveFormError(err?.message || 'Could not submit leave request.');
    } finally {
      setIsSubmittingLeave(false);
    }
  };

  const handleExport = async () => {
    if (records.length === 0) {
      showInfo('No Records', 'No attendance logs found to export.');
      return;
    }

    let csvContent = 'Date,Staff Name,Punch In,Punch Out,Hours,Status,Punch In Distance,Punch Out Distance\n';
    records.forEach(r => {
      csvContent += `${r.date},${r.userName},${r.punchInTime || '--'},${r.punchOutTime || '--'},${r.totalHours || 0},${r.status},${r.punchInCoords?.distanceMeters || 0}m,${r.punchOutCoords?.distanceMeters || 0}m\n`;
    });

    try {
      await Share.share({
        title: 'Parth Mobile Care Attendance Report',
        message: csvContent,
      });
    } catch (e: any) {
      showError('Export Error', e);
    }
  };

  return (
    <ScreenContainer edges={['top', 'left', 'right']}>
      <AppHeader
        title="Attendance"
        subtitle="Daily shop check-in & hours"
        showBack={Boolean(navigation?.canGoBack?.())}
        onBack={() => navigation?.goBack?.()}
        actionRow={
          <View style={styles.headerActionRow}>
            <TouchableOpacity
              style={[
                styles.headerActionBtn,
                { borderColor: colors.border, backgroundColor: isDark ? colors.surface : colors.borderLight },
              ]}
              onPress={handleExport}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Export attendance logs"
            >
              <Download size={18} color={colors.primary} strokeWidth={2.2} />
              <Text style={[styles.headerActionBtnText, { color: colors.primary }]}>
                Export
              </Text>
            </TouchableOpacity>
          </View>
        }
      />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={false}
            onRefresh={() => {
              fetchLiveLocation(false);
              loadAttendance();
            }}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
      >
        {/* Staff Device Binding Alert Banner */}
        {deviceStatus && deviceStatus.status !== 'APPROVED' && (
          <TouchableOpacity
            style={[
              styles.pendingBanner,
              {
                backgroundColor: deviceStatus.status === 'PENDING_APPROVAL' ? '#FFF8E1' : '#FFEBEE',
                borderColor: deviceStatus.status === 'PENDING_APPROVAL' ? '#FFB300' : '#EF5350',
              },
            ]}
            onPress={() => setDeviceModalVisible(true)}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Device authorization status banner"
          >
            <View
              style={[
                styles.pendingBannerIconWrap,
                {
                  backgroundColor:
                    deviceStatus.status === 'PENDING_APPROVAL' ? '#FFE082' : '#FFCDD2',
                },
              ]}
            >
              <Smartphone
                size={16}
                color={deviceStatus.status === 'PENDING_APPROVAL' ? '#E65100' : '#C62828'}
              />
            </View>
            <View style={styles.pendingBannerTextCol}>
              <Text
                style={[
                  styles.pendingBannerTitle,
                  { color: deviceStatus.status === 'PENDING_APPROVAL' ? '#E65100' : '#C62828' },
                ]}
              >
                {deviceStatus.status === 'DEVICE_MISMATCH'
                  ? 'Unrecognized Phone'
                  : deviceStatus.status === 'PENDING_APPROVAL'
                  ? 'Approval Pending'
                  : deviceStatus.status === 'REJECTED'
                  ? 'Device Rejected'
                  : 'Phone Not Registered'}
              </Text>
              <Text
                style={[
                  styles.pendingBannerSubtitle,
                  { color: deviceStatus.status === 'PENDING_APPROVAL' ? '#795548' : '#B71C1C' },
                ]}
              >
                {deviceStatus.status === 'DEVICE_MISMATCH'
                  ? 'Tap to request authorization for attendance'
                  : deviceStatus.status === 'PENDING_APPROVAL'
                  ? 'Waiting for admin approval'
                  : deviceStatus.status === 'REJECTED'
                  ? 'Tap to submit a new request'
                  : 'Tap to register this phone'}
              </Text>
            </View>
            <View
              style={[
                styles.pendingBannerPill,
                {
                  backgroundColor:
                    deviceStatus.status === 'PENDING_APPROVAL' ? '#FFE0B2' : '#FFCDD2',
                },
              ]}
            >
              <Text
                style={[
                  styles.pendingBannerAction,
                  {
                    color:
                      deviceStatus.status === 'PENDING_APPROVAL' ? '#E65100' : '#C62828',
                  },
                ]}
              >
                Manage
              </Text>
            </View>
          </TouchableOpacity>
        )}

        {/* Face Pending Approval Banner */}
        {(bioEnrollmentStatus?.state === 'ENROLLMENT_PENDING' ||
          bioEnrollmentStatus?.state === 'ENROLLMENT_PENDING_REVIEW' ||
          bioEnrollmentStatus?.detailedState === 'ENROLLMENT_PENDING' ||
          bioEnrollmentStatus?.detailedState === 'RECOVERY_PENDING') && (
          <View
            style={[
              styles.pendingBanner,
              {
                backgroundColor: isDark ? 'rgba(245, 158, 11, 0.12)' : '#FFFBEB',
                borderColor: isDark ? 'rgba(245, 158, 11, 0.35)' : '#FDE68A',
              },
            ]}
          >
            <View
              style={[
                styles.pendingBannerIconWrap,
                { backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FEF3C7' },
              ]}
            >
              <Clock size={18} color="#D97706" />
            </View>
            <View style={styles.pendingBannerTextCol}>
              <Text style={[styles.pendingBannerTitle, { color: '#D97706' }]}>
                {bioEnrollmentStatus?.detailedState === 'RECOVERY_PENDING'
                  ? 'Face Recovery Pending Approval'
                  : 'Face Approval Pending'}
              </Text>
              <Text style={[styles.pendingBannerSubtitle, { color: colors.textSecondary }]}>
                {bioEnrollmentStatus?.detailedState === 'RECOVERY_PENDING'
                  ? 'Your face recovery has been submitted for Admin verification. Punch In/Out is paused until approved.'
                  : 'Your face template has been submitted for Admin approval. Punch In is locked until approved.'}
              </Text>
            </View>
            <View style={[styles.pendingBannerPill, { backgroundColor: '#F59E0B' }]}>
              <Text style={[styles.pendingBannerAction, { color: '#FFFFFF' }]}>Pending</Text>
            </View>
          </View>
        )}

        {/* Biometric Missing Banner for Approved Accounts */}
        {(bioEnrollmentStatus?.state === 'APPROVED_TEMPLATE_MISSING' ||
          bioEnrollmentStatus?.state === 'APPROVED_BUT_TEMPLATE_MISSING' ||
          bioEnrollmentStatus?.state === 'ENROLLMENT_DATA_MISSING' ||
          bioEnrollmentStatus?.state === 'RE_ENROLLMENT_REQUIRED' ||
          bioEnrollmentStatus?.state === 'VERSION_MISMATCH') && (
          <TouchableOpacity
            style={[
              styles.pendingBanner,
              {
                backgroundColor: isDark ? 'rgba(239, 68, 68, 0.12)' : '#FEF2F2',
                borderColor: isDark ? 'rgba(239, 68, 68, 0.35)' : '#FECACA',
              },
            ]}
            onPress={() => setFaceRecoveryModalVisible(true)}
            activeOpacity={0.8}
          >
            <View
              style={[
                styles.pendingBannerIconWrap,
                { backgroundColor: isDark ? 'rgba(239, 68, 68, 0.2)' : '#FEE2E2' },
              ]}
            >
              <ShieldAlert size={18} color={colors.danger} />
            </View>
            <View style={styles.pendingBannerTextCol}>
              <Text style={[styles.pendingBannerTitle, { color: colors.danger }]}>
                Face Setup Required on This Phone
              </Text>
              <Text style={[styles.pendingBannerSubtitle, { color: colors.textSecondary }]}>
                {bioEnrollmentStatus?.state === 'VERSION_MISMATCH'
                  ? 'Biometric model updated. Tap to update your face template.'
                  : 'Your account is approved, but face data is missing on this phone. Tap to set up face verification.'}
              </Text>
            </View>
            <View style={[styles.pendingBannerPill, { backgroundColor: colors.danger }]}>
              <Text style={[styles.pendingBannerAction, { color: '#FFFFFF' }]}>Enroll</Text>
            </View>
          </TouchableOpacity>
        )}

        {/* --- Modern Executive Hero Attendance Card --- */}
        <AppCard style={styles.heroAttendanceCard}>
          {/* Top Status & Date Header */}
          <View style={styles.heroHeaderRow}>
            <View>
              <Text style={[styles.sectionSubtitle, { color: colors.textSecondary }]}>
                TODAY'S STATUS
              </Text>
              <Text style={[styles.heroMainStatus, { color: colors.text }]}>
                {todayRecord && todayRecord.punchInTime
                  ? todayRecord.punchOutTime
                    ? 'Shift Completed'
                    : 'Currently Checked In'
                  : 'Not Punched In Today'}
              </Text>
            </View>
            <StatusBadge
              label={
                todayRecord && todayRecord.punchInTime
                  ? todayRecord.punchOutTime
                    ? 'COMPLETED'
                    : 'ACTIVE SHIFT'
                  : 'NOT PUNCHED'
              }
              variant={
                todayRecord && todayRecord.punchInTime
                  ? todayRecord.punchOutTime
                    ? 'info'
                    : 'success'
                  : 'warning'
              }
              size="medium"
            />
          </View>

          {/* Primary Action Button (Single Clean Smart Action) */}
          <View style={styles.heroActionContainer}>
            {!todayRecord?.punchInTime ? (
              <TouchableOpacity
                style={[
                  styles.primaryPunchBtn,
                  { backgroundColor: locationState.canPunch ? '#10B981' : isDark ? '#1E293B' : '#E2E8F0' },
                  isPunching && { opacity: 0.8 },
                ]}
                onPress={handlePunchIn}
                disabled={isPunching}
                activeOpacity={0.85}
              >
                {isPunching ? (
                  <View style={styles.actionBtnRow}>
                    <ActivityIndicator size="small" color="#FFFFFF" />
                    <Text style={styles.primaryPunchBtnText}>Verifying Face Biometrics...</Text>
                  </View>
                ) : (
                  <View style={styles.actionBtnRow}>
                    <Clock size={20} color={locationState.canPunch ? '#FFFFFF' : '#94A3B8'} />
                    <Text
                      style={[
                        styles.primaryPunchBtnText,
                        !locationState.canPunch && { color: isDark ? '#94A3B8' : '#64748B' },
                      ]}
                    >
                      PUNCH IN NOW
                    </Text>
                  </View>
                )}
              </TouchableOpacity>
            ) : !todayRecord?.punchOutTime ? (
              <TouchableOpacity
                style={[
                  styles.primaryPunchBtn,
                  { backgroundColor: '#DC2626' },
                  isPunching && { opacity: 0.8 },
                ]}
                onPress={handlePunchOut}
                disabled={isPunching}
                activeOpacity={0.85}
              >
                {isPunching ? (
                  <View style={styles.actionBtnRow}>
                    <ActivityIndicator size="small" color="#FFFFFF" />
                    <Text style={styles.primaryPunchBtnText}>Verifying Punch Out...</Text>
                  </View>
                ) : (
                  <View style={styles.actionBtnRow}>
                    <Clock size={20} color="#FFFFFF" />
                    <Text style={styles.primaryPunchBtnText}>PUNCH OUT</Text>
                  </View>
                )}
              </TouchableOpacity>
            ) : (
              <View
                style={[
                  styles.completedShiftBanner,
                  { backgroundColor: isDark ? 'rgba(34,197,94,0.1)' : '#F0FDF4', borderColor: isDark ? 'rgba(34,197,94,0.3)' : '#BBF7D0' },
                ]}
              >
                <CheckCircle2 size={20} color={colors.success} />
                <Text style={[styles.completedShiftText, { color: colors.success }]}>
                  Shift completed for today ({todayRecord.totalHours} hrs worked)
                </Text>
              </View>
            )}

            {/* Subtitle / Contextual Guidance */}
            <View style={styles.actionStatusSubtitleRow}>
              {branchesLoading ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={[styles.actionSubtitleText, { color: colors.textSecondary }]}>
                    Loading assigned branch...
                  </Text>
                </View>
              ) : !branchGeofence.valid ? (
                <Text style={[styles.actionSubtitleText, { color: colors.danger }]}>
                  {branchGeofence.message}
                </Text>
              ) : isLocating ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={[styles.actionSubtitleText, { color: colors.textSecondary }]}>
                    Detecting distance to {branchGeofence.branch.branchName}...
                  </Text>
                </View>
              ) : locationState.status === 'INSIDE_GEOFENCE' ? (
                <Text style={[styles.actionSubtitleText, { color: colors.success }]}>
                  ✓ Inside {branchGeofence.branch.branchName} area ({Math.round(distanceMeters || 0)}m / allowed {effectiveAllowedRadius}m)
                </Text>
              ) : locationState.status === 'OUTSIDE_GEOFENCE' ? (
                <Text style={[styles.actionSubtitleText, { color: colors.warning }]}>
                  ⚠ Outside {branchGeofence.branch.branchName} geofence ({Math.round(distanceMeters || 0)}m / allowed {effectiveAllowedRadius}m)
                </Text>
              ) : (
                <Text style={[styles.actionSubtitleText, { color: colors.textSecondary }]}>
                  Store hours: {config.openingTime} - {config.closingTime}
                </Text>
              )}
            </View>
          </View>

          {/* Today's Punch Metrics Row */}
          <View style={[styles.statusInfoGrid, { borderTopColor: colors.border }]}>
            <View style={styles.statusInfoItem}>
              <Text style={[styles.statusInfoLabel, { color: colors.textSecondary }]}>Punch In</Text>
              <Text style={[styles.statusInfoValue, { color: colors.text }]}>
                {todayRecord?.punchInTime ? formatTime(todayRecord.punchInTime) : '--:--'}
              </Text>
            </View>
            <View style={styles.statusInfoItem}>
              <Text style={[styles.statusInfoLabel, { color: colors.textSecondary }]}>Punch Out</Text>
              <Text style={[styles.statusInfoValue, { color: colors.text }]}>
                {todayRecord?.punchOutTime ? formatTime(todayRecord.punchOutTime) : '--:--'}
              </Text>
            </View>
            <View style={styles.statusInfoItem}>
              <Text style={[styles.statusInfoLabel, { color: colors.textSecondary }]}>Hours Today</Text>
              <Text style={[styles.statusInfoValue, { color: colors.primary }]}>
                {todayRecord?.totalHours ? `${todayRecord.totalHours} hrs` : '--'}
              </Text>
            </View>
          </View>
        </AppCard>

        {/* --- Quick Verification Status Bar (Single Compact Strip) --- */}
        <View
          style={[
            styles.verificationStrip,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          {/* GPS Chip */}
          <TouchableOpacity
            style={styles.stripItem}
            onPress={() => fetchLiveLocation(true)}
            activeOpacity={0.7}
          >
            <MapPin
              size={14}
              color={
                locationState.status === 'INSIDE_GEOFENCE'
                  ? colors.success
                  : locationState.status === 'OUTSIDE_GEOFENCE'
                  ? colors.warning
                  : colors.primary
              }
            />
            <Text
              style={[
                styles.stripItemText,
                {
                  color:
                    locationState.status === 'INSIDE_GEOFENCE'
                      ? colors.success
                      : locationState.status === 'OUTSIDE_GEOFENCE'
                      ? colors.warning
                      : colors.textSecondary,
                },
              ]}
              numberOfLines={1}
            >
              {isLocating
                ? 'Locating...'
                : locationState.status === 'INSIDE_GEOFENCE'
                ? `GPS: OK (${Math.round(distanceMeters || 0)}m)`
                : 'GPS: Outside'}
            </Text>
            <RotateCw size={11} color={colors.textSecondary} style={{ marginLeft: 2 }} />
          </TouchableOpacity>

          <View style={[styles.stripDivider, { backgroundColor: colors.border }]} />

          {/* Biometrics Chip */}
          <View style={styles.stripItem}>
            <ShieldCheck
              size={14}
              color={
                bioEnrollmentStatus?.canVerify !== false
                  ? colors.success
                  : colors.warning
              }
            />
            <Text
              style={[
                styles.stripItemText,
                {
                  color:
                    bioEnrollmentStatus?.canVerify !== false
                      ? colors.success
                      : colors.warning,
                },
              ]}
              numberOfLines={1}
            >
              {bioEnrollmentStatus?.canVerify !== false ? 'Face: Ready' : 'Face: Pending'}
            </Text>
          </View>

          <View style={[styles.stripDivider, { backgroundColor: colors.border }]} />

          {/* Device Chip */}
          <TouchableOpacity
            style={styles.stripItem}
            onPress={() => setDeviceModalVisible(true)}
            activeOpacity={0.7}
          >
            <Smartphone
              size={14}
              color={deviceStatus?.status === 'APPROVED' ? colors.success : colors.warning}
            />
            <Text
              style={[
                styles.stripItemText,
                {
                  color: deviceStatus?.status === 'APPROVED' ? colors.success : colors.warning,
                },
              ]}
              numberOfLines={1}
            >
              {deviceStatus?.status === 'APPROVED' ? 'Device: OK' : 'Device: Pending'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Shop Location & Geofence Status Card */}
        <AppCard style={{ marginBottom: SPACING.md }}>
          <View style={styles.cardHeaderRow}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <MapPin size={18} color={colors.primary} style={{ marginRight: 6 }} />
              <Text style={[styles.cardTitle, { color: colors.text }]}>Shop Location Status</Text>
            </View>
            <TouchableOpacity
              onPress={() => fetchLiveLocation(true)}
              style={[
                styles.refreshLocationBtn,
                { borderColor: colors.border, backgroundColor: isDark ? colors.surface : colors.borderLight },
              ]}
              disabled={isLocating}
              activeOpacity={0.7}
            >
              {isLocating ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <RotateCw size={12} color={colors.primary} />
                  <Text style={[styles.refreshText, { color: colors.primary }]}>Refresh GPS</Text>
                </View>
              )}
            </TouchableOpacity>
          </View>

          {/* Collapsible Technical Details for Diagnostics / Acceptance Verification */}
          {(locationState.status === 'LOCATION_DISABLED' || locationState.status === 'PERMISSION_DENIED') && (
            <TouchableOpacity
              style={[
                styles.diagToggleRow,
                { borderTopColor: colors.border, justifyContent: 'space-between' },
              ]}
              onPress={() =>
                locationState.status === 'LOCATION_DISABLED'
                  ? LocationService.openLocationSettings()
                  : LocationService.openAppSettings()
              }
              activeOpacity={0.7}
            >
              <Text style={[styles.diagToggleText, { color: colors.danger, fontWeight: '600' }]}>
                {locationState.status === 'LOCATION_DISABLED'
                  ? 'Location Services Off — Tap to Enable GPS'
                  : 'Location Permission Needed — Tap to Open Settings'}
              </Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={[styles.diagToggleRow, { borderTopColor: colors.border }]}
            onPress={() => setShowDiagnostics(!showDiagnostics)}
            activeOpacity={0.7}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Navigation size={13} color={colors.textSecondary} />
              <Text style={[styles.diagToggleText, { color: colors.textSecondary }]}>
                Technical Details
              </Text>
            </View>
            {showDiagnostics ? (
              <ChevronUp size={14} color={colors.textSecondary} />
            ) : (
              <ChevronDown size={14} color={colors.textSecondary} />
            )}
          </TouchableOpacity>

          {showDiagnostics && (
            <View style={[styles.diagCardBody, { backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : '#F8FAFC' }]}>
              <View style={styles.diagRow}>
                <Text style={[styles.diagLabel, { color: colors.textSecondary }]}>Current Distance</Text>
                <Text style={[styles.diagValMono, { color: colors.text }]}>
                  {distanceMeters !== null ? `${Math.round(distanceMeters)}m from store` : '--'}
                </Text>
              </View>
              <View style={styles.diagRow}>
                <Text style={[styles.diagLabel, { color: colors.textSecondary }]}>Geofence Status</Text>
                <Text
                  style={[
                    styles.diagValMono,
                    {
                      color: locationState.canPunch ? colors.success : colors.warning,
                      fontWeight: '700',
                    },
                  ]}
                >
                  {locationState.status}
                </Text>
              </View>
            </View>
          )}
        </AppCard>

        {/* Section 4: Working Hours Summary */}
        <View style={styles.statsRow}>
          <View style={[styles.statBox, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text
              style={[styles.statValue, { color: colors.success }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
            >
              {stats.presentCount}
            </Text>
            <Text style={[styles.statTitle, { color: colors.textSecondary }]} numberOfLines={1}>
              Present Days
            </Text>
          </View>

          <View style={[styles.statBox, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text
              style={[styles.statValue, { color: colors.warning }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
            >
              {stats.lateCount}
            </Text>
            <Text style={[styles.statTitle, { color: colors.textSecondary }]} numberOfLines={1}>
              Late Arrivals
            </Text>
          </View>

          <View style={[styles.statBox, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text
              style={[styles.statValue, { color: colors.primary }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
            >
              {stats.totalWorkingHours}h
            </Text>
            <Text style={[styles.statTitle, { color: colors.textSecondary }]} numberOfLines={1}>
              Total Hours
            </Text>
          </View>
        </View>

        {/* Section 5: Attendance History */}
        <SectionHeader
          title="Attendance History"
          subtitle={
            records.length > 0
              ? `${records.length} record${records.length > 1 ? 's' : ''} in ${selectedPeriod}`
              : 'Recent check-ins & shifts'
          }
        />

        {/* Dedicated Full-Width Segmented Period Switcher */}
        <View
          style={[
            styles.periodSegmentContainer,
            {
              backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#F1F5F9',
              borderColor: isDark ? colors.border : '#E2E8F0',
            },
          ]}
        >
          {(['daily', 'weekly', 'monthly'] as const).map(tab => {
            const isActive = selectedPeriod === tab;
            return (
              <TouchableOpacity
                key={tab}
                style={[
                  styles.periodSegmentTab,
                  isActive && {
                    backgroundColor: colors.primary,
                    ...SHADOWS.subtle,
                  },
                ]}
                onPress={() => setSelectedPeriod(tab)}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={`${tab.charAt(0).toUpperCase() + tab.slice(1)} attendance`}
                accessibilityState={{ selected: isActive }}
              >
                <Text
                  style={[
                    styles.periodSegmentText,
                    {
                      color: isActive ? '#FFFFFF' : colors.textSecondary,
                      fontWeight: isActive ? '700' : '600',
                    },
                  ]}
                >
                  {tab.charAt(0).toUpperCase() + tab.slice(1)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {displayedRecords.length === 0 ? (
          <EmptyState
            icon={<AppIcon name="calendar" size={26} color={colors.primary} />}
            title="No Attendance Records"
            description="No attendance logs found for the selected period."
          />
        ) : (
          displayedRecords.map((rec, index) => (
            <AppCard key={rec.id || index} style={styles.historyCard}>
              <View style={styles.historyCardHeader}>
                <View>
                  <Text style={[styles.historyDate, { color: colors.text }]}>
                    {formatDate(rec.date)}
                  </Text>
                  <Text style={[styles.historyStaffName, { color: colors.textSecondary }]}>
                    {rec.userName}
                  </Text>
                </View>
                <StatusBadge
                  label={rec.status.toUpperCase()}
                  variant={
                    rec.status === 'present'
                      ? 'success'
                      : rec.status === 'late'
                      ? 'warning'
                      : rec.status === 'leave'
                      ? 'info'
                      : 'danger'
                  }
                  size="small"
                />
              </View>

              <View style={[styles.historyGrid, { borderTopColor: colors.border }]}>
                <View style={styles.historyCol}>
                  <Text style={[styles.historyLabel, { color: colors.textSecondary }]}>Time In</Text>
                  <Text style={[styles.historyVal, { color: colors.text }]}>
                    {rec.punchInTime ? formatTime(rec.punchInTime) : '--:--'}
                  </Text>
                </View>
                <View style={styles.historyCol}>
                  <Text style={[styles.historyLabel, { color: colors.textSecondary }]}>Time Out</Text>
                  <Text style={[styles.historyVal, { color: colors.text }]}>
                    {rec.punchOutTime ? formatTime(rec.punchOutTime) : '--:--'}
                  </Text>
                </View>
                <View style={styles.historyCol}>
                  <Text style={[styles.historyLabel, { color: colors.textSecondary }]}>Hours</Text>
                  <Text style={[styles.historyVal, { color: colors.primary }]}>
                    {rec.totalHours ? `${rec.totalHours} hrs` : '--'}
                  </Text>
                </View>
              </View>

              {rec.verificationMethod === 'face_recognition' && (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    marginTop: 8,
                    paddingTop: 6,
                    borderTopWidth: 1,
                    borderTopColor: colors.borderLight,
                  }}
                >
                  <ShieldCheck size={13} color={colors.success} style={{ marginRight: 4 }} />
                  <Text style={{ fontSize: 11, color: colors.success, fontWeight: '600' }}>
                    Face Verified ({Math.round((rec.faceVerificationScore || 0.96) * 100)}% match, Liveness: {Math.round((rec.faceLivenessScore || 0.94) * 100)}%)
                  </Text>
                </View>
              )}
            </AppCard>
          ))
        )}

        {/* Section 6: My Leave Requests */}
        <SectionHeader
          title="My Leave Requests"
          subtitle="Apply for leave & track approval status"
          actionText="Apply Leave"
          onActionPress={() => {
            setLeaveFormError('');
            setApplyLeaveModalVisible(true);
          }}
        />

        {leaveRequests.length === 0 ? (
          <EmptyState
            icon={<AppIcon name="calendar" size={26} color={colors.primary} />}
            title="No Leave Requests"
            description="Tap Apply Leave to submit a leave request."
            actionTitle="Apply Leave"
            onActionPress={() => {
              setLeaveFormError('');
              setApplyLeaveModalVisible(true);
            }}
          />
        ) : (
          leaveRequests.map((req) => (
            <AppCard key={req.id} style={styles.historyCard}>
              <View style={styles.historyCardHeader}>
                <View style={{ flex: 1, paddingRight: SPACING.sm }}>
                  <Text style={[styles.historyDate, { color: colors.text }]}>
                    {LEAVE_TYPE_LABELS[req.leaveType] || req.leaveType}
                  </Text>
                  <Text style={[styles.historyStaffName, { color: colors.textSecondary }]}>
                    {formatDate(req.fromDate)} — {formatDate(req.toDate)}
                  </Text>
                </View>
                <StatusBadge
                  label={req.status.toUpperCase()}
                  variant={
                    req.status === 'approved'
                      ? 'success'
                      : req.status === 'pending'
                      ? 'warning'
                      : 'danger'
                  }
                  size="small"
                />
              </View>
              <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 4 }}>
                {req.reason}
              </Text>
              {req.status === 'rejected' && req.rejectionReason ? (
                <Text style={{ fontSize: 12, color: colors.danger, marginTop: 6, fontWeight: '600' }}>
                  Rejection Reason: {req.rejectionReason}
                </Text>
              ) : null}
            </AppCard>
          ))
        )}
      </ScrollView>

      <ModalCard
        visible={applyLeaveModalVisible}
        title="Apply for Leave"
        subtitle="Submit a leave request for Admin approval"
        onClose={() => setApplyLeaveModalVisible(false)}
      >
        <Text style={{ fontSize: 12, fontWeight: '600', color: colors.textSecondary, marginBottom: 6 }}>
          Leave Type
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: SPACING.sm }}>
          {(['casual', 'sick', 'emergency', 'other'] as LeaveType[]).map((type) => (
            <FilterChip
              key={type}
              label={LEAVE_TYPE_LABELS[type]}
              active={leaveType === type}
              onPress={() => setLeaveType(type)}
            />
          ))}
        </View>
        <CalendarDatePickerField
          label="From Date *"
          value={leaveFromDate}
          onChange={(iso) => {
            const clamped = clampDateRange(iso, normalizeDateInputToIso(leaveToDate));
            setLeaveFromDate(clamped.fromDate);
            setLeaveToDate(clamped.toDate);
            setLeaveFormError('');
          }}
          testID="leave-from-date-picker"
        />
        <CalendarDatePickerField
          label="To Date *"
          value={leaveToDate}
          minimumDate={normalizeDateInputToIso(leaveFromDate)}
          onChange={(iso) => {
            const clamped = clampDateRange(normalizeDateInputToIso(leaveFromDate), iso);
            setLeaveToDate(clamped.toDate);
            setLeaveFormError('');
          }}
          testID="leave-to-date-picker"
        />
        <Input
          label="Reason *"
          placeholder="Short reason for leave"
          value={leaveReason}
          onChangeText={setLeaveReason}
          multiline
        />
        {leaveFormError ? (
          <Text style={{ fontSize: 12, color: colors.danger, marginBottom: SPACING.sm }}>
            {leaveFormError}
          </Text>
        ) : null}
        <PrimaryButton
          title={isSubmittingLeave ? 'Submitting...' : 'Submit Leave Request'}
          onPress={handleSubmitLeaveRequest}
          loading={isSubmittingLeave}
        />
      </ModalCard>

      {currentUser && (
        <FaceVerificationModal
          visible={faceModalVisible}
          user={currentUser}
          action={faceModalAction}
          onSuccess={handleVerificationSuccess}
          onClose={() => setFaceModalVisible(false)}
          onEnrollFace={() => {
            setFaceModalVisible(false);
            setFaceRecoveryModalVisible(true);
          }}
        />
      )}

      {currentUser && (
        <DeviceBindingModal
          visible={deviceModalVisible}
          currentUser={currentUser}
          onClose={() => setDeviceModalVisible(false)}
          onUpdated={loadAttendance}
        />
      )}

      {currentUser && (
        <FaceRegistrationModal
          visible={faceRecoveryModalVisible}
          staff={currentUser}
          currentUserId={currentUser.id}
          onSuccess={async () => {
            setFaceRecoveryModalVisible(false);
            showSuccess(
              'Face Recovery Submitted',
              'Your face recovery has been submitted for Administrator review. Punch In and Punch Out will be enabled once your store administrator verifies and approves this face.'
            );
            await loadAttendance();
          }}
          onClose={() => setFaceRecoveryModalVisible(false)}
        />
      )}
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  content: {
    padding: SPACING.lg,
    paddingBottom: SPACING.huge,
  },
  heroAttendanceCard: {
    padding: SPACING.md,
    marginBottom: SPACING.md,
  },
  heroHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: SPACING.md,
  },
  heroDateText: {
    ...TYPOGRAPHY.captionSmall,
    fontWeight: '700',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  heroMainStatus: {
    ...TYPOGRAPHY.h3,
    fontWeight: '800',
    marginTop: 2,
  },
  heroActionContainer: {
    marginVertical: SPACING.xs,
  },
  primaryPunchBtn: {
    minHeight: 52,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    ...SHADOWS.subtle,
  },
  primaryPunchBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 16,
    letterSpacing: 0.5,
  },
  actionBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  actionStatusSubtitleRow: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    marginBottom: 4,
  },
  actionSubtitleText: {
    ...TYPOGRAPHY.captionSmall,
    fontWeight: '600',
    textAlign: 'center',
  },
  completedShiftBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  completedShiftText: {
    ...TYPOGRAPHY.bodyBold,
    fontSize: 14,
    fontWeight: '700',
  },
  verificationStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    marginBottom: SPACING.md,
  },
  stripItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    justifyContent: 'center',
  },
  stripItemText: {
    fontSize: 11,
    fontWeight: '700',
  },
  stripDivider: {
    width: 1,
    height: 18,
  },
  headerActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    width: '100%',
  },
  headerActionBtn: {
    flex: 1,
    height: 46,
    minHeight: 44,
    borderWidth: 1.5,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  headerActionBtnText: {
    ...TYPOGRAPHY.bodyBold,
    fontSize: 14,
    fontWeight: '700',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.sm,
  },
  sectionSubtitle: {
    ...TYPOGRAPHY.captionSmall,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  mainStatusText: {
    ...TYPOGRAPHY.h3,
    fontWeight: '800',
    marginTop: 2,
  },
  statusInfoGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: SPACING.md,
    paddingTop: SPACING.sm,
    borderTopWidth: 1,
  },
  statusInfoItem: {
    flex: 1,
  },
  statusInfoLabel: {
    ...TYPOGRAPHY.captionSmall,
  },
  statusInfoValue: {
    ...TYPOGRAPHY.bodyBold,
    marginTop: 2,
  },
  cardTitle: {
    ...TYPOGRAPHY.bodyBold,
  },
  refreshLocationBtn: {
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  refreshText: {
    ...TYPOGRAPHY.captionSmall,
    fontWeight: '600',
  },
  geoIndicatorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    marginVertical: SPACING.sm,
  },
  geoIndicatorTitle: {
    ...TYPOGRAPHY.bodyBold,
    fontSize: 13,
  },
  geoIndicatorSub: {
    ...TYPOGRAPHY.captionSmall,
    marginTop: 2,
  },
  shopHoursRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  shopHoursText: {
    ...TYPOGRAPHY.caption,
  },
  diagToggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    paddingTop: SPACING.sm,
    marginTop: SPACING.sm,
    marginBottom: 4,
  },
  diagToggleText: {
    ...TYPOGRAPHY.captionSmall,
    fontWeight: '700',
  },
  diagCardBody: {
    padding: SPACING.sm,
    borderRadius: RADIUS.md,
    marginVertical: SPACING.xs,
    gap: 6,
  },
  diagRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  diagLabel: {
    ...TYPOGRAPHY.captionSmall,
    fontSize: 11,
  },
  diagValMono: {
    ...TYPOGRAPHY.captionSmall,
    fontSize: 11,
    fontFamily: 'monospace',
    fontWeight: '600',
  },
  punchActionsContainer: {
    flexDirection: 'row',
    gap: SPACING.md,
    marginVertical: SPACING.sm,
  },
  largePunchButton: {
    flex: 1,
  },
  statsRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginVertical: SPACING.sm,
  },
  statBox: {
    flex: 1,
    minWidth: 0,
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    alignItems: 'center',
  },
  statValue: {
    ...TYPOGRAPHY.h3,
    fontWeight: '800',
  },
  statTitle: {
    ...TYPOGRAPHY.captionSmall,
    marginTop: 4,
  },
  periodSegmentContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 42,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    padding: 3,
    marginBottom: SPACING.md,
  },
  periodSegmentTab: {
    flex: 1,
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: RADIUS.full,
  },
  periodSegmentText: {
    fontSize: 13,
    letterSpacing: 0.1,
  },
  staffChips: {
    marginBottom: SPACING.md,
  },
  staffChipsContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingRight: SPACING.xl,
    paddingBottom: 2,
  },
  historyCard: {
    marginVertical: 4,
  },
  historyCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.sm,
  },
  historyDate: {
    ...TYPOGRAPHY.bodyBold,
  },
  historyStaffName: {
    ...TYPOGRAPHY.captionSmall,
    marginTop: 1,
  },
  historyGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    paddingTop: SPACING.sm,
  },
  historyCol: {
    flex: 1,
  },
  historyLabel: {
    ...TYPOGRAPHY.captionSmall,
    textTransform: 'uppercase',
  },
  historyVal: {
    ...TYPOGRAPHY.bodyBold,
    fontSize: 13,
    marginTop: 2,
  },
  pendingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: SPACING.sm + 2,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    marginBottom: SPACING.md,
    gap: SPACING.sm,
  },
  pendingBannerIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pendingBannerTextCol: {
    flex: 1,
    gap: 1,
  },
  pendingBannerTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  pendingBannerSubtitle: {
    fontSize: 11,
    fontWeight: '500',
  },
  pendingBannerPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
  },
  pendingBannerAction: {
    fontSize: 12,
    fontWeight: '700',
  },
});
