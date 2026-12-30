import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, FlatList, ScrollView, TouchableOpacity } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { RotateCcw, XCircle } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { useAlert } from '../../context/AlertContext';
import {
  AppCard,
  AppHeader,
  EmptyState,
  FilterChip,
  LoadingState,
  ScreenContainer,
} from '../../components';
import { MessageStatusBadge } from '../../components/leadAutomation';
import { LeadAutomationService } from '../../services/leadAutomationService';
import { MessageStatus, ScheduledMessage } from '../../types/leadAutomation';
import { RADIUS, SPACING } from '../../theme';

const STATUS_FILTERS: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'processing', label: 'Processing' },
  { value: 'sent', label: 'Sent' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'read', label: 'Read' },
  { value: 'failed', label: 'Failed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'skipped', label: 'Skipped' },
];

export const ScheduledMessagesScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const { colors } = useTheme();
  const { showError, showSuccess } = useAlert();

  const [items, setItems] = useState<ScheduledMessage[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>(route.params?.initialStatus || 'all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const data = await LeadAutomationService.fetchScheduledMessages({
        status: statusFilter === 'all' ? undefined : statusFilter,
        maxCount: 150,
      });
      setItems(data);
    } catch (err: any) {
      showError('Error', err?.message || 'Unable to load scheduled messages.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [showError, statusFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  return (
    <ScreenContainer>
      <AppHeader
        title="Scheduled Messages"
        subtitle="Persistent Cloud Tasks & Scheduler queue"
        showBack
        onBack={() => navigation.goBack()}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
        {STATUS_FILTERS.map(f => (
          <FilterChip key={f.value} label={f.label} active={statusFilter === f.value} onPress={() => setStatusFilter(f.value)} />
        ))}
      </ScrollView>

      {loading ? (
        <LoadingState message="Loading queue..." />
      ) : (
        <FlatList
          data={items}
          keyExtractor={i => i.id}
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            loadData();
          }}
          contentContainerStyle={{ padding: SPACING.md, paddingBottom: 40 }}
          ListEmptyComponent={
            <EmptyState title="No scheduled messages" description="Messages queued by workflows and campaigns appear here." />
          }
          renderItem={({ item }) => (
            <AppCard style={{ marginBottom: 10 }}>
              <View style={styles.rowBetween}>
                <Text style={[styles.title, { color: colors.text }]}>
                  {item.templateName || item.templateId}
                </Text>
                <MessageStatusBadge status={item.status as MessageStatus} />
              </View>
              <Text style={{ fontSize: 12.5, color: colors.textSecondary, marginTop: 2 }}>
                To: {item.leadName || 'Lead'} ({item.recipientPhone}) · {item.provider.toUpperCase()}
              </Text>
              <Text style={{ fontSize: 11.5, color: colors.textMuted, marginTop: 2 }}>
                Scheduled: {new Date(item.scheduledAt).toLocaleString()} · Attempts: {item.attempts}/{item.maxAttempts}
                {item.cloudTaskWindowDeferred ? ' · Deferred (>29d window)' : ''}
              </Text>
              {item.providerMessageId ? (
                <Text style={{ fontSize: 11, color: colors.textMuted, marginTop: 2 }}>ID: {item.providerMessageId}</Text>
              ) : null}
              {item.failureReason ? (
                <Text style={{ fontSize: 11.5, color: '#DC2626', marginTop: 4 }}>{item.failureReason}</Text>
              ) : null}

              <View style={styles.actions}>
                {item.status === 'pending' ? (
                  <TouchableOpacity
                    style={[styles.btn, { borderColor: '#FCA5A5' }]}
                    onPress={async () => {
                      try {
                        await LeadAutomationService.cancelPendingMessages({ messageId: item.id, reason: 'Cancelled by user' });
                        showSuccess('Cancelled', 'Scheduled message cancelled.');
                        loadData();
                      } catch (err: any) {
                        showError('Error', err?.message || 'Could not cancel message.');
                      }
                    }}
                  >
                    <XCircle size={13} color="#DC2626" />
                    <Text style={{ color: '#DC2626', fontSize: 12, fontWeight: '700' }}>Cancel</Text>
                  </TouchableOpacity>
                ) : null}
                {item.status === 'failed' && !item.isPermanentFailure ? (
                  <TouchableOpacity
                    style={[styles.btn, { borderColor: colors.primary }]}
                    onPress={async () => {
                      try {
                        await LeadAutomationService.retryMessage(item.id);
                        showSuccess('Retry Triggered', 'Attempted redelivery for eligible message.');
                        loadData();
                      } catch (err: any) {
                        showError('Retry Failed', err?.message || 'Message is not eligible for retry.');
                      }
                    }}
                  >
                    <RotateCcw size={13} color={colors.primary} />
                    <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>Retry</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </AppCard>
          )}
        />
      )}
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  chipsRow: { paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm, gap: 6 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  title: { fontSize: 14, fontWeight: '700', flex: 1 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 8 },
  btn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: RADIUS.sm, paddingHorizontal: 10, paddingVertical: 6 },
});
