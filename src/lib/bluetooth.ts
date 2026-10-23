import { BleManager, Device, Characteristic } from 'react-native-ble-plx';
import { Platform, PermissionsAndroid } from 'react-native';

const PRINTER_SERVICE = '000018f0-0000-1000-8000-00805f9b34fb';
const PRINTER_CHAR = '00002af1-0000-1000-8000-00805f9b34fb';
const CHUNK_SIZE = 512;

let manager: BleManager | null = null;

function getManager(): BleManager {
  if (!manager) {
    manager = new BleManager();
  }
  return manager;
}

async function requestAndroidPermissions(): Promise<void> {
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
