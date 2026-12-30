import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import {
  CheckCircle2,
  ExternalLink,
  GitBranch,
  Pause,
  Pencil,
  Phone,
  Play,
  Send,
  Trash2,
  XCircle,
} from 'lucide-react-native';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { useAlert } from '../../context/AlertContext';
import {
  AppCard,
  AppHeader,
  Input,
  LoadingState,
  ModalCard,
  PrimaryButton,
  ScreenContainer,
  SectionHeader,
} from '../../components';
import {
  CrmStatusBadge,
  MessageStatusBadge,
  PillBadge,
  PriorityBadge,
} from '../../components/leadAutomation';
import { LeadAutomationService } from '../../services/leadAutomationService';
import {
  AutomationWorkflow,
  CRM_LEAD_STATUSES,
  CrmLead,
  CrmLeadStatus,
  LeadActivity,
  MessageHistoryRecord,
  ScheduledMessage,
  WhatsAppTemplate,
  getEffectiveCrmStatus,
} from '../../types/leadAutomation';
import { makePhoneCall, sendWhatsAppMessage } from '../../utils/whatsapp';
import { formatCurrency } from '../../utils/format';
import { RADIUS, SPACING } from '../../theme';

export const LeadDetailsScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const leadId: string = route.params?.leadId;
  const { currentUser } = useAuth();
  const { colors } = useTheme();
  const { showConfirm, showError, showSuccess } = useAlert();

  const [lead, setLead] = useState<CrmLead | null>(null);
  const [activities, setActivities] = useState<LeadActivity[]>([]);
  const [scheduled, setScheduled] = useState<ScheduledMessage[]>([]);
  const [history, setHistory] = useState<MessageHistoryRecord[]>([]);
  const [workflows, setWorkflows] = useState<AutomationWorkflow[]>([]);
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [loading, setLoading] = useState(true);

  const [noteText, setNoteText] = useState('');
  const [tagText, setTagText] = useState('');
  const [simReplyText, setSimReplyText] = useState('Yes, I am interested! Please share price.');
  const [enrollModal, setEnrollModal] = useState(false);
  const [sendModal, setSendModal] = useState(false);
  const [simReplyModal, setSimReplyModal] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [l, acts, sched, hist, wfs, tpls] = await Promise.all([
        LeadAutomationService.fetchLeadById(leadId),
        LeadAutomationService.fetchLeadActivities(leadId).catch(() => []),
        LeadAutomationService.fetchScheduledMessages({ leadId, maxCount: 25 }).catch(() => []),
        LeadAutomationService.fetchMessageHistory({ leadId, maxCount: 25 }).catch(() => []),
        LeadAutomationService.fetchWorkflows().catch(() => []),
        LeadAutomationService.fetchTemplates().catch(() => []),
      ]);
      setLead(l);
      setActivities(acts);
      setScheduled(sched);
      setHistory(hist);
      setWorkflows(wfs);
      setTemplates(tpls);
    } catch (err: any) {
      showError('Load Error', err?.message || 'Could not load lead profile.');
    } finally {
      setLoading(false);
    }
  }, [leadId, showError]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleStatusChange = async (status: CrmLeadStatus) => {
    if (!lead) return;
    try {
      await LeadAutomationService.updateLead(lead.id, { crmStatus: status });
      showSuccess('Status Updated', `Marked as ${status.replace(/_/g, ' ')}.`);
      loadAll();
    } catch (err: any) {
      showError('Update Failed', err?.message || 'Could not update status.');
    }
  };

  const handleToggleConsent = async () => {
    if (!lead) return;
    try {
      const next = !lead.whatsappOptIn;
      await LeadAutomationService.updateLead(lead.id, {
        whatsappOptIn: next,
        consentSource: next ? 'manual_verified' : undefined,
      });
      showSuccess(next ? 'Opt-in Recorded' : 'Consent Withdrawn', next ? 'Lead can now receive WhatsApp follow-ups.' : 'Pending promotional messages cancelled.');
      loadAll();
    } catch (err: any) {
      showError('Consent Update Failed', err?.message || 'Unable to update consent.');
    }
  };

  const handleAddNote = async () => {
    if (!lead || !noteText.trim() || !currentUser) return;
    try {
      await LeadAutomationService.addLeadNote({
        leadId: lead.id,
        note: noteText.trim(),
        actorId: currentUser.id,
        actorName: currentUser.name,
      });
      setNoteText('');
      showSuccess('Note Added', 'Saved to lead timeline.');
      loadAll();
    } catch (err: any) {
      showError('Error', err?.message || 'Could not save note.');
    }
  };

  const handleAddTag = async () => {
    if (!lead || !tagText.trim()) return;
    const nextTags = Array.from(new Set([...(lead.tags || []), tagText.trim()]));
    try {
      await LeadAutomationService.updateLead(lead.id, { tags: nextTags });
      setTagText('');
      loadAll();
    } catch (err: any) {
      showError('Error', err?.message || 'Could not add tag.');
    }
  };

  const handleEnroll = async (workflowId: string) => {
    if (!lead) return;
    setEnrollModal(false);
    try {
      await LeadAutomationService.enrollLead(lead.id, workflowId);
      showSuccess('Enrolled', 'Lead enrolled into automation workflow.');
      loadAll();
    } catch (err: any) {
      showError('Enrollment Failed', err?.message || 'Check workflow active status and lead consent.');
    }
  };

  const handleSendBackendMessage = async (templateId: string, failureMode: 'none' | 'temporary' | 'permanent' = 'none') => {
    if (!lead) return;
    setSendModal(false);
    try {
      const res = await LeadAutomationService.scheduleOrSendMessage({
        leadId: lead.id,
        templateId,
        dispatchImmediately: true,
        simulateFailureMode: failureMode,
      });
      showSuccess('Message Processed', `Status: ${res?.dispatchResult?.status || res?.message?.status || 'queued'}`);
      loadAll();
    } catch (err: any) {
      showError('Send Failed', err?.message || 'Could not dispatch message.');
    }
  };

  const handleSimulateReply = async () => {
    if (!lead || !simReplyText.trim()) return;
    setSimReplyModal(false);
    try {
      const res = await LeadAutomationService.simulateReply(lead.id, simReplyText.trim());
      showSuccess(
        res.optOutDetected ? 'Simulated Opt-Out' : 'Simulated Reply Recorded',
        `Cancelled ${res.cancelledMessages} pending message(s), paused ${res.pausedEnrollments} workflow(s).`
      );
      loadAll();
    } catch (err: any) {
      showError('Simulation Failed', err?.message || 'Could not simulate reply.');
    }
  };

  const handleDelete = () => {
    if (!lead) return;
    showConfirm({
      title: 'Delete Lead',
      message: `Delete ${lead.name} and cancel all pending messages?`,
      confirmText: 'Delete',
      cancelText: 'Cancel',
      destructive: true,
      onConfirm: async () => {
        try {
          await LeadAutomationService.deleteLead(lead.id);
          showSuccess('Deleted', 'Lead removed.');
          navigation.goBack();
        } catch (err: any) {
          showError('Delete Failed', err?.message || 'Permission required to delete lead.');
        }
      },
    });
  };

  if (loading || !lead) {
    return (
      <ScreenContainer>
        <AppHeader title="Lead Details" showBack onBack={() => navigation.goBack()} />
        <LoadingState message={lead === null && !loading ? 'Lead not found.' : 'Loading lead profile...'} />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer>
      <AppHeader
        title={lead.name}
        subtitle={`${lead.interestedBrand} ${lead.interestedModel}`}
        showBack
        onBack={() => navigation.goBack()}
      />
      <ScrollView contentContainerStyle={styles.content}>
        {/* Overview */}
        <AppCard>
          <View style={styles.topRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.name, { color: colors.text }]}>{lead.name}</Text>
              <Text style={[styles.phone, { color: colors.textSecondary }]}>
                {lead.normalizedPhone || lead.phone}
              </Text>
            </View>
            <CrmStatusBadge status={getEffectiveCrmStatus(lead)} />
          </View>
          <View style={styles.pillRow}>
            <PriorityBadge priority={lead.priority || 'medium'} />
            <PillBadge value={lead.whatsappOptIn ? 'connected' : 'restricted'} label={lead.whatsappOptIn ? 'WA Opted In' : 'No Consent'} />
            {lead.automationPaused ? <PillBadge value="paused" label="Automation Paused" /> : null}
            {lead.hasUnreadReply ? <PillBadge value="replied" label="Unread Reply" /> : null}
          </View>

          <View style={styles.metaGrid}>
            <Text style={[styles.metaItem, { color: colors.textSecondary }]}>Budget: {formatCurrency(lead.budget || 0)}</Text>
            <Text style={[styles.metaItem, { color: colors.textSecondary }]}>Source: {lead.source || 'manual_entry'}</Text>
            <Text style={[styles.metaItem, { color: colors.textSecondary }]}>Assigned: {lead.assignedToName || 'Unassigned'}</Text>
            {lead.followUpDate ? <Text style={[styles.metaItem, { color: colors.textSecondary }]}>Follow-up: {lead.followUpDate}</Text> : null}
          </View>

          {/* Direct Actions */}
          <View style={styles.actionRow}>
            <TouchableOpacity style={[styles.actBtn, { backgroundColor: '#2563EB' }]} onPress={() => makePhoneCall(lead.phone)}>
              <Phone size={14} color="#FFFFFF" />
              <Text style={styles.actText}>Call</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.actBtn, { backgroundColor: '#16A34A' }]}
              onPress={() => sendWhatsAppMessage(lead.whatsappNumber || lead.phone, `Hello ${lead.name}, contacting you from Parth Mobile Care regarding ${lead.interestedModel}.`)}
            >
              <ExternalLink size={14} color="#FFFFFF" />
              <Text style={styles.actText}>Open WA (Manual)</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.actBtn, { backgroundColor: '#7C3AED' }]} onPress={() => navigation.navigate('AddLead', { lead })}>
              <Pencil size={14} color="#FFFFFF" />
              <Text style={styles.actText}>Edit</Text>
            </TouchableOpacity>
          </View>
        </AppCard>

        {/* Backend Automation Controls */}
        <AppCard style={{ marginTop: SPACING.md }}>
          <SectionHeader title="WhatsApp Automation Controls" />
          <View style={styles.wrapRow}>
            <TouchableOpacity style={[styles.chipBtn, { backgroundColor: colors.primary }]} onPress={() => setEnrollModal(true)}>
              <GitBranch size={13} color="#FFFFFF" />
              <Text style={styles.actText}>Enroll Workflow</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.chipBtn, { backgroundColor: '#0284C7' }]} onPress={() => setSendModal(true)}>
              <Send size={13} color="#FFFFFF" />
              <Text style={styles.actText}>Send Template (API)</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.chipBtn, { backgroundColor: '#D97706' }]} onPress={() => setSimReplyModal(true)}>
              <Text style={styles.actText}>Simulate Reply (Mock)</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.chipBtn, { backgroundColor: lead.automationPaused ? '#16A34A' : '#64748B' }]}
              onPress={async () => {
                try {
                  await LeadAutomationService.setLeadPaused(lead.id, !lead.automationPaused);
                  loadAll();
                } catch (err: any) {
                  showError('Error', err?.message || 'Could not update automation state.');
                }
              }}
            >
              {lead.automationPaused ? <Play size={13} color="#FFFFFF" /> : <Pause size={13} color="#FFFFFF" />}
              <Text style={styles.actText}>{lead.automationPaused ? 'Resume' : 'Pause'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.chipBtn, { backgroundColor: '#DC2626' }]} onPress={handleToggleConsent}>
              <Text style={styles.actText}>{lead.whatsappOptIn ? 'Withdraw Consent' : 'Record Opt-in'}</Text>
            </TouchableOpacity>
          </View>

          <View style={[styles.wrapRow, { marginTop: 8 }]}>
            <TouchableOpacity style={[styles.outlineBtn, { borderColor: '#16A34A' }]} onPress={() => handleStatusChange('converted')}>
              <CheckCircle2 size={14} color="#16A34A" />
              <Text style={{ color: '#16A34A', fontWeight: '700', fontSize: 12 }}>Mark Converted</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.outlineBtn, { borderColor: '#DC2626' }]} onPress={() => handleStatusChange('lost')}>
              <XCircle size={14} color="#DC2626" />
              <Text style={{ color: '#DC2626', fontWeight: '700', fontSize: 12 }}>Mark Lost</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.outlineBtn, { borderColor: colors.border }]}
              onPress={async () => {
                await LeadAutomationService.cancelPendingMessages({ leadId: lead.id, reason: 'Cancelled from Lead Details' });
                showSuccess('Cancelled', 'Pending messages cancelled.');
                loadAll();
              }}
            >
              <Text style={{ color: colors.textSecondary, fontWeight: '700', fontSize: 12 }}>Cancel Pending</Text>
            </TouchableOpacity>
          </View>
        </AppCard>

        {/* Quick Status */}
        <AppCard style={{ marginTop: SPACING.md }}>
          <SectionHeader title="Update Status" />
          <View style={styles.wrapRow}>
            {CRM_LEAD_STATUSES.map(s => {
              const active = getEffectiveCrmStatus(lead) === s.value;
              return (
                <TouchableOpacity
                  key={s.value}
                  onPress={() => handleStatusChange(s.value)}
                  style={[styles.statusChip, { borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.primary : colors.card }]}
                >
                  <Text style={{ fontSize: 11.5, fontWeight: '600', color: active ? '#FFFFFF' : colors.text }}>{s.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </AppCard>

        {/* Notes & Tags */}
        <AppCard style={{ marginTop: SPACING.md }}>
          <SectionHeader title="Notes & Tags" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
            {(lead.tags || []).map(t => <PillBadge key={t} value="new" label={`#${t}`} />)}
          </View>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <Input label="Add Tag" value={tagText} onChangeText={setTagText} placeholder="e.g. Hot, EMI" />
            </View>
            <TouchableOpacity style={[styles.inlineBtn, { backgroundColor: colors.primary }]} onPress={handleAddTag}>
              <Text style={styles.actText}>Add</Text>
            </TouchableOpacity>
          </View>
          <Input label="Add Note" value={noteText} onChangeText={setNoteText} multiline placeholder="Write follow-up note..." />
          <PrimaryButton title="Save Note" onPress={handleAddNote} />
        </AppCard>

        {/* Scheduled & History */}
        <AppCard style={{ marginTop: SPACING.md }}>
          <SectionHeader title="Scheduled Messages" />
          {scheduled.length === 0 ? (
            <Text style={{ color: colors.textSecondary, fontSize: 12.5 }}>No scheduled messages for this lead.</Text>
          ) : (
            scheduled.map(m => (
              <View key={m.id} style={[styles.rowItem, { borderBottomColor: colors.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700', color: colors.text, fontSize: 13 }}>{m.templateName || m.templateId}</Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 11.5 }}>Due {new Date(m.scheduledAt).toLocaleString()}</Text>
                </View>
                <MessageStatusBadge status={m.status} />
              </View>
            ))
          )}
        </AppCard>

        <AppCard style={{ marginTop: SPACING.md }}>
          <SectionHeader title="WhatsApp History" />
          {history.length === 0 ? (
            <Text style={{ color: colors.textSecondary, fontSize: 12.5 }}>No WhatsApp message history yet.</Text>
          ) : (
            history.map(h => (
              <View key={h.id} style={[styles.rowItem, { borderBottomColor: colors.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700', color: colors.text, fontSize: 12.5 }}>
                    {h.direction === 'inbound' ? '← Customer' : '→ Business'} {h.isSimulated ? '(Mock)' : ''}
                  </Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 2 }}>{h.messagePreview}</Text>
                </View>
                <MessageStatusBadge status={h.status} />
              </View>
            ))
          )}
        </AppCard>

        <AppCard style={{ marginTop: SPACING.md }}>
          <SectionHeader title="Activity Timeline" />
          {activities.length === 0 ? (
            <Text style={{ color: colors.textSecondary, fontSize: 12.5 }}>No timeline events yet.</Text>
          ) : (
            activities.map(a => (
              <View key={a.id} style={[styles.rowItem, { borderBottomColor: colors.border }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700', color: colors.text, fontSize: 12.5 }}>{a.title}</Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{a.description}</Text>
                  <Text style={{ color: colors.textMuted, fontSize: 10.5, marginTop: 2 }}>
                    {new Date(a.createdAt).toLocaleString()} {a.actorName ? `· ${a.actorName}` : ''}
                  </Text>
                </View>
              </View>
            ))
          )}
        </AppCard>

        <TouchableOpacity style={styles.deleteBtn} onPress={handleDelete}>
          <Trash2 size={16} color="#DC2626" />
          <Text style={{ color: '#DC2626', fontWeight: '700' }}>Delete Lead</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Enroll Modal */}
      <ModalCard visible={enrollModal} title="Enroll in Workflow" onClose={() => setEnrollModal(false)}>
        <View style={{ gap: 8 }}>
          {workflows.filter(w => w.isActive).length === 0 ? (
            <Text style={{ color: colors.textSecondary }}>No active workflows. Activate a workflow first.</Text>
          ) : (
            workflows
              .filter(w => w.isActive)
              .map(w => (
                <TouchableOpacity key={w.id} style={[styles.modalItem, { borderColor: colors.border }]} onPress={() => handleEnroll(w.id)}>
                  <Text style={{ fontWeight: '700', color: colors.text }}>{w.name}</Text>
                  <Text style={{ fontSize: 12, color: colors.textSecondary }}>{w.steps.length} steps · v{w.version}</Text>
                </TouchableOpacity>
              ))
          )}
        </View>
      </ModalCard>

      {/* Send Template Modal */}
      <ModalCard visible={sendModal} title="Send Template via Backend" onClose={() => setSendModal(false)}>
        <View style={{ gap: 8 }}>
          {templates.map(t => (
            <TouchableOpacity key={t.id} style={[styles.modalItem, { borderColor: colors.border }]} onPress={() => handleSendBackendMessage(t.id)}>
              <Text style={{ fontWeight: '700', color: colors.text }}>{t.name}</Text>
              <Text style={{ fontSize: 11.5, color: colors.textSecondary }}>
                {t.category} · {t.approvalStatus} {t.isMockDraft ? '(Mock Draft)' : ''}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </ModalCard>

      {/* Simulate Reply Modal */}
      <ModalCard visible={simReplyModal} title="Simulate Incoming Reply (Mock)" onClose={() => setSimReplyModal(false)}>
        <Text style={{ fontSize: 12, color: colors.textSecondary, marginBottom: 8 }}>
          Try "Yes, share price" to test reply-stop, or "STOP" / "બંધ કરો" to test automatic opt-out.
        </Text>
        <Input label="Customer Reply Text" value={simReplyText} onChangeText={setSimReplyText} multiline />
        <PrimaryButton title="Simulate Customer Reply" onPress={handleSimulateReply} />
      </ModalCard>
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  content: { padding: SPACING.md, paddingBottom: 40 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  name: { fontSize: 19, fontWeight: '800' },
  phone: { fontSize: 13.5, marginTop: 2 },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  metaGrid: { marginTop: 10, gap: 3 },
  metaItem: { fontSize: 12.5 },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  actBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingVertical: 9, borderRadius: RADIUS.md },
  actText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chipBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 11, paddingVertical: 8, borderRadius: RADIUS.md },
  outlineBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 7, borderRadius: RADIUS.md, borderWidth: 1 },
  statusChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1 },
  inlineBtn: { paddingHorizontal: 14, paddingVertical: 11, borderRadius: RADIUS.md, marginTop: 10 },
  rowItem: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, gap: 8 },
  deleteBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 20, paddingVertical: 12 },
  modalItem: { borderWidth: 1, borderRadius: RADIUS.md, padding: 12 },
});
