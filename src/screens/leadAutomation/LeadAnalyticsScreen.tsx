import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, RefreshControl, TouchableOpacity } from 'react-native';
import { useNavigation } from '@react-navigation/native';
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
import { SimpleBarChart } from '../../components/leadAutomation';
import { LeadAutomationService } from '../../services/leadAutomationService';
import { LeadAnalyticsSummary } from '../../types/leadAutomation';
import { SPACING } from '../../theme';

export const LeadAnalyticsScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { colors } = useTheme();
  const { showError } = useAlert();

  const [days, setDays] = useState(30);
  const [data, setData] = useState<LeadAnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadAnalytics = useCallback(async () => {
    try {
      const res = await LeadAutomationService.getAnalytics(days);
      setData(res);
    } catch (err: any) {
      showError('Analytics Error', err?.message || 'Unable to load analytics.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [days, showError]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const statusData = Object.entries(data?.byStatus || {}).map(([label, value]) => ({
    label: label.replace(/_/g, ' '),
    value,
    color: label === 'converted' ? '#16A34A' : label === 'hot_lead' ? '#EA580C' : label === 'unsubscribed' ? '#DC2626' : '#2563EB',
  }));

  const sourceData = Object.entries(data?.bySource || {}).map(([label, value]) => ({
    label: label.replace(/_/g, ' '),
    value,
    color: '#7C3AED',
  }));

  return (
    <ScreenContainer>
      <AppHeader title="Lead Analytics" subtitle="Conversion & messaging performance" showBack onBack={() => navigation.goBack()} />

      <View style={styles.rangeRow}>
        {[7, 30, 90].map(d => {
          const active = days === d;
          return (
            <TouchableOpacity
              key={d}
              onPress={() => setDays(d)}
              style={[styles.rangeChip, { backgroundColor: active ? colors.primary : colors.card, borderColor: active ? colors.primary : colors.border }]}
            >
              <Text style={{ color: active ? '#FFFFFF' : colors.text, fontWeight: '700', fontSize: 12 }}>Last {d} Days</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {loading ? (
        <LoadingState message="Calculating analytics..." />
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); loadAnalytics(); }} />}
        >
          <View style={styles.kpiGrid}>
            <View style={styles.kpiHalf}>
              <StatCard label="Total Leads" value={String(data?.totalLeads ?? 0)} valueColor={colors.primary} />
            </View>
            <View style={styles.kpiHalf}>
              <StatCard label="Conversion Rate" value={`${data?.conversionRate ?? 0}%`} badgeText={`${data?.convertedLeads ?? 0} converted`} badgeVariant="success" valueColor="#16A34A" />
            </View>
            <View style={styles.kpiHalf}>
              <StatCard label="Messages Sent" value={String(data?.messagesSent ?? 0)} badgeText={`${data?.messagesDelivered ?? 0} delivered`} badgeVariant="info" valueColor="#0284C7" />
            </View>
            <View style={styles.kpiHalf}>
              <StatCard label="Read / Replied" value={`${data?.messagesRead ?? 0}/${data?.customerReplies ?? 0}`} valueColor="#7C3AED" />
            </View>
            <View style={styles.kpiHalf}>
              <StatCard label="Opted-in Leads" value={String(data?.optedInLeads ?? 0)} valueColor="#0F766E" />
            </View>
            <View style={styles.kpiHalf}>
              <StatCard label="Failed Messages" value={String(data?.failedMessages ?? 0)} badgeVariant="danger" valueColor="#DC2626" />
            </View>
          </View>

          <SectionHeader title="Leads by Status" />
          <AppCard>
            {statusData.length > 0 ? (
              <SimpleBarChart data={statusData} height={175} />
            ) : (
              <Text style={{ color: colors.textSecondary, fontSize: 13 }}>No lead data for this period.</Text>
            )}
          </AppCard>

          <SectionHeader title="Leads by Source" />
          <AppCard>
            {sourceData.length > 0 ? (
              <SimpleBarChart data={sourceData} height={175} />
            ) : (
              <Text style={{ color: colors.textSecondary, fontSize: 13 }}>No source data available yet.</Text>
            )}
          </AppCard>
        </ScrollView>
      )}
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  rangeRow: { flexDirection: 'row', gap: 8, paddingHorizontal: SPACING.md, paddingTop: SPACING.sm },
  rangeChip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  content: { padding: SPACING.md, paddingBottom: 40 },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: SPACING.md },
  kpiHalf: { width: '48.5%' },
});
