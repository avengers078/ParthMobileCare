import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, TextInput } from 'react-native';
import Svg, { Rect, Text as SvgText } from 'react-native-svg';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Clock,
  GitBranch,
  MessageCircle,
  Pencil,
  StopCircle,
  Tag,
  Trash2,
  UserCheck,
  Zap,
} from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { RADIUS, SPACING } from '../../theme';
import {
  CrmLeadStatus,
  DelayConfig,
  DelayUnit,
  IntegrationStatus,
  LeadPriority,
  MessageStatus,
  WorkflowStep,
  renderTemplatePreview,
} from '../../types/leadAutomation';

const BADGE_PALETTES: Record<string, { bg: string; text: string }> = {
  new: { bg: '#DBEAFE', text: '#1D4ED8' },
  contacted: { bg: '#E0F2FE', text: '#0369A1' },
  interested: { bg: '#CCFBF1', text: '#0F766E' },
  follow_up_required: { bg: '#FEF3C7', text: '#B45309' },
  hot_lead: { bg: '#FFEDD5', text: '#C2410C' },
  negotiation: { bg: '#EDE9FE', text: '#6D28D9' },
  converted: { bg: '#DCFCE7', text: '#15803D' },
  not_interested: { bg: '#F1F5F9', text: '#475569' },
  lost: { bg: '#FEE2E2', text: '#B91C1C' },
  unsubscribed: { bg: '#FCE7F3', text: '#9D174D' },
  low: { bg: '#F1F5F9', text: '#475569' },
  medium: { bg: '#E0F2FE', text: '#0369A1' },
  high: { bg: '#FFEDD5', text: '#C2410C' },
  urgent: { bg: '#FEE2E2', text: '#B91C1C' },
  pending: { bg: '#FEF3C7', text: '#B45309' },
  processing: { bg: '#DBEAFE', text: '#1D4ED8' },
  sent: { bg: '#E0F2FE', text: '#0369A1' },
  delivered: { bg: '#DCFCE7', text: '#15803D' },
  read: { bg: '#CCFBF1', text: '#0F766E' },
  replied: { bg: '#EDE9FE', text: '#6D28D9' },
  failed: { bg: '#FEE2E2', text: '#B91C1C' },
  cancelled: { bg: '#F1F5F9', text: '#475569' },
  skipped: { bg: '#F1F5F9', text: '#64748B' },
  mock_mode: { bg: '#FEF3C7', text: '#92400E' },
  not_configured: { bg: '#F1F5F9', text: '#475569' },
  pending_verification: { bg: '#E0F2FE', text: '#0369A1' },
  connected: { bg: '#DCFCE7', text: '#15803D' },
  restricted: { bg: '#FEE2E2', text: '#B91C1C' },
  error: { bg: '#FEE2E2', text: '#B91C1C' },
  draft: { bg: '#F1F5F9', text: '#475569' },
  approved: { bg: '#DCFCE7', text: '#15803D' },
  rejected: { bg: '#FEE2E2', text: '#B91C1C' },
  scheduled: { bg: '#DBEAFE', text: '#1D4ED8' },
  running: { bg: '#DCFCE7', text: '#15803D' },
  paused: { bg: '#FEF3C7', text: '#B45309' },
  completed: { bg: '#CCFBF1', text: '#0F766E' },
};

const formatLabel = (raw: string) =>
  raw
    .replace(/_/g, ' ')
    .replace(/\b\w/g, ch => ch.toUpperCase());

export const PillBadge: React.FC<{ value: string; label?: string }> = ({ value, label }) => {
  const palette = BADGE_PALETTES[value] || { bg: '#E2E8F0', text: '#334155' };
  return (
    <View style={[styles.pill, { backgroundColor: palette.bg }]}>
      <Text style={[styles.pillText, { color: palette.text }]} numberOfLines={1}>
        {label || formatLabel(value)}
      </Text>
    </View>
  );
};

export const CrmStatusBadge: React.FC<{ status: CrmLeadStatus }> = ({ status }) => (
  <PillBadge value={status} />
);

export const PriorityBadge: React.FC<{ priority: LeadPriority }> = ({ priority }) => (
  <PillBadge value={priority} label={`${formatLabel(priority)} Priority`} />
);

export const MessageStatusBadge: React.FC<{ status: MessageStatus }> = ({ status }) => (
  <PillBadge value={status} />
);

export const IntegrationStatusBadge: React.FC<{ status: IntegrationStatus }> = ({ status }) => (
  <PillBadge value={status} />
);

export const TemplatePreview: React.FC<{
  header?: string;
  body: string;
  footer?: string;
  sampleVars?: Record<string, string | number | undefined>;
}> = ({ header, body, footer, sampleVars }) => {
  const { colors, isDark } = useTheme();
  const vars = sampleVars || {
    customerName: 'Ramesh Patel',
    mobileModel: 'Samsung S24',
    brandName: 'Samsung',
    budget: '₹55,000',
    shopName: 'Parth Mobile Care',
    employeeName: 'Chetan',
  };
  const rendered = renderTemplatePreview(body, vars);
  return (
    <View
      style={[
        styles.waBubbleWrap,
        { backgroundColor: isDark ? '#0B141A' : '#ECE5DD', borderColor: colors.border },
      ]}
    >
      <View style={[styles.waBubble, { backgroundColor: isDark ? '#005C4B' : '#DCF8C6' }]}>
        {header ? (
          <Text style={[styles.waHeader, { color: isDark ? '#E9EDEF' : '#0F172A' }]}>{header}</Text>
        ) : null}
        <Text style={[styles.waBody, { color: isDark ? '#E9EDEF' : '#111827' }]}>{rendered}</Text>
        {footer ? (
          <Text style={[styles.waFooter, { color: isDark ? '#99BEB7' : '#64748B' }]}>{footer}</Text>
        ) : null}
      </View>
    </View>
  );
};

export const DelaySelector: React.FC<{
  value: DelayConfig;
  onChange: (next: DelayConfig) => void;
}> = ({ value, onChange }) => {
  const { colors } = useTheme();
  const units: Array<{ key: DelayUnit; label: string }> = [
    { key: 'minutes', label: 'Minutes' },
    { key: 'hours', label: 'Hours' },
    { key: 'days', label: 'Days' },
    { key: 'specific_datetime', label: 'Exact Date' },
  ];

  return (
    <View style={styles.delayContainer}>
      <View style={styles.delayUnitRow}>
        {units.map(u => {
          const active = value.unit === u.key;
          return (
            <TouchableOpacity
              key={u.key}
              onPress={() =>
                onChange({
                  ...value,
                  unit: u.key,
                  amount: u.key === 'specific_datetime' ? undefined : value.amount || 5,
                })
              }
              style={[
                styles.delayUnitChip,
                {
                  backgroundColor: active ? colors.primary : colors.card,
                  borderColor: active ? colors.primary : colors.border,
                },
              ]}
            >
              <Text style={{ fontSize: 12, fontWeight: '600', color: active ? '#FFFFFF' : colors.text }}>
                {u.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {value.unit === 'specific_datetime' ? (
        <TextInput
          style={[
            styles.delayInput,
            { color: colors.text, borderColor: colors.border, backgroundColor: colors.card },
          ]}
          placeholder="YYYY-MM-DDTHH:mm:00+05:30"
          placeholderTextColor={colors.textMuted}
          value={value.specificDateTimeIso || ''}
          onChangeText={text => onChange({ ...value, specificDateTimeIso: text })}
        />
      ) : (
        <View style={styles.delayAmountRow}>
          <TextInput
            style={[
              styles.delayInput,
              { flex: 1, color: colors.text, borderColor: colors.border, backgroundColor: colors.card },
            ]}
            keyboardType="numeric"
            placeholder="e.g. 5"
            placeholderTextColor={colors.textMuted}
            value={String(value.amount ?? '')}
            onChangeText={text => {
              const num = parseInt(text.replace(/[^0-9]/g, ''), 10);
              onChange({ ...value, amount: Number.isNaN(num) ? 0 : num });
            }}
          />
          {value.unit === 'days' ? (
            <TextInput
              style={[
                styles.delayInput,
                { width: 110, color: colors.text, borderColor: colors.border, backgroundColor: colors.card },
              ]}
              placeholder="HH:mm (10:00)"
              placeholderTextColor={colors.textMuted}
              value={value.preferredTimeOfDay || ''}
              onChangeText={text => onChange({ ...value, preferredTimeOfDay: text })}
            />
          ) : null}
        </View>
      )}
    </View>
  );
};

const getStepIcon = (type: WorkflowStep['type'], color: string) => {
  switch (type) {
    case 'trigger':
      return <Zap size={16} color={color} />;
    case 'delay':
      return <Clock size={16} color={color} />;
    case 'send_whatsapp_message':
      return <MessageCircle size={16} color={color} />;
    case 'condition':
      return <GitBranch size={16} color={color} />;
    case 'add_tag':
    case 'remove_tag':
      return <Tag size={16} color={color} />;
    case 'assign_employee':
      return <UserCheck size={16} color={color} />;
    case 'send_internal_notification':
    case 'create_followup_reminder':
      return <Bell size={16} color={color} />;
    case 'stop_automation':
      return <StopCircle size={16} color={color} />;
    default:
      return <Zap size={16} color={color} />;
  }
};

export const WorkflowStepCard: React.FC<{
  step: WorkflowStep;
  index: number;
  total: number;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}> = ({ step, index, total, onMoveUp, onMoveDown, onEdit, onDelete }) => {
  const { colors, isDark } = useTheme();
  const isTrigger = step.type === 'trigger';

  const summary = (() => {
    if (step.type === 'delay' && step.config.delay) {
      const d = step.config.delay;
      if (d.unit === 'specific_datetime') return d.specificDateTimeIso || 'Exact date/time';
      return `Wait ${d.amount || 0} ${d.unit}${d.preferredTimeOfDay ? ` at ${d.preferredTimeOfDay}` : ''}`;
    }
    if (step.type === 'send_whatsapp_message') {
      return `Template: ${step.config.templateId || 'Not selected'} (${step.config.messageCategory || 'UTILITY'})`;
    }
    if (step.type === 'condition' && step.config.condition) {
      const c = step.config.condition;
      return `If ${c.field} ${c.operator} ${String(c.value)}`;
    }
    if (step.type === 'update_lead_status') {
      return `Set status → ${step.config.targetStatus || 'follow_up_required'}`;
    }
    if (step.type === 'add_tag' || step.type === 'remove_tag') {
      return `Tag: ${step.config.tag || '-'}`;
    }
    if (step.type === 'assign_employee') {
      return `Assign to ${step.config.employeeName || step.config.employeeId || 'employee'}`;
    }
    if (step.type === 'create_followup_reminder' || step.type === 'send_internal_notification') {
      return step.config.notificationTitle || 'Internal alert';
    }
    if (step.type === 'stop_automation') {
      return step.config.stopReason || 'Ends workflow sequence';
    }
    return step.type.replace(/_/g, ' ');
  })();

  return (
    <View
      style={[
        styles.stepCard,
        {
          backgroundColor: colors.card,
          borderColor: isTrigger ? colors.primary : colors.border,
        },
      ]}
    >
      <View style={styles.stepLeft}>
        <View
          style={[
            styles.stepIconWrap,
            { backgroundColor: isDark ? 'rgba(37,99,235,0.2)' : '#EFF6FF' },
          ]}
        >
          {getStepIcon(step.type, colors.primary)}
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.stepIndex, { color: colors.textMuted }]}>
            Step {index + 1} · {formatLabel(step.type)}
          </Text>
          <Text style={[styles.stepTitle, { color: colors.text }]} numberOfLines={2}>
            {step.label}
          </Text>
          <Text style={[styles.stepSub, { color: colors.textSecondary }]} numberOfLines={2}>
            {summary}
          </Text>
        </View>
      </View>

      <View style={styles.stepActions}>
        {!isTrigger && onMoveUp && index > 1 ? (
          <TouchableOpacity onPress={onMoveUp} style={styles.iconBtn} accessibilityLabel="Move step up">
            <ArrowUp size={16} color={colors.textSecondary} />
          </TouchableOpacity>
        ) : null}
        {!isTrigger && onMoveDown && index < total - 1 ? (
          <TouchableOpacity onPress={onMoveDown} style={styles.iconBtn} accessibilityLabel="Move step down">
            <ArrowDown size={16} color={colors.textSecondary} />
          </TouchableOpacity>
        ) : null}
        {onEdit ? (
          <TouchableOpacity onPress={onEdit} style={styles.iconBtn} accessibilityLabel="Edit step">
            <Pencil size={15} color={colors.primary} />
          </TouchableOpacity>
        ) : null}
        {!isTrigger && onDelete ? (
          <TouchableOpacity onPress={onDelete} style={styles.iconBtn} accessibilityLabel="Delete step">
            <Trash2 size={15} color={colors.danger} />
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
};

export const SimpleBarChart: React.FC<{
  data: Array<{ label: string; value: number; color?: string }>;
  height?: number;
}> = ({ data, height = 160 }) => {
  const { colors } = useTheme();
  if (!data.length) return null;
  const maxVal = Math.max(1, ...data.map(d => d.value));
  const chartWidth = Math.max(300, data.length * 64);
  const barAreaHeight = height - 44;

  return (
    <Svg width="100%" height={height} viewBox={`0 0 ${chartWidth} ${height}`}>
      {data.map((item, idx) => {
        const barW = 36;
        const x = idx * 64 + 14;
        const h = Math.max(4, (item.value / maxVal) * barAreaHeight);
        const y = barAreaHeight - h + 20;
        return (
          <React.Fragment key={`${item.label}_${idx}`}>
            <SvgText
              x={x + barW / 2}
              y={y - 5}
              fill={colors.text}
              fontSize="11"
              fontWeight="700"
              textAnchor="middle"
            >
              {item.value}
            </SvgText>
            <Rect
              x={x}
              y={y}
              width={barW}
              height={h}
              rx={6}
              fill={item.color || colors.primary}
            />
            <SvgText
              x={x + barW / 2}
              y={height - 6}
              fill={colors.textSecondary}
              fontSize="9"
              textAnchor="middle"
            >
              {item.label.length > 9 ? `${item.label.slice(0, 8)}…` : item.label}
            </SvgText>
          </React.Fragment>
        );
      })}
    </Svg>
  );
};

const styles = StyleSheet.create({
  pill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    alignSelf: 'flex-start',
  },
  pillText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  waBubbleWrap: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
  },
  waBubble: {
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    maxWidth: '94%',
  },
  waHeader: {
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
  },
  waBody: {
    fontSize: 13,
    lineHeight: 19,
  },
  waFooter: {
    fontSize: 11,
    marginTop: 6,
  },
  delayContainer: {
    gap: 10,
  },
  delayUnitRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  delayUnitChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  delayAmountRow: {
    flexDirection: 'row',
    gap: 8,
  },
  delayInput: {
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
  stepCard: {
    borderWidth: 1,
    borderRadius: RADIUS.lg,
    padding: SPACING.md,
    marginBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  stepLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  stepIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepIndex: {
    fontSize: 10.5,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  stepTitle: {
    fontSize: 14,
    fontWeight: '700',
    marginTop: 2,
  },
  stepSub: {
    fontSize: 12,
    marginTop: 2,
  },
  stepActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  iconBtn: {
    padding: 6,
  },
});
