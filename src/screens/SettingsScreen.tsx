import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Device } from 'react-native-ble-plx';
import { useFocusEffect } from '@react-navigation/native';
import { Platform, PermissionsAndroid } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import {
  AppSettings,
  ConnectionMode,
  CountdownSeconds,
  StripCount,
  loadSettings,
  saveSettings,
} from '../lib/settings';
import { buildReceiptBytes } from '../lib/escpos';
import {
  printReceipt,
  getManager,
  setPairedDevice,
  getPairedDevice,
} from '../lib/bluetooth';
import {
  listUsbDevices,
  connectUsbPrinter,
  printUsbBytes,
  disconnectUsb,
  type UsbDevice,
} from '../lib/usb-printer';
import { fetchSettings, pushSettings } from '../lib/api';
import { colors, radii, shadows, spacing, type as typeTokens } from '../theme';

const STRIP_COUNTS: StripCount[] = [1, 3, 4, 6];
const COUNTDOWNS: CountdownSeconds[] = [3, 5, 10];

export default function SettingsScreen() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isPushing, setIsPushing] = useState(false);
  const [serverMsg, setServerMsg] = useState<{ text: string; error: boolean } | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [foundDevices, setFoundDevices] = useState<Device[]>([]);
  const [showDeviceList, setShowDeviceList] = useState(false);
  const [connectedDevice, setConnectedDevice] = useState<Device | null>(() => getPairedDevice());
  const [isTestPrinting, setIsTestPrinting] = useState(false);
  const [foundUsbDevices, setFoundUsbDevices] = useState<UsbDevice[]>([]);
  const [isScanningUsb, setIsScanningUsb] = useState(false);
  const [showUsbList, setShowUsbList] = useState(false);
  const [isUsbConnectedState, setIsUsbConnectedState] = useState(false);

  const [pinGate, setPinGate] = useState<{ required: boolean; input: string; error: boolean }>({
    required: false,
    input: '',
    error: false,
  });

  useFocusEffect(
    useCallback(() => {
      loadSettings().then((loaded) => {
        setSettings(loaded);
        if (loaded.settingsPin && loaded.settingsPin.length > 0) {
          setPinGate({ required: true, input: '', error: false });
        } else {
          setPinGate({ required: false, input: '', error: false });
        }
      });
    }, [])
  );

  function update<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
    setSettings(prev => prev ? { ...prev, [key]: value } : prev);
  }

  function submitPin() {
    if (!settings) return;
    if (pinGate.input === settings.settingsPin) {
      setPinGate({ required: false, input: '', error: false });
    } else {
      setPinGate(prev => ({ ...prev, input: '', error: true }));
    }
  }

  async function handleSyncFromServer() {
    if (!settings?.serverUrl?.trim()) {
      setServerMsg({ text: 'Enter a server URL first', error: true });
      return;
    }
    setIsSyncing(true);
    setServerMsg(null);
    try {
      const remote = await fetchSettings(
        settings.serverUrl.trim(),
        settings.serverToken?.trim() ?? ''
      );
      setSettings(prev => prev ? { ...prev, ...remote } : prev);
      setServerMsg({ text: 'Synced from server', error: false });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed';
      setServerMsg({ text: msg, error: true });
    } finally {
      setIsSyncing(false);
    }
  }

  async function handlePushToServer() {
    if (!settings?.serverUrl?.trim()) {
      setServerMsg({ text: 'Enter a server URL first', error: true });
      return;
    }
    setIsPushing(true);
    setServerMsg(null);
    try {
      await pushSettings(
        settings.serverUrl.trim(),
        settings.serverToken?.trim() ?? '',
        settings
      );
      setServerMsg({ text: 'Pushed to server', error: false });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Push failed';
      setServerMsg({ text: msg, error: true });
    } finally {
      setIsPushing(false);
    }
  }

  async function handleSave() {
    if (!settings) return;
    setIsSaving(true);
    try {
      await saveSettings(settings);
      Alert.alert('Saved', 'Settings saved successfully.');
    } catch {
      Alert.alert('Error', 'Failed to save settings.');
    } finally {
      setIsSaving(false);
    }
  }

  async function requestAndroidPermissions() {
    if (Platform.OS !== 'android') return;
    await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
    ]);
  }

  async function handleScanForPrinter() {
    await requestAndroidPermissions();
    setFoundDevices([]);
    setIsScanning(true);
    setShowDeviceList(true);

    const mgr = getManager();
    const seen = new Set<string>();

    mgr.startDeviceScan(null, { allowDuplicates: false }, (error, device) => {
      if (error || !device) return;
      if (seen.has(device.id)) return;
      seen.add(device.id);
      setFoundDevices(prev => [...prev, device]);
    });

    setTimeout(() => {
      mgr.stopDeviceScan();
      setIsScanning(false);
    }, 10000);
  }

  async function handleSelectDevice(device: Device) {
    mgr_stopScan();
    setIsScanning(false);
    setShowDeviceList(false);

    try {
      const connected = await device.connect();
      await connected.discoverAllServicesAndCharacteristics();
      await setPairedDevice(connected);
      setConnectedDevice(connected);

      if (!settings) return;
      const updated: AppSettings = {
        ...settings,
        printerName: device.name ?? device.id,
        printerId: device.id,
      };
      setSettings(updated);
      await saveSettings(updated);
      Alert.alert('Connected', `Paired with ${device.name ?? device.id}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection failed';
      Alert.alert('Connection Failed', msg);
    }
  }

  function mgr_stopScan() {
    getManager().stopDeviceScan();
  }

  function handleForgetPrinter() {
    Alert.alert('Forget Printer', 'Disconnect and forget this printer?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Forget',
        style: 'destructive',
        onPress: async () => {
          if (connectedDevice) {
            await setPairedDevice(null);
            setConnectedDevice(null);
          }
          if (isUsbConnectedState) {
            try { await disconnectUsb(); } catch {}
            setIsUsbConnectedState(false);
          }
          if (!settings) return;
          const updated: AppSettings = {
            ...settings,
            printerName: '',
            printerId: '',
            usbVendorId: 0,
            usbProductId: 0,
          };
          setSettings(updated);
          await saveSettings(updated);
        },
      },
    ]);
  }

  async function handleScanForUsbDevices() {
    setIsScanningUsb(true);
    setFoundUsbDevices([]);
    setShowUsbList(true);
    try {
      const devices = await listUsbDevices();
      setFoundUsbDevices(devices);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'USB scan failed';
      Alert.alert('USB Error', msg + '\n\nIs the printer plugged into the tablet via OTG?');
    } finally {
      setIsScanningUsb(false);
    }
  }

  async function handleSelectUsbDevice(device: UsbDevice) {
    setShowUsbList(false);
    try {
      await connectUsbPrinter(device.vendor_id, device.product_id);
      setIsUsbConnectedState(true);
      if (!settings) return;
      const updated: AppSettings = {
        ...settings,
        printerName: device.device_name || `USB ${device.vendor_id}:${device.product_id}`,
        usbVendorId: device.vendor_id,
        usbProductId: device.product_id,
      };
      setSettings(updated);
      await saveSettings(updated);
      Alert.alert('Connected', `Paired with ${device.device_name || 'USB printer'}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'USB connect failed';
      Alert.alert('USB Error', msg);
    }
  }

  async function handleTestPrint() {
    if (!settings) return;
    const mode = settings.connectionMode || 'bluetooth';
    setIsTestPrinting(true);
    try {
      const bytes = buildReceiptBytes({
        eventName: settings.eventName || 'Click and Keep',
        subtitle: settings.subtitle,
        footer: settings.footer || 'Thank you!',
        ditherRows: [],
      });
      if (mode === 'usb') {
        if (!isUsbConnectedState && settings.usbVendorId && settings.usbProductId) {
          await connectUsbPrinter(settings.usbVendorId, settings.usbProductId);
          setIsUsbConnectedState(true);
        }
        if (!isUsbConnectedState) {
          Alert.alert('No Printer', 'Pick a USB printer first.');
          setIsTestPrinting(false);
          return;
        }
        await printUsbBytes(bytes);
      } else {
        const dev = connectedDevice;
        if (!dev) {
          Alert.alert('No Printer', 'Connect a printer first.');
          setIsTestPrinting(false);
          return;
        }
        await printReceipt(dev, bytes);
      }
      Alert.alert('Done', 'Test receipt printed!');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Print failed';
      Alert.alert('Print Error', msg);
    } finally {
      setIsTestPrinting(false);
    }
  }

  if (!settings) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={colors.textPrimary} />
      </View>
    );
  }

  if (pinGate.required) {
    return (
      <View style={styles.pinScreen}>
        <View style={styles.pinCard}>
          <Ionicons name="lock-closed-outline" size={32} color={colors.textPrimary} />
          <Text style={styles.pinTitle}>Settings locked</Text>
          <Text style={styles.pinBody}>Enter PIN to unlock</Text>
          <TextInput
            style={[styles.pinInput, pinGate.error && styles.pinInputError]}
            value={pinGate.input}
            onChangeText={v =>
              setPinGate(prev => ({ ...prev, input: v, error: false }))
            }
            keyboardType="number-pad"
            secureTextEntry
            autoFocus
            onSubmitEditing={submitPin}
            maxLength={10}
            placeholder="••••"
            placeholderTextColor={colors.textDim}
          />
          {pinGate.error && (
            <Text style={styles.pinError}>Wrong PIN, try again</Text>
          )}
          <Pressable
            style={({ pressed }) => [
              styles.primaryButton,
              { marginTop: spacing.lg, width: '100%' },
              pressed && styles.pressedPrimary,
            ]}
            onPress={submitPin}
          >
            <Text style={styles.primaryButtonText}>Unlock</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <SectionHeader icon="pricetag-outline" label="Event" />
      <View style={styles.section}>
        <FieldLabel label="Event Name" />
        <TextInput
          style={styles.input}
          value={settings.eventName}
          onChangeText={v => update('eventName', v)}
          placeholder="Click and Keep"
          placeholderTextColor={colors.textDim}
          returnKeyType="done"
        />
        <FieldLabel label="Subtitle" />
        <TextInput
          style={styles.input}
          value={settings.subtitle}
          onChangeText={v => update('subtitle', v)}
          placeholder="Optional subtitle"
          placeholderTextColor={colors.textDim}
          returnKeyType="done"
        />
        <FieldLabel label="Footer Message" />
        <TextInput
          style={styles.input}
          value={settings.footer}
          onChangeText={v => update('footer', v)}
          placeholder="Thank you!"
          placeholderTextColor={colors.textDim}
          returnKeyType="done"
        />
      </View>

      <SectionHeader icon="camera-outline" label="Capture" />
      <View style={styles.section}>
        <FieldLabel label="Strip Count" />
        <SegmentedControl
          options={STRIP_COUNTS.map(String)}
          selected={String(settings.stripCount)}
          onSelect={v => update('stripCount', Number(v) as StripCount)}
        />
        <FieldLabel label="Countdown Duration" />
        <SegmentedControl
          options={COUNTDOWNS.map(v => `${v}s`)}
          selected={`${settings.countdown}s`}
          onSelect={v => update('countdown', Number(v.replace('s', '')) as CountdownSeconds)}
        />
        <ToggleRow
          icon="power-outline"
          label="Kiosk Mode"
          sublabel="Full-screen tap-to-start, auto-resets after 60s idle"
          value={settings.kioskMode}
          onChange={v => update('kioskMode', v)}
        />
        <ToggleRow
          icon="print-outline"
          label="Auto-Print"
          sublabel="Automatically prints as soon as the preview is ready"
          value={settings.autoPrint}
          onChange={v => update('autoPrint', v)}
        />
        <ToggleRow
          icon="text-outline"
          label="Overlay Event Name on Photo"
          sublabel="Burns the event name into each printed photo"
          value={settings.overlayEventName}
          onChange={v => update('overlayEventName', v)}
        />
        <ToggleRow
          icon="calendar-outline"
          label="Show Date on Receipt"
          sublabel="Adds today's date below the subtitle"
          value={settings.showDate}
          onChange={v => update('showDate', v)}
        />
      </View>

      <SectionHeader icon="lock-closed-outline" label="Security" />
      <View style={styles.section}>
        <FieldLabel label="Settings PIN (leave blank to disable)" />
        <TextInput
          style={styles.input}
          value={settings.settingsPin}
          onChangeText={v => update('settingsPin', v.replace(/[^0-9]/g, '').slice(0, 10))}
          placeholder="e.g. 1234"
          placeholderTextColor={colors.textDim}
          keyboardType="number-pad"
          secureTextEntry
          returnKeyType="done"
        />
      </View>

      <SectionHeader icon="cloud-outline" label="Server (optional)" />
      <View style={styles.section}>
        <FieldLabel label="Server URL" />
        <TextInput
          style={styles.input}
          value={settings.serverUrl}
          onChangeText={v => update('serverUrl', v)}
          placeholder="https://your-domain.com"
          placeholderTextColor={colors.textDim}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="done"
        />
        <FieldLabel label="Server Token" />
        <TextInput
          style={styles.input}
          value={settings.serverToken}
          onChangeText={v => update('serverToken', v)}
          placeholder="Paste admin token from server"
          placeholderTextColor={colors.textDim}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          returnKeyType="done"
        />
        <View style={styles.serverButtons}>
          <Pressable
            style={({ pressed }) => [
              styles.outlineButton,
              styles.serverBtn,
              isSyncing && styles.disabled,
              pressed && styles.pressed,
            ]}
            onPress={handleSyncFromServer}
            disabled={isSyncing}
          >
            {isSyncing ? (
              <ActivityIndicator color={colors.textPrimary} />
            ) : (
              <Text style={styles.outlineButtonText}>Sync from Server</Text>
            )}
          </Pressable>
          <Pressable
            style={({ pressed }) => [
              styles.outlineButton,
              styles.serverBtn,
              isPushing && styles.disabled,
              pressed && styles.pressed,
            ]}
            onPress={handlePushToServer}
            disabled={isPushing}
          >
            {isPushing ? (
              <ActivityIndicator color={colors.textPrimary} />
            ) : (
              <Text style={styles.outlineButtonText}>Push to Server</Text>
            )}
          </Pressable>
        </View>
        {serverMsg && (
          <Text style={[styles.serverMsg, serverMsg.error && styles.serverMsgError]}>
            {serverMsg.text}
          </Text>
        )}
      </View>

      <SectionHeader icon="hardware-chip-outline" label="Printer" />
      <View style={styles.section}>
        <FieldLabel label="Connection" />
        <SegmentedControl
          options={['Bluetooth', 'USB']}
          selected={settings.connectionMode === 'usb' ? 'USB' : 'Bluetooth'}
          onSelect={v => update('connectionMode', (v === 'USB' ? 'usb' : 'bluetooth') as ConnectionMode)}
        />

        {settings.printerName ? (
          <>
            <View style={styles.printerInfo}>
              <View style={styles.printerInfoRow}>
                <View
                  style={[
                    styles.statusDot,
                    { backgroundColor: colors.success },
                  ]}
                />
                <View style={{ flex: 1 }}>
                  <Text style={styles.printerName}>{settings.printerName}</Text>
                  <Text style={styles.printerSub}>
                    {settings.connectionMode === 'usb' ? 'USB printer' : 'Currently paired'}
                  </Text>
                </View>
              </View>
            </View>
            <Pressable
              style={({ pressed }) => [
                styles.dangerButton,
                pressed && styles.pressed,
              ]}
              onPress={handleForgetPrinter}
            >
              <Text style={styles.dangerButtonText}>Forget Printer</Text>
            </Pressable>
          </>
        ) : (
          <View style={styles.printerInfo}>
            <View style={styles.printerInfoRow}>
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: colors.textDim },
                ]}
              />
              <Text style={styles.noPrinter}>No printer paired</Text>
            </View>
          </View>
        )}

        {settings.connectionMode === 'usb' ? (
          <Pressable
            style={({ pressed }) => [
              styles.outlineButton,
              isScanningUsb && styles.disabled,
              pressed && styles.pressed,
            ]}
            onPress={handleScanForUsbDevices}
            disabled={isScanningUsb}
          >
            {isScanningUsb ? (
              <ActivityIndicator color={colors.textPrimary} />
            ) : (
              <Text style={styles.outlineButtonText}>Scan USB Devices</Text>
            )}
          </Pressable>
        ) : (
          <Pressable
            style={({ pressed }) => [
              styles.outlineButton,
              isScanning && styles.disabled,
              pressed && styles.pressed,
            ]}
            onPress={handleScanForPrinter}
            disabled={isScanning}
          >
            {isScanning ? (
              <ActivityIndicator color={colors.textPrimary} />
            ) : (
              <Text style={styles.outlineButtonText}>Scan for Printer</Text>
            )}
          </Pressable>
        )}
      </View>

      <SectionHeader icon="flash-outline" label="Actions" />
      <View style={styles.section}>
        <Pressable
          style={({ pressed }) => [
            styles.primaryButton,
            isSaving && styles.disabled,
            pressed && styles.pressedPrimary,
          ]}
          onPress={handleSave}
          disabled={isSaving}
        >
          {isSaving ? (
            <ActivityIndicator color={colors.accentFg} />
          ) : (
            <Text style={styles.primaryButtonText}>Save Settings</Text>
          )}
        </Pressable>

        <Pressable
          style={({ pressed }) => {
            const disabled = isTestPrinting ||
              (settings.connectionMode === 'usb'
                ? !settings.usbVendorId
                : !connectedDevice);
            return [
              styles.outlineButton,
              disabled && styles.disabled,
              pressed && !disabled && styles.pressed,
            ];
          }}
          onPress={handleTestPrint}
          disabled={isTestPrinting ||
            (settings.connectionMode === 'usb'
              ? !settings.usbVendorId
              : !connectedDevice)}
        >
          {isTestPrinting ? (
            <ActivityIndicator color={colors.textPrimary} />
          ) : (
            <Text style={styles.outlineButtonText}>Test Print</Text>
          )}
        </Pressable>
      </View>

      <Modal
        visible={showDeviceList}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => {
          mgr_stopScan();
          setIsScanning(false);
          setShowDeviceList(false);
        }}
      >
        <View style={styles.modal}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>
              {isScanning ? 'Scanning…' : 'Found Devices'}
            </Text>
            <Pressable
              onPress={() => {
                mgr_stopScan();
                setIsScanning(false);
                setShowDeviceList(false);
              }}
            >
              <Text style={styles.modalClose}>Done</Text>
            </Pressable>
          </View>
          {isScanning && (
            <ActivityIndicator style={styles.scanIndicator} color={colors.textPrimary} />
          )}
          <FlatList
            data={foundDevices}
            keyExtractor={d => d.id}
            renderItem={({ item }) => (
              <Pressable
                style={({ pressed }) => [styles.deviceRow, pressed && styles.pressed]}
                onPress={() => handleSelectDevice(item)}
              >
                <Text style={styles.deviceName}>{item.name ?? 'Unknown Device'}</Text>
                <Text style={styles.deviceId}>{item.id}</Text>
              </Pressable>
            )}
            ListEmptyComponent={
              isScanning ? null : (
                <Text style={styles.emptyText}>No devices found</Text>
              )
            }
          />
        </View>
      </Modal>

      <Modal
        visible={showUsbList}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShowUsbList(false)}
      >
        <View style={styles.modal}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>
              {isScanningUsb ? 'Scanning USB…' : 'USB Devices'}
            </Text>
            <Pressable onPress={() => setShowUsbList(false)}>
              <Text style={styles.modalClose}>Done</Text>
            </Pressable>
          </View>
          {isScanningUsb && (
            <ActivityIndicator style={styles.scanIndicator} color={colors.textPrimary} />
          )}
          <FlatList
            data={foundUsbDevices}
            keyExtractor={d => `${d.vendor_id}:${d.product_id}`}
            renderItem={({ item }) => (
              <Pressable
                style={({ pressed }) => [styles.deviceRow, pressed && styles.pressed]}
                onPress={() => handleSelectUsbDevice(item)}
              >
                <Text style={styles.deviceName}>{item.device_name || 'USB Printer'}</Text>
                <Text style={styles.deviceId}>
                  vid: 0x{item.vendor_id.toString(16).padStart(4, '0')}
                  {'  '}
                  pid: 0x{item.product_id.toString(16).padStart(4, '0')}
                </Text>
              </Pressable>
            )}
            ListEmptyComponent={
              isScanningUsb ? null : (
                <Text style={styles.emptyText}>
                  No USB devices found. Plug the printer into the tablet via OTG and tap Scan again.
                </Text>
              )
            }
          />
        </View>
      </Modal>
    </ScrollView>
  );
}

function SectionHeader({ icon, label }: { icon: keyof typeof Ionicons.glyphMap; label: string }) {
  return (
    <View style={styles.sectionHeaderRow}>
      <Ionicons name={icon} size={13} color={colors.textMuted} />
      <Text style={styles.sectionHeader}>{label.toUpperCase()}</Text>
    </View>
  );
}

function FieldLabel({ label }: { label: string }) {
  return <Text style={styles.fieldLabel}>{label}</Text>;
}

function ToggleRow({
  icon,
  label,
  sublabel,
  value,
  onChange,
}: {
  icon?: keyof typeof Ionicons.glyphMap;
  label: string;
  sublabel?: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <View style={styles.toggleRow}>
      {icon && (
        <View style={styles.toggleIcon}>
          <Ionicons name={icon} size={18} color={colors.textSecondary} />
        </View>
      )}
      <View style={styles.toggleLabels}>
        <Text style={styles.toggleLabel}>{label}</Text>
        {!!sublabel && <Text style={styles.toggleSublabel}>{sublabel}</Text>}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: colors.borderStrong, true: colors.accent }}
        thumbColor={value ? colors.accentFg : colors.textMuted}
      />
    </View>
  );
}

function SegmentedControl({
  options,
  selected,
  onSelect,
}: {
  options: string[];
  selected: string;
  onSelect: (v: string) => void;
}) {
  return (
    <View style={styles.segmented}>
      {options.map(opt => (
        <Pressable
          key={opt}
          style={({ pressed }) => [
            styles.segment,
            opt === selected && styles.segmentSelected,
            pressed && opt !== selected && styles.segmentPressed,
          ]}
          onPress={() => onSelect(opt)}
        >
          <Text style={[styles.segmentText, opt === selected && styles.segmentTextSelected]}>
            {opt}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  container: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    paddingBottom: spacing.huge,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    marginTop: spacing.xxl + 4,
    marginBottom: spacing.sm,
    marginHorizontal: spacing.lg + 4,
  },
  sectionHeader: {
    ...typeTokens.overline,
    color: colors.textMuted,
  },
  section: {
    marginHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  fieldLabel: {
    ...typeTokens.label,
    color: colors.textSecondary,
    marginTop: spacing.xs,
    marginLeft: 2,
  },
  input: {
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md + 2,
    paddingVertical: spacing.md,
    fontSize: 15,
    borderWidth: 1,
    borderColor: colors.border,
  },
  segmented: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: 4,
    borderWidth: 1,
    borderColor: colors.border,
  },
  segment: {
    flex: 1,
    paddingVertical: spacing.sm + 2,
    alignItems: 'center',
    borderRadius: radii.sm + 2,
  },
  segmentSelected: {
    backgroundColor: colors.accent,
  },
  segmentPressed: {
    backgroundColor: colors.surfaceElevated,
  },
  segmentText: {
    ...typeTokens.body,
    color: colors.textSecondary,
    fontSize: 14,
    fontWeight: '600',
  },
  segmentTextSelected: {
    color: colors.accentFg,
  },
  printerInfo: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: spacing.md + 2,
    borderWidth: 1,
    borderColor: colors.border,
  },
  printerInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  statusDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  printerName: {
    ...typeTokens.body,
    color: colors.textPrimary,
    fontWeight: '600',
  },
  printerSub: {
    ...typeTokens.caption,
    color: colors.textMuted,
    marginTop: 2,
  },
  noPrinter: {
    ...typeTokens.body,
    color: colors.textMuted,
  },
  primaryButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: spacing.md + 2,
    alignItems: 'center',
    marginTop: spacing.sm,
    minHeight: 52,
    justifyContent: 'center',
    ...shadows.glow,
  },
  primaryButtonText: {
    ...typeTokens.body,
    color: colors.accentFg,
    fontWeight: '700',
  },
  outlineButton: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    paddingVertical: spacing.md + 2,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 52,
    justifyContent: 'center',
  },
  outlineButtonText: {
    ...typeTokens.body,
    color: colors.textPrimary,
    fontWeight: '600',
  },
  dangerButton: {
    backgroundColor: colors.dangerSoft,
    borderRadius: radii.md,
    paddingVertical: spacing.md + 2,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#4a1a1a',
  },
  dangerButtonText: {
    ...typeTokens.body,
    color: colors.danger,
    fontWeight: '600',
  },
  disabled: {
    opacity: 0.5,
  },
  pressed: {
    opacity: 0.75,
  },
  pressedPrimary: {
    opacity: 0.9,
    transform: [{ scale: 0.99 }],
  },
  modal: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.xl,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalTitle: {
    ...typeTokens.heading,
    color: colors.textPrimary,
  },
  modalClose: {
    ...typeTokens.body,
    color: colors.textPrimary,
  },
  scanIndicator: {
    marginVertical: spacing.lg,
  },
  deviceRow: {
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md + 2,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  deviceName: {
    ...typeTokens.body,
    color: colors.textPrimary,
    fontWeight: '600',
  },
  deviceId: {
    ...typeTokens.caption,
    color: colors.textMuted,
    marginTop: 2,
  },
  emptyText: {
    ...typeTokens.body,
    color: colors.textMuted,
    textAlign: 'center',
    marginTop: spacing.huge,
  },
  serverButtons: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  serverBtn: {
    flex: 1,
  },
  serverMsg: {
    ...typeTokens.caption,
    color: colors.success,
    marginTop: 4,
    marginLeft: 2,
  },
  serverMsgError: {
    color: colors.danger,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md + 2,
    paddingVertical: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    marginTop: 4,
    gap: spacing.md,
  },
  toggleIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceElevated,
  },
  toggleLabels: {
    flex: 1,
  },
  toggleLabel: {
    ...typeTokens.body,
    color: colors.textPrimary,
    fontWeight: '600',
  },
  toggleSublabel: {
    ...typeTokens.caption,
    color: colors.textMuted,
    marginTop: 2,
  },
  pinScreen: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xxxl,
  },
  pinCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: colors.surfaceElevated,
    borderRadius: radii.xl,
    padding: spacing.xxl,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  pinTitle: {
    ...typeTokens.title,
    color: colors.textPrimary,
    marginTop: spacing.sm,
  },
  pinBody: {
    ...typeTokens.body,
    color: colors.textSecondary,
    marginBottom: spacing.lg,
  },
  pinInput: {
    width: '100%',
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    borderRadius: radii.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.lg,
    fontSize: 24,
    letterSpacing: 8,
    textAlign: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  pinInputError: {
    borderColor: colors.danger,
  },
  pinError: {
    ...typeTokens.caption,
    color: colors.danger,
    marginTop: spacing.xs,
  },
});
