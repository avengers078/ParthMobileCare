import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Switch, TouchableOpacity } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useTheme } from '../../context/ThemeContext';
import { useAlert } from '../../context/AlertContext';
import {
  AppCard,
  AppHeader,
  Input,
  PrimaryButton,
  ScreenContainer,
  SectionHeader,
} from '../../components';
import { LeadAutomationService } from '../../services/leadAutomationService';
import {
  CONSENT_SOURCES,
  CRM_LEAD_STATUSES,
  ConsentSource,
  CrmLead,
  CrmLeadStatus,
  LEAD_PRIORITIES,
  LEAD_SOURCES,
  LeadPriority,
  LeadSource,
  getEffectiveCrmStatus,
  normalizeIndianPhoneClient,
} from '../../types/leadAutomation';
import { BRANDS } from '../../constants';
import { RADIUS, SPACING } from '../../theme';

export const AddLeadScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const editLead: CrmLead | undefined = route.params?.lead;
  const { colors } = useTheme();
  const { showError, showSuccess } = useAlert();

  const [name, setName] = useState(editLead?.name || '');
  const [phone, setPhone] = useState(editLead?.normalizedPhone || editLead?.phone || '');
  const [whatsappNumber, setWhatsappNumber] = useState(editLead?.whatsappNumber || '');
  const [brand, setBrand] = useState(editLead?.interestedBrand || 'Samsung');
  const [model, setModel] = useState(editLead?.interestedModel || '');
  const [budget, setBudget] = useState(editLead?.budget ? String(editLead.budget) : '');
  const [requirements, setRequirements] = useState(editLead?.requirements || '');
  const [source, setSource] = useState<LeadSource>(editLead?.source || 'walk_in');
  const [status, setStatus] = useState<CrmLeadStatus>(editLead ? getEffectiveCrmStatus(editLead) : 'new');
  const [priority, setPriority] = useState<LeadPriority>(editLead?.priority || 'medium');
  const [notes, setNotes] = useState(editLead?.notes || editLead?.remarks || '');
  const [tagsText, setTagsText] = useState((editLead?.tags || []).join(', '));
  const [followUpDate, setFollowUpDate] = useState(editLead?.followUpDate || '');
  const [whatsappOptIn, setWhatsappOptIn] = useState(Boolean(editLead?.whatsappOptIn));
  const [consentSource, setConsentSource] = useState<ConsentSource>(editLead?.consentSource || 'in_store_verbal');
  const [saving, setSaving] = useState(false);

  const normalizedPreview = normalizeIndianPhoneClient(phone);

  const handleSave = async () => {
    if (!name.trim() || name.trim().length < 2) {
      showError('Validation Error', 'Please enter customer name (min 2 characters).');
      return;
    }
    if (!normalizedPreview) {
      showError('Invalid Mobile Number', 'Enter a valid 10-digit Indian mobile number or international E.164 number.');
      return;
    }
    if (!model.trim()) {
      showError('Validation Error', 'Please enter interested mobile model.');
      return;
    }

    const tags = tagsText
      .split(',')
      .map(t => t.trim())
      .filter(Boolean);

    setSaving(true);
    try {
      const payload: Partial<CrmLead> = {
        name: name.trim(),
        phone: normalizedPreview,
        whatsappNumber: whatsappNumber.trim() ? normalizeIndianPhoneClient(whatsappNumber) || normalizedPreview : normalizedPreview,
        interestedBrand: brand,
        interestedModel: model.trim(),
        budget: Number(budget.replace(/[^0-9.]/g, '')) || 0,
        requirements: requirements.trim(),
        source,
        crmStatus: status,
        priority,
        notes: notes.trim(),
        remarks: notes.trim(),
        tags,
        followUpDate: followUpDate.trim() || undefined,
        whatsappOptIn,
        consentSource: whatsappOptIn ? consentSource : undefined,
      };

      if (editLead?.id) {
        await LeadAutomationService.updateLead(editLead.id, payload);
        showSuccess('Lead Updated', `${name.trim()} updated successfully.`);
        navigation.goBack();
      } else {
        const res = await LeadAutomationService.createLead(payload);
        showSuccess('Lead Added', `${res.lead.name} saved (${res.lead.normalizedPhone || normalizedPreview}).`);
        navigation.replace('LeadDetails', { leadId: res.lead.id });
      }
    } catch (err: any) {
      showError('Save Failed', err?.message || 'Unable to save lead.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScreenContainer>
      <AppHeader
        title={editLead ? 'Edit Lead' : 'Add Lead'}
        subtitle={editLead ? editLead.name : 'Capture inquiry & WhatsApp consent'}
        showBack
        onBack={() => navigation.goBack()}
      />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <AppCard>
          <SectionHeader title="Customer Details" />
          <Input label="Customer Name *" value={name} onChangeText={setName} placeholder="e.g. Ramesh Patel" />
          <Input
            label="Mobile Number *"
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            placeholder="9876543210 or +919876543210"
          />
          {phone ? (
            <Text style={{ fontSize: 11.5, color: normalizedPreview ? colors.success : colors.danger, marginBottom: 8 }}>
              {normalizedPreview ? `Normalized WhatsApp ID: ${normalizedPreview}` : 'Enter a valid 10-digit Indian or E.164 number'}
            </Text>
          ) : null}
          <Input
            label="WhatsApp Number (if different)"
            value={whatsappNumber}
            onChangeText={setWhatsappNumber}
            keyboardType="phone-pad"
            placeholder="Leave blank to use mobile number"
          />
        </AppCard>

        <AppCard style={{ marginTop: SPACING.md }}>
          <SectionHeader title="Product Interest" />
          <Text style={[styles.label, { color: colors.textSecondary }]}>Brand</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            {BRANDS.filter(b => b !== 'All').map(b => {
              const active = brand === b;
              return (
                <TouchableOpacity
                  key={b}
                  onPress={() => setBrand(b)}
                  style={[styles.chip, { backgroundColor: active ? colors.primary : colors.card, borderColor: active ? colors.primary : colors.border }]}
                >
                  <Text style={{ fontSize: 12, fontWeight: '600', color: active ? '#FFFFFF' : colors.text }}>{b}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
          <Input label="Interested Model *" value={model} onChangeText={setModel} placeholder="e.g. Galaxy S24 Ultra" />
          <Input label="Budget (₹)" value={budget} onChangeText={setBudget} keyboardType="numeric" placeholder="e.g. 55000" />
          <Input label="Requirements" value={requirements} onChangeText={setRequirements} placeholder="Storage, color, exchange, EMI..." />
        </AppCard>

        <AppCard style={{ marginTop: SPACING.md }}>
          <SectionHeader title="CRM Classification" />
          <Text style={[styles.label, { color: colors.textSecondary }]}>Lead Source</Text>
          <View style={styles.wrapRow}>
            {LEAD_SOURCES.map(s => {
              const active = source === s.value;
              return (
                <TouchableOpacity
                  key={s.value}
                  onPress={() => setSource(s.value)}
                  style={[styles.chip, { backgroundColor: active ? colors.primary : colors.card, borderColor: active ? colors.primary : colors.border }]}
                >
                  <Text style={{ fontSize: 12, fontWeight: '600', color: active ? '#FFFFFF' : colors.text }}>{s.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={[styles.label, { color: colors.textSecondary, marginTop: 10 }]}>Status</Text>
          <View style={styles.wrapRow}>
            {CRM_LEAD_STATUSES.map(s => {
              const active = status === s.value;
              return (
                <TouchableOpacity
                  key={s.value}
                  onPress={() => setStatus(s.value)}
                  style={[styles.chip, { backgroundColor: active ? colors.primary : colors.card, borderColor: active ? colors.primary : colors.border }]}
                >
                  <Text style={{ fontSize: 12, fontWeight: '600', color: active ? '#FFFFFF' : colors.text }}>{s.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={[styles.label, { color: colors.textSecondary, marginTop: 10 }]}>Priority</Text>
          <View style={styles.wrapRow}>
            {LEAD_PRIORITIES.map(p => {
              const active = priority === p.value;
              return (
                <TouchableOpacity
                  key={p.value}
                  onPress={() => setPriority(p.value)}
                  style={[styles.chip, { backgroundColor: active ? colors.primary : colors.card, borderColor: active ? colors.primary : colors.border }]}
                >
                  <Text style={{ fontSize: 12, fontWeight: '600', color: active ? '#FFFFFF' : colors.text }}>{p.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Input label="Follow-up Date (YYYY-MM-DD)" value={followUpDate} onChangeText={setFollowUpDate} placeholder="e.g. 2026-12-30" />
          <Input label="Tags (comma-separated)" value={tagsText} onChangeText={setTagsText} placeholder="VIP, EMI, Exchange" />
          <Input label="Notes" value={notes} onChangeText={setNotes} multiline numberOfLines={3} placeholder="Inquiry details..." />
        </AppCard>

        <AppCard style={{ marginTop: SPACING.md }}>
          <SectionHeader title="WhatsApp Consent (Opt-in)" />
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.switchTitle, { color: colors.text }]}>Customer Opted In to WhatsApp</Text>
              <Text style={{ fontSize: 11.5, color: colors.textSecondary }}>
                Required before sending automated promotional messages.
              </Text>
            </View>
            <Switch value={whatsappOptIn} onValueChange={setWhatsappOptIn} />
          </View>

          {whatsappOptIn ? (
            <View style={{ marginTop: 10 }}>
              <Text style={[styles.label, { color: colors.textSecondary }]}>Consent Source</Text>
              <View style={styles.wrapRow}>
                {CONSENT_SOURCES.map(c => {
                  const active = consentSource === c.value;
                  return (
                    <TouchableOpacity
                      key={c.value}
                      onPress={() => setConsentSource(c.value)}
                      style={[styles.chip, { backgroundColor: active ? colors.success : colors.card, borderColor: active ? colors.success : colors.border }]}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: '600', color: active ? '#FFFFFF' : colors.text }}>{c.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          ) : null}
        </AppCard>

        <View style={{ marginTop: SPACING.lg }}>
          <PrimaryButton
            title={saving ? 'Saving...' : editLead ? 'Update Lead' : 'Save Lead'}
            onPress={handleSave}
            loading={saving}
          />
        </View>
      </ScrollView>
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  content: { padding: SPACING.md, paddingBottom: 40 },
  label: { fontSize: 12, fontWeight: '700', marginBottom: 6 },
  chipRow: { gap: 8, paddingBottom: 10 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 6 },
  chip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  switchTitle: { fontSize: 14, fontWeight: '700' },
});
