import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ScrollView,
  Platform,
} from 'react-native';
import { CheckCircle2 } from 'lucide-react-native';
import { useTheme } from '../context/ThemeContext';
import {
  ScreenContainer,
  AppHeader,
  AppCard,
  StatusBadge,
  SearchInput,
  FilterChip,
  ModalCard,
  EmptyState,
  AppIcon,
} from '../components';
import { MobilePriceItem } from '../types';
import { StorageService } from '../services/storageService';
import { FIRESTORE_COLLECTIONS, FirestoreSyncService } from '../services/firestoreSync';
import { formatCurrency, formatDate } from '../utils/format';
import { formatCatalogProduct } from '../utils/priceCatalogFormat';
import { BRANDS } from '../constants';
import { RADIUS, SPACING, TYPOGRAPHY } from '../theme';

export const PriceListScreen: React.FC<{ navigation?: any }> = ({ navigation }) => {
  const { colors, isDark } = useTheme();

  const [priceList, setPriceList] = useState<MobilePriceItem[]>([]);
  const [selectedBrand, setSelectedBrand] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [historyModalVisible, setHistoryModalVisible] = useState(false);
  const [selectedItem, setSelectedItem] = useState<MobilePriceItem | null>(null);

  const loadPriceList = useCallback(async () => {
    try {
      await FirestoreSyncService.pullCollectionAndMerge(FIRESTORE_COLLECTIONS.MOBILE_PRICES_PUBLIC, true);
    } catch {
      // Offline / cache fallback handled below
    }
    const list = await StorageService.getPriceList();
    setPriceList(list);
  }, []);

  useEffect(() => {
    loadPriceList();
    const unsub = navigation?.addListener?.('focus', () => {
      loadPriceList();
    });
    return unsub;
  }, [navigation, loadPriceList]);

  const filteredItems = useMemo(() => {
    const isAll = selectedBrand === 'All';
    const targetBrand = selectedBrand.toLowerCase();
    const query = searchQuery.toLowerCase().trim();

    return priceList.filter(item => {
      const formatted = formatCatalogProduct(item);
      const itemBrand = (formatted.brand || item.brand || '').toLowerCase();
      const matchesBrand = isAll || itemBrand === targetBrand;
      if (!matchesBrand) return false;
      if (!query) return true;
      return (
        formatted.productName.toLowerCase().includes(query) ||
        (formatted.variant && formatted.variant.toLowerCase().includes(query)) ||
        (formatted.category && formatted.category.toLowerCase().includes(query)) ||
        (formatted.brand && formatted.brand.toLowerCase().includes(query)) ||
        (item.itemModel && item.itemModel.toLowerCase().includes(query)) ||
        (item.brand && item.brand.toLowerCase().includes(query)) ||
        (item.model && item.model.toLowerCase().includes(query)) ||
        (item.ram && item.ram.toLowerCase().includes(query)) ||
        (item.storage && item.storage.toLowerCase().includes(query))
      );
    });
  }, [priceList, selectedBrand, searchQuery]);

  const brandCounts = useMemo(() => {
    const counts: Record<string, number> = { All: priceList.length };
    for (let i = 0; i < priceList.length; i++) {
      const formatted = formatCatalogProduct(priceList[i]);
      const b = formatted.brand || priceList[i].brand || 'Other';
      counts[b] = (counts[b] || 0) + 1;
    }
    return counts;
  }, [priceList]);

  const keyExtractor = useCallback((item: MobilePriceItem) => item.id, []);

  const renderPriceItem = useCallback(
    ({ item }: { item: MobilePriceItem }) => {
      const formatted = formatCatalogProduct(item);
      const mopValue =
        item.mopOldPrice !== undefined
          ? item.mopOldPrice
          : typeof item.sellingPrice === 'number'
          ? item.sellingPrice
          : null;
      const hasMop = typeof mopValue === 'number' && Number.isFinite(mopValue);

      return (
      <AppCard
        style={styles.priceCard}
        onPress={() => {
          if (item.priceHistory && item.priceHistory.length > 0) {
            setSelectedItem(item);
            setHistoryModalVisible(true);
          }
        }}
      >
        <View style={styles.cardHeader}>
          <View style={{ flex: 1, paddingRight: SPACING.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
              {formatted.brand ? (
                <StatusBadge label={formatted.brand} variant="primary" size="small" />
              ) : null}
              {formatted.category ? (
                <Text style={[styles.categoryText, { color: colors.textMuted }]}>
                  {formatted.category}
                </Text>
              ) : null}
            </View>
            <Text style={[styles.modelName, { color: colors.text }]} numberOfLines={2}>
              {formatted.productName}
            </Text>
            {formatted.variant ? (
              <Text style={[styles.variantText, { color: colors.textSecondary }]} numberOfLines={1}>
                {formatted.variant}
              </Text>
            ) : null}
          </View>

          {item.priceHistory && item.priceHistory.length > 0 && (
            <TouchableOpacity
              style={[styles.historyBtn, { borderColor: colors.border, backgroundColor: colors.borderLight }]}
              onPress={() => {
                setSelectedItem(item);
                setHistoryModalVisible(true);
              }}
              activeOpacity={0.7}
            >
              <Text style={[styles.historyBtnText, { color: colors.info }]}>
                History ({item.priceHistory.length})
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Price Details Box - Staff MOP Only (no NLC or purchase cost) */}
        <View
          style={[
            styles.priceBox,
            {
              backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : '#F8FAFC',
              borderColor: colors.border,
            },
          ]}
        >
          <View style={styles.priceCol}>
            <Text
              style={[styles.priceLabel, { color: colors.textSecondary }]}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              MOP (Old Price)
            </Text>
            <Text
              style={[styles.sellingValue, { color: hasMop ? colors.accent : colors.textMuted }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
            >
              {hasMop ? formatCurrency(mopValue) : 'Unavailable'}
            </Text>
          </View>

          <View style={[styles.divider, { backgroundColor: colors.border }]} />

          <View style={styles.priceCol}>
            <Text
              style={[styles.priceLabel, { color: colors.textSecondary }]}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              Availability
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <CheckCircle2 size={13} color={item.inStock !== false ? colors.accent : colors.textMuted} />
              <Text
                style={[styles.availabilityValue, { color: item.inStock !== false ? colors.accent : colors.textMuted }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
              >
                {item.inStock !== false ? 'In Stock' : 'Out of Stock'}
              </Text>
            </View>
          </View>
        </View>
      </AppCard>
      );
    },
    [colors, isDark]
  );

  return (
    <ScreenContainer edges={['top', 'left', 'right']}>
      <AppHeader
        title="Price List"
        subtitle="Official store phone rates"
      />

      <View style={styles.topFilterSection}>
        {/* Sticky Search Bar */}
        <SearchInput
          placeholder="Search phone model..."
          value={searchQuery}
          onChangeText={setSearchQuery}
          onClear={() => setSearchQuery('')}
        />

        {/* Brand Tabs */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.brandTabsScroll}
          contentContainerStyle={styles.brandTabsContainer}
        >
          {BRANDS.map(b => (
            <FilterChip
              key={b}
              label={b}
              active={selectedBrand === b}
              onPress={() => setSelectedBrand(b)}
              count={b === 'All' ? brandCounts.All : (brandCounts[b] || 0)}
            />
          ))}
        </ScrollView>
      </View>

      {/* Summary Row */}
      <View style={styles.countSummaryRow}>
        <Text style={[styles.countText, { color: colors.textSecondary }]}>
          Showing {filteredItems.length} models for {selectedBrand}
        </Text>
      </View>

      {/* Mobile Price List Cards */}
      <FlatList
        data={filteredItems}
        keyExtractor={keyExtractor}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        initialNumToRender={10}
        maxToRenderPerBatch={10}
        windowSize={5}
        removeClippedSubviews={Platform.OS === 'android'}
        renderItem={renderPriceItem}
        ListEmptyComponent={
          <EmptyState
            icon={<AppIcon name="tag" size={28} color={colors.primary} />}
            title="No Models Found"
            description="No models found matching your search filter."
          />
        }
      />

      {/* Price Revision History Modal (Customer Selling Price Only) */}
      {historyModalVisible && selectedItem && (() => {
        const selectedFormatted = formatCatalogProduct(selectedItem);
        const modalSubtitle = [selectedFormatted.brand, selectedFormatted.productName, selectedFormatted.variant]
          .filter(Boolean)
          .join(' • ');
        return (
        <ModalCard
          visible={historyModalVisible}
          onClose={() => setHistoryModalVisible(false)}
          title="Price Revision History"
          subtitle={modalSubtitle}
        >
          {selectedItem.priceHistory && selectedItem.priceHistory.length > 0 ? (
            selectedItem.priceHistory.map((h, i) => (
              <View key={i} style={[styles.historyRow, { borderBottomColor: colors.border }]}>
                <View>
                  <Text style={[styles.historyDateText, { color: colors.text }]}>
                    {formatDate(h.date)}
                  </Text>
                  <Text style={[styles.historyUserText, { color: colors.textSecondary }]}>
                    Verified by: {h.updatedBy || 'Store Admin'}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={[styles.historySellText, { color: colors.accent }]}>
                    {typeof (h.mopOldPrice ?? h.sellingPrice) === 'number'
                      ? formatCurrency(h.mopOldPrice ?? h.sellingPrice ?? 0)
                      : 'Unavailable'}
                  </Text>
                </View>
              </View>
            ))
          ) : (
            <Text style={{ color: colors.textMuted, textAlign: 'center', padding: 20 }}>
              No past price revisions recorded for this model.
            </Text>
          )}
        </ModalCard>
        );
      })()}
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  topFilterSection: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
  },
  brandTabsScroll: {
    marginHorizontal: -SPACING.lg,
    marginTop: SPACING.xs,
  },
  brandTabsContainer: {
    paddingHorizontal: SPACING.lg,
    paddingRight: SPACING.xxl + 8,
    gap: 8,
  },
  countSummaryRow: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.xs,
  },
  countText: {
    ...TYPOGRAPHY.caption,
    fontWeight: '500',
  },
  listContent: {
    padding: SPACING.lg,
    paddingBottom: 90,
  },
  priceCard: {
    marginBottom: SPACING.md,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: SPACING.sm,
  },
  modelName: {
    ...TYPOGRAPHY.h3,
    fontSize: 16,
    flexShrink: 1,
  },
  variantText: {
    ...TYPOGRAPHY.caption,
    marginTop: 3,
    fontWeight: '500',
  },
  categoryText: {
    ...TYPOGRAPHY.caption,
    fontSize: 11,
    fontWeight: '600',
  },
  historyBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  historyBtnText: {
    ...TYPOGRAPHY.caption,
    fontSize: 11,
    fontWeight: '600',
  },
  priceBox: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: SPACING.sm,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  priceCol: {
    flex: 1,
    alignItems: 'center',
  },
  divider: {
    width: 1,
    height: 28,
  },
  priceLabel: {
    ...TYPOGRAPHY.caption,
    fontSize: 11,
    marginBottom: 2,
    textAlign: 'center',
  },
  sellingValue: {
    ...TYPOGRAPHY.h3,
    fontSize: 15,
    textAlign: 'center',
  },
  availabilityValue: {
    ...TYPOGRAPHY.caption,
    fontWeight: '700',
    fontSize: 13,
  },
  historyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
  },
  historyDateText: {
    ...TYPOGRAPHY.bodySmall,
    fontWeight: '600',
  },
  historyUserText: {
    ...TYPOGRAPHY.caption,
    fontSize: 11,
  },
  historySellText: {
    ...TYPOGRAPHY.bodySmall,
    fontWeight: '700',
  },
});
