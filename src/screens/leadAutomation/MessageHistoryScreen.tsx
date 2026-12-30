import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { useAlert } from '../../context/AlertContext';
import {
  AppCard,
  AppHeader,
  EmptyState,
  LoadingState,
  ScreenContainer,
} from '../../components';
import { MessageStatusBadge, PillBadge } from '../../components/leadAutomation';
import { LeadAutomationService } from '../../services/leadAutomationService';
import { MessageHistoryRecord } from '../../types/leadAutomation';
import { SPACING } from '../../theme';

export const MessageHistoryScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { colors } = useTheme();
  const { showError } = useAlert();

  const [records, setRecords] = useState<MessageHistoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadHistory = useCallback(async () => {
    try {
      const data = await LeadAutomationService.fetchMessageHistory({ maxCount: 150 });
      setRecords(data);
    } catch (err: any) {
      showError('Error', err?.message || 'Unable to load message history.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [showError]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  return (
    <ScreenContainer>
      <AppHeader
        title="Message History"
        subtitle="Outbound dispatches & inbound customer replies"
        showBack
        onBack={() => navigation.goBack()}
      />
      {loading ? (
        <LoadingState message="Loading message logs..." />
      ) : (
        <FlatList
          data={records}
          keyExtractor={item => item.id}
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            loadHistory();
          }}
          contentContainerStyle={{ padding: SPACING.md, paddingBottom: 40 }}
          ListEmptyComponent={
            <EmptyState title="No messages yet" description="Mock and official WhatsApp message logs will appear here." />
          }
          renderItem={({ item }) => {
            const isInbound = item.direction === 'inbound';
            return (
              <TouchableOpacity
                onPress={() => navigation.navigate('LeadDetails', { leadId: item.leadId })}
                activeOpacity={0.8}
              >
                <AppCard style={{ marginBottom: 10 }}>
                  <View style={styles.rowBetween}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                      {isInbound ? (
                        <ArrowDownLeft size={16} color="#7C3AED" />
                      ) : (
                        <ArrowUpRight size={16} color="#2563EB" />
                      )}
                      <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
                        {item.leadName || item.leadId}
                      </Text>
                    </View>
                    <MessageStatusBadge status={item.status} />
                  </View>
                  <Text style={[styles.preview, { color: colors.textSecondary }]} numberOfLines={3}>
                    {item.messagePreview}
                  </Text>
                  <View style={styles.metaRow}>
                    <PillBadge value={item.isSimulated ? 'mock_mode' : 'connected'} label={item.isSimulated ? 'MOCK' : 'META'} />
                    {item.templateName ? <PillBadge value="draft" label={item.templateName} /> : null}
                    <Text style={{ fontSize: 10.5, color: colors.textMuted }}>
                      {new Date(item.createdAt).toLocaleString()}
                    </Text>
                  </View>
                  {item.errorMessage ? (
                    <Text style={{ fontSize: 11, color: '#DC2626', marginTop: 4 }}>
                      {item.errorCode ? `[${item.errorCode}] ` : ''}{item.errorMessage}
                    </Text>
                  ) : null}
                </AppCard>
              </TouchableOpacity>
            );
          }}
        />
      )}
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  title: { fontSize: 14, fontWeight: '700' },
  preview: { fontSize: 12.5, lineHeight: 18, marginTop: 6 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 8 },
});
