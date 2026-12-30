import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, Switch } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { Pause, Play, Plus, XCircle } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { useAlert } from '../../context/AlertContext';
import {
  AppCard,
  AppHeader,
  EmptyState,
  Input,
  LoadingState,
  ModalCard,
  PrimaryButton,
  ScreenContainer,
} from '../../components';
import { PillBadge, TemplatePreview } from '../../components/leadAutomation';
import { LeadAutomationService } from '../../services/leadAutomationService';
import {
  CAMPAIGN_TYPES,
  CRM_LEAD_STATUSES,
  Campaign,
  CampaignType,
  CrmLead,
  CrmLeadStatus,
  WhatsAppTemplate,
  getEffectiveCrmStatus,
} from '../../types/leadAutomation';
import { RADIUS, SPACING } from '../../theme';

export const CampaignsScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const preselectedLeadIds: string[] = route.params?.preselectedLeadIds || [];
  const { colors } = useTheme();
  const { showError, showSuccess } = useAlert();

  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [leads, setLeads] = useState<CrmLead[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalVisible, setModalVisible] = useState(preselectedLeadIds.length > 0);

  // Campaign Builder Form
  const [name, setName] = useState('');
  const [type, setType] = useState<CampaignType>('new_stock_arrival');
  const [templateId, setTemplateId] = useState('');
  const [selectedStatuses, setSelectedStatuses] = useState<CrmLeadStatus[]>([]);
  const [brandFilter, setBrandFilter] = useState('');
  const [minBudget, setMinBudget] = useState('');
  const [ratePerMin, setRatePerMin] = useState('10');
  const [requireOptIn, setRequireOptIn] = useState(true);
  const [creating, setCreating] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [c, t, l] = await Promise.all([
        LeadAutomationService.fetchCampaigns().catch(() => []),
        LeadAutomationService.fetchTemplates().catch(() => []),
        LeadAutomationService.fetchLeads(300).catch(() => []),
      ]);
      setCampaigns(c);
      setTemplates(t);
      setLeads(l);
      if (!templateId && t.length > 0) setTemplateId(t[0].id);
    } catch (err: any) {
      showError('Error', err?.message || 'Could not load campaigns.');
    } finally {
      setLoading(false);
    }
  }, [showError, templateId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const estimatedRecipients = useMemo(() => {
    return leads.filter(l => {
      if (preselectedLeadIds.length > 0 && !preselectedLeadIds.includes(l.id)) return false;
      const st = getEffectiveCrmStatus(l);
      if (st === 'unsubscribed') return false;
      if (requireOptIn && !l.whatsappOptIn) return false;
      if (selectedStatuses.length > 0 && !selectedStatuses.includes(st)) return false;
      if (brandFilter.trim() && !String(l.interestedBrand || '').toLowerCase().includes(brandFilter.trim().toLowerCase())) {
        return false;
      }
      if (minBudget.trim() && Number(l.budget || 0) < Number(minBudget)) return false;
      return true;
    }).length;
  }, [leads, preselectedLeadIds, requireOptIn, selectedStatuses, brandFilter, minBudget]);

  const selectedTemplate = templates.find(t => t.id === templateId);

  const handleCreateCampaign = async (scheduleNow: boolean) => {
    if (!name.trim() || !templateId) {
      showError('Validation Error', 'Campaign name and template are required.');
      return;
    }
    setCreating(true);
    try {
      const res = await LeadAutomationService.createCampaign(
        {
          name: name.trim(),
          type,
          templateId,
          dispatchRatePerMinute: Math.max(1, Math.min(60, Number(ratePerMin) || 10)),
          estimatedRecipients,
          scheduledAt: new Date().toISOString(),
          audienceFilter: {
            ...(selectedStatuses.length ? { statuses: selectedStatuses } : {}),
            ...(brandFilter.trim() ? { brands: [brandFilter.trim()] } : {}),
            ...(minBudget.trim() ? { minBudget: Number(minBudget) } : {}),
            ...(preselectedLeadIds.length ? { selectedLeadIds: preselectedLeadIds } : {}),
            excludeUnsubscribed: true,
            requireOptIn,
          },
        },
        scheduleNow
      );
      setModalVisible(false);
      setName('');
      showSuccess(
        scheduleNow ? 'Campaign Scheduled' : 'Draft Saved',
        scheduleNow ? `Queued ${res.queuedCount} message(s) on backend scheduler.` : 'Saved campaign draft.'
      );
      loadAll();
    } catch (err: any) {
      showError('Campaign Failed', err?.message || 'Manager/Admin role required.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <ScreenContainer>
      <AppHeader
        title="Campaigns"
        subtitle="Targeted, opted-in WhatsApp broadcasts"
        showBack
        onBack={() => navigation.goBack()}
      />
      {loading ? (
        <LoadingState message="Loading campaigns..." />
      ) : (
        <FlatList
          data={campaigns}
          keyExtractor={item => item.id}
          contentContainerStyle={{ padding: SPACING.md, paddingBottom: 90 }}
          ListEmptyComponent={
            <EmptyState title="No campaigns yet" description="Create a targeted campaign for opted-in leads." />
          }
          renderItem={({ item }) => (
            <AppCard style={{ marginBottom: 12 }}>
              <View style={styles.rowBetween}>
                <Text style={[styles.title, { color: colors.text }]}>{item.name}</Text>
                <PillBadge value={item.status} />
              </View>
              <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 2 }}>
                {item.type.replace(/_/g, ' ')} · Template: {item.templateName || item.templateId}
              </Text>
              <Text style={{ fontSize: 12, color: colors.textSecondary, marginTop: 4 }}>
                Queued: {item.totalQueued} · Sent: {item.sentCount} · Delivered: {item.deliveredCount} · Read: {item.readCount} · Failed: {item.failedCount}
              </Text>

              <View style={styles.actions}>
                {item.status === 'draft' ? (
                  <TouchableOpacity
                    style={[styles.actBtn, { backgroundColor: colors.primary }]}
                    onPress={async () => {
                      const res = await LeadAutomationService.scheduleCampaign(item.id);
                      showSuccess('Scheduled', `Queued ${res.queuedCount} message(s).`);
                      loadAll();
                    }}
                  >
                    <Play size={13} color="#FFFFFF" />
                    <Text style={styles.actText}>Schedule</Text>
                  </TouchableOpacity>
                ) : null}
                {item.status === 'scheduled' || item.status === 'running' ? (
                  <TouchableOpacity
                    style={[styles.actBtn, { backgroundColor: '#D97706' }]}
                    onPress={async () => {
                      const res = await LeadAutomationService.pauseOrCancelCampaign(item.id, false);
                      showSuccess('Paused', `Cancelled ${res.cancelled} pending message(s).`);
                      loadAll();
                    }}
                  >
                    <Pause size={13} color="#FFFFFF" />
                    <Text style={styles.actText}>Pause</Text>
                  </TouchableOpacity>
                ) : null}
                {item.status !== 'cancelled' && item.status !== 'completed' ? (
                  <TouchableOpacity
                    style={[styles.actBtn, { backgroundColor: '#DC2626' }]}
                    onPress={async () => {
                      const res = await LeadAutomationService.pauseOrCancelCampaign(item.id, true);
                      showSuccess('Cancelled', `Cancelled ${res.cancelled} pending message(s).`);
                      loadAll();
                    }}
                  >
                    <XCircle size={13} color="#FFFFFF" />
                    <Text style={styles.actText}>Cancel</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </AppCard>
          )}
        />
      )}

      <TouchableOpacity style={[styles.fab, { backgroundColor: colors.primary }]} onPress={() => setModalVisible(true)}>
        <Plus size={24} color="#FFFFFF" />
      </TouchableOpacity>

      <ModalCard visible={modalVisible} title="Create Campaign" onClose={() => setModalVisible(false)}>
        <Input label="Campaign Name *" value={name} onChangeText={setName} placeholder="e.g. Diwali Stock Offers" />
        <Text style={[styles.label, { color: colors.textSecondary }]}>Campaign Type</Text>
        <View style={styles.wrapRow}>
          {CAMPAIGN_TYPES.map(t => {
            const active = type === t.value;
            return (
              <TouchableOpacity
                key={t.value}
                onPress={() => setType(t.value)}
                style={[styles.chip, { borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.primary : colors.card }]}
              >
                <Text style={{ fontSize: 11, color: active ? '#FFFFFF' : colors.text }}>{t.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={[styles.label, { color: colors.textSecondary }]}>Select Template</Text>
        <View style={styles.wrapRow}>
          {templates.map(t => {
            const active = templateId === t.id;
            return (
              <TouchableOpacity
                key={t.id}
                onPress={() => setTemplateId(t.id)}
                style={[styles.chip, { borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.primary : colors.card }]}
              >
                <Text style={{ fontSize: 11, color: active ? '#FFFFFF' : colors.text }}>{t.name}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {selectedTemplate ? (
          <View style={{ marginVertical: 6 }}>
            <TemplatePreview header={selectedTemplate.header} body={selectedTemplate.body} footer={selectedTemplate.footer} />
          </View>
        ) : null}

        <Text style={[styles.label, { color: colors.textSecondary }]}>Filter by Status (optional)</Text>
        <View style={styles.wrapRow}>
          {CRM_LEAD_STATUSES.filter(s => s.value !== 'unsubscribed').map(s => {
            const active = selectedStatuses.includes(s.value);
            return (
              <TouchableOpacity
                key={s.value}
                onPress={() => setSelectedStatuses(prev => (active ? prev.filter(x => x !== s.value) : [...prev, s.value]))}
                style={[styles.chip, { borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.primary : colors.card }]}
              >
                <Text style={{ fontSize: 11, color: active ? '#FFFFFF' : colors.text }}>{s.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Input label="Brand Filter (optional)" value={brandFilter} onChangeText={setBrandFilter} placeholder="e.g. Apple" />
        <Input label="Min Budget ₹ (optional)" value={minBudget} onChangeText={setMinBudget} keyboardType="numeric" />
        <Input label="Dispatch Rate (msgs/minute)" value={ratePerMin} onChangeText={setRatePerMin} keyboardType="numeric" />

        <View style={styles.switchRow}>
          <Text style={{ flex: 1, fontSize: 12.5, fontWeight: '600', color: colors.text }}>Require WhatsApp Opt-in</Text>
          <Switch value={requireOptIn} onValueChange={setRequireOptIn} />
        </View>

        <Text style={{ fontWeight: '800', color: colors.primary, marginVertical: 8 }}>
          Estimated Eligible Recipients: {estimatedRecipients}
        </Text>

        <View style={{ gap: 8 }}>
          <PrimaryButton title="Confirm & Schedule Campaign" onPress={() => handleCreateCampaign(true)} loading={creating} />
          <TouchableOpacity onPress={() => handleCreateCampaign(false)} style={[styles.draftBtn, { borderColor: colors.border }]}>
            <Text style={{ fontWeight: '700', color: colors.text }}>Save as Draft</Text>
          </TouchableOpacity>
        </View>
      </ModalCard>
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  title: { fontSize: 15, fontWeight: '700', flex: 1 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  actBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: RADIUS.sm },
  actText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  fab: { position: 'absolute', right: 20, bottom: 24, width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', elevation: 6 },
  label: { fontSize: 12, fontWeight: '700', marginBottom: 5, marginTop: 6 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 6 },
  chip: { paddingHorizontal: 9, paddingVertical: 5, borderRadius: 999, borderWidth: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', marginTop: 6 },
  draftBtn: { borderWidth: 1, borderRadius: RADIUS.md, paddingVertical: 11, alignItems: 'center' },
});
