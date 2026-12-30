import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import {
  BarChart3,
  Clock,
  FileText,
  GitBranch,
  History,
  Megaphone,
  MessageSquare,
  Plus,
  Settings,
  Users,
  AlertTriangle,
  Sparkles,
} from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { useAlert } from '../../context/AlertContext';
import {
  AppCard,
  AppHeader,
  LoadingState,
  ScreenContainer,
  SectionHeader,
  StatCard,
} from '../../components';
import { IntegrationStatusBadge, MessageStatusBadge, CrmStatusBadge } from '../../components/leadAutomation';
import { LeadAutomationService } from '../../services/leadAutomationService';
import {
  AutomationSettings,
  CrmLead,
  LeadActivity,
  LeadAnalyticsSummary,
  ScheduledMessage,
  getEffectiveCrmStatus,
} from '../../types/leadAutomation';
import { RADIUS, SPACING } from '../../theme';

export const LeadDashboardScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { colors, isDark } = useTheme();
  const { showError, showSuccess } = useAlert();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [settings, setSettings] = useState<AutomationSettings | null>(null);
  const [analytics, setAnalytics] = useState<LeadAnalyticsSummary | null>(null);
  const [recentLeads, setRecentLeads] = useState<CrmLead[]>([]);
  const [upcomingMessages, setUpcomingMessages] = useState<ScheduledMessage[]>([]);
  const [recentActivities, setRecentActivities] = useState<LeadActivity[]>([]);
  const [failedCount, setFailedCount] = useState(0);

  const loadData = useCallback(async () => {
    try {
      const [s, leads, sched, acts] = await Promise.all([
        LeadAutomationService.fetchSettings().catch(() => null),
        LeadAutomationService.fetchLeads(15).catch(() => []),
        LeadAutomationService.fetchScheduledMessages({ maxCount: 25 }).catch(() => []),
        LeadAutomationService.fetchRecentActivities(12).catch(() => []),
      ]);
      setSettings(s);
      setRecentLeads(leads);
      setUpcomingMessages(sched.filter(m => m.status === 'pending').slice(0, 5));
      setFailedCount(sched.filter(m => m.status === 'failed').length);
      setRecentActivities(acts);

      try {
        const stats = await LeadAutomationService.getAnalytics(30);
        setAnalytics(stats);
      } catch {
        // Graceful fallback if Functions aren't deployed locally yet
        setAnalytics({
          totalLeads: leads.length,
          newToday: 0,
          interestedLeads: leads.filter(l => getEffectiveCrmStatus(l) === 'interested').length,
          hotLeads: leads.filter(l => getEffectiveCrmStatus(l) === 'hot_lead').length,
          pendingFollowUps: leads.filter(l => getEffectiveCrmStatus(l) === 'follow_up_required').length,
          scheduledMessages: sched.filter(m => m.status === 'pending').length,
          messagesSent: sched.filter(m => ['sent', 'delivered', 'read'].includes(m.status)).length,
          messagesDelivered: sched.filter(m => ['delivered', 'read'].includes(m.status)).length,
          messagesRead: sched.filter(m => m.status === 'read').length,
          customerReplies: leads.filter(l => l.hasUnreadReply).length,
          convertedLeads: leads.filter(l => getEffectiveCrmStatus(l) === 'converted').length,
          conversionRate: 0,
          failedMessages: sched.filter(m => m.status === 'failed').length,
          activeWorkflows: 0,
          optedInLeads: leads.filter(l => l.whatsappOptIn).length,
          activeCampaigns: 0,
          byStatus: {},
          bySource: {},
          rangeDays: 30,
          generatedAt: new Date().toISOString(),
        });
      }
    } catch (err: any) {
      showError('Dashboard Error', err?.message || 'Unable to load Lead Automation dashboard.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [showError]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleInitDefaults = async () => {
    try {
      const res = await LeadAutomationService.initModule();
      showSuccess(
        'Lead Automation Initialized',
        `Seeded ${res.seededTemplates} draft templates and ${res.seededWorkflows} example workflow in Mock Mode.`
      );
      loadData();
    } catch (err: any) {
      showError('Initialization Failed', err?.message || 'Ensure Cloud Functions are deployed or running in Emulator.');
    }
  };

  if (loading) {
    return (
      <ScreenContainer>
        <AppHeader title="Lead Automation" subtitle="WhatsApp CRM & workflows" showBack onBack={() => navigation.goBack()} />
        <LoadingState message="Loading Lead Automation..." />
      </ScreenContainer>
    );
  }

  const navTiles = [
    { label: 'All Leads', screen: 'AllLeads', icon: Users, color: '#2563EB' },
    { label: 'Add Lead', screen: 'AddLead', icon: Plus, color: '#16A34A' },
    { label: 'Workflows', screen: 'AutomationWorkflows', icon: GitBranch, color: '#7C3AED' },
    { label: 'Templates', screen: 'WhatsAppTemplates', icon: FileText, color: '#0284C7' },
    { label: 'Campaigns', screen: 'Campaigns', icon: Megaphone, color: '#EA580C' },
    { label: 'Scheduled', screen: 'ScheduledMessages', icon: Clock, color: '#D97706' },
    { label: 'History', screen: 'MessageHistory', icon: History, color: '#0F766E' },
    { label: 'Analytics', screen: 'LeadAnalytics', icon: BarChart3, color: '#4F46E5' },
    { label: 'Settings', screen: 'AutomationSettings', icon: Settings, color: '#475569' },
  ];

  return (
    <ScreenContainer>
      <AppHeader
        title="Lead Automation"
        subtitle="WhatsApp CRM & automation"
        showBack
        onBack={() => navigation.goBack()}
      />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadData();
            }}
          />
        }
      >
        {/* Status Banner */}
        <AppCard style={{ marginBottom: SPACING.md }}>
          <View style={styles.bannerRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.bannerTitle, { color: colors.text }]}>
                WhatsApp Provider Status
              </Text>
              <Text style={[styles.bannerSub, { color: colors.textSecondary }]}>
                {settings?.provider === 'meta'
                  ? 'Official Meta Cloud API mode'
                  : 'Mock Mode active — safe simulation, zero real WhatsApp messages sent.'}
              </Text>
            </View>
            <IntegrationStatusBadge status={settings?.integrationStatus || 'mock_mode'} />
          </View>
          {!settings ? (
            <TouchableOpacity
              style={[styles.seedBtn, { backgroundColor: colors.primary }]}
              onPress={handleInitDefaults}
            >
              <Sparkles size={15} color="#FFFFFF" />
              <Text style={styles.seedBtnText}>Initialize Mock Templates & Example Workflow</Text>
            </TouchableOpacity>
          ) : null}
        </AppCard>

        {failedCount > 0 ? (
          <TouchableOpacity
            onPress={() => navigation.navigate('ScheduledMessages', { initialStatus: 'failed' })}
            style={[styles.alertCard, { backgroundColor: isDark ? 'rgba(220,38,38,0.18)' : '#FEF2F2', borderColor: '#FCA5A5' }]}
          >
            <AlertTriangle size={18} color="#DC2626" />
            <Text style={styles.alertText}>
              {failedCount} failed WhatsApp message(s). Tap to inspect & retry eligible sends.
            </Text>
          </TouchableOpacity>
        ) : null}

        {/* KPI Grid */}
        <SectionHeader title="Overview (30 Days)" />
        <View style={styles.kpiGrid}>
          <View style={styles.kpiHalf}>
            <StatCard label="Total Leads" value={String(analytics?.totalLeads ?? 0)} badgeText={`${analytics?.newToday ?? 0} today`} valueColor={colors.primary} />
          </View>
          <View style={styles.kpiHalf}>
            <StatCard label="Hot / Interested" value={String((analytics?.hotLeads ?? 0) + (analytics?.interestedLeads ?? 0))} badgeText={`${analytics?.pendingFollowUps ?? 0} follow-ups`} badgeVariant="warning" valueColor="#EA580C" />
          </View>
          <View style={styles.kpiHalf}>
            <StatCard label="Scheduled" value={String(analytics?.scheduledMessages ?? 0)} badgeText={`${analytics?.activeWorkflows ?? 0} active flows`} badgeVariant="info" valueColor="#7C3AED" />
          </View>
          <View style={styles.kpiHalf}>
            <StatCard label="Delivered / Read" value={`${analytics?.messagesDelivered ?? 0}/${analytics?.messagesRead ?? 0}`} badgeText={`${analytics?.customerReplies ?? 0} replies`} badgeVariant="success" valueColor="#16A34A" />
          </View>
          <View style={styles.kpiHalf}>
            <StatCard label="Converted" value={String(analytics?.convertedLeads ?? 0)} badgeText={`${analytics?.conversionRate ?? 0}% rate`} badgeVariant="success" valueColor="#0F766E" />
          </View>
          <View style={styles.kpiHalf}>
            <StatCard label="Failed Sends" value={String(analytics?.failedMessages ?? 0)} badgeText={`${analytics?.optedInLeads ?? 0} opted in`} badgeVariant="danger" valueColor="#DC2626" />
          </View>
        </View>

        {/* Quick Navigation */}
        <SectionHeader title="CRM & Automation Tools" />
        <View style={styles.tileGrid}>
          {navTiles.map(tile => {
            const Icon = tile.icon;
            return (
              <TouchableOpacity
                key={tile.screen}
                style={[styles.tile, { backgroundColor: colors.card, borderColor: colors.border }]}
                onPress={() => navigation.navigate(tile.screen)}
                activeOpacity={0.75}
              >
                <View style={[styles.tileIcon, { backgroundColor: `${tile.color}1A` }]}>
                  <Icon size={20} color={tile.color} />
                </View>
                <Text style={[styles.tileLabel, { color: colors.text }]} numberOfLines={1}>
                  {tile.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Recent Leads */}
        <SectionHeader title="Recent Leads" />
        <AppCard>
          {recentLeads.length === 0 ? (
            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
              No leads yet. Tap Add Lead to capture your first inquiry.
            </Text>
          ) : (
            recentLeads.slice(0, 5).map(lead => (
              <TouchableOpacity
                key={lead.id}
                style={[styles.listRow, { borderBottomColor: colors.border }]}
                onPress={() => navigation.navigate('LeadDetails', { leadId: lead.id })}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTitle, { color: colors.text }]}>
                    {lead.name} {lead.hasUnreadReply ? '• Reply' : ''}
                  </Text>
                  <Text style={[styles.rowSub, { color: colors.textSecondary }]}>
                    {lead.interestedBrand} {lead.interestedModel} · {lead.normalizedPhone || lead.phone}
                  </Text>
                </View>
                <CrmStatusBadge status={getEffectiveCrmStatus(lead)} />
              </TouchableOpacity>
            ))
          )}
        </AppCard>

        {/* Upcoming Scheduled Messages */}
        <SectionHeader title="Upcoming Scheduled Messages" />
        <AppCard>
          {upcomingMessages.length === 0 ? (
            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
              No pending scheduled messages.
            </Text>
          ) : (
            upcomingMessages.map(msg => (
              <View key={msg.id} style={[styles.listRow, { borderBottomColor: colors.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTitle, { color: colors.text }]}>
                    {msg.templateName || msg.templateId} → {msg.leadName || msg.recipientPhone}
                  </Text>
                  <Text style={[styles.rowSub, { color: colors.textSecondary }]}>
                    Due {new Date(msg.scheduledAt).toLocaleString()} · {msg.provider.toUpperCase()}
                  </Text>
                </View>
                <MessageStatusBadge status={msg.status} />
              </View>
            ))
          )}
        </AppCard>

        {/* Activity Feed */}
        <SectionHeader title="Automation Activity" />
        <AppCard>
          {recentActivities.length === 0 ? (
            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
              Automation events will appear here as workflows run.
            </Text>
          ) : (
            recentActivities.slice(0, 6).map(act => (
              <View key={act.id} style={[styles.listRow, { borderBottomColor: colors.border }]}>
                <MessageSquare size={15} color={colors.primary} style={{ marginRight: 8 }} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTitle, { color: colors.text }]}>{act.title}</Text>
                  <Text style={[styles.rowSub, { color: colors.textSecondary }]} numberOfLines={2}>
                    {act.description}
                  </Text>
                </View>
              </View>
            ))
          )}
        </AppCard>
      </ScrollView>
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  content: { padding: SPACING.md, paddingBottom: 40 },
  bannerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  bannerTitle: { fontSize: 15, fontWeight: '700' },
  bannerSub: { fontSize: 12, marginTop: 2 },
  seedBtn: {
    marginTop: 12,
    borderRadius: RADIUS.md,
    paddingVertical: 10,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  seedBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  alertCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    marginBottom: SPACING.md,
  },
  alertText: { flex: 1, color: '#B91C1C', fontSize: 12.5, fontWeight: '600' },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: SPACING.sm },
  kpiHalf: { width: '48.5%' },
  tileGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: SPACING.md },
  tile: {
    width: '31%',
    borderWidth: 1,
    borderRadius: RADIUS.lg,
    paddingVertical: 14,
    paddingHorizontal: 8,
    alignItems: 'center',
    gap: 8,
  },
  tileIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  tileLabel: { fontSize: 12, fontWeight: '700', textAlign: 'center' },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  rowTitle: { fontSize: 13.5, fontWeight: '700' },
  rowSub: { fontSize: 11.5, marginTop: 2 },
  emptyText: { fontSize: 13, paddingVertical: 8 },
});
