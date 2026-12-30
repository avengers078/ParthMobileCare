import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ScrollView,
  Share,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { CheckSquare, Download, Megaphone, Plus, Square, Upload } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { useAlert } from '../../context/AlertContext';
import {
  AppHeader,
  EmptyState,
  FilterChip,
  Input,
  LoadingState,
  ModalCard,
  PrimaryButton,
  ScreenContainer,
  SearchInput,
} from '../../components';
import { CrmStatusBadge, PillBadge, PriorityBadge } from '../../components/leadAutomation';
import { LeadAutomationService } from '../../services/leadAutomationService';
import {
  CRM_LEAD_STATUSES,
  CrmLead,
  CrmLeadStatus,
  LEAD_PRIORITIES,
  getEffectiveCrmStatus,
} from '../../types/leadAutomation';
import { formatCurrency } from '../../utils/format';
import { RADIUS, SPACING } from '../../theme';

export const AllLeadsScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { colors } = useTheme();
  const { showError, showSuccess } = useAlert();

  const [leads, setLeads] = useState<CrmLead[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkModalVisible, setBulkModalVisible] = useState(false);
  const [importModalVisible, setImportModalVisible] = useState(false);
  const [csvInput, setCsvInput] = useState('');
  const [importing, setImporting] = useState(false);

  const loadLeads = useCallback(async () => {
    try {
      const data = await LeadAutomationService.fetchLeads(300);
      setLeads(data);
    } catch (err: any) {
      showError('Error', err?.message || 'Failed to fetch leads.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [showError]);

  useEffect(() => {
    loadLeads();
  }, [loadLeads]);

  const filteredLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = leads.filter(l => {
      const st = getEffectiveCrmStatus(l);
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      if (priorityFilter !== 'all' && (l.priority || 'medium') !== priorityFilter) return false;
      if (!q) return true;
      return (
        l.name.toLowerCase().includes(q) ||
        l.phone.includes(q) ||
        (l.normalizedPhone || '').includes(q) ||
        (l.interestedModel || '').toLowerCase().includes(q) ||
        (l.interestedBrand || '').toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      const diff = (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
      return sortOrder === 'newest' ? diff : -diff;
    });
  }, [leads, searchQuery, statusFilter, priorityFilter, sortOrder]);

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const handleBulkStatus = async (status: CrmLeadStatus) => {
    setBulkModalVisible(false);
    const res = await LeadAutomationService.bulkUpdateStatus(selectedIds, status);
    showSuccess('Bulk Update Complete', `Updated ${res.updated} lead(s)${res.failed ? `, ${res.failed} failed` : ''}.`);
    setSelectedIds([]);
    loadLeads();
  };

  const handleExportCsv = async () => {
    const csv = LeadAutomationService.exportLeadsToCsv(filteredLeads);
    await Share.share({ title: 'Parth Mobile Care Leads CSV', message: csv });
  };

  const handleImportCsv = async () => {
    if (!csvInput.trim()) {
      showError('CSV Empty', 'Paste CSV rows with header columns (name, phone, interestedBrand, interestedModel, budget, whatsappOptIn).');
      return;
    }
    setImporting(true);
    try {
      const res = await LeadAutomationService.importLeadsFromCsv(csvInput);
      showSuccess(
        'Import Complete',
        `Imported: ${res.imported}, Duplicates skipped: ${res.duplicates}, Errors: ${res.errors.length}.`
      );
      setImportModalVisible(false);
      setCsvInput('');
      loadLeads();
    } catch (err: any) {
      showError('Import Failed', err?.message || 'Could not import CSV rows.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <ScreenContainer>
      <AppHeader title="All Leads" subtitle={`${filteredLeads.length} lead(s)`} showBack onBack={() => navigation.goBack()} />

      <View style={styles.toolbar}>
        <SearchInput placeholder="Search name, phone or model..." value={searchQuery} onChangeText={setSearchQuery} />

        <View style={styles.actionBar}>
          <TouchableOpacity style={[styles.smallBtn, { borderColor: colors.border, backgroundColor: colors.card }]} onPress={() => setSortOrder(o => (o === 'newest' ? 'oldest' : 'newest'))}>
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>
              Sort: {sortOrder === 'newest' ? 'Newest' : 'Oldest'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.smallBtn, { borderColor: colors.border, backgroundColor: colors.card }]} onPress={() => setImportModalVisible(true)}>
            <Upload size={14} color={colors.primary} />
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>Import</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.smallBtn, { borderColor: colors.border, backgroundColor: colors.card }]} onPress={handleExportCsv}>
            <Download size={14} color={colors.primary} />
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>Export</Text>
          </TouchableOpacity>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
          <FilterChip label="All" active={statusFilter === 'all'} onPress={() => setStatusFilter('all')} />
          {CRM_LEAD_STATUSES.map(s => (
            <FilterChip key={s.value} label={s.label} active={statusFilter === s.value} onPress={() => setStatusFilter(s.value)} />
          ))}
        </ScrollView>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
          <FilterChip label="Any Priority" active={priorityFilter === 'all'} onPress={() => setPriorityFilter('all')} />
          {LEAD_PRIORITIES.map(p => (
            <FilterChip key={p.value} label={p.label} active={priorityFilter === p.value} onPress={() => setPriorityFilter(p.value)} />
          ))}
        </ScrollView>

        {selectedIds.length > 0 ? (
          <View style={[styles.bulkBar, { backgroundColor: colors.primaryLight, borderColor: colors.primary }]}>
            <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 12.5 }}>
              {selectedIds.length} selected
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity onPress={() => setBulkModalVisible(true)} style={[styles.bulkActionBtn, { backgroundColor: colors.primary }]}>
                <Text style={styles.bulkActionText}>Update Status</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  navigation.navigate('Campaigns', { preselectedLeadIds: selectedIds });
                  setSelectedIds([]);
                }}
                style={[styles.bulkActionBtn, { backgroundColor: '#EA580C' }]}
              >
                <Megaphone size={13} color="#FFFFFF" />
                <Text style={styles.bulkActionText}>Campaign</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}
      </View>

      {loading ? (
        <LoadingState message="Loading leads..." />
      ) : (
        <FlatList
          data={filteredLeads}
          keyExtractor={item => item.id}
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            loadLeads();
          }}
          contentContainerStyle={{ padding: SPACING.md, paddingBottom: 90 }}
          ListEmptyComponent={
            <EmptyState
              title="No matching leads"
              description="Try changing your search/filters or add a new lead."
            />
          }
          renderItem={({ item }) => {
            const isSelected = selectedIds.includes(item.id);
            return (
              <TouchableOpacity
                style={[styles.leadCard, { backgroundColor: colors.card, borderColor: isSelected ? colors.primary : colors.border }]}
                onPress={() => navigation.navigate('LeadDetails', { leadId: item.id })}
                activeOpacity={0.8}
              >
                <TouchableOpacity onPress={() => toggleSelect(item.id)} style={{ paddingRight: 10, paddingTop: 2 }}>
                  {isSelected ? <CheckSquare size={20} color={colors.primary} /> : <Square size={20} color={colors.textMuted} />}
                </TouchableOpacity>
                <View style={{ flex: 1 }}>
                  <View style={styles.cardHeader}>
                    <Text style={[styles.leadName, { color: colors.text }]} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <CrmStatusBadge status={getEffectiveCrmStatus(item)} />
                  </View>
                  <Text style={[styles.leadSub, { color: colors.textSecondary }]}>
                    {item.normalizedPhone || item.phone} · {item.interestedBrand} {item.interestedModel}
                  </Text>
                  <View style={styles.badgeRow}>
                    <Text style={[styles.budget, { color: colors.primary }]}>
                      {formatCurrency(item.budget || 0)}
                    </Text>
                    <PriorityBadge priority={item.priority || 'medium'} />
                    <PillBadge
                      value={item.whatsappOptIn ? 'connected' : 'not_configured'}
                      label={item.whatsappOptIn ? 'WA Opt-in' : 'No Consent'}
                    />
                    {item.hasUnreadReply ? <PillBadge value="replied" label="Unread Reply" /> : null}
                  </View>
                </View>
              </TouchableOpacity>
            );
          }}
        />
      )}

      <TouchableOpacity
        style={[styles.fab, { backgroundColor: colors.primary }]}
        onPress={() => navigation.navigate('AddLead')}
        accessibilityLabel="Add new lead"
      >
        <Plus size={24} color="#FFFFFF" />
      </TouchableOpacity>

      <ModalCard visible={bulkModalVisible} title="Bulk Update Status" onClose={() => setBulkModalVisible(false)}>
        <View style={{ gap: 8 }}>
          {CRM_LEAD_STATUSES.map(s => (
            <TouchableOpacity
              key={s.value}
              style={[styles.modalOption, { borderColor: colors.border }]}
              onPress={() => handleBulkStatus(s.value)}
            >
              <Text style={{ color: colors.text, fontWeight: '600' }}>{s.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </ModalCard>

      <ModalCard visible={importModalVisible} title="Import Leads (CSV)" onClose={() => setImportModalVisible(false)}>
        <Text style={{ fontSize: 12, color: colors.textSecondary, marginBottom: 8 }}>
          Header example: name,phone,interestedBrand,interestedModel,budget,source,whatsappOptIn
        </Text>
        <Input
          label="CSV Content"
          value={csvInput}
          onChangeText={setCsvInput}
          multiline
          numberOfLines={6}
          placeholder="Ramesh Patel,9876543210,Samsung,S24,55000,walk_in,yes"
        />
        <PrimaryButton title={importing ? 'Importing...' : 'Import Leads'} onPress={handleImportCsv} loading={importing} />
      </ModalCard>
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  toolbar: { paddingHorizontal: SPACING.md, paddingTop: SPACING.sm, gap: 8 },
  actionBar: { flexDirection: 'row', gap: 8 },
  smallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  chipsRow: { gap: 6, paddingVertical: 2 },
  bulkBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  bulkActionBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: RADIUS.sm },
  bulkActionText: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '700' },
  leadCard: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: RADIUS.lg,
    padding: SPACING.md,
    marginBottom: 10,
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  leadName: { fontSize: 15, fontWeight: '700', flex: 1 },
  leadSub: { fontSize: 12.5, marginTop: 3 },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 8 },
  budget: { fontSize: 12.5, fontWeight: '800', marginRight: 2 },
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
  modalOption: { borderWidth: 1, borderRadius: RADIUS.md, padding: 12 },
});
