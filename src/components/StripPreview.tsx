import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radii, shadows, spacing, type as typeTokens } from '../theme';

type Props = {
  uris: string[];
  onRetakeAll: () => void;
  onRetakeShot: (index: number) => void;
  onPrint: () => void;
  onReprint: () => void;
  onDone: () => void;
  isPrinting: boolean;
  hasPrinted: boolean;
};

export default function StripPreview({
  uris,
  onRetakeAll,
  onRetakeShot,
  onPrint,
  onReprint,
  onDone,
  isPrinting,
  hasPrinted,
}: Props) {
  const [retakeTarget, setRetakeTarget] = useState<number | null>(null);
  const fade = useRef(new Animated.Value(0)).current;
  const slide = useRef(new Animated.Value(16)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fade, { toValue: 1, duration: 320, useNativeDriver: true }),
      Animated.timing(slide, { toValue: 0, duration: 320, useNativeDriver: true }),
    ]).start();
  }, []);

  function confirmRetake(i: number) {
    setRetakeTarget(null);
    onRetakeShot(i);
  }

  const total = uris.length;

  return (
    <View style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        {uris.map((uri, i) => (
          <Animated.View
            key={i}
            style={[
              styles.photoCard,
              { opacity: fade, transform: [{ translateY: slide }] },
            ]}
          >
            <Pressable
              onPress={() => !isPrinting && !hasPrinted && setRetakeTarget(i)}
              disabled={isPrinting || hasPrinted}
              style={({ pressed }) => [
                styles.photoWrapper,
                pressed && !isPrinting && styles.photoWrapperPressed,
              ]}
            >
              <Image source={{ uri }} style={styles.photo} resizeMode="cover" />
              {total > 1 && (
                <View style={styles.indexBadge}>
                  <Text style={styles.indexBadgeText}>
                    {i + 1}
                    <Text style={styles.indexBadgeTotal}>/{total}</Text>
                  </Text>
                </View>
              )}
              {!isPrinting && !hasPrinted && (
                <View style={styles.retakeBadge}>
                  <Ionicons name="refresh" size={14} color={colors.textPrimary} />
                  <Text style={styles.retakeBadgeText}>Retake</Text>
                </View>
              )}
            </Pressable>
          </Animated.View>
        ))}
      </ScrollView>

      {hasPrinted ? (
        <View style={styles.actions}>
          <Pressable
            style={({ pressed }) => [
              styles.button,
              styles.secondaryButton,
              pressed && styles.pressed,
            ]}
            onPress={onDone}
            disabled={isPrinting}
          >
            <Text style={styles.secondaryText}>Done</Text>
          </Pressable>

          <Pressable
            style={({ pressed }) => [
              styles.button,
              styles.primaryButton,
              isPrinting && styles.disabled,
              pressed && !isPrinting && styles.pressedPrimary,
            ]}
            onPress={onReprint}
            disabled={isPrinting}
          >
            {isPrinting ? (
              <ActivityIndicator color={colors.accentFg} />
            ) : (
              <>
                <Ionicons name="print" size={18} color={colors.accentFg} />
                <Text style={styles.primaryText}>Print Another</Text>
              </>
            )}
          </Pressable>
        </View>
      ) : (
        <View style={styles.actions}>
          <Pressable
            style={({ pressed }) => [
              styles.button,
              styles.secondaryButton,
              pressed && styles.pressed,
            ]}
            onPress={onRetakeAll}
            disabled={isPrinting}
          >
            <Ionicons name="refresh" size={18} color={colors.textPrimary} />
            <Text style={styles.secondaryText}>Start Over</Text>
          </Pressable>

          <Pressable
            style={({ pressed }) => [
              styles.button,
              styles.primaryButton,
              isPrinting && styles.disabled,
              pressed && !isPrinting && styles.pressedPrimary,
            ]}
            onPress={onPrint}
            disabled={isPrinting}
          >
            {isPrinting ? (
              <ActivityIndicator color={colors.accentFg} />
            ) : (
              <>
                <Ionicons name="print" size={18} color={colors.accentFg} />
                <Text style={styles.primaryText}>Print</Text>
              </>
            )}
          </Pressable>
        </View>
      )}

      <Modal
        transparent
        visible={retakeTarget !== null}
        animationType="fade"
        onRequestClose={() => setRetakeTarget(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setRetakeTarget(null)}>
          <Pressable style={styles.modalCard} onPress={() => {}}>
            <Text style={styles.modalTitle}>
              Retake photo {retakeTarget !== null ? retakeTarget + 1 : ''}?
            </Text>
            <Text style={styles.modalBody}>
              The countdown will start again just for this shot.
            </Text>
            <View style={styles.modalActions}>
              <Pressable
                style={({ pressed }) => [
                  styles.modalBtn,
                  styles.modalBtnSecondary,
                  pressed && styles.pressed,
                ]}
                onPress={() => setRetakeTarget(null)}
              >
                <Text style={styles.modalBtnTextSecondary}>Keep it</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.modalBtn,
                  styles.modalBtnPrimary,
                  pressed && styles.pressedPrimary,
                ]}
                onPress={() => retakeTarget !== null && confirmRetake(retakeTarget)}
              >
                <Text style={styles.modalBtnTextPrimary}>Retake</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  scroll: {
    padding: spacing.lg,
    gap: spacing.md,
    alignItems: 'center',
  },
  photoCard: {
    width: '100%',
  },
  photoWrapper: {
    width: '100%',
    borderRadius: radii.lg,
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: colors.surface,
    ...shadows.soft,
  },
  photoWrapperPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.98 }],
  },
  photo: {
    width: '100%',
    aspectRatio: 4 / 3,
    backgroundColor: colors.surface,
  },
  indexBadge: {
    position: 'absolute',
    top: spacing.sm,
    left: spacing.sm,
    backgroundColor: 'rgba(0,0,0,0.75)',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: radii.pill,
  },
  indexBadgeText: {
    ...typeTokens.label,
    color: colors.textPrimary,
    fontWeight: '700',
  },
  indexBadgeTotal: {
    color: colors.textSecondary,
    fontWeight: '500',
  },
  retakeBadge: {
    position: 'absolute',
    bottom: spacing.sm,
    right: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: 'rgba(0,0,0,0.75)',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: radii.pill,
  },
  retakeBadgeText: {
    ...typeTokens.caption,
    color: colors.textPrimary,
    fontWeight: '600',
  },
  actions: {
    flexDirection: 'row',
    padding: spacing.lg,
    gap: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.bg,
  },
  button: {
    flex: 1,
    height: 56,
    borderRadius: radii.lg,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  secondaryButton: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  secondaryText: {
    ...typeTokens.body,
    color: colors.textPrimary,
    fontWeight: '600',
  },
  primaryButton: {
    backgroundColor: colors.accent,
    ...shadows.glow,
  },
  primaryText: {
    ...typeTokens.body,
    color: colors.accentFg,
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.5,
  },
  pressed: {
    opacity: 0.75,
  },
  pressedPrimary: {
    opacity: 0.9,
    transform: [{ scale: 0.98 }],
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.xl,
    padding: spacing.xl,
    borderWidth: 1,
    borderColor: colors.border,
  },
  modalTitle: {
    ...typeTokens.heading,
    color: colors.textPrimary,
    marginBottom: spacing.sm,
  },
  modalBody: {
    ...typeTokens.body,
    color: colors.textSecondary,
    marginBottom: spacing.xl,
  },
  modalActions: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  modalBtn: {
    flex: 1,
    height: 48,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBtnSecondary: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  modalBtnPrimary: {
    backgroundColor: colors.accent,
  },
  modalBtnTextSecondary: {
    ...typeTokens.body,
    color: colors.textPrimary,
    fontWeight: '600',
  },
  modalBtnTextPrimary: {
    ...typeTokens.body,
    color: colors.accentFg,
    fontWeight: '700',
  },
});
