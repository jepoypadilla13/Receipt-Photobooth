// USB thermal printer transport. Wraps `react-native-earl-thermal-printer`
// so the rest of the app can send ESC/POS bytes without touching the SDK directly.
//
// Flow: initialize once → list devices → connect(vid, pid) → printBytes(bytes).

import { USBPrinter, type IUSBPrinter } from 'react-native-earl-thermal-printer';
import { Buffer } from 'buffer';

export type UsbDevice = IUSBPrinter;

// Chunk + delay on USB sends to match BLE's cadence. Without gaps the thermal
// head accumulates heat and prints darker than the (chunked) BLE path. The
// printer we tested ignores ESC/POS density commands, so throttling the data
// rate is the only knob that works. Lighter prints = larger delay / smaller chunks.
const USB_CHUNK_SIZE = 512;
const USB_CHUNK_DELAY_MS = 20;

const delay = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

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
  for (let offset = 0; offset < bytes.length; offset += USB_CHUNK_SIZE) {
    const chunk = bytes.slice(offset, offset + USB_CHUNK_SIZE);
    const b64 = Buffer.from(chunk).toString('base64');
    await USBPrinter.printRawData(b64);
    if (offset + USB_CHUNK_SIZE < bytes.length) {
      await delay(USB_CHUNK_DELAY_MS);
    }
  }
}
