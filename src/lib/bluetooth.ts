import { BleManager, Device, Characteristic } from 'react-native-ble-plx';
import { Platform, PermissionsAndroid } from 'react-native';

const PRINTER_SERVICE = '000018f0-0000-1000-8000-00805f9b34fb';
const PRINTER_CHAR = '00002af1-0000-1000-8000-00805f9b34fb';
const CHUNK_SIZE = 512;

let manager: BleManager | null = null;

export function getManager(): BleManager {
  if (!manager) {
    manager = new BleManager();
  }
  return manager;
}

// Single app-wide paired device. Both SettingsScreen (pairs) and
// PhotoboothScreen (prints) read from here so state can't desync.
let pairedDevice: Device | null = null;
const pairedListeners = new Set<(d: Device | null) => void>();

export function getPairedDevice(): Device | null {
  return pairedDevice;
}

export function isPaired(): boolean {
  return pairedDevice !== null;
}

export async function setPairedDevice(device: Device | null): Promise<void> {
  // Hang up on the previous device so we never hold two concurrent connections
  // to the same (one-central-only) printer peripheral.
  if (pairedDevice && pairedDevice !== device) {
    try { await pairedDevice.cancelConnection(); } catch {}
  }
  pairedDevice = device;
  for (const fn of pairedListeners) {
    try { fn(device); } catch {}
  }
}

export function subscribePaired(fn: (d: Device | null) => void): () => void {
  pairedListeners.add(fn);
  return () => pairedListeners.delete(fn);
}

export async function requestAndroidPermissions(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
    PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
  ]);
}

export function stopScan(): void {
  getManager().stopDeviceScan();
}

// Scan-only: enumerate nearby devices for a fixed window, resolve with the
// unique list. Used by the WebView bridge so the PWA can show its own picker.
export async function scanDevices(
  timeoutMs: number = 10000
): Promise<Array<{ id: string; name: string | null }>> {
  await requestAndroidPermissions();
  const mgr = getManager();
  const found = new Map<string, { id: string; name: string | null }>();

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      mgr.stopDeviceScan();
      resolve(Array.from(found.values()));
    }, timeoutMs);

    mgr.startDeviceScan(null, { allowDuplicates: false }, (error, device) => {
      if (error) {
        clearTimeout(timer);
        mgr.stopDeviceScan();
        reject(error);
        return;
      }
      if (device && !found.has(device.id)) {
        found.set(device.id, { id: device.id, name: device.name });
      }
    });
  });
}

export async function scanAndConnect(
  deviceId: string,
  onFound: (device: Device) => void
): Promise<Device> {
  await requestAndroidPermissions();
  const mgr = getManager();

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      mgr.stopDeviceScan();
      reject(new Error('Scan timed out. Printer not found.'));
    }, 15000);

    mgr.startDeviceScan(null, { allowDuplicates: false }, async (error, device) => {
      if (error) {
        clearTimeout(timeout);
        reject(error);
        return;
      }
      if (!device) return;

      onFound(device);

      if (device.id === deviceId || device.name === deviceId) {
        clearTimeout(timeout);
        mgr.stopDeviceScan();
        try {
          const connected = await device.connect();
          await connected.discoverAllServicesAndCharacteristics();
          resolve(connected);
        } catch (err) {
          reject(err);
        }
      }
    });
  });
}

async function findWritableCharacteristic(device: Device): Promise<Characteristic> {
  const services = await device.services();

  for (const service of services) {
    if (service.uuid.toLowerCase() === PRINTER_SERVICE) {
      const chars = await device.characteristicsForService(service.uuid);
      const target = chars.find(c => c.uuid.toLowerCase() === PRINTER_CHAR);
      if (target && (target.isWritableWithoutResponse || target.isWritableWithResponse)) {
        return target;
      }
      for (const c of chars) {
        if (c.isWritableWithoutResponse || c.isWritableWithResponse) {
          return c;
        }
      }
    }
  }

  for (const service of services) {
    const chars = await device.characteristicsForService(service.uuid);
    for (const c of chars) {
      if (c.isWritableWithoutResponse || c.isWritableWithResponse) {
        return c;
      }
    }
  }

  throw new Error('No writable characteristic found on printer.');
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export async function printReceipt(device: Device, bytes: Uint8Array): Promise<void> {
  const char = await findWritableCharacteristic(device);

  for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
    const chunk = bytes.slice(offset, offset + CHUNK_SIZE);
    const b64 = uint8ToBase64(chunk);

    if (char.isWritableWithoutResponse) {
      await device.writeCharacteristicWithoutResponseForService(
        char.serviceUUID,
        char.uuid,
        b64
      );
    } else {
      await device.writeCharacteristicWithResponseForService(
        char.serviceUUID,
        char.uuid,
        b64
      );
    }

    await delay(20);
  }
}
