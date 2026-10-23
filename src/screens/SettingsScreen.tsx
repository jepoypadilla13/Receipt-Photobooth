import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Device } from 'react-native-ble-plx';
import { useFocusEffect } from '@react-navigation/native';
import { BleManager } from 'react-native-ble-plx';
import { Platform, PermissionsAndroid } from 'react-native';

import { AppSettings, loadSettings, saveSettings } from '../lib/settings';
import { buildReceiptBytes } from '../lib/escpos';
import { printReceipt, stopScan } from '../lib/bluetooth';
import { fetchSettings, pushSettings } from '../lib/api';

const STRIP_COUNTS: (1 | 3 | 4)[] = [1, 3, 4];
const COUNTDOWNS: (3 | 5 | 10)[] = [3, 5, 10];

let bleManager: BleManager | null = null;
function getManager(): BleManager {
  if (!bleManager) bleManager = new BleManager();
  return bleManager;
}

export default function SettingsScreen() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isPushing, setIsPushing] = useState(false);
  const [serverMsg, setServerMsg] = useState<{ text: string; error: boolean } | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [foundDevices, setFoundDevices] = useState<Device[]>([]);
  const [showDeviceList, setShowDeviceList] = useState(false);
  const [connectedDevice, setConnectedDevice] = useState<Device | null>(null);
  const [isTestPrinting, setIsTestPrinting] = useState(false);

  useFocusEffect(
    useCallback(() => {
      loadSettings().then(setSettings);
    }, [])
  );

  function update<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
    setSettings(prev => prev ? { ...prev, [key]: value } : prev);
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
      const mgr = getManager();
      const connected = await device.connect();
      await connected.discoverAllServicesAndCharacteristics();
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
            try { await connectedDevice.cancelConnection(); } catch {}
            setConnectedDevice(null);
          }
          if (!settings) return;
          const updated: AppSettings = { ...settings, printerName: '', printerId: '' };
          setSettings(updated);
          await saveSettings(updated);
        },
      },
    ]);
  }

  async function handleTestPrint() {
    const dev = connectedDevice;
    if (!dev) {
      Alert.alert('No Printer', 'Connect a printer first.');
      return;
    }
    if (!settings) return;
    setIsTestPrinting(true);
    try {
      const bytes = buildReceiptBytes({
        eventName: settings.eventName || 'Photo Booth',
        subtitle: settings.subtitle,
        footer: settings.footer || 'Thank you!',
        ditherRows: [],
      });
      await printReceipt(dev, bytes);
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
        <ActivityIndicator color="#ffffff" />
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <SectionHeader label="Event" />
      <View style={styles.section}>
        <FieldLabel label="Event Name" />
        <TextInput
          style={styles.input}
          value={settings.eventName}
          onChangeText={v => update('eventName', v)}
          placeholder="Photo Booth"
          placeholderTextColor="#555"
          returnKeyType="done"
        />
        <FieldLabel label="Subtitle" />
        <TextInput
          style={styles.input}
          value={settings.subtitle}
          onChangeText={v => update('subtitle', v)}
          placeholder="Optional subtitle"
          placeholderTextColor="#555"
          returnKeyType="done"
        />
        <FieldLabel label="Footer Message" />
        <TextInput
          style={styles.input}
          value={settings.footer}
          onChangeText={v => update('footer', v)}
          placeholder="Thank you!"
          placeholderTextColor="#555"
          returnKeyType="done"
        />
      </View>

      <SectionHeader label="Capture" />
      <View style={styles.section}>
        <FieldLabel label="Strip Count" />
        <SegmentedControl
          options={STRIP_COUNTS.map(String)}
          selected={String(settings.stripCount)}
          onSelect={v => update('stripCount', Number(v) as 1 | 3 | 4)}
        />
        <FieldLabel label="Countdown Duration" />
        <SegmentedControl
          options={COUNTDOWNS.map(v => `${v}s`)}
          selected={`${settings.countdown}s`}
          onSelect={v => update('countdown', Number(v.replace('s', '')) as 3 | 5 | 10)}
        />
        <ToggleRow
          label="Kiosk Mode"
          sublabel="Full-screen tap-to-start, auto-resets after 60s idle"
          value={settings.kioskMode}
          onChange={v => update('kioskMode', v)}
        />
        <ToggleRow
          label="Overlay Event Name on Photo"
          sublabel="Burns the event name into each photo"
          value={settings.overlayEventName}
          onChange={v => update('overlayEventName', v)}
        />
      </View>

      <SectionHeader label="Server" />
      <View style={styles.section}>
        <FieldLabel label="Server URL" />
        <TextInput
          style={styles.input}
          value={settings.serverUrl}
          onChangeText={v => update('serverUrl', v)}
          placeholder="https://your-domain.com"
          placeholderTextColor="#555"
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
          placeholderTextColor="#555"
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          returnKeyType="done"
        />
        <View style={styles.serverButtons}>
          <TouchableOpacity
            style={[styles.outlineButton, styles.serverBtn, isSyncing && styles.disabled]}
            onPress={handleSyncFromServer}
            disabled={isSyncing}
          >
            {isSyncing ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text style={styles.outlineButtonText}>Sync from Server</Text>
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.outlineButton, styles.serverBtn, isPushing && styles.disabled]}
            onPress={handlePushToServer}
            disabled={isPushing}
          >
            {isPushing ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text style={styles.outlineButtonText}>Push to Server</Text>
            )}
          </TouchableOpacity>
        </View>
        {serverMsg && (
          <Text style={[styles.serverMsg, serverMsg.error && styles.serverMsgError]}>
            {serverMsg.text}
          </Text>
        )}
      </View>

      <SectionHeader label="Printer" />
      <View style={styles.section}>
        {settings.printerName ? (
          <>
            <View style={styles.printerInfo}>
              <Text style={styles.printerName}>{settings.printerName}</Text>
              <Text style={styles.printerSub}>Currently paired</Text>
            </View>
            <TouchableOpacity style={styles.dangerButton} onPress={handleForgetPrinter}>
              <Text style={styles.dangerButtonText}>Forget Printer</Text>
            </TouchableOpacity>
          </>
        ) : (
          <Text style={styles.noPrinter}>No printer paired</Text>
        )}
        <TouchableOpacity
          style={[styles.outlineButton, isScanning && styles.disabled]}
          onPress={handleScanForPrinter}
          disabled={isScanning}
        >
          {isScanning ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Text style={styles.outlineButtonText}>Scan for Printer</Text>
          )}
        </TouchableOpacity>
      </View>

      <SectionHeader label="Actions" />
      <View style={styles.section}>
        <TouchableOpacity
          style={[styles.primaryButton, isSaving && styles.disabled]}
          onPress={handleSave}
          disabled={isSaving}
        >
          {isSaving ? (
            <ActivityIndicator color="#000000" />
          ) : (
            <Text style={styles.primaryButtonText}>Save Settings</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.outlineButton, (!connectedDevice || isTestPrinting) && styles.disabled]}
          onPress={handleTestPrint}
          disabled={!connectedDevice || isTestPrinting}
        >
          {isTestPrinting ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Text style={styles.outlineButtonText}>Test Print</Text>
          )}
        </TouchableOpacity>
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
              {isScanning ? 'Scanning...' : 'Found Devices'}
            </Text>
            <TouchableOpacity
              onPress={() => {
                mgr_stopScan();
                setIsScanning(false);
                setShowDeviceList(false);
              }}
            >
              <Text style={styles.modalClose}>Done</Text>
            </TouchableOpacity>
          </View>
          {isScanning && (
            <ActivityIndicator style={styles.scanIndicator} color="#ffffff" />
          )}
          <FlatList
            data={foundDevices}
            keyExtractor={d => d.id}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.deviceRow}
                onPress={() => handleSelectDevice(item)}
              >
                <Text style={styles.deviceName}>{item.name ?? 'Unknown Device'}</Text>
                <Text style={styles.deviceId}>{item.id}</Text>
              </TouchableOpacity>
            )}
            ListEmptyComponent={
              isScanning ? null : (
                <Text style={styles.emptyText}>No devices found</Text>
              )
            }
          />
        </View>
      </Modal>
    </ScrollView>
  );
}

function SectionHeader({ label }: { label: string }) {
  return (
    <Text style={styles.sectionHeader}>{label.toUpperCase()}</Text>
  );
}

function FieldLabel({ label }: { label: string }) {
  return <Text style={styles.fieldLabel}>{label}</Text>;
}

function ToggleRow({
  label,
  sublabel,
  value,
  onChange,
}: {
  label: string;
  sublabel?: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <View style={styles.toggleRow}>
      <View style={styles.toggleLabels}>
        <Text style={styles.toggleLabel}>{label}</Text>
        {!!sublabel && <Text style={styles.toggleSublabel}>{sublabel}</Text>}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: '#2a2a2a', true: '#ffffff' }}
        thumbColor={value ? '#000000' : '#888888'}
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
        <TouchableOpacity
          key={opt}
          style={[styles.segment, opt === selected && styles.segmentSelected]}
          onPress={() => onSelect(opt)}
          activeOpacity={0.7}
        >
          <Text style={[styles.segmentText, opt === selected && styles.segmentTextSelected]}>
            {opt}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    backgroundColor: '#0a0a0a',
    alignItems: 'center',
    justifyContent: 'center',
  },
  container: {
    flex: 1,
    backgroundColor: '#0a0a0a',
  },
  content: {
    paddingBottom: 48,
  },
  sectionHeader: {
    color: '#666666',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 1,
    marginTop: 28,
    marginBottom: 8,
    marginHorizontal: 16,
  },
  section: {
    backgroundColor: '#0a0a0a',
    marginHorizontal: 16,
    gap: 8,
  },
  fieldLabel: {
    color: '#aaaaaa',
    fontSize: 13,
    marginTop: 4,
    marginLeft: 2,
  },
  input: {
    backgroundColor: '#1a1a1a',
    color: '#ffffff',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    borderWidth: 1,
    borderColor: '#2a2a2a',
  },
  segmented: {
    flexDirection: 'row',
    backgroundColor: '#1a1a1a',
    borderRadius: 10,
    padding: 3,
  },
  segment: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 8,
  },
  segmentSelected: {
    backgroundColor: '#ffffff',
  },
  segmentText: {
    color: '#888888',
    fontSize: 14,
    fontWeight: '600',
  },
  segmentTextSelected: {
    color: '#000000',
  },
  printerInfo: {
    backgroundColor: '#1a1a1a',
    borderRadius: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: '#2a2a2a',
  },
  printerName: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  printerSub: {
    color: '#666666',
    fontSize: 12,
    marginTop: 2,
  },
  noPrinter: {
    color: '#555555',
    fontSize: 14,
    paddingVertical: 4,
  },
  primaryButton: {
    backgroundColor: '#ffffff',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 8,
    minHeight: 50,
    justifyContent: 'center',
  },
  primaryButtonText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '700',
  },
  outlineButton: {
    backgroundColor: '#1a1a1a',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#2a2a2a',
    minHeight: 50,
    justifyContent: 'center',
  },
  outlineButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  dangerButton: {
    backgroundColor: '#1a1a1a',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#3a1a1a',
  },
  dangerButtonText: {
    color: '#ff4444',
    fontSize: 15,
    fontWeight: '600',
  },
  disabled: {
    opacity: 0.5,
  },
  modal: {
    flex: 1,
    backgroundColor: '#0a0a0a',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: '#1a1a1a',
  },
  modalTitle: {
    color: '#ffffff',
    fontSize: 17,
    fontWeight: '600',
  },
  modalClose: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '500',
  },
  scanIndicator: {
    marginVertical: 16,
  },
  deviceRow: {
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#1a1a1a',
  },
  deviceName: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  deviceId: {
    color: '#555555',
    fontSize: 12,
    marginTop: 2,
  },
  emptyText: {
    color: '#555555',
    fontSize: 15,
    textAlign: 'center',
    marginTop: 48,
  },
  serverButtons: {
    flexDirection: 'row',
    gap: 8,
  },
  serverBtn: {
    flex: 1,
  },
  serverMsg: {
    color: '#44ff88',
    fontSize: 13,
    marginTop: 4,
    marginLeft: 2,
  },
  serverMsgError: {
    color: '#ff4444',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#1a1a1a',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: '#2a2a2a',
    marginTop: 4,
    gap: 12,
  },
  toggleLabels: {
    flex: 1,
  },
  toggleLabel: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '500',
  },
  toggleSublabel: {
    color: '#666666',
    fontSize: 12,
    marginTop: 2,
  },
});
