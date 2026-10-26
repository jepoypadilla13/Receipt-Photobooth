import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { WebView } from 'react-native-webview';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { SafeAreaView } from 'react-native-safe-area-context';

import { RootStackParamList } from '../../App';
import { AppSettings, CameraFacing, loadSettings, saveSettings } from '../lib/settings';
import { getDitherHtml } from '../lib/dither';
import { buildReceiptBytes } from '../lib/escpos';
import { uploadPhoto } from '../lib/api';
import { useBluetooth } from '../hooks/useBluetooth';
import { connectUsbPrinter, printUsbBytes, isUsbConnected } from '../lib/usb-printer';
import Countdown from '../components/Countdown';
import StripPreview from '../components/StripPreview';
import { colors, radii, shadows, spacing, type as typeTokens } from '../theme';

type Phase =
  | 'idle'
  | 'countdown'
  | 'capturing'
  | 'processing'
  | 'preview'
  | 'printing';

type Nav = NativeStackNavigationProp<RootStackParamList, 'Photobooth'>;

export default function PhotoboothScreen() {
  const navigation = useNavigation<Nav>();
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);

  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [capturedUris, setCapturedUris] = useState<string[]>([]);
  const [shotIndex, setShotIndex] = useState(0);
  const retakeIndexRef = useRef<number | null>(null);

  const [ditherHtml, setDitherHtml] = useState<string | null>(null);
  const [ditherPreviews, setDitherPreviews] = useState<string[]>([]);
  const [hasPrinted, setHasPrinted] = useState(false);
  const ditherQueueRef = useRef<string[]>([]);
  const ditherResultsRef = useRef<Uint8Array[][]>([]);
  const ditherPreviewsRef = useRef<string[]>([]);
  const currentDitherIndexRef = useRef(0);
  const ditherResolveRef = useRef<(() => void) | null>(null);
  const ditherRejectRef = useRef<((err: Error) => void) | null>(null);
  const ditherOverlayRef = useRef<string | undefined>(undefined);
  const lastPhotoUrlRef = useRef<string | undefined>(undefined);
  const autoPrintScheduledRef = useRef(false);
  const isPrintingRef = useRef(false);

  const flashOpacity = useRef(new Animated.Value(0)).current;
  const attractPulse = useRef(new Animated.Value(1)).current;

  const { isConnected, isPrinting, print, error: bleError } = useBluetooth();

  useFocusEffect(
    useCallback(() => {
      loadSettings().then(setSettings);
    }, [])
  );

  useEffect(() => {
    if (!permission?.granted) {
      requestPermission();
    }
  }, [permission]);

  useEffect(() => {
    if (bleError) {
      Alert.alert('Bluetooth Error', bleError);
    }
  }, [bleError]);

  useEffect(() => {
    if (!settings?.kioskMode) return;
    if (phase !== 'preview') return;
    const timer = setTimeout(() => {
      resetToIdle();
    }, 60_000);
    return () => clearTimeout(timer);
  }, [phase, settings?.kioskMode]);

  useEffect(() => {
    if (phase !== 'idle' || !settings?.kioskMode) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(attractPulse, {
          toValue: 1.04,
          duration: 1600,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(attractPulse, {
          toValue: 1,
          duration: 1600,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [phase, settings?.kioskMode]);

  useEffect(() => {
    if (phase !== 'preview') return;
    if (!settings?.autoPrint) return;
    if (hasPrinted) return;
    if (autoPrintScheduledRef.current) return;
    autoPrintScheduledRef.current = true;
    const t = setTimeout(() => {
      handlePrint(false);
    }, 700);
    return () => clearTimeout(t);
  }, [phase, settings?.autoPrint, hasPrinted]);

  const stripCount = settings?.stripCount ?? 1;
  const countdown = settings?.countdown ?? 3;
  const cameraFacing: CameraFacing = settings?.cameraFacing ?? 'front';

  async function handleFlipCamera() {
    if (!settings) return;
    const next: CameraFacing = cameraFacing === 'front' ? 'back' : 'front';
    const updated = { ...settings, cameraFacing: next };
    setSettings(updated);
    await saveSettings(updated);
  }

  function startSession() {
    setCapturedUris([]);
    setDitherPreviews([]);
    setHasPrinted(false);
    lastPhotoUrlRef.current = undefined;
    ditherResultsRef.current = [];
    autoPrintScheduledRef.current = false;
    retakeIndexRef.current = null;
    setShotIndex(0);
    setPhase('countdown');
  }

  function resetToIdle() {
    setCapturedUris([]);
    setDitherPreviews([]);
    setHasPrinted(false);
    lastPhotoUrlRef.current = undefined;
    ditherResultsRef.current = [];
    autoPrintScheduledRef.current = false;
    retakeIndexRef.current = null;
    setShotIndex(0);
    setPhase('idle');
  }

  function flashCamera() {
    flashOpacity.setValue(0.85);
    Animated.timing(flashOpacity, {
      toValue: 0,
      duration: 280,
      useNativeDriver: true,
    }).start();
  }

  async function capturePhoto() {
    if (!cameraRef.current) return;
    setPhase('capturing');
    flashCamera();
    try {
      const result = await cameraRef.current.takePictureAsync({
        base64: true,
        quality: 0.8,
      });
      if (!result) return;

      const retakeIdx = retakeIndexRef.current;
      if (retakeIdx !== null) {
        const newUris = [...capturedUris];
        newUris[retakeIdx] = result.uri;
        setCapturedUris(newUris);
        retakeIndexRef.current = null;
        setPhase('processing');
        autoPrintScheduledRef.current = false;
        await runDitherPipeline(newUris);
        setPhase('preview');
        return;
      }

      const newUris = [...capturedUris, result.uri];
      setCapturedUris(newUris);

      const nextIndex = shotIndex + 1;
      if (nextIndex < stripCount) {
        setShotIndex(nextIndex);
        setTimeout(() => setPhase('countdown'), 600);
      } else {
        setPhase('processing');
        await runDitherPipeline(newUris);
        setPhase('preview');
      }
    } catch {
      Alert.alert('Camera Error', 'Failed to take photo. Please try again.');
      setPhase('idle');
    }
  }

  function retakeShot(index: number) {
    retakeIndexRef.current = index;
    autoPrintScheduledRef.current = false;
    lastPhotoUrlRef.current = undefined;
    setHasPrinted(false);
    setPhase('countdown');
  }

  async function runDitherPipeline(uris: string[]) {
    if (!settings) return;
    if (Platform.OS === 'web') {
      ditherResultsRef.current = uris.map(() => []);
      ditherPreviewsRef.current = [...uris];
      setDitherPreviews([...uris]);
      return;
    }
    const resized: string[] = [];
    for (const uri of uris) {
      const result = await manipulateAsync(
        uri,
        [{ resize: { width: settings.paperWidth } }],
        { base64: true, format: SaveFormat.JPEG, compress: 0.9 }
      );
      resized.push(result.base64!);
    }
    ditherQueueRef.current = resized;
    ditherResultsRef.current = [];
    ditherPreviewsRef.current = [];
    currentDitherIndexRef.current = 0;
    ditherOverlayRef.current = settings.overlayEventName
      ? settings.eventName
      : undefined;
    try {
      await processDitherQueue();
    } catch (err) {
      setDitherHtml(null);
      const msg = err instanceof Error ? err.message : 'Dither failed';
      Alert.alert('Preview Error', msg + '\n\nTap Retake to try again.');
      setPhase('idle');
      throw err;
    }
    setDitherPreviews([...ditherPreviewsRef.current]);
  }

  async function handlePrint(reprint = false) {
    if (!settings) return;
    if (isPrintingRef.current) return;
    const mode = settings.connectionMode || 'bluetooth';
    const usbReady = mode === 'usb' && settings.usbVendorId && settings.usbProductId;

    if (mode !== 'usb' && !isConnected) {
      Alert.alert(
        'No Printer',
        'No printer connected. Go to Settings to pair a printer.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Settings', onPress: () => navigation.navigate('Settings') },
        ]
      );
      return;
    }
    if (mode === 'usb' && !usbReady) {
      Alert.alert(
        'No USB Printer',
        'No USB printer selected. Go to Settings → Printer and pick one.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Settings', onPress: () => navigation.navigate('Settings') },
        ]
      );
      return;
    }

    isPrintingRef.current = true;
    setPhase('printing');

    try {
      const serverUrl = settings.serverUrl?.trim();
      let photoUrl: string | undefined;

      if (serverUrl && !reprint) {
        const token = settings.serverToken?.trim() ?? '';
        for (let i = 0; i < capturedUris.length; i++) {
          try {
            const resp = await uploadPhoto(capturedUris[i], serverUrl, token);
            if (i === 0) photoUrl = resp.photoUrl;
          } catch {
            // non-fatal: continue without QR if upload fails
          }
        }
        if (photoUrl) lastPhotoUrlRef.current = photoUrl;
      } else if (reprint) {
        photoUrl = lastPhotoUrlRef.current;
      }

      const bytes = buildLocalBytes(settings, photoUrl);
      if (mode === 'usb') {
        if (!isUsbConnected()) {
          await connectUsbPrinter(settings.usbVendorId, settings.usbProductId);
        }
        await printUsbBytes(bytes);
      } else {
        await print(bytes);
      }
      setHasPrinted(true);
      setPhase('preview');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Print failed';
      Alert.alert('Print Error', msg);
      setPhase('preview');
    } finally {
      isPrintingRef.current = false;
    }
  }

  function buildLocalBytes(s: AppSettings, photoUrl?: string): Uint8Array {
    const allRows: Uint8Array[] = [];
    for (const rows of ditherResultsRef.current) {
      allRows.push(...rows);
    }
    const dateLine = s.showDate
      ? new Date().toLocaleDateString(undefined, {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
        })
      : undefined;
    return buildReceiptBytes({
      eventName: s.eventName,
      subtitle: s.subtitle,
      footer: s.footer,
      ditherRows: allRows,
      qrUrl: photoUrl,
      dateLine,
    });
  }

  const ditherTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const DITHER_TIMEOUT_MS = 15_000;

  function armDitherTimeout() {
    if (ditherTimeoutRef.current) clearTimeout(ditherTimeoutRef.current);
    ditherTimeoutRef.current = setTimeout(() => {
      ditherTimeoutRef.current = null;
      const reject = ditherRejectRef.current;
      ditherResolveRef.current = null;
      ditherRejectRef.current = null;
      reject?.(new Error('Dither timed out — the preview engine stopped responding.'));
    }, DITHER_TIMEOUT_MS);
  }

  function clearDitherTimeout() {
    if (ditherTimeoutRef.current) {
      clearTimeout(ditherTimeoutRef.current);
      ditherTimeoutRef.current = null;
    }
  }

  function processDitherQueue(): Promise<void> {
    return new Promise((resolve, reject) => {
      ditherResolveRef.current = resolve;
      ditherRejectRef.current = reject;
      const base64 = ditherQueueRef.current[currentDitherIndexRef.current];
      setDitherHtml(getDitherHtml(base64, 576, ditherOverlayRef.current));
      armDitherTimeout();
    });
  }

  function handleDitherMessage(event: { nativeEvent: { data: string } }) {
    try {
      const parsed = JSON.parse(event.nativeEvent.data);
      if (parsed.error) {
        throw new Error(parsed.error);
      }
      const rows: Uint8Array[] = (parsed.rows as string[]).map((b64) => {
        const binary = atob(b64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        return bytes;
      });
      ditherResultsRef.current.push(rows);
      ditherPreviewsRef.current.push(parsed.preview ?? '');

      currentDitherIndexRef.current += 1;
      if (currentDitherIndexRef.current < ditherQueueRef.current.length) {
        const base64 = ditherQueueRef.current[currentDitherIndexRef.current];
        setDitherHtml(getDitherHtml(base64, 576, ditherOverlayRef.current));
        armDitherTimeout();
      } else {
        clearDitherTimeout();
        setDitherHtml(null);
        ditherResolveRef.current?.();
        ditherResolveRef.current = null;
        ditherRejectRef.current = null;
      }
    } catch (err) {
      clearDitherTimeout();
      setDitherHtml(null);
      const reject = ditherRejectRef.current;
      ditherResolveRef.current = null;
      ditherRejectRef.current = null;
      const msg = err instanceof Error ? err.message : 'Dither failed';
      reject?.(new Error(msg));
    }
  }

  if (!permission) {
    return <View style={styles.container} />;
  }

  if (!permission.granted) {
    return (
      <View style={[styles.container, styles.permCenter]}>
        <Ionicons name="camera-outline" size={64} color={colors.textMuted} />
        <Text style={styles.permText}>Camera permission is required</Text>
        <Text style={styles.permSubtext}>
          We need camera access to capture photobooth strips.
        </Text>
        <Pressable
          style={({ pressed }) => [styles.permButton, pressed && styles.pressed]}
          onPress={requestPermission}
        >
          <Text style={styles.permButtonText}>Grant Permission</Text>
        </Pressable>
      </View>
    );
  }

  if (settings?.kioskMode && phase === 'idle') {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <Pressable
          style={styles.attractScreen}
          onPress={startSession}
        >
          <View style={styles.attractCore}>
            <Animated.View style={{ transform: [{ scale: attractPulse }] }}>
              <View style={styles.attractIconRing}>
                <Ionicons name="camera" size={48} color={colors.textPrimary} />
              </View>
            </Animated.View>
            <Text style={styles.attractTitle}>
              {settings?.eventName ?? 'Click and Keep'}
            </Text>
            {!!settings?.subtitle && (
              <Text style={styles.attractSubtitle}>{settings.subtitle}</Text>
            )}
            <View style={styles.attractCtaChip}>
              <Text style={styles.attractCta}>Tap to start</Text>
            </View>
          </View>
        </Pressable>
        <Pressable
          style={styles.attractSettingsIcon}
          onPress={() => navigation.navigate('Settings')}
          hitSlop={{ top: 20, bottom: 20, left: 20, right: 20 }}
        >
          <Ionicons name="settings-outline" size={22} color={colors.textDim} />
        </Pressable>
      </SafeAreaView>
    );
  }

  if (phase === 'processing') {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.previewHeader}>
          <Text style={styles.headerTitle}>{settings?.eventName ?? 'Click and Keep'}</Text>
        </View>
        <View style={styles.processingBody}>
          <ActivityIndicator color={colors.textPrimary} size="large" />
          <Text style={styles.processingText}>Preparing print preview…</Text>
        </View>
        {ditherHtml && (
          <WebView
            style={styles.hiddenWebView}
            source={{ html: ditherHtml }}
            onMessage={handleDitherMessage}
            javaScriptEnabled
          />
        )}
      </SafeAreaView>
    );
  }

  if (phase === 'preview' || phase === 'printing') {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.previewHeader}>
          <Text style={styles.previewOverline}>Preview</Text>
          <Text style={styles.headerTitle}>{settings?.eventName ?? 'Click and Keep'}</Text>
        </View>
        <StripPreview
          uris={ditherPreviews.length ? ditherPreviews : capturedUris}
          onRetakeAll={resetToIdle}
          onRetakeShot={retakeShot}
          onPrint={() => handlePrint(false)}
          onReprint={() => handlePrint(true)}
          onDone={resetToIdle}
          isPrinting={phase === 'printing' || isPrinting}
          hasPrinted={hasPrinted}
        />
      </SafeAreaView>
    );
  }

  const isRetake = retakeIndexRef.current !== null;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          onPress={handleFlipCamera}
          hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
          disabled={phase !== 'idle'}
          style={({ pressed }) => [
            styles.headerIconBtn,
            phase !== 'idle' && styles.headerIconDisabled,
            pressed && styles.pressed,
          ]}
        >
          <Ionicons name="camera-reverse-outline" size={22} color={colors.textPrimary} />
        </Pressable>
        <View style={styles.headerTitleWrap}>
          {isRetake ? (
            <Text style={styles.headerOverline}>
              Retaking photo {(retakeIndexRef.current ?? 0) + 1}
            </Text>
          ) : null}
          <Text style={styles.headerTitle}>{settings?.eventName ?? 'Click and Keep'}</Text>
        </View>
        <Pressable
          onPress={() => navigation.navigate('Settings')}
          hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
          style={({ pressed }) => [styles.headerIconBtn, pressed && styles.pressed]}
        >
          <Ionicons name="settings-outline" size={22} color={colors.textPrimary} />
        </Pressable>
      </View>

      <View style={styles.cameraWrapper}>
        <CameraView
          ref={cameraRef}
          style={styles.camera}
          facing={cameraFacing}
        />
        {phase === 'countdown' && (
          <Countdown count={countdown} onDone={capturePhoto} />
        )}
        <Animated.View
          style={[styles.flashOverlay, { opacity: flashOpacity }]}
          pointerEvents="none"
        />
      </View>

      <View style={styles.bottomBar}>
        <View style={styles.dotsRow}>
          {stripCount > 1 &&
            !isRetake &&
            Array.from({ length: stripCount }).map((_, i) => (
              <View
                key={i}
                style={[
                  styles.dot,
                  i < capturedUris.length
                    ? styles.dotFilled
                    : i === capturedUris.length && phase !== 'idle'
                    ? styles.dotActive
                    : styles.dotEmpty,
                ]}
              />
            ))}
        </View>

        <Pressable
          style={({ pressed }) => [
            styles.captureButton,
            phase !== 'idle' && styles.captureButtonDisabled,
            pressed && phase === 'idle' && styles.captureButtonPressed,
          ]}
          onPress={startSession}
          disabled={phase !== 'idle'}
        >
          <View style={styles.captureInner} />
        </Pressable>

        <View style={styles.badgeWrapper}>
          {stripCount > 1 && !isRetake && (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{stripCount} shots</Text>
            </View>
          )}
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
  },
  headerTitleWrap: {
    alignItems: 'center',
  },
  headerOverline: {
    ...typeTokens.overline,
    color: colors.textMuted,
    marginBottom: 2,
  },
  headerIconBtn: {
    width: 42,
    height: 42,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  previewHeader: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    alignItems: 'center',
  },
  previewOverline: {
    ...typeTokens.overline,
    color: colors.textMuted,
    marginBottom: 4,
  },
  headerTitle: {
    ...typeTokens.heading,
    color: colors.textPrimary,
  },
  headerIconDisabled: {
    opacity: 0.3,
  },
  cameraWrapper: {
    flex: 1,
    marginHorizontal: spacing.lg,
    borderRadius: radii.xl,
    overflow: 'hidden',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  camera: {
    flex: 1,
  },
  flashOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.flash,
  },
  bottomBar: {
    paddingVertical: spacing.xxl,
    paddingHorizontal: spacing.huge,
    alignItems: 'center',
    gap: spacing.lg,
  },
  dotsRow: {
    flexDirection: 'row',
    gap: spacing.sm + 2,
    height: 14,
    alignItems: 'center',
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  dotEmpty: {
    backgroundColor: colors.borderStrong,
  },
  dotActive: {
    backgroundColor: colors.textSecondary,
    width: 24,
  },
  dotFilled: {
    backgroundColor: colors.accent,
  },
  captureButton: {
    width: 86,
    height: 86,
    borderRadius: 43,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.glow,
  },
  captureButtonDisabled: {
    opacity: 0.4,
  },
  captureButtonPressed: {
    transform: [{ scale: 0.94 }],
    opacity: 0.9,
  },
  captureInner: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.accent,
    borderWidth: 3,
    borderColor: colors.accentFg,
  },
  badgeWrapper: {
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
  },
  badgeText: {
    ...typeTokens.caption,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  hiddenWebView: {
    position: 'absolute',
    left: -9999,
    top: 0,
    width: 576,
    height: 1,
    opacity: 0,
  },
  processingBody: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.lg,
  },
  processingText: {
    ...typeTokens.body,
    color: colors.textMuted,
  },
  attractScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xxxl,
  },
  attractCore: {
    alignItems: 'center',
    gap: spacing.xl,
  },
  attractIconRing: {
    width: 112,
    height: 112,
    borderRadius: 56,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 2,
    borderColor: colors.border,
    ...shadows.glow,
  },
  attractTitle: {
    ...typeTokens.display,
    color: colors.textPrimary,
    textAlign: 'center',
    marginTop: spacing.md,
  },
  attractSubtitle: {
    ...typeTokens.body,
    color: colors.textSecondary,
    textAlign: 'center',
    maxWidth: 420,
  },
  attractCtaChip: {
    marginTop: spacing.lg,
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.xxl,
    paddingVertical: spacing.md + 2,
    borderRadius: radii.pill,
    ...shadows.glow,
  },
  attractCta: {
    ...typeTokens.heading,
    color: colors.accentFg,
    letterSpacing: 0.5,
  },
  attractSettingsIcon: {
    position: 'absolute',
    bottom: spacing.xl,
    right: spacing.xl,
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  permCenter: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xxxl,
    gap: spacing.lg,
  },
  permText: {
    ...typeTokens.title,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  permSubtext: {
    ...typeTokens.body,
    color: colors.textSecondary,
    textAlign: 'center',
    maxWidth: 320,
  },
  permButton: {
    marginTop: spacing.md,
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.xxl,
    paddingVertical: spacing.md + 2,
    borderRadius: radii.pill,
  },
  permButtonText: {
    ...typeTokens.body,
    color: colors.accentFg,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.75,
  },
});
