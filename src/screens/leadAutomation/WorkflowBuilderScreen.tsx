import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Switch, TouchableOpacity } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { Plus } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { useAlert } from '../../context/AlertContext';
import {
  AppCard,
  AppHeader,
  Input,
  ModalCard,
  PrimaryButton,
  ScreenContainer,
  SectionHeader,
} from '../../components';
import { DelaySelector, WorkflowStepCard } from '../../components/leadAutomation';
import { LeadAutomationService } from '../../services/leadAutomationService';
import {
  AutomationWorkflow,
  CRM_LEAD_STATUSES,
  ConditionField,
  CrmLeadStatus,
  DelayConfig,
  TemplateCategory,
  WORKFLOW_TRIGGERS,
  WhatsAppTemplate,
  WorkflowStep,
  WorkflowStepType,
  WorkflowTriggerType,
} from '../../types/leadAutomation';
import { RADIUS, SPACING } from '../../theme';

const STEP_PALETTE: Array<{ type: WorkflowStepType; label: string }> = [
  { type: 'delay', label: 'Delay (Wait)' },
  { type: 'send_whatsapp_message', label: 'Send WhatsApp' },
  { type: 'condition', label: 'Condition (If/Else)' },
  { type: 'update_lead_status', label: 'Update Status' },
  { type: 'add_tag', label: 'Add Tag' },
  { type: 'remove_tag', label: 'Remove Tag' },
  { type: 'assign_employee', label: 'Assign Employee' },
  { type: 'send_internal_notification', label: 'Internal Notification' },
  { type: 'create_followup_reminder', label: 'Follow-up Reminder' },
  { type: 'stop_automation', label: 'Stop Automation' },
];

export const WorkflowBuilderScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const existing: AutomationWorkflow | undefined = route.params?.workflow;
  const { colors } = useTheme();
  const { showError, showSuccess } = useAlert();

  const [name, setName] = useState(existing?.name || '');
  const [description, setDescription] = useState(existing?.description || '');
  const [triggerType, setTriggerType] = useState<WorkflowTriggerType>(existing?.trigger?.type || 'new_lead_created');
  const [requireOptIn, setRequireOptIn] = useState(existing?.trigger?.requireOptIn ?? true);
  const [steps, setSteps] = useState<WorkflowStep[]>(
    existing?.steps?.length
      ? existing.steps
      : [{ id: 'step_trigger', type: 'trigger', label: 'Workflow Trigger', config: {} }]
  );
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [saving, setSaving] = useState(false);

  // Step Editor Modal state
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [draftStep, setDraftStep] = useState<WorkflowStep | null>(null);
  const [addStepModal, setAddStepModal] = useState(false);

  useEffect(() => {
    LeadAutomationService.fetchTemplates()
      .then(setTemplates)
      .catch(() => setTemplates([]));
  }, []);

  const addNewStep = (type: WorkflowStepType) => {
    const id = `step_${type}_${Date.now()}`;
    const defaultLabel = STEP_PALETTE.find(p => p.type === type)?.label || type;
    const step: WorkflowStep = {
      id,
      type,
      label: defaultLabel,
      config:
        type === 'delay'
          ? { delay: { unit: 'minutes', amount: 5 } }
          : type === 'send_whatsapp_message'
          ? { templateId: templates[0]?.id || '', messageCategory: 'UTILITY' }
          : type === 'condition'
          ? { condition: { field: 'has_replied', operator: 'equals', value: true, onTrueAction: 'stop', onFalseAction: 'continue' } }
          : type === 'update_lead_status'
          ? { targetStatus: 'follow_up_required' }
          : type === 'create_followup_reminder'
          ? { notificationTitle: 'Follow-up required', notificationBody: 'Check in with customer.', reminderOffsetHours: 24 }
          : {},
    };
    const nextSteps = [...steps, step];
    setSteps(nextSteps);
    setAddStepModal(false);
    setEditingIndex(nextSteps.length - 1);
    setDraftStep(step);
  };

  const moveStep = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 1 || target >= steps.length) return;
    const next = [...steps];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setSteps(next);
  };

  const deleteStep = (index: number) => {
    if (index === 0) return;
    setSteps(prev => prev.filter((_, i) => i !== index));
  };

  const saveStepEdit = () => {
    if (editingIndex === null || !draftStep) return;
    setSteps(prev => prev.map((s, i) => (i === editingIndex ? draftStep : s)));
    setEditingIndex(null);
    setDraftStep(null);
  };

  const handleSaveWorkflow = async () => {
    if (!name.trim()) {
      showError('Validation Error', 'Please enter a workflow name.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        description: description.trim(),
        trigger: { type: triggerType, requireOptIn },
        steps,
      };
      if (existing?.id) {
        await LeadAutomationService.updateWorkflow(existing.id, payload);
        showSuccess('Workflow Updated', `"${name.trim()}" saved (new version created).`);
      } else {
        await LeadAutomationService.createWorkflow(payload);
        showSuccess('Workflow Created', `"${name.trim()}" saved as paused. Activate it from the Workflows list.`);
      }
      navigation.goBack();
    } catch (err: any) {
      showError('Save Failed', err?.message || 'Admin/Owner role required to modify workflows.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScreenContainer>
      <AppHeader
        title={existing ? 'Edit Workflow' : 'Workflow Builder'}
        subtitle="Configure triggers, delays & follow-up steps"
        showBack
        onBack={() => navigation.goBack()}
      />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <AppCard>
          <SectionHeader title="Workflow Details" />
          <Input label="Workflow Name *" value={name} onChangeText={setName} placeholder="e.g. Mobile Purchase Follow-up" />
          <Input label="Description" value={description} onChangeText={setDescription} multiline placeholder="Explain what this sequence does..." />

          <Text style={[styles.label, { color: colors.textSecondary }]}>Trigger Event</Text>
          <View style={styles.wrapRow}>
            {WORKFLOW_TRIGGERS.map(t => {
              const active = triggerType === t.value;
              return (
                <TouchableOpacity
                  key={t.value}
                  onPress={() => {
                    setTriggerType(t.value);
                    setSteps(prev => prev.map((s, i) => (i === 0 ? { ...s, label: t.label } : s)));
                  }}
                  style={[styles.chip, { borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.primary : colors.card }]}
                >
                  <Text style={{ fontSize: 11.5, fontWeight: '600', color: active ? '#FFFFFF' : colors.text }}>{t.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.switchRow}>
            <Text style={{ flex: 1, fontSize: 13, fontWeight: '600', color: colors.text }}>
              Require WhatsApp Opt-in Consent
            </Text>
            <Switch value={requireOptIn} onValueChange={setRequireOptIn} />
          </View>
        </AppCard>

        <View style={{ marginTop: SPACING.md }}>
          <SectionHeader title={`Sequence Steps (${steps.length})`} />
          {steps.map((step, idx) => (
            <WorkflowStepCard
              key={step.id}
              step={step}
              index={idx}
              total={steps.length}
              onMoveUp={() => moveStep(idx, -1)}
              onMoveDown={() => moveStep(idx, 1)}
              onEdit={() => {
                setEditingIndex(idx);
                setDraftStep(JSON.parse(JSON.stringify(step)));
              }}
              onDelete={() => deleteStep(idx)}
            />
          ))}

          <TouchableOpacity
            style={[styles.addStepBtn, { borderColor: colors.primary, backgroundColor: colors.primaryLight }]}
            onPress={() => setAddStepModal(true)}
          >
            <Plus size={18} color={colors.primary} />
            <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>Add Workflow Step</Text>
          </TouchableOpacity>
        </View>

        <View style={{ marginTop: SPACING.lg }}>
          <PrimaryButton
            title={saving ? 'Saving...' : 'Save Workflow'}
            onPress={handleSaveWorkflow}
            loading={saving}
          />
        </View>
      </ScrollView>

      {/* Add Step Type Picker */}
      <ModalCard visible={addStepModal} title="Add Workflow Step" onClose={() => setAddStepModal(false)}>
        <View style={{ gap: 8 }}>
          {STEP_PALETTE.map(item => (
            <TouchableOpacity
              key={item.type}
              style={[styles.modalItem, { borderColor: colors.border }]}
              onPress={() => addNewStep(item.type)}
            >
              <Text style={{ fontWeight: '700', color: colors.text }}>{item.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </ModalCard>

      {/* Edit Step Modal */}
      <ModalCard visible={Boolean(draftStep)} title="Configure Step" onClose={() => { setEditingIndex(null); setDraftStep(null); }}>
        {draftStep ? (
          <View style={{ gap: 10 }}>
            <Input
              label="Step Label"
              value={draftStep.label}
              onChangeText={label => setDraftStep({ ...draftStep, label })}
            />

            {draftStep.type === 'delay' ? (
              <DelaySelector
                value={draftStep.config.delay || { unit: 'minutes', amount: 5 }}
                onChange={(delay: DelayConfig) => setDraftStep({ ...draftStep, config: { ...draftStep.config, delay } })}
              />
            ) : null}

            {draftStep.type === 'send_whatsapp_message' ? (
              <View style={{ gap: 8 }}>
                <Text style={[styles.label, { color: colors.textSecondary }]}>Select Template</Text>
                {templates.map(t => {
                  const active = draftStep.config.templateId === t.id;
                  return (
                    <TouchableOpacity
                      key={t.id}
                      onPress={() =>
                        setDraftStep({
                          ...draftStep,
                          config: { ...draftStep.config, templateId: t.id, messageCategory: t.category as TemplateCategory },
                        })
                      }
                      style={[styles.modalItem, { borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.primaryLight : colors.card }]}
                    >
                      <Text style={{ fontWeight: '700', color: colors.text }}>{t.name}</Text>
                      <Text style={{ fontSize: 11.5, color: colors.textSecondary }}>{t.category} · {t.approvalStatus}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}

            {draftStep.type === 'condition' ? (
              <View style={{ gap: 8 }}>
                <Text style={[styles.label, { color: colors.textSecondary }]}>Condition Field</Text>
                <View style={styles.wrapRow}>
                  {(['has_replied', 'whatsapp_opt_in', 'lead_status', 'has_tag'] as ConditionField[]).map(f => {
                    const active = draftStep.config.condition?.field === f;
                    return (
                      <TouchableOpacity
                        key={f}
                        onPress={() =>
                          setDraftStep({
                            ...draftStep,
                            config: {
                              ...draftStep.config,
                              condition: {
                                ...(draftStep.config.condition || { operator: 'equals', value: true }),
                                field: f,
                              },
                            },
                          })
                        }
                        style={[styles.chip, { borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.primary : colors.card }]}
                      >
                        <Text style={{ fontSize: 11.5, color: active ? '#FFFFFF' : colors.text }}>{f}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <Input
                  label="Expected Value (true / false / status / tag)"
                  value={String(draftStep.config.condition?.value ?? 'true')}
                  onChangeText={val => {
                    const parsedVal = val === 'true' ? true : val === 'false' ? false : val;
                    setDraftStep({
                      ...draftStep,
                      config: {
                        ...draftStep.config,
                        condition: {
                          ...(draftStep.config.condition || { field: 'has_replied', operator: 'equals' }),
                          value: parsedVal,
                        },
                      },
                    });
                  }}
                />
              </View>
            ) : null}

            {draftStep.type === 'update_lead_status' ? (
              <View style={styles.wrapRow}>
                {CRM_LEAD_STATUSES.map(s => {
                  const active = draftStep.config.targetStatus === s.value;
                  return (
                    <TouchableOpacity
                      key={s.value}
                      onPress={() => setDraftStep({ ...draftStep, config: { ...draftStep.config, targetStatus: s.value as CrmLeadStatus } })}
                      style={[styles.chip, { borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.primary : colors.card }]}
                    >
                      <Text style={{ fontSize: 11.5, color: active ? '#FFFFFF' : colors.text }}>{s.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}

            {draftStep.type === 'add_tag' || draftStep.type === 'remove_tag' ? (
              <Input
                label="Tag Name"
                value={draftStep.config.tag || ''}
                onChangeText={tag => setDraftStep({ ...draftStep, config: { ...draftStep.config, tag } })}
              />
            ) : null}

            {draftStep.type === 'send_internal_notification' || draftStep.type === 'create_followup_reminder' ? (
              <>
                <Input
                  label="Notification Title"
                  value={draftStep.config.notificationTitle || ''}
                  onChangeText={notificationTitle => setDraftStep({ ...draftStep, config: { ...draftStep.config, notificationTitle } })}
                />
                <Input
                  label="Notification Body"
                  value={draftStep.config.notificationBody || ''}
                  onChangeText={notificationBody => setDraftStep({ ...draftStep, config: { ...draftStep.config, notificationBody } })}
                  multiline
                />
              </>
            ) : null}

            {draftStep.type === 'stop_automation' ? (
              <Input
                label="Stop Reason"
                value={draftStep.config.stopReason || ''}
                onChangeText={stopReason => setDraftStep({ ...draftStep, config: { ...draftStep.config, stopReason } })}
              />
            ) : null}

            <PrimaryButton title="Apply Step Changes" onPress={saveStepEdit} />
          </View>
        ) : null}
      </ModalCard>
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  content: { padding: SPACING.md, paddingBottom: 40 },
  label: { fontSize: 12, fontWeight: '700', marginBottom: 6, marginTop: 6 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', marginTop: 8 },
  addStepBtn: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderRadius: RADIUS.lg,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  modalItem: { borderWidth: 1, borderRadius: RADIUS.md, padding: 12 },
});
