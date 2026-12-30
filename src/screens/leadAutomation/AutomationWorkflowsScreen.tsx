import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Switch, TouchableOpacity } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { GitBranch, Pencil, Plus } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { useAlert } from '../../context/AlertContext';
import {
  AppCard,
  AppHeader,
  EmptyState,
  LoadingState,
  ScreenContainer,
} from '../../components';
import { PillBadge } from '../../components/leadAutomation';
import { LeadAutomationService } from '../../services/leadAutomationService';
import { AutomationWorkflow } from '../../types/leadAutomation';
import { RADIUS, SPACING } from '../../theme';

export const AutomationWorkflowsScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { colors } = useTheme();
  const { showError, showSuccess } = useAlert();

  const [workflows, setWorkflows] = useState<AutomationWorkflow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadWorkflows = useCallback(async () => {
    try {
      const data = await LeadAutomationService.fetchWorkflows();
      setWorkflows(data);
    } catch (err: any) {
      showError('Error', err?.message || 'Unable to load workflows.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [showError]);

  useEffect(() => {
    loadWorkflows();
  }, [loadWorkflows]);

  const toggleActive = async (wf: AutomationWorkflow) => {
    try {
      if (wf.isActive) {
        const res = await LeadAutomationService.pauseWorkflow(wf.id);
        showSuccess('Workflow Paused', `Cancelled ${res.cancelledMessages} pending message(s).`);
      } else {
        await LeadAutomationService.activateWorkflow(wf.id);
        showSuccess('Workflow Activated', `"${wf.name}" is now active.`);
      }
      loadWorkflows();
    } catch (err: any) {
      showError('Action Failed', err?.message || 'Admin/Owner role required to toggle workflows.');
    }
  };

  return (
    <ScreenContainer>
      <AppHeader
        title="Automation Workflows"
        subtitle="Multi-step WhatsApp follow-up sequences"
        showBack
        onBack={() => navigation.goBack()}
      />
      {loading ? (
        <LoadingState message="Loading workflows..." />
      ) : (
        <FlatList
          data={workflows}
          keyExtractor={item => item.id}
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            loadWorkflows();
          }}
          contentContainerStyle={{ padding: SPACING.md, paddingBottom: 90 }}
          ListEmptyComponent={
            <EmptyState
              title="No workflows yet"
              description="Create a custom follow-up sequence or initialize the default Mobile Purchase Follow-up workflow from the Dashboard."
            />
          }
          renderItem={({ item }) => (
            <AppCard style={{ marginBottom: 12 }}>
              <View style={styles.headerRow}>
                <View style={styles.iconBox}>
                  <GitBranch size={18} color="#2563EB" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.name, { color: colors.text }]}>{item.name}</Text>
                  <Text style={[styles.desc, { color: colors.textSecondary }]} numberOfLines={2}>
                    {item.description || 'Custom automation sequence'}
                  </Text>
                </View>
                <Switch value={item.isActive} onValueChange={() => toggleActive(item)} />
              </View>

              <View style={styles.metaRow}>
                <PillBadge value={item.isActive ? 'running' : 'paused'} label={item.isActive ? 'Active' : 'Paused'} />
                <PillBadge value="new" label={`${item.steps.length} steps`} />
                <PillBadge value="draft" label={`v${item.version || 1}`} />
                <Text style={{ fontSize: 11.5, color: colors.textSecondary }}>
                  {item.enrollmentCount || 0} enrolled
                </Text>
              </View>

              <TouchableOpacity
                style={[styles.editBtn, { borderColor: colors.border }]}
                onPress={() => navigation.navigate('WorkflowBuilder', { workflow: item })}
              >
                <Pencil size={14} color={colors.primary} />
                <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 13 }}>
                  Open Workflow Builder
                </Text>
              </TouchableOpacity>
            </AppCard>
          )}
        />
      )}

      <TouchableOpacity
        style={[styles.fab, { backgroundColor: colors.primary }]}
        onPress={() => navigation.navigate('WorkflowBuilder')}
        accessibilityLabel="Create workflow"
      >
        <Plus size={24} color="#FFFFFF" />
      </TouchableOpacity>
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconBox: { width: 38, height: 38, borderRadius: 10, backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 15, fontWeight: '700' },
  desc: { fontSize: 12, marginTop: 2 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 10 },
  editBtn: {
    marginTop: 12,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
  },
});
