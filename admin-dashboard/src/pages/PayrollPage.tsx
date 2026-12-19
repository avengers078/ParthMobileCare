import React, { useEffect, useState, useMemo } from 'react';
import {
  Wallet,
  Download,
  Calendar,
  DollarSign,
  User,
  CheckCircle2,
  Clock,
  FileText,
  Search,
  RotateCcw,
  CreditCard,
  Building,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import { ApiService } from '../services/api';
import {
  Modal,
  Badge,
  EmptyState,
  Button,
  Input,
  Select,
  Card,
  ExportDropdown,
  TablePagination,
  RefreshButton,
  ISTDateInput,
} from '../components/common';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { User as StaffUser, SalarySlip, SalesTarget, Branch, SecondHandSale, CustomerLead } from '../types';
import { NavigationParams } from '../utils/notificationRouter';
import { formatDateIST, getISTDateString, getISTMonthString } from '../utils/dateUtils';
import { DEFAULT_PAGE_SIZE, paginateItems } from '../utils/pagination';
import { calculateNetPayable, getEffectiveSlipStatus, resolvePayableIncentive } from '../utils/payrollUtils';
import {
  computeMonthlyLeadsPerformance,
  computeMonthlySalesPerformance,
  evaluateTargetIncentive,
} from '../utils/targetPerformance';
import { resolveBranchDetails } from '../utils/staffValidation';

interface PayrollPageProps {
  initialParams?: NavigationParams | null;
  onClearParams?: () => void;
}

export const PayrollPage: React.FC<PayrollPageProps> = ({ initialParams, onClearParams }) => {
  const { currentUser } = useAuth();
  const { showSuccess, showError } = useToast();
  // Month selector YYYY-MM
  const currentMonthStr = getISTMonthString();
  const cachedUsers = ApiService.getStaleCache<StaffUser[]>('users');
  const cachedSlips = ApiService.getStaleCache<SalarySlip[]>(`slips_${currentMonthStr}`);
  const cachedTargets = ApiService.getStaleCache<SalesTarget[]>(`targets_${currentMonthStr}`);
  const hasCachedPayroll = Boolean(cachedUsers && cachedSlips && cachedTargets);

  const [users, setUsers] = useState<StaffUser[]>(() =>
    (cachedUsers ?? []).filter(user => user.isActive !== false && user.role === 'staff')
  );
  const [branches, setBranches] = useState<Branch[]>(() => ApiService.getStaleCache<Branch[]>('branches') ?? []);
  const [slips, setSlips] = useState<SalarySlip[]>(() => cachedSlips ?? []);
  const [targets, setTargets] = useState<SalesTarget[]>(() => cachedTargets ?? []);
  const [sales, setSales] = useState<SecondHandSale[]>(() => ApiService.getStaleCache<SecondHandSale[]>('sales') ?? []);
  const [leads, setLeads] = useState<CustomerLead[]>(() => ApiService.getStaleCache<CustomerLead[]>('leads') ?? []);
  const [loading, setLoading] = useState(!hasCachedPayroll);
  const [refreshing, setRefreshing] = useState(false);

  const [selectedMonth, setSelectedMonth] = useState(currentMonthStr);
  const [search, setSearch] = useState('');
  const [filterBranch, setFilterBranch] = useState<string>('all');
  const [filterPayment, setFilterPayment] = useState<'all' | 'paid' | 'approved' | 'draft' | 'unissued'>('all');

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  // Generate Slip Modal
  const [generateModalOpen, setGenerateModalOpen] = useState(false);
  const [selectedStaff, setSelectedStaff] = useState<StaffUser | null>(null);
  const [goodWorkBonusInput, setGoodWorkBonusInput] = useState('0');
  const [workingDays, setWorkingDays] = useState(26);
  const [presentDays, setPresentDays] = useState(26);
  const [lateDays, setLateDays] = useState(0);
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Target & Incentive Config Modal
  const [targetModalOpen, setTargetModalOpen] = useState(false);
  const [targetStaff, setTargetStaff] = useState<StaffUser | null>(null);
  const [targetAmountInput, setTargetAmountInput] = useState('0');
  const [targetUnitsInput, setTargetUnitsInput] = useState('0');
  const [incentivePercentInput, setIncentivePercentInput] = useState('0');
  const [incentiveThresholdInput, setIncentiveThresholdInput] = useState('100');
  const [incentiveStatusInput, setIncentiveStatusInput] = useState<'pending' | 'approved' | 'rejected'>('pending');
  const [targetSaving, setTargetSaving] = useState(false);

  // Reverse / Unlock Modal
  const [reverseModalOpen, setReverseModalOpen] = useState(false);
  const [slipToReverse, setSlipToReverse] = useState<SalarySlip | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reversing, setReversing] = useState(false);

  // Payment Confirmation Modal
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [selectedSlipForPayment, setSelectedSlipForPayment] = useState<SalarySlip | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'Bank Transfer' | 'UPI' | 'Cash'>('Bank Transfer');
  const [transactionRef, setTransactionRef] = useState('');
  const [paidDate, setPaidDate] = useState(() => getISTDateString());
  const [paymentSubmitting, setPaymentSubmitting] = useState(false);

  const loadPayrollData = async (forceRefresh = false) => {
    if (forceRefresh && refreshing) return;
    if (forceRefresh) {
      setRefreshing(true);
    } else if (users.length === 0) {
      setLoading(true);
    }
    try {
      const [u, s, t, b, shSales, leadList] = await Promise.all([
        ApiService.getUsers(forceRefresh),
        ApiService.getSalarySlips(selectedMonth, forceRefresh),
        ApiService.getSalesTargets(selectedMonth, forceRefresh),
        ApiService.getBranches(forceRefresh).catch(() => ApiService.getStaleCache<Branch[]>('branches') ?? []),
        ApiService.getSecondHandSales(forceRefresh).catch(() => ApiService.getStaleCache<SecondHandSale[]>('sales') ?? []),
        ApiService.getLeads(forceRefresh).catch(() => ApiService.getStaleCache<CustomerLead[]>('leads') ?? []),
      ]);
      setUsers(u.filter(user => user.isActive !== false && user.role === 'staff'));
      setSlips(s);
      setTargets(t);
      setBranches(b);
      setSales(shSales);
      setLeads(leadList);
      if (forceRefresh) {
        showSuccess('Payroll records refreshed successfully.');
      }
    } catch (err) {
      console.warn('Payroll load error:', err);
      showError(err, 'We could not load payroll information. Please try again.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadPayrollData();

    // Real-time listener for salary slips in selected month
    const unsubSlips = ApiService.subscribeToSalarySlips(
      selectedMonth,
      (liveSlips) => {
        setSlips(liveSlips);
        setLoading(false);
      },
      (err) => console.warn('[PayrollPage] Slips listener fallback:', err)
    );

    // Real-time listener for sales targets in selected month
    const unsubTargets = ApiService.subscribeToSalesTargets(
      selectedMonth,
      (liveTargets) => {
        setTargets(liveTargets);
      },
      (err) => console.warn('[PayrollPage] Targets listener fallback:', err)
    );

    const unsubBranches = ApiService.subscribeToBranches(
      (liveBranches) => setBranches(liveBranches),
      () => {}
    );

    return () => {
      unsubSlips();
      unsubTargets();
      unsubBranches();
    };
  }, [selectedMonth]);

  useEffect(() => {
    if (!initialParams || loading) return;

    if (initialParams.month) {
      setSelectedMonth(initialParams.month);
    }
    if (initialParams.staffId) {
      const staff = users.find(u => u.id === initialParams.staffId);
      if (staff) {
        setSelectedStaff(staff);
        handleOpenGenerate(staff);
      } else if (users.length > 0) {
        showError(new Error('Record unavailable'), 'This record is no longer available.');
      }
    }
    onClearParams?.();
  }, [initialParams, users, loading]);

  const handleOpenGenerate = async (staff: StaffUser) => {
    const existingSlip = slips.find(s => s.staffId === staff.id);
    if (existingSlip && (existingSlip.isPaid || existingSlip.status === 'paid' || existingSlip.status === 'approved')) {
      showError(new Error('Locked slip'), 'Approved or paid salary slips are locked. Reverse/unlock with a reason before editing.');
      return;
    }

    setSelectedStaff(staff);
    setAttendanceLoading(true);
    setGenerateModalOpen(true);
    setGoodWorkBonusInput(String(Math.max(0, Number(existingSlip?.additions ?? 0) || 0)));
    setWorkingDays(existingSlip?.totalWorkingDays ?? 26);

    try {
      const monthAttendance = await ApiService.getStaffAttendanceForMonth(staff.id, selectedMonth);
      const computedPresent = monthAttendance.filter(
        r => r.status === 'present' || r.status === 'late' || r.status === 'half_day'
      ).length;
      const computedLate = monthAttendance.filter(r => r.isLate).length;

      setPresentDays(existingSlip?.presentDays ?? computedPresent);
      setLateDays(existingSlip?.lateDays ?? computedLate);
    } catch (e) {
      console.warn('Could not compute attendance stats:', e);
      setPresentDays(existingSlip?.presentDays ?? 0);
      setLateDays(existingSlip?.lateDays ?? 0);
    } finally {
      setAttendanceLoading(false);
    }
  };

  const allEligibleSales = sales;

  const staffPerformanceMap = useMemo(() => {
    const map = new Map<
      string,
      {
        salesPerf: ReturnType<typeof computeMonthlySalesPerformance>;
        leadsPerf: ReturnType<typeof computeMonthlyLeadsPerformance>;
        incentiveEval: ReturnType<typeof evaluateTargetIncentive>;
      }
    >();
    for (const staff of users) {
      const target = targets.find(t => t.staffId === staff.id) || null;
      const salesPerf = computeMonthlySalesPerformance({
        sales: allEligibleSales,
        target,
        staffId: staff.id,
        monthKey: selectedMonth,
      });
      const leadsPerf = computeMonthlyLeadsPerformance({
        leads,
        staffId: staff.id,
        monthKey: selectedMonth,
      });
      const incentiveEval = evaluateTargetIncentive({ target, salesPerformance: salesPerf });
      map.set(staff.id, { salesPerf, leadsPerf, incentiveEval });
    }
    return map;
  }, [users, targets, allEligibleSales, leads, selectedMonth]);

  const handleOpenTargetModal = (staff: StaffUser) => {
    const existingTarget = targets.find(t => t.staffId === staff.id);
    setTargetStaff(staff);
    setTargetAmountInput(String(existingTarget?.targetAmount ?? staff.monthlyTarget ?? 0));
    setTargetUnitsInput(String(existingTarget?.targetUnits ?? 0));
    setIncentivePercentInput(String(existingTarget?.incentivePercent ?? 0));
    setIncentiveThresholdInput(String(existingTarget?.incentiveThresholdPercent ?? 100));
    setIncentiveStatusInput(existingTarget?.incentiveStatus ?? 'pending');
    setTargetModalOpen(true);
  };

  const handleSaveTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetStaff) return;
    const targetAmt = Math.max(0, Number(targetAmountInput) || 0);
    const targetUnits = Math.max(0, Number(targetUnitsInput) || 0);
    const incPct = Math.max(0, Number(incentivePercentInput) || 0);
    const thresholdPct = Math.min(200, Math.max(0, Number(incentiveThresholdInput) || 0));

    setTargetSaving(true);
    try {
      const existing = targets.find(t => t.staffId === targetStaff.id);
      const perf = staffPerformanceMap.get(targetStaff.id);
      const verifiedAchieved = perf?.salesPerf.achievedAmount ?? 0;
      const verifiedUnits = perf?.salesPerf.achievedUnits ?? 0;
      const salesPerfForSave = computeMonthlySalesPerformance({
        sales: allEligibleSales,
        target: {
          staffId: targetStaff.id,
          month: selectedMonth,
          targetAmount: targetAmt,
          incentivePercent: incPct,
          incentiveRuleType: incPct > 0 ? 'percentage_of_sales' : 'unconfigured',
          incentiveThresholdPercent: thresholdPct,
        },
        staffId: targetStaff.id,
        monthKey: selectedMonth,
      });
      const evalRes = evaluateTargetIncentive({
        target: {
          staffId: targetStaff.id,
          month: selectedMonth,
          targetAmount: targetAmt,
          incentivePercent: incPct,
          incentiveRuleType: incPct > 0 ? 'percentage_of_sales' : 'unconfigured',
          incentiveThresholdPercent: thresholdPct,
        },
        salesPerformance: salesPerfForSave,
      });

      await ApiService.saveSalesTarget(
        {
          id: existing?.id || `target_${targetStaff.id}_${selectedMonth}`,
          staffId: targetStaff.id,
          staffName: targetStaff.name,
          month: selectedMonth,
          targetAmount: targetAmt,
          achievedAmount: verifiedAchieved,
          targetUnits,
          achievedUnits: verifiedUnits,
          incentivePercent: incPct,
          incentiveThresholdPercent: thresholdPct,
          calculatedIncentive: evalRes.amount,
          incentiveStatus: incentiveStatusInput,
          incentiveRuleType: incPct > 0 ? 'percentage_of_sales' : 'unconfigured',
          ...(targetStaff.branchId ? { branchId: targetStaff.branchId } : {}),
          ...(incentiveStatusInput === 'approved' ? { approvedBy: currentUser?.id || 'admin', approvedAt: new Date().toISOString() } : {}),
        },
        currentUser ? { id: currentUser.id, name: currentUser.name } : undefined
      );
      showSuccess(`Target & incentive configuration saved for ${targetStaff.name}.`);
      setTargetModalOpen(false);
      await loadPayrollData();
    } catch (err: any) {
      showError(err, 'Could not save target & incentive configuration.');
    } finally {
      setTargetSaving(false);
    }
  };

  const handleCreateSalarySlip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStaff) return;

    setSubmitting(true);
    try {
      const target = targets.find(t => t.staffId === selectedStaff.id);
      const perf = staffPerformanceMap.get(selectedStaff.id);
      const verifiedAchieved = perf?.salesPerf.achievedAmount ?? 0;
      const evalIncentive = perf?.incentiveEval;
      const incCalc =
        target && evalIncentive
          ? target.incentiveStatus === 'approved'
            ? { amount: evalIncentive.amount, breakdown: evalIncentive.breakdown }
            : {
                amount: 0,
                breakdown:
                  target.incentiveStatus === 'rejected'
                    ? 'Incentive rejected by Admin'
                    : 'Incentive pending Admin approval',
              }
          : resolvePayableIncentive(target);
      const salesIncentive = incCalc.amount;
      const basic = Number(selectedStaff.basicSalary ?? 0);
      const parsedGoodWorkBonus = Number(goodWorkBonusInput);
      const goodWorkBonus = Number.isFinite(parsedGoodWorkBonus) && parsedGoodWorkBonus > 0
        ? Math.round(parsedGoodWorkBonus)
        : 0;
      const net = calculateNetPayable({
        basicSalary: basic,
        salesIncentive,
        attendanceBonus: 0,
        additions: goodWorkBonus,
        deductions: 0,
      });

      const monthNames = [
        'January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December',
      ];
      const [year, monthNum] = selectedMonth.split('-');
      const monthLabel = `${monthNames[parseInt(monthNum, 10) - 1]} ${year}`;
      const branchInfo = resolveBranchDetails(selectedStaff.branchId, branches);

      const newSlip: SalarySlip = {
        id: `slip_${selectedStaff.id}_${selectedMonth}`,
        staffId: selectedStaff.id,
        staffName: selectedStaff.name,
        designation: selectedStaff.designation || 'Sales Executive',
        ...(selectedStaff.branchId ? { branchId: selectedStaff.branchId, branchName: branchInfo.branchName } : {}),
        month: monthLabel,
        monthKey: selectedMonth,
        basicSalary: basic,
        salesIncentive,
        incentivePercent: target?.incentivePercent ?? 0,
        incentiveBreakdown: incCalc.breakdown,
        attendanceBonus: 0,
        additions: goodWorkBonus,
        deductions: 0,
        netSalary: net,
        totalWorkingDays: Math.max(1, Number(workingDays) || 26),
        presentDays: Math.max(0, Number(presentDays) || 0),
        lateDays: Math.max(0, Number(lateDays) || 0),
        salesAchieved: verifiedAchieved,
        generatedDate: getISTDateString(),
        status: 'draft',
        isPaid: false,
      };

      await ApiService.saveSalarySlip(newSlip, currentUser ? { id: currentUser.id, name: currentUser.name } : undefined);
      showSuccess(`Draft salary slip generated for ${selectedStaff.name}.`);
      setGenerateModalOpen(false);
      await loadPayrollData();
    } catch (err: any) {
      showError(err, 'Failed to generate salary slip.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleApproveSlip = async (slip: SalarySlip) => {
    try {
      await ApiService.approveSalarySlip(slip.id, {
        id: currentUser?.id || 'admin',
        name: currentUser?.name || 'Administrator',
      });
      showSuccess(`Approved and locked payroll slip for ${slip.staffName}.`);
      await loadPayrollData();
    } catch (err) {
      showError(err, 'Could not approve salary slip.');
    }
  };

  const handleOpenPaymentModal = (slip: SalarySlip) => {
    if (slip.isPaid || slip.status === 'paid') {
      setSlipToReverse(slip);
      setReverseReason('');
      setReverseModalOpen(true);
    } else {
      setSelectedSlipForPayment(slip);
      setPaymentMethod('Bank Transfer');
      setTransactionRef(`TXN-${Date.now().toString().slice(-6)}`);
      setPaidDate(getISTDateString());
      setPaymentModalOpen(true);
    }
  };

  const handleConfirmReverse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slipToReverse) return;
    setReversing(true);
    try {
      await ApiService.reverseSalarySlip(slipToReverse.id, reverseReason, {
        id: currentUser?.id || 'admin',
        name: currentUser?.name || 'Administrator',
      });
      showSuccess(`Payroll slip for ${slipToReverse.staffName} unlocked to Draft.`);
      setReverseModalOpen(false);
      await loadPayrollData();
    } catch (err: any) {
      showError(err, err?.message || 'Could not reverse payroll slip.');
    } finally {
      setReversing(false);
    }
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSlipForPayment) return;

    setPaymentSubmitting(true);
    try {
      await ApiService.confirmSalaryPayment(
        selectedSlipForPayment.id,
        {
          paidDate,
          paymentMethod,
          transactionRef: transactionRef.trim() || undefined,
        },
        {
          id: currentUser?.id || 'admin',
          name: currentUser?.name || 'Administrator',
        }
      );
      showSuccess(`Disbursed payment recorded for ${selectedSlipForPayment.staffName}.`);
      setPaymentModalOpen(false);
      await loadPayrollData();
    } catch (err) {
      showError(err, 'Could not record payment.');
    } finally {
      setPaymentSubmitting(false);
    }
  };

  const downloadSalarySlipPdf = (slip: SalarySlip) => {
    const doc = new jsPDF();

    // Brand Header
    doc.setFillColor(25, 77, 156); // #194D9C Primary brand blue
    doc.rect(0, 0, 210, 36, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(18);
    doc.text('PARTH MOBILE CARE', 14, 18);
    doc.setFontSize(10);
    doc.text('Official Monthly Salary Pay Slip', 14, 26);
    doc.text(`Period: ${slip.month}`, 145, 26);

    // Employee Summary
    doc.setTextColor(30, 41, 59);
    doc.setFontSize(12);
    doc.text('EMPLOYEE DETAILS', 14, 48);

    doc.setFontSize(10);
    doc.text(`Staff Name: ${slip.staffName}`, 14, 58);
    doc.text(`Designation: ${slip.designation}`, 14, 65);
    doc.text(`Staff ID: ${slip.staffId}`, 14, 72);
    doc.text(`Generated Date: ${slip.generatedDate}`, 130, 58);
    doc.text(`Payment Status: ${slip.isPaid ? 'PAID' : 'PENDING'}`, 130, 65);
    doc.text(`Attendance: ${slip.presentDays} / ${slip.totalWorkingDays} Days`, 130, 72);

    // Earnings Table
    doc.setDrawColor(226, 232, 240);
    doc.line(14, 80, 196, 80);

    doc.setFontSize(11);
    doc.text('EARNINGS & BREAKDOWN', 14, 90);
    doc.text('AMOUNT (INR)', 150, 90);

    doc.setFontSize(10);
    doc.text('Basic Salary', 14, 102);
    doc.text(`INR ${slip.basicSalary.toLocaleString('en-IN')}`, 150, 102);

    doc.text('Monthly Sales Target Incentive', 14, 112);
    doc.text(`INR ${slip.salesIncentive.toLocaleString('en-IN')}`, 150, 112);

    let nextY = 122;
    doc.text('Additional Bonus for Good Work', 14, nextY);
    doc.text(`INR ${(slip.additions ?? 0).toLocaleString('en-IN')}`, 150, nextY);
    nextY += 10;

    if (slip.attendanceBonus > 0) {
      doc.text('Attendance & Punctuality Bonus', 14, nextY);
      doc.text(`INR ${slip.attendanceBonus.toLocaleString('en-IN')}`, 150, nextY);
      nextY += 10;
    }

    if (slip.deductions > 0) {
      doc.text('Deductions / Penalties', 14, nextY);
      doc.text(`- INR ${slip.deductions.toLocaleString('en-IN')}`, 150, nextY);
      nextY += 10;
    }

    doc.line(14, nextY, 196, nextY);

    // Net Salary
    doc.setFontSize(13);
    doc.setTextColor(25, 77, 156);
    doc.text('NET SALARY PAYABLE:', 14, nextY + 12);
    doc.text(`INR ${slip.netSalary.toLocaleString('en-IN')}`, 150, nextY + 12);

    // Signature Area
    doc.setTextColor(148, 163, 184);
    doc.setFontSize(9);
    doc.text('Authorized Signatory — Parth Mobile Care', 14, 210);
    doc.text('Employee Signature', 140, 210);

    doc.save(`SalarySlip_${slip.staffName.replace(/\s+/g, '_')}_${slip.monthKey}.pdf`);
  };

  const filteredUsers = useMemo(() => {
    return users.filter(u => {
      const q = search.toLowerCase().trim();
      const matchSearch =
        !q ||
        u.name?.toLowerCase().includes(q) ||
        u.email?.toLowerCase().includes(q) ||
        u.designation?.toLowerCase().includes(q);

      const slip = slips.find(s => s.staffId === u.id);
      const effectiveStatus = getEffectiveSlipStatus(slip);
      let matchPayment = true;
      if (filterPayment !== 'all') matchPayment = effectiveStatus === filterPayment;

      const matchBranch =
        filterBranch === 'all'
          ? true
          : filterBranch === 'unassigned'
          ? !u.branchId
          : u.branchId === filterBranch;

      return matchSearch && matchPayment && matchBranch;
    });
  }, [users, search, filterPayment, filterBranch, slips]);

  const paginatedUsers = useMemo(
    () => paginateItems(filteredUsers, currentPage, pageSize),
    [filteredUsers, currentPage, pageSize]
  );

  // Export prepared data
  const exportData = useMemo(() => {
    return filteredUsers.map(staff => {
      const slip = slips.find(s => s.staffId === staff.id);
      const target = targets.find(t => t.staffId === staff.id);
      const incentive = slip ? slip.salesIncentive : resolvePayableIncentive(target).amount;
      const basic = slip ? slip.basicSalary : (staff.basicSalary ?? 0);
      const net = slip ? slip.netSalary : basic + incentive;
      const branchInfo = resolveBranchDetails(staff.branchId, branches);
      const status = getEffectiveSlipStatus(slip).toUpperCase();

      return {
        Staff_Name: staff.name,
        Designation: staff.designation || 'Sales Executive',
        Branch: branchInfo.branchName,
        Month: selectedMonth,
        Basic_Salary: basic,
        Incentive_Percent: target?.incentivePercent ?? slip?.incentivePercent ?? 0,
        Sales_Incentive: incentive,
        Bonus: slip ? slip.attendanceBonus : 0,
        Additions: slip ? (slip.additions ?? 0) : 0,
        Deductions: slip ? slip.deductions : 0,
        Net_Payable: net,
        Slip_Status: status,
        Payment_Method: slip?.paymentMethod || '—',
        Transaction_Ref: slip?.transactionRef || slip?.paymentReference || '—',
        Paid_Date: formatDateIST(slip?.paidDate || slip?.paymentDate),
      };
    });
  }, [filteredUsers, slips, targets, branches, selectedMonth]);

  const payrollTotals = useMemo(() => {
    const visibleIds = new Set(filteredUsers.map(u => u.id));
    const visibleSlips = slips.filter(s => visibleIds.has(s.staffId));
    return {
      totalBasic: visibleSlips.reduce((acc, s) => acc + (s.basicSalary || 0), 0),
      totalIncentives: visibleSlips.reduce((acc, s) => acc + (s.salesIncentive || 0), 0),
      totalDeductions: visibleSlips.reduce((acc, s) => acc + (s.deductions || 0), 0),
      totalPayable: visibleSlips.reduce((acc, s) => acc + (s.netSalary || 0), 0),
      totalPaid: visibleSlips.filter(s => s.isPaid || s.status === 'paid').reduce((acc, s) => acc + (s.netSalary || 0), 0),
    };
  }, [filteredUsers, slips]);

  const totalMonthlyPayroll = payrollTotals.totalPayable;
  const paidMonthlyPayroll = payrollTotals.totalPaid;

  return (
    <div className="space-y-6">
      {/* Top Controls Card */}
      <Card noPadding>
        {/* Month & Summary Header */}
        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <label className="block text-[10px] uppercase font-bold text-slate-400 mb-1">
                Payroll Cycle
              </label>
              <input
                type="month"
                value={selectedMonth}
                onChange={e => {
                  setSelectedMonth(e.target.value);
                  setCurrentPage(1);
                }}
                className="px-3.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-slate-800 dark:text-slate-200"
              />
            </div>

            <div className="w-64">
              <label className="block text-[10px] uppercase font-bold text-slate-400 mb-1">
                Search Staff
              </label>
              <Input
                placeholder="Search staff by name or title..."
                icon={Search}
                value={search}
                onChange={e => {
                  setSearch(e.target.value);
                  setCurrentPage(1);
                }}
                onClear={() => setSearch('')}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 sm:gap-4">
            <div className="text-left sm:text-right">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Disbursed / Total Payroll
              </span>
              <p className="text-base font-extrabold text-slate-900 dark:text-white">
                {loading && users.length === 0 ? (
                  <span className="inline-block h-5 w-28 bg-slate-200 dark:bg-slate-750 rounded animate-pulse" />
                ) : (
                  <>
                    <span className="text-emerald-600 dark:text-emerald-400">
                      ₹{paidMonthlyPayroll.toLocaleString('en-IN')}
                    </span>{' '}
                    /{' '}
                    <span className="text-brand-600 dark:text-blue-400">
                      ₹{totalMonthlyPayroll.toLocaleString('en-IN')}
                    </span>
                  </>
                )}
              </p>
            </div>

            <ExportDropdown
              data={exportData}
              filename={`Staff_Payroll_${selectedMonth}`}
              sheetName="Payroll"
              disabled={filteredUsers.length === 0}
            />

            <RefreshButton
              refreshing={refreshing}
              onRefresh={() => loadPayrollData(true)}
              title="Refresh Payroll"
            />
          </div>
        </div>

        {/* Filter Pills & Branch Filter */}
        <div className="px-5 py-2.5 bg-slate-50/50 dark:bg-slate-800/40 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center space-x-2 overflow-x-auto">
            <span className="font-bold text-slate-400 text-[10px] uppercase mr-1">Status:</span>
            {[
              { id: 'all', label: 'All Staff' },
              { id: 'paid', label: 'Paid' },
              { id: 'approved', label: 'Approved (Pending Pay)' },
              { id: 'draft', label: 'Draft' },
              { id: 'unissued', label: 'Not Issued' },
            ].map(f => (
              <button
                key={f.id}
                onClick={() => {
                  setFilterPayment(f.id as any);
                  setCurrentPage(1);
                }}
                className={`px-3 py-1 rounded-lg font-semibold transition-all whitespace-nowrap ${
                  filterPayment === f.id
                    ? 'bg-brand-500 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-400 text-[10px] uppercase">Branch:</span>
            <select
              aria-label="Filter payroll by branch"
              value={filterBranch}
              onChange={e => {
                setFilterBranch(e.target.value);
                setCurrentPage(1);
              }}
              className="px-2.5 py-1 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
            >
              <option value="all">All Branches</option>
              <option value="unassigned">Unassigned</option>
              {branches.map(b => (
                <option key={b.id} value={b.id}>{b.branchName}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="px-5 py-3 bg-white dark:bg-[#0F192C] border-b border-slate-100 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div>
            <span className="text-[10px] uppercase font-bold text-slate-400">Issued Basic</span>
            <p className="font-bold text-slate-800 dark:text-slate-200">₹{payrollTotals.totalBasic.toLocaleString('en-IN')}</p>
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold text-slate-400">Issued Incentives</span>
            <p className="font-bold text-emerald-600 dark:text-emerald-400">+ ₹{payrollTotals.totalIncentives.toLocaleString('en-IN')}</p>
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold text-slate-400">Deductions</span>
            <p className="font-bold text-rose-600 dark:text-rose-400">- ₹{payrollTotals.totalDeductions.toLocaleString('en-IN')}</p>
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold text-slate-400">Pending Payout</span>
            <p className="font-bold text-amber-600 dark:text-amber-400">₹{Math.max(0, totalMonthlyPayroll - paidMonthlyPayroll).toLocaleString('en-IN')}</p>
          </div>
        </div>

        {/* Table */}
        {loading && users.length === 0 ? (
          <div className="p-6 space-y-3 animate-pulse">
            {[1, 2, 3, 4].map(i => (
              <div key={i} className="h-12 bg-slate-100 dark:bg-slate-800/60 rounded-xl w-full" />
            ))}
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="p-8">
            <EmptyState
              title="No Staff Found for Payroll"
              description="No active staff members match your search or payment filter criteria."
              icon={Wallet}
            />
          </div>
        ) : (
          <div className="overflow-x-auto min-w-0">
            <table className="w-full text-left text-xs min-w-[880px]">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider text-[10px] border-b border-slate-100 dark:border-slate-800 select-none">
                <tr>
                  <th className="py-3 px-4">Staff Member</th>
                  <th className="py-3 px-4">Basic Salary</th>
                  <th className="py-3 px-4">Sales Target & Incentive</th>
                  <th className="py-3 px-4">Slip Status</th>
                  <th className="py-3 px-4">Net Payable</th>
                  <th className="py-3 px-4">Disbursement</th>
                  <th className="py-3 px-4 text-right sticky right-0 bg-slate-50 dark:bg-slate-800/95 z-10 shadow-[-6px_0_10px_-4px_rgba(0,0,0,0.08)]">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedUsers.map(staff => {
                  const slip = slips.find(s => s.staffId === staff.id);
                  const target = targets.find(t => t.staffId === staff.id);
                  const perf = staffPerformanceMap.get(staff.id);
                  const salesPerf = perf?.salesPerf;
                  const leadsPerf = perf?.leadsPerf;
                  const incentiveEval = perf?.incentiveEval;
                  const incentive = slip
                    ? slip.salesIncentive
                    : target?.incentiveStatus === 'approved' && incentiveEval
                    ? incentiveEval.amount
                    : resolvePayableIncentive(target).amount;
                  const basic = slip ? slip.basicSalary : (staff.basicSalary ?? 0);
                  const estimatedNet = basic + incentive;
                  const slipStatus = getEffectiveSlipStatus(slip);
                  const branchInfo = resolveBranchDetails(staff.branchId, branches);

                  return (
                    <tr
                      key={staff.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3.5 px-4">
                        <p className="font-bold text-slate-900 dark:text-white leading-tight">
                          {staff.name}
                        </p>
                        <p className="text-[10px] text-slate-400">
                          {staff.designation || 'Sales Executive'} • {branchInfo.branchName}
                        </p>
                      </td>

                      <td className="py-3.5 px-4 font-semibold text-slate-700 dark:text-slate-300">
                        ₹{basic.toLocaleString('en-IN')}
                      </td>

                      <td className="py-3.5 px-4 min-w-[230px] max-w-[280px]">
                        {/* Primary line: Verified Achieved Sales vs Target & Progress % */}
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-bold text-slate-900 dark:text-white text-xs">
                            ₹{(salesPerf?.achievedAmount ?? 0).toLocaleString('en-IN')}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            {salesPerf?.hasAssignedTarget
                              ? `/ ₹${salesPerf.targetAmount.toLocaleString('en-IN')} (${salesPerf.progressPercent}%)`
                              : 'No target'}
                          </span>
                        </div>

                        {/* Secondary line: Compact progress bar + Leads */}
                        {salesPerf?.hasAssignedTarget && (
                          <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden my-1.5">
                            <div
                              className={`h-full rounded-full ${
                                salesPerf.isTargetCompleted ? 'bg-emerald-500' : 'bg-brand-500'
                              }`}
                              style={{ width: `${salesPerf.visualProgressPercent}%` }}
                            />
                          </div>
                        )}
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          Leads: {leadsPerf?.generatedCount ?? 0} gen • {leadsPerf?.convertedCount ?? 0} conv ({leadsPerf?.conversionPercent ?? 0}%)
                        </div>

                        {/* Status line: Incentive rate, earning, and approval */}
                        <div
                          className="mt-1 flex items-center justify-between gap-2 text-[10px]"
                          title={incentiveEval?.breakdown || 'Incentive not configured'}
                        >
                          {!incentiveEval?.isConfigured ? (
                            <span className="text-slate-400">Incentive: Unconfigured</span>
                          ) : (
                            <>
                              <span className="text-slate-500 dark:text-slate-400">
                                {incentiveEval.incentivePercent}% (≥{incentiveEval.thresholdPercent}%)
                              </span>
                              <span
                                className={`font-semibold ${
                                  incentiveEval.approvalStatus === 'rejected'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : !incentiveEval.isEarned
                                    ? 'text-slate-500 dark:text-slate-400'
                                    : incentiveEval.approvalStatus === 'approved'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {incentiveEval.approvalStatus === 'rejected'
                                  ? 'Rejected'
                                  : !incentiveEval.isEarned
                                  ? 'Not Earned'
                                  : incentiveEval.approvalStatus === 'approved'
                                  ? `Approved (+₹${incentiveEval.amount.toLocaleString('en-IN')})`
                                  : `Earned ₹${incentiveEval.amount.toLocaleString('en-IN')} • Pending`}
                              </span>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <Badge
                          variant={slipStatus === 'paid' ? 'success' : slipStatus === 'approved' ? 'info' : slipStatus === 'draft' ? 'warning' : 'neutral'}
                          size="xs"
                          dot
                        >
                          {slipStatus === 'paid' ? 'Paid' : slipStatus === 'approved' ? 'Approved' : slipStatus === 'draft' ? 'Draft' : 'Not Issued'}
                        </Badge>
                      </td>

                      <td className="py-3.5 px-4 font-extrabold text-brand-600 dark:text-blue-400 text-sm">
                        <div>₹{(slip?.netSalary ?? estimatedNet).toLocaleString('en-IN')}</div>
                        {(slip?.additions ?? 0) > 0 && (
                          <span className="block text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                            + ₹{(slip?.additions ?? 0).toLocaleString('en-IN')} good work bonus
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4">
                        {slip ? (
                          <button
                            onClick={() => handleOpenPaymentModal(slip)}
                            className="cursor-pointer"
                            title={slip.isPaid ? 'Click to reverse/unlock with reason' : 'Click to record payment'}
                          >
                            <Badge variant={slip.isPaid ? 'success' : 'warning'} size="xs" dot>
                              {slip.isPaid ? 'PAID' : 'PENDING'}
                            </Badge>
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right space-x-1 whitespace-nowrap sticky right-0 bg-white dark:bg-[#0F192C] z-10 shadow-[-6px_0_10px_-4px_rgba(0,0,0,0.08)]">
                        <div className="inline-flex items-center space-x-1">
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => handleOpenTargetModal(staff)}
                            title="Configure Sales Target & Incentive"
                          >
                            Target
                          </Button>
                          {!slip ? (
                            <Button
                              variant="primary"
                              size="xs"
                              onClick={() => handleOpenGenerate(staff)}
                            >
                              Issue Slip
                            </Button>
                          ) : (
                            <>
                              <Button
                                variant="outline"
                                size="xs"
                                icon={Download}
                                onClick={() => downloadSalarySlipPdf(slip)}
                                title="Download Salary Slip PDF"
                              >
                                PDF
                              </Button>
                              {slipStatus === 'draft' && (
                                <>
                                  <Button
                                    variant="ghost"
                                    size="xs"
                                    onClick={() => handleOpenGenerate(staff)}
                                    title="Edit Draft Slip"
                                  >
                                    Edit
                                  </Button>
                                  <Button
                                    variant="primary"
                                    size="xs"
                                    onClick={() => handleApproveSlip(slip)}
                                    title="Approve & Lock Slip"
                                  >
                                    Approve
                                  </Button>
                                </>
                              )}
                              {(slipStatus === 'approved' || slipStatus === 'paid') && (
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => {
                                    setSlipToReverse(slip);
                                    setReverseReason('');
                                    setReverseModalOpen(true);
                                  }}
                                  title="Reverse / Unlock Slip"
                                >
                                  Unlock
                                </Button>
                              )}
                            </>
                          )}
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
        {filteredUsers.length > 0 && (
          <TablePagination
            currentPage={currentPage}
            totalItems={filteredUsers.length}
            pageSize={pageSize}
            onPageChange={page => setCurrentPage(page)}
            onPageSizeChange={size => {
              setPageSize(size);
              setCurrentPage(1);
            }}
          />
        )}
      </Card>

      {/* Generate Salary Slip Modal */}
      <Modal
        isOpen={generateModalOpen}
        onClose={() => setGenerateModalOpen(false)}
        title="Generate Monthly Salary Slip"
        subtitle={
          selectedStaff && (
            <span>
              Generating slip for <strong className="text-slate-900 dark:text-white">{selectedStaff.name}</strong> ({selectedMonth})
            </span>
          )
        }
      >
        {selectedStaff && (
          <form onSubmit={handleCreateSalarySlip} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Basic Salary (₹)"
                disabled
                value={`₹${(selectedStaff.basicSalary ?? 0).toLocaleString('en-IN')}`}
              />
              <Input
                label="Sales Target Incentive (₹)"
                disabled
                value={`₹${resolvePayableIncentive(
                  targets.find(t => t.staffId === selectedStaff.id)
                ).amount.toLocaleString('en-IN')}`}
              />
            </div>

            <Input
              label="Additional Bonus for Good Work (₹)"
              type="number"
              min="0"
              step="1"
              value={goodWorkBonusInput}
              onChange={e => {
                const raw = e.target.value;
                if (raw === '') {
                  setGoodWorkBonusInput('');
                  return;
                }
                const parsed = Number(raw);
                if (!Number.isFinite(parsed) || parsed < 0) {
                  setGoodWorkBonusInput('0');
                  return;
                }
                setGoodWorkBonusInput(raw);
              }}
              onBlur={() => {
                const parsed = Number(goodWorkBonusInput);
                if (!goodWorkBonusInput || !Number.isFinite(parsed) || parsed < 0) {
                  setGoodWorkBonusInput('0');
                }
              }}
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input
                label="Working Days"
                type="number"
                value={workingDays}
                onChange={e => setWorkingDays(Number(e.target.value))}
              />
              <Input
                label="Present Days"
                type="number"
                value={presentDays}
                onChange={e => setPresentDays(Number(e.target.value))}
              />
              <Input
                label="Late Arrivals"
                type="number"
                value={lateDays}
                onChange={e => setLateDays(Number(e.target.value))}
              />
            </div>

            {attendanceLoading && (
              <p className="text-[11px] text-brand-600 dark:text-blue-400 italic">
                Loading attendance records, please wait...
              </p>
            )}

            <div className="p-3.5 bg-blue-50/60 dark:bg-blue-950/40 rounded-xl border border-blue-100 dark:border-blue-900 flex justify-between items-center text-xs">
              <span className="font-semibold text-blue-900 dark:text-blue-200">
                Net Calculated Salary:
              </span>
              <span className="text-base font-extrabold text-brand-600 dark:text-blue-400">
                ₹
                {calculateNetPayable({
                  basicSalary: selectedStaff.basicSalary ?? 0,
                  salesIncentive: resolvePayableIncentive(
                    targets.find(t => t.staffId === selectedStaff.id)
                  ).amount,
                  attendanceBonus: 0,
                  additions:
                    Number.isFinite(Number(goodWorkBonusInput)) && Number(goodWorkBonusInput) > 0
                      ? Math.round(Number(goodWorkBonusInput))
                      : 0,
                  deductions: 0,
                }).toLocaleString('en-IN')}
              </span>
            </div>

            <div className="flex justify-end space-x-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={() => setGenerateModalOpen(false)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                type="submit"
                loading={submitting}
              >
                Save & Issue Slip
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Payment Confirmation Modal */}
      <Modal
        isOpen={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        title="Record Salary Slip Payout"
        subtitle={
          selectedSlipForPayment && (
            <span>
              {selectedSlipForPayment.staffName} • {selectedSlipForPayment.month}
            </span>
          )
        }
      >
        {selectedSlipForPayment && (
          <form onSubmit={handleConfirmPayment} className="space-y-4">
            <div className="p-3.5 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-800 flex justify-between items-center text-xs">
              <div>
                <p className="font-bold text-slate-800 dark:text-slate-200">
                  {selectedSlipForPayment.staffName}
                </p>
                <p className="text-slate-400 text-[11px]">Staff ID: {selectedSlipForPayment.staffId}</p>
              </div>
              <p className="text-base font-extrabold text-emerald-600 dark:text-emerald-400">
                ₹{selectedSlipForPayment.netSalary.toLocaleString('en-IN')}
              </p>
            </div>

            <Select
              label="Disbursement Mode"
              value={paymentMethod}
              onChange={e => setPaymentMethod(e.target.value as any)}
            >
              <option value="Bank Transfer">Bank Transfer (NEFT/RTGS/IMPS)</option>
              <option value="UPI">UPI Direct</option>
              <option value="Cash">Cash in Hand</option>
            </Select>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <ISTDateInput
                label="Payment Date *"
                value={paidDate}
                onChange={setPaidDate}
              />
              <Input
                label="Transaction Ref / UTR #"
                value={transactionRef}
                onChange={e => setTransactionRef(e.target.value)}
                placeholder="e.g. UTR12345678"
              />
            </div>

            <div className="flex justify-end space-x-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={() => setPaymentModalOpen(false)}
              >
                Cancel
              </Button>
              <Button
                variant="success"
                size="sm"
                type="submit"
                loading={paymentSubmitting}
              >
                Confirm Paid Payout
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Configure Sales Target & Incentive Modal */}
      <Modal
        isOpen={targetModalOpen}
        onClose={() => setTargetModalOpen(false)}
        title="Configure Sales Target & Incentive"
        subtitle={targetStaff ? `${targetStaff.name} • ${selectedMonth}` : ''}
        size="xl"
      >
        {targetStaff && (
          <form onSubmit={handleSaveTarget} className="space-y-4">
            {/* Section A — Monthly Target */}
            <div className="space-y-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Section A — Monthly Target
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Monthly Target Amount (₹)"
                  type="number"
                  min="0"
                  placeholder="e.g. 200000"
                  required
                  value={targetAmountInput}
                  onChange={e => setTargetAmountInput(e.target.value)}
                />
                <Input
                  label="Target Units"
                  type="number"
                  min="0"
                  placeholder="Optional"
                  value={targetUnitsInput}
                  onChange={e => setTargetUnitsInput(e.target.value)}
                />
              </div>
            </div>

            {/* Section B — Verified Performance */}
            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Section B — Verified Performance ({selectedMonth})
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700 text-xs space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Sales Performance
                  </span>
                  <div className="flex justify-between items-baseline">
                    <span className="text-slate-500 dark:text-slate-400">Verified Achieved</span>
                    <span className="font-bold text-slate-900 dark:text-white text-sm">
                      ₹{(staffPerformanceMap.get(targetStaff.id)?.salesPerf.achievedAmount ?? 0).toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-[11px]">
                    <span className="text-slate-500 dark:text-slate-400">Eligible Sales</span>
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      {staffPerformanceMap.get(targetStaff.id)?.salesPerf.achievedUnits ?? 0} completed
                    </span>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700 text-xs space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Leads Performance
                  </span>
                  <div className="flex justify-between items-baseline">
                    <span className="text-slate-500 dark:text-slate-400">Generated / Converted</span>
                    <span className="font-bold text-slate-900 dark:text-white text-sm">
                      {staffPerformanceMap.get(targetStaff.id)?.leadsPerf.generatedCount ?? 0} / {staffPerformanceMap.get(targetStaff.id)?.leadsPerf.convertedCount ?? 0}
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-[11px]">
                    <span className="text-slate-500 dark:text-slate-400">Cohort Conversion</span>
                    <span className="font-semibold text-brand-600 dark:text-blue-400">
                      {staffPerformanceMap.get(targetStaff.id)?.leadsPerf.conversionPercent ?? 0}%
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Section C — Incentive Configuration */}
            <div className="space-y-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Section C — Incentive Configuration
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Input
                  label="Incentive Rate (%)"
                  type="number"
                  step="0.1"
                  min="0"
                  max="100"
                  value={incentivePercentInput}
                  onChange={e => setIncentivePercentInput(e.target.value)}
                />
                <Input
                  label="Threshold (% of Target)"
                  type="number"
                  min="0"
                  max="200"
                  value={incentiveThresholdInput}
                  onChange={e => setIncentiveThresholdInput(e.target.value)}
                />
                <Select
                  label="Approval Status"
                  value={incentiveStatusInput}
                  onChange={e => setIncentiveStatusInput(e.target.value as any)}
                >
                  <option value="pending">Pending Review</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                </Select>
              </div>

              {(() => {
                const targetAmt = Math.max(0, Number(targetAmountInput) || 0);
                const pct = Math.max(0, Number(incentivePercentInput) || 0);
                const thresh = Math.min(200, Math.max(0, Number(incentiveThresholdInput) || 0));
                const previewSalesPerf = computeMonthlySalesPerformance({
                  sales: allEligibleSales,
                  target: { staffId: targetStaff.id, month: selectedMonth, targetAmount: targetAmt },
                  staffId: targetStaff.id,
                  monthKey: selectedMonth,
                });
                const previewEval = evaluateTargetIncentive({
                  target: {
                    staffId: targetStaff.id,
                    month: selectedMonth,
                    targetAmount: targetAmt,
                    incentivePercent: pct,
                    incentiveRuleType: pct > 0 ? 'percentage_of_sales' : 'unconfigured',
                    incentiveThresholdPercent: thresh,
                    incentiveStatus: incentiveStatusInput,
                  },
                  salesPerformance: previewSalesPerf,
                });

                const statusLabel = !previewEval.isConfigured
                  ? 'Unconfigured'
                  : previewEval.approvalStatus === 'rejected'
                  ? 'Rejected'
                  : !previewEval.isEarned
                  ? 'Not Earned'
                  : previewEval.approvalStatus === 'approved'
                  ? 'Approved'
                  : 'Earned, Pending Approval';

                const statusBadgeVariant = !previewEval.isConfigured
                  ? 'neutral'
                  : previewEval.approvalStatus === 'rejected'
                  ? 'danger'
                  : !previewEval.isEarned
                  ? 'neutral'
                  : previewEval.approvalStatus === 'approved'
                  ? 'success'
                  : 'warning';

                return (
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700 space-y-1.5">
                    <div className="flex justify-between items-center gap-2">
                      <div>
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Calculated Incentive
                        </span>
                        <div
                          className={`text-lg font-extrabold leading-tight ${
                            previewEval.isEarned && previewEval.approvalStatus !== 'rejected'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {previewEval.isConfigured ? `₹${previewEval.amount.toLocaleString('en-IN')}` : 'Unconfigured'}
                        </div>
                      </div>
                      <Badge variant={statusBadgeVariant} size="xs">
                        {statusLabel}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      Incentive = Verified Achieved Sales × Incentive Rate ÷ 100. Configured threshold ({thresh}%) must be reached before incentive is earned, and Admin approval is required before payroll slip inclusion.
                    </p>
                  </div>
                );
              })()}
            </div>

            <div className="flex justify-end space-x-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
              <Button variant="outline" size="sm" type="button" onClick={() => setTargetModalOpen(false)}>Cancel</Button>
              <Button variant="primary" size="sm" type="submit" loading={targetSaving}>Save Target & Incentive</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Reverse / Unlock Payroll Slip Modal */}
      <Modal
        isOpen={reverseModalOpen}
        onClose={() => setReverseModalOpen(false)}
        title="Reverse / Unlock Payroll Slip"
        subtitle={slipToReverse ? `${slipToReverse.staffName} • ${slipToReverse.month}` : ''}
      >
        {slipToReverse && (
          <form onSubmit={handleConfirmReverse} className="space-y-4">
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Unlocking an approved or paid salary slip resets it to Draft and records an immutable audit entry. Enter a clear reason (minimum 5 characters).
            </p>
            <Input
              label="Reversal / Unlock Reason"
              required
              value={reverseReason}
              onChange={e => setReverseReason(e.target.value)}
              placeholder="e.g. Correcting approved incentive calculation"
            />
            <div className="flex justify-end space-x-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
              <Button variant="outline" size="sm" type="button" onClick={() => setReverseModalOpen(false)}>Cancel</Button>
              <Button variant="primary" size="sm" type="submit" loading={reversing}>Confirm Unlock</Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
