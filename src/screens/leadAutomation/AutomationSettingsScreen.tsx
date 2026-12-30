import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Switch, TouchableOpacity } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useTheme } from '../../context/ThemeContext';
import { useAlert } from '../../context/AlertContext';
import {
  AppCard,
  AppHeader,
  Input,
  LoadingState,
  PrimaryButton,
  ScreenContainer,
  SectionHeader,
} from '../../components';
import { IntegrationStatusBadge } from '../../components/leadAutomation';
import { LeadAutomationService } from '../../services/leadAutomationService';
import { AutomationSettings, WhatsAppProviderType } from '../../types/leadAutomation';
import { RADIUS, SPACING } from '../../theme';

export const AutomationSettingsScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { colors } = useTheme();
  const { showError, showSuccess } = useAlert();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [settings, setSettings] = useState<AutomationSettings | null>(null);

  const [automationEnabled, setAutomationEnabled] = useState(true);
  const [provider, setProvider] = useState<WhatsAppProviderType>('mock');
  const [businessDisplayName, setBusinessDisplayName] = useState('Parth Mobile Care');
  const [defaultCountryCode, setDefaultCountryCode] = useState('+91');
  const [timeZone, setTimeZone] = useState('Asia/Kolkata');
  const [businessHoursStart, setBusinessHoursStart] = useState('10:00');
  const [businessHoursEnd, setBusinessHoursEnd] = useState('21:00');
  const [quietHoursEnabled, setQuietHoursEnabled] = useState(true);
  const [quietHoursStart, setQuietHoursStart] = useState('21:00');
  const [quietHoursEnd, setQuietHoursEnd] = useState('09:00');
  const [defaultFollowUpDelayMinutes, setDefaultFollowUpDelayMinutes] = useState('5');
  const [stopOnReply, setStopOnReply] = useState(true);
  const [stopOnConversion, setStopOnConversion] = useState(true);
  const [maxPerDay, setMaxPerDay] = useState('2');
  const [maxPerWeek, setMaxPerWeek] = useState('5');
  const [notifyOnReply, setNotifyOnReply] = useState(true);
  const [notifyOnFailure, setNotifyOnFailure] = useState(true);
  const [optOutKeywordsText, setOptOutKeywordsText] = useState('stop, unsubscribe, not interested, cancel, બંધ કરો, મેસેજ ન કરો');

  const hydrate = (s: AutomationSettings) => {
    setSettings(s);
    setAutomationEnabled(s.automationEnabled);
    setProvider(s.provider);
    setBusinessDisplayName(s.businessDisplayName);
    setDefaultCountryCode(s.defaultCountryCode);
    setTimeZone(s.timeZone || 'Asia/Kolkata');
    setBusinessHoursStart(s.businessHoursStart || '10:00');
    setBusinessHoursEnd(s.businessHoursEnd || '21:00');
    setQuietHoursEnabled(Boolean(s.quietHoursEnabled));
    setQuietHoursStart(s.quietHoursStart || '21:00');
    setQuietHoursEnd(s.quietHoursEnd || '09:00');
    setDefaultFollowUpDelayMinutes(String(s.defaultFollowUpDelayMinutes ?? 5));
    setStopOnReply(Boolean(s.stopOnReply));
    setStopOnConversion(Boolean(s.stopOnConversion));
    setMaxPerDay(String(s.maxPromotionalPerLeadPerDay ?? 2));
    setMaxPerWeek(String(s.maxPromotionalPerLeadPerWeek ?? 5));
    setNotifyOnReply(Boolean(s.notifyAssignedEmployeeOnReply));
    setNotifyOnFailure(Boolean(s.notifyOnMessageFailure));
    setOptOutKeywordsText((s.optOutKeywords || []).join(', '));
  };

  const loadSettings = useCallback(async () => {
    try {
      const s = await LeadAutomationService.fetchSettings();
      if (s) hydrate(s);
    } catch (err: any) {
      showError('Error', err?.message || 'Unable to load settings.');
    } finally {
      setLoading(false);
    }
  }, [showError]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const keywords = optOutKeywordsText
        .split(',')
        .map(k => k.trim())
        .filter(Boolean);

      const res = await LeadAutomationService.updateSettings({
        automationEnabled,
        provider,
        businessDisplayName: businessDisplayName.trim() || 'Parth Mobile Care',
        defaultCountryCode: defaultCountryCode.trim() || '+91',
        timeZone: timeZone.trim() || 'Asia/Kolkata',
        businessHoursStart: businessHoursStart.trim(),
        businessHoursEnd: businessHoursEnd.trim(),
        quietHoursEnabled,
        quietHoursStart: quietHoursStart.trim(),
        quietHoursEnd: quietHoursEnd.trim(),
        defaultFollowUpDelayMinutes: Number(defaultFollowUpDelayMinutes) || 5,
        stopOnReply,
        stopOnConversion,
        maxPromotionalPerLeadPerDay: Number(maxPerDay) || 2,
        maxPromotionalPerLeadPerWeek: Number(maxPerWeek) || 5,
        notifyAssignedEmployeeOnReply: notifyOnReply,
        notifyOnMessageFailure: notifyOnFailure,
        optOutKeywords: keywords,
      });
      hydrate(res.settings);
      showSuccess('Settings Saved', res.statusDetail || 'Automation settings updated.');
    } catch (err: any) {
      showError('Save Failed', err?.message || 'Admin/Owner role required to update settings.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <ScreenContainer>
        <AppHeader title="Automation Settings" showBack onBack={() => navigation.goBack()} />
        <LoadingState message="Loading settings..." />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer>
      <AppHeader
        title="Automation Settings"
        subtitle="Provider mode, quiet hours & consent rules"
        showBack
        onBack={() => navigation.goBack()}
      />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <AppCard>
          <SectionHeader title="Integration Status" />
          <View style={styles.statusRow}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>WhatsApp Provider</Text>
            <IntegrationStatusBadge status={settings?.integrationStatus || 'mock_mode'} />
          </View>
          <View style={styles.statusRow}>
            <Text style={{ color: colors.text, fontWeight: '600' }}>Webhook Status</Text>
            <IntegrationStatusBadge status={settings?.webhookStatus || 'mock_mode'} />
          </View>
          {settings?.lastIntegrationError ? (
            <Text style={{ color: '#DC2626', fontSize: 12, marginTop: 6 }}>{settings.lastIntegrationError}</Text>
          ) : null}
          <Text style={{ color: colors.textMuted, fontSize: 11.5, marginTop: 6 }}>
            API tokens & webhook secrets are stored strictly in Firebase Functions Secret Manager — never in Firestore or this app.
          </Text>
        </AppCard>

        <AppCard style={{ marginTop: SPACING.md }}>
          <SectionHeader title="Mode & Business Info" />
          <View style={styles.switchRow}>
            <Text style={{ flex: 1, fontWeight: '700', color: colors.text }}>Enable Automation Engine</Text>
            <Switch value={automationEnabled} onValueChange={setAutomationEnabled} />
          </View>

          <Text style={[styles.label, { color: colors.textSecondary, marginTop: 10 }]}>Active Provider</Text>
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
            {(['mock', 'meta'] as WhatsAppProviderType[]).map(p => {
              const active = provider === p;
              return (
                <TouchableOpacity
                  key={p}
                  onPress={() => setProvider(p)}
                  style={[styles.modeBtn, { borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.primary : colors.card }]}
                >
                  <Text style={{ fontWeight: '700', color: active ? '#FFFFFF' : colors.text }}>
                    {p === 'mock' ? 'Mock Mode (Safe)' : 'Official Meta API'}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Input label="Business Display Name" value={businessDisplayName} onChangeText={setBusinessDisplayName} />
          <Input label="Default Country Code" value={defaultCountryCode} onChangeText={setDefaultCountryCode} />
          <Input label="Time Zone" value={timeZone} onChangeText={setTimeZone} />
        </AppCard>

        <AppCard style={{ marginTop: SPACING.md }}>
          <SectionHeader title="Operating & Quiet Hours" />
          <Input label="Business Hours Start (HH:mm)" value={businessHoursStart} onChangeText={setBusinessHoursStart} />
          <Input label="Business Hours End (HH:mm)" value={businessHoursEnd} onChangeText={setBusinessHoursEnd} />
          <View style={styles.switchRow}>
            <Text style={{ flex: 1, fontWeight: '600', color: colors.text }}>Defer sends during Quiet Hours</Text>
            <Switch value={quietHoursEnabled} onValueChange={setQuietHoursEnabled} />
          </View>
          <Input label="Quiet Hours Start" value={quietHoursStart} onChangeText={setQuietHoursStart} />
          <Input label="Quiet Hours End" value={quietHoursEnd} onChangeText={setQuietHoursEnd} />
          <Input label="Default Follow-up Delay (minutes)" value={defaultFollowUpDelayMinutes} onChangeText={setDefaultFollowUpDelayMinutes} keyboardType="numeric" />
        </AppCard>

        <AppCard style={{ marginTop: SPACING.md }}>
          <SectionHeader title="Safety, Limits & Opt-Out Phrases" />
          <View style={styles.switchRow}>
            <Text style={{ flex: 1, fontWeight: '600', color: colors.text }}>Stop automation on customer reply</Text>
            <Switch value={stopOnReply} onValueChange={setStopOnReply} />
          </View>
          <View style={styles.switchRow}>
            <Text style={{ flex: 1, fontWeight: '600', color: colors.text }}>Stop automation on conversion</Text>
            <Switch value={stopOnConversion} onValueChange={setStopOnConversion} />
          </View>
          <View style={styles.switchRow}>
            <Text style={{ flex: 1, fontWeight: '600', color: colors.text }}>Notify employee on reply</Text>
            <Switch value={notifyOnReply} onValueChange={setNotifyOnReply} />
          </View>
          <View style={styles.switchRow}>
            <Text style={{ flex: 1, fontWeight: '600', color: colors.text }}>Alert on message failures</Text>
            <Switch value={notifyOnFailure} onValueChange={setNotifyOnFailure} />
          </View>
          <Input label="Max Promotional / Lead / Day" value={maxPerDay} onChangeText={setMaxPerDay} keyboardType="numeric" />
          <Input label="Max Promotional / Lead / Week" value={maxPerWeek} onChangeText={setMaxPerWeek} keyboardType="numeric" />
          <Input
            label="Opt-out Keywords (comma-separated)"
            value={optOutKeywordsText}
            onChangeText={setOptOutKeywordsText}
            multiline
          />
        </AppCard>

        <View style={{ marginTop: SPACING.lg }}>
          <PrimaryButton title={saving ? 'Saving...' : 'Save Settings'} onPress={handleSave} loading={saving} />
        </View>
      </ScrollView>
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  content: { padding: SPACING.md, paddingBottom: 40 },
  statusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginVertical: 4 },
  switchRow: { flexDirection: 'row', alignItems: 'center', marginVertical: 6 },
  label: { fontSize: 12, fontWeight: '700', marginBottom: 6 },
  modeBtn: { flex: 1, borderWidth: 1, borderRadius: RADIUS.md, paddingVertical: 10, alignItems: 'center' },
});
