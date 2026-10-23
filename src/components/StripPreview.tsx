import React from 'react';
import {
  ActivityIndicator,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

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
  return (
    <View style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        {uris.map((uri, i) => (
          <TouchableOpacity
            key={i}
            style={styles.photoWrapper}
            onPress={() => onRetakeShot(i)}
            disabled={isPrinting}
            activeOpacity={0.7}
          >
            <Image source={{ uri }} style={styles.photo} resizeMode="cover" />
            {!isPrinting && (
              <View style={styles.retakeBadge}>
                <Ionicons name="refresh" size={14} color="#ffffff" />
                <Text style={styles.retakeBadgeText}>Retake</Text>
              </View>
            )}
          </TouchableOpacity>
        ))}
      </ScrollView>

      {hasPrinted ? (
        <View style={styles.actions}>
          <TouchableOpacity
            style={[styles.button, styles.secondaryButton]}
            onPress={onDone}
            disabled={isPrinting}
            activeOpacity={0.7}
          >
            <Text style={styles.secondaryText}>Done</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.button, styles.primaryButton, isPrinting && styles.disabled]}
            onPress={onReprint}
            disabled={isPrinting}
            activeOpacity={0.7}
          >
            {isPrinting ? (
              <ActivityIndicator color="#000000" />
            ) : (
              <Text style={styles.primaryText}>Print Another</Text>
            )}
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.actions}>
          <TouchableOpacity
            style={[styles.button, styles.secondaryButton]}
            onPress={onRetakeAll}
            disabled={isPrinting}
            activeOpacity={0.7}
          >
            <Text style={styles.secondaryText}>Start Over</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.button, styles.primaryButton, isPrinting && styles.disabled]}
            onPress={onPrint}
            disabled={isPrinting}
            activeOpacity={0.7}
          >
            {isPrinting ? (
              <ActivityIndicator color="#000000" />
            ) : (
              <Text style={styles.primaryText}>Print</Text>
            )}
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0a0a0a',
  },
  scroll: {
    padding: 16,
    gap: 12,
    alignItems: 'center',
  },
  photoWrapper: {
    width: '100%',
    borderRadius: 8,
    overflow: 'hidden',
    position: 'relative',
  },
  photo: {
    width: '100%',
    aspectRatio: 4 / 3,
    backgroundColor: '#1a1a1a',
  },
  retakeBadge: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.7)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
  },
  retakeBadgeText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '600',
  },
  actions: {
    flexDirection: 'row',
    padding: 16,
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: '#1a1a1a',
  },
  button: {
    flex: 1,
    height: 52,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButton: {
    backgroundColor: '#1a1a1a',
  },
  secondaryText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
  },
  primaryButton: {
    backgroundColor: '#ffffff',
  },
  primaryText: {
    color: '#000000',
    fontSize: 16,
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.6,
  },
});
