// USB thermal printer transport. Wraps `react-native-earl-thermal-printer`
// so the rest of the app can send ESC/POS bytes without touching the SDK directly.
//
// Flow: initialize once → list devices → connect(vid, pid) → printBytes(bytes).

import { USBPrinter, type IUSBPrinter } from 'react-native-earl-thermal-printer';
import { Buffer } from 'buffer';

export type UsbDevice = IUSBPrinter;

// ESC/POS density prefix for USB prints only. USB sends all bytes in one
// bulkTransfer, so the thermal head accumulates heat and prints darker than
// our chunked BLE path. Lowering the heating time (n2) compensates.
// Format: ESC 7 n1 n2 n3  →  max dots / heating time / heating interval.
// Lower n2 = lighter. Tune 40–80 range if the print is still off.
const USB_DENSITY_PREFIX = new Uint8Array([0x1b, 0x37, 7, 60, 2]);

let initialized = false;
let connected: { vendorId: number; productId: number } | null = null;

async function ensureInit() {
  if (initialized) return;
  await USBPrinter.init();
  initialized = true;
}

export async function listUsbDevices(): Promise<UsbDevice[]> {
  await ensureInit();
  return USBPrinter.getDeviceList();
}

export async function connectUsbPrinter(vendorId: number, productId: number): Promise<void> {
  await ensureInit();
  await USBPrinter.connectPrinter(vendorId, productId);
  connected = { vendorId, productId };
}

export function isUsbConnected(): boolean {
  return connected !== null;
}

export function currentUsbDevice(): { vendorId: number; productId: number } | null {
  return connected;
}

export async function disconnectUsb(): Promise<void> {
  if (!connected) return;
  try { USBPrinter.closeConn(); } catch {}
  connected = null;
}

export async function printUsbBytes(bytes: Uint8Array): Promise<void> {
  if (!connected) throw new Error('USB printer not connected');
  const combined = new Uint8Array(USB_DENSITY_PREFIX.length + bytes.length);
  combined.set(USB_DENSITY_PREFIX, 0);
  combined.set(bytes, USB_DENSITY_PREFIX.length);
  const base64 = Buffer.from(combined).toString('base64');
  await USBPrinter.printRawData(base64);
}
