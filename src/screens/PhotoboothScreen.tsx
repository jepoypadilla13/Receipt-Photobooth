import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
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
import Countdown from '../components/Countdown';
import StripPreview from '../components/StripPreview';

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

  const [ditherHtml, setDitherHtml] = useState<string | null>(null);
  const [ditherPreviews, setDitherPreviews] = useState<string[]>([]);
  const [hasPrinted, setHasPrinted] = useState(false);
  const ditherQueueRef = useRef<string[]>([]);
  const ditherResultsRef = useRef<Uint8Array[][]>([]);
  const ditherPreviewsRef = useRef<string[]>([]);
  const currentDitherIndexRef = useRef(0);
  const ditherResolveRef = useRef<(() => void) | null>(null);
  const ditherOverlayRef = useRef<string | undefined>(undefined);
  const lastPhotoUrlRef = useRef<string | undefined>(undefined);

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
    setShotIndex(0);
    setPhase('countdown');
  }

  function resetToIdle() {
    setCapturedUris([]);
    setDitherPreviews([]);
    setHasPrinted(false);
    lastPhotoUrlRef.current = undefined;
    ditherResultsRef.current = [];
    setShotIndex(0);
    setPhase('idle');
  }

  async function capturePhoto() {
    if (!cameraRef.current) return;
    setPhase('capturing');
    try {
      const result = await cameraRef.current.takePictureAsync({
        base64: true,
        quality: 0.8,
      });
      if (!result) return;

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

  async function retakeShot(index: number) {
    if (!cameraRef.current || !settings) return;
    setPhase('capturing');
    try {
      const result = await cameraRef.current.takePictureAsync({
        base64: true,
        quality: 0.8,
      });
      if (!result) return;

      const newUris = [...capturedUris];
      newUris[index] = result.uri;
      setCapturedUris(newUris);

      setPhase('processing');
      await runDitherPipeline(newUris);
      setPhase('preview');
    } catch {
      Alert.alert('Camera Error', 'Failed to retake photo. Please try again.');
      setPhase('preview');
    }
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
    await processDitherQueue();
    setDitherPreviews([...ditherPreviewsRef.current]);
  }

  async function handlePrint(reprint = false) {
    if (!isConnected) {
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

    if (!settings) return;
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
        lastPhotoUrlRef.current = photoUrl;
      } else if (reprint) {
        photoUrl = lastPhotoUrlRef.current;
      }

      const bytes = buildLocalBytes(settings, photoUrl);
      await print(bytes);
      setHasPrinted(true);
      setPhase('preview');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Print failed';
      Alert.alert('Print Error', msg);
      setPhase('preview');
    }
  }

  function buildLocalBytes(s: AppSettings, photoUrl?: string): Uint8Array {
    const allRows: Uint8Array[] = [];
    for (const rows of ditherResultsRef.current) {
      allRows.push(...rows);
    }
    return buildReceiptBytes({
      eventName: s.eventName,
      subtitle: s.subtitle,
      footer: s.footer,
      ditherRows: allRows,
      qrUrl: photoUrl,
    });
  }

  function processDitherQueue(): Promise<void> {
    return new Promise((resolve) => {
      ditherResolveRef.current = resolve;
      const base64 = ditherQueueRef.current[currentDitherIndexRef.current];
      setDitherHtml(getDitherHtml(base64, 576, ditherOverlayRef.current));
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
      } else {
        setDitherHtml(null);
        ditherResolveRef.current?.();
        ditherResolveRef.current = null;
      }
    } catch (err) {
      setDitherHtml(null);
      ditherResolveRef.current?.();
      ditherResolveRef.current = null;
    }
  }

  if (!permission) {
    return <View style={styles.container} />;
  }

  if (!permission.granted) {
    return (
      <View style={styles.container}>
        <Text style={styles.permText}>Camera permission is required.</Text>
        <TouchableOpacity style={styles.permButton} onPress={requestPermission}>
          <Text style={styles.permButtonText}>Grant Permission</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (settings?.kioskMode && phase === 'idle') {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <TouchableOpacity
          style={styles.attractScreen}
          onPress={startSession}
          activeOpacity={0.85}
        >
          <Text style={styles.attractTitle}>
            {settings?.eventName ?? 'Photo Booth'}
          </Text>
          <Text style={styles.attractCta}>Tap to Start</Text>
          {!!settings?.subtitle && (
            <Text style={styles.attractSubtitle}>{settings.subtitle}</Text>
          )}
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.attractSettingsIcon}
          onPress={() => navigation.navigate('Settings')}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        >
          <Ionicons name="settings-outline" size={22} color="#555555" />
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  if (phase === 'processing') {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.previewHeader}>
          <Text style={styles.headerTitle}>{settings?.eventName ?? 'Photo Booth'}</Text>
        </View>
        <View style={styles.processingBody}>
          <ActivityIndicator color="#ffffff" size="large" />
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
          <Text style={styles.headerTitle}>{settings?.eventName ?? 'Photo Booth'}</Text>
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

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={handleFlipCamera}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          disabled={phase !== 'idle'}
          style={phase !== 'idle' ? styles.headerIconDisabled : undefined}
        >
          <Ionicons name="camera-reverse-outline" size={24} color="#ffffff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{settings?.eventName ?? 'Photo Booth'}</Text>
        <TouchableOpacity
          onPress={() => navigation.navigate('Settings')}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        >
          <Ionicons name="settings-outline" size={24} color="#ffffff" />
        </TouchableOpacity>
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
        {phase === 'capturing' && (
          <View style={styles.flashOverlay} />
        )}
      </View>

      <View style={styles.bottomBar}>
        <View style={styles.dotsRow}>
          {stripCount > 1 &&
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

        <TouchableOpacity
          style={styles.captureButton}
          onPress={startSession}
          disabled={phase !== 'idle'}
          activeOpacity={0.8}
        >
          <View style={styles.captureInner} />
        </TouchableOpacity>

        <View style={styles.badgeWrapper}>
          {stripCount > 1 && (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{stripCount}x</Text>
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
    backgroundColor: '#0a0a0a',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  previewHeader: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    alignItems: 'center',
  },
  headerTitle: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  headerIconDisabled: {
    opacity: 0.3,
  },
  cameraWrapper: {
    flex: 1,
    marginHorizontal: 16,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#1a1a1a',
  },
  camera: {
    flex: 1,
  },
  flashOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(255,255,255,0.8)',
  },
  bottomBar: {
    paddingVertical: 24,
    paddingHorizontal: 40,
    alignItems: 'center',
    gap: 16,
  },
  dotsRow: {
    flexDirection: 'row',
    gap: 10,
    height: 12,
    alignItems: 'center',
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  dotEmpty: {
    backgroundColor: '#333333',
  },
  dotActive: {
    backgroundColor: '#888888',
  },
  dotFilled: {
    backgroundColor: '#ffffff',
  },
  captureButton: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#ffffff',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.3,
    shadowRadius: 12,
  },
  captureInner: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: '#ffffff',
    borderWidth: 2,
    borderColor: '#000000',
  },
  badgeWrapper: {
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    backgroundColor: '#1a1a1a',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  badgeText: {
    color: '#ffffff',
    fontSize: 13,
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
    gap: 16,
  },
  processingText: {
    color: '#888888',
    fontSize: 14,
  },
  attractScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 24,
  },
  attractTitle: {
    color: '#ffffff',
    fontSize: 42,
    fontWeight: '800',
    letterSpacing: 1,
    textAlign: 'center',
  },
  attractCta: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: '600',
    opacity: 0.6,
    marginTop: 8,
  },
  attractSubtitle: {
    color: '#888888',
    fontSize: 15,
    textAlign: 'center',
  },
  attractSettingsIcon: {
    position: 'absolute',
    bottom: 16,
    right: 16,
    opacity: 0.6,
  },
  permText: {
    color: '#ffffff',
    fontSize: 16,
    textAlign: 'center',
    marginBottom: 16,
  },
  permButton: {
    backgroundColor: '#ffffff',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 10,
  },
  permButtonText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '600',
  },
});
