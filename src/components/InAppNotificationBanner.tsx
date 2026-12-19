import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import { AppIcon } from './AppIcon';
import { AppNotification } from '../types';
import { NotificationService } from '../services/notificationService';
import { StorageService } from '../services/storageService';

interface InAppNotificationBannerProps {
  onPressNotification: (notif: AppNotification) => void;
  autoDismissMs?: number;
}

export const InAppNotificationBanner: React.FC<InAppNotificationBannerProps> = ({
  onPressNotification,
  autoDismissMs = 4500,
}) => {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [queue, setQueue] = useState<AppNotification[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const unsubscribe = NotificationService.subscribeToBanner(incoming => {
      setQueue(prev => {
        if (prev.some(item => item.id === incoming.id)) return prev;
        return [...prev, incoming];
      });
    });
    return unsubscribe;
  }, []);

  const current = queue[0] || null;

  useEffect(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!current) return;

    timerRef.current = setTimeout(() => {
      setQueue(prev => prev.slice(1));
    }, autoDismissMs);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [current, autoDismissMs]);

  if (!current) return null;

  const isUrgent = current.priority === 'urgent' || current.priority === 'high';
  const accentColor = isUrgent ? colors.danger : colors.primary;
  const remainingCount = queue.length - 1;

  const handleDismiss = () => {
    setQueue(prev => prev.slice(1));
  };

  const handlePress = () => {
    const target = current;
    setQueue(prev => prev.slice(1));
    StorageService.markNotificationRead(target.id).catch(() => {});
    onPressNotification(target);
  };

  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrapper, { top: Math.max(insets.top, 8) + 6 }]}
    >
      <Pressable
        onPress={handlePress}
        accessibilityRole="button"
        accessibilityLabel={`Notification: ${current.title}`}
        style={({ pressed }) => [
          styles.banner,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            borderLeftColor: accentColor,
            opacity: pressed ? 0.92 : 1,
          },
        ]}
      >
        <View style={[styles.iconBadge, { backgroundColor: `${accentColor}1A` }]}>
          <AppIcon name="bell" size={18} color={accentColor} />
        </View>

        <View style={styles.content}>
          <View style={styles.titleRow}>
            <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
              {current.title}
            </Text>
            {remainingCount > 0 && (
              <View style={[styles.queueBadge, { backgroundColor: colors.primary }]}>
                <Text style={styles.queueBadgeText}>+{remainingCount}</Text>
              </View>
            )}
          </View>
          <Text style={[styles.body, { color: colors.textSecondary }]} numberOfLines={2}>
            {current.body}
          </Text>
        </View>

        <Pressable
          onPress={handleDismiss}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Dismiss notification"
          style={styles.closeBtn}
        >
          <Text style={{ color: colors.textSecondary, fontSize: 15, fontWeight: '700', lineHeight: 18 }}>
            ✕
          </Text>
        </Pressable>
      </Pressable>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 9999,
    elevation: 12,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    borderLeftWidth: 4,
    paddingHorizontal: 12,
    paddingVertical: 10,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.16,
    shadowRadius: 12,
    elevation: 8,
  },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  content: {
    flex: 1,
    marginRight: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  body: {
    fontSize: 12,
    marginTop: 2,
    lineHeight: 16,
  },
  queueBadge: {
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  queueBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  closeBtn: {
    padding: 4,
  },
});
