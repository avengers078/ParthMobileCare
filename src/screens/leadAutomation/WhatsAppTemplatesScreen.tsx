import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Plus, RefreshCw, Trash2 } from 'lucide-react-native';
import { useAuth } from '../../context/AuthContext';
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
  TEMPLATE_VARIABLES,
  TemplateCategory,
  WhatsAppTemplate,
} from '../../types/leadAutomation';
import { RADIUS, SPACING } from '../../theme';

export const WhatsAppTemplatesScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { currentUser } = useAuth();
  const { colors } = useTheme();
  const { showConfirm, showError, showSuccess } = useAlert();

  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [editing, setEditing] = useState<WhatsAppTemplate | null>(null);

  const [name, setName] = useState('');
  const [category, setCategory] = useState<TemplateCategory>('UTILITY');
  const [language, setLanguage] = useState('en');
  const [header, setHeader] = useState('Parth Mobile Care');
  const [body, setBody] = useState('');
  const [footer, setFooter] = useState('Reply STOP to unsubscribe');

  const loadTemplates = useCallback(async () => {
    try {
      const data = await LeadAutomationService.fetchTemplates();
      setTemplates(data);
    } catch (err: any) {
      showError('Error', err?.message || 'Unable to load templates.');
    } finally {
      setLoading(false);
    }
  }, [showError]);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  const openEditor = (tpl?: WhatsAppTemplate) => {
    setEditing(tpl || null);
    setName(tpl?.name || '');
    setCategory(tpl?.category || 'UTILITY');
    setLanguage(tpl?.language || 'en');
    setHeader(tpl?.header || 'Parth Mobile Care');
    setBody(tpl?.body || 'Hello {{customerName}},\n\nThank you for your interest in {{mobileModel}} at Parth Mobile Care.');
    setFooter(tpl?.footer || 'Reply STOP to unsubscribe');
    setModalVisible(true);
  };

  const handleSave = async () => {
    if (!name.trim() || !body.trim()) {
      showError('Validation Error', 'Template name and body are required.');
      return;
    }
    try {
      await LeadAutomationService.saveDraftTemplate(
        {
          ...(editing || {}),
          name: name.trim(),
          category,
          language: language.trim() || 'en',
          header: header.trim(),
          body: body.trim(),
          footer: footer.trim(),
        },
        currentUser?.id || 'system'
      );
      setModalVisible(false);
      showSuccess('Draft Saved', 'Saved as mock draft (not Meta-approved until synced from Meta).');
      loadTemplates();
    } catch (err: any) {
      showError('Save Failed', err?.message || 'Admin/Owner role required to manage templates.');
    }
  };

  const handleSyncMeta = async () => {
    setSyncing(true);
    try {
      const res = await LeadAutomationService.syncMetaTemplates();
      showSuccess('Templates Synced', `Synchronized ${res.syncedCount} template(s) from Meta Cloud API.`);
      loadTemplates();
    } catch (err: any) {
      showError('Meta Sync Unavailable', err?.message || 'Configure Meta credentials in Firebase Functions secrets first.');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <ScreenContainer>
      <AppHeader
        title="WhatsApp Templates"
        subtitle="Drafts for Mock Mode & Meta-approved templates"
        showBack
        onBack={() => navigation.goBack()}
      />

      <View style={{ paddingHorizontal: SPACING.md, paddingTop: SPACING.sm }}>
        <TouchableOpacity
          style={[styles.syncBtn, { borderColor: colors.primary, backgroundColor: colors.primaryLight }]}
          onPress={handleSyncMeta}
          disabled={syncing}
        >
          <RefreshCw size={15} color={colors.primary} />
          <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 13 }}>
            {syncing ? 'Syncing from Meta...' : 'Sync Approved Templates from Meta'}
          </Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <LoadingState message="Loading templates..." />
      ) : (
        <FlatList
          data={templates}
          keyExtractor={item => item.id}
          contentContainerStyle={{ padding: SPACING.md, paddingBottom: 90 }}
          ListEmptyComponent={
            <EmptyState title="No templates" description="Create a mock draft or initialize defaults from the Dashboard." />
          }
          renderItem={({ item }) => (
            <AppCard style={{ marginBottom: 12 }}>
              <View style={styles.rowBetween}>
                <Text style={[styles.name, { color: colors.text }]}>{item.name}</Text>
                <PillBadge
                  value={item.approvalStatus}
                  label={item.isMockDraft ? 'Mock Draft' : item.approvalStatus.toUpperCase()}
                />
              </View>
              <Text style={{ fontSize: 11.5, color: colors.textSecondary, marginBottom: 8 }}>
                {item.category} · {item.language} {item.metaTemplateId ? `· ID: ${item.metaTemplateId}` : ''}
              </Text>
              <TemplatePreview header={item.header} body={item.body} footer={item.footer} />

              <View style={styles.cardActions}>
                {item.isMockDraft ? (
                  <>
                    <TouchableOpacity onPress={() => openEditor(item)} style={[styles.smallBtn, { borderColor: colors.border }]}>
                      <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 12 }}>Edit Draft</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() =>
                        showConfirm({
                          title: 'Delete Draft',
                          message: `Delete "${item.name}"?`,
                          confirmText: 'Delete',
                          cancelText: 'Cancel',
                          destructive: true,
                          onConfirm: async () => {
                            try {
                              await LeadAutomationService.deleteDraftTemplate(item.id);
                              loadTemplates();
                            } catch (err: any) {
                              showError('Delete Failed', err?.message || 'Permission denied.');
                            }
                          },
                        })
                      }
                      style={[styles.smallBtn, { borderColor: '#FCA5A5' }]}
                    >
                      <Trash2 size={13} color="#DC2626" />
                      <Text style={{ color: '#DC2626', fontWeight: '700', fontSize: 12 }}>Delete</Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <Text style={{ fontSize: 11.5, color: colors.textMuted }}>Synced from Meta Business Manager</Text>
                )}
              </View>
            </AppCard>
          )}
        />
      )}

      <TouchableOpacity
        style={[styles.fab, { backgroundColor: colors.primary }]}
        onPress={() => openEditor()}
        accessibilityLabel="Create template draft"
      >
        <Plus size={24} color="#FFFFFF" />
      </TouchableOpacity>

      <ModalCard visible={modalVisible} title={editing ? 'Edit Template Draft' : 'New Template Draft'} onClose={() => setModalVisible(false)}>
        <Input label="Template Name *" value={name} onChangeText={setName} placeholder="e.g. Festival Offer" />
        <Text style={[styles.label, { color: colors.textSecondary }]}>Category</Text>
        <View style={styles.wrapRow}>
          {(['UTILITY', 'MARKETING', 'AUTHENTICATION'] as TemplateCategory[]).map(c => {
            const active = category === c;
            return (
              <TouchableOpacity
                key={c}
                onPress={() => setCategory(c)}
                style={[styles.chip, { borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.primary : colors.card }]}
              >
                <Text style={{ fontSize: 11.5, fontWeight: '600', color: active ? '#FFFFFF' : colors.text }}>{c}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <Input label="Language Code" value={language} onChangeText={setLanguage} placeholder="en, gu, hi" />
        <Input label="Header" value={header} onChangeText={setHeader} />
        <Input label="Body *" value={body} onChangeText={setBody} multiline numberOfLines={5} />

        <Text style={[styles.label, { color: colors.textSecondary }]}>Insert Dynamic Variable</Text>
        <View style={styles.wrapRow}>
          {TEMPLATE_VARIABLES.map(v => (
            <TouchableOpacity
              key={v.key}
              onPress={() => setBody(prev => `${prev} {{${v.key}}}`)}
              style={[styles.chip, { borderColor: colors.border, backgroundColor: colors.card }]}
            >
              <Text style={{ fontSize: 11, color: colors.primary }}>{`{{${v.key}}}`}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Input label="Footer" value={footer} onChangeText={setFooter} />
        <View style={{ marginVertical: 8 }}>
          <TemplatePreview header={header} body={body} footer={footer} />
        </View>
        <PrimaryButton title="Save Draft Template" onPress={handleSave} />
      </ModalCard>
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  syncBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  name: { fontSize: 15, fontWeight: '700', flex: 1 },
  cardActions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  smallBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: RADIUS.sm, paddingHorizontal: 10, paddingVertical: 6 },
  label: { fontSize: 12, fontWeight: '700', marginBottom: 5, marginTop: 6 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 6 },
  chip: { paddingHorizontal: 9, paddingVertical: 5, borderRadius: 999, borderWidth: 1 },
  fab: { position: 'absolute', right: 20, bottom: 24, width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', elevation: 6 },
});
