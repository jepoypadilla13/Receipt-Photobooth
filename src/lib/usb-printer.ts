// USB thermal printer transport. Wraps `react-native-earl-thermal-printer`
// so the rest of the app can send ESC/POS bytes without touching the SDK directly.
//
// Flow: initialize once → list devices → connect(vid, pid) → printBytes(bytes).

import { USBPrinter, type IUSBPrinter } from 'react-native-earl-thermal-printer';
import { Buffer } from 'buffer';

export type UsbDevice = IUSBPrinter;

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
  const base64 = Buffer.from(bytes).toString('base64');
  await USBPrinter.printRawData(base64);
}
