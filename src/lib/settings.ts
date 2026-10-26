import AsyncStorage from '@react-native-async-storage/async-storage';

export type CameraFacing = 'front' | 'back';
export type ConnectionMode = 'bluetooth' | 'usb';
export type StripCount = 1 | 3 | 4 | 6;
export type CountdownSeconds = 3 | 5 | 10;

export type AppSettings = {
  eventName: string;
  subtitle: string;
  footer: string;
  stripCount: StripCount;
  countdown: CountdownSeconds;
  printerName: string;
  printerId: string;
  paperWidth: 576;
  serverUrl: string;
  serverToken: string;
  kioskMode: boolean;
  cameraFacing: CameraFacing;
  overlayEventName: boolean;
  showDate: boolean;
  autoPrint: boolean;
  settingsPin: string;
  connectionMode: ConnectionMode;
  usbVendorId: number;
  usbProductId: number;
};

const STORAGE_KEY = '@receipt_photobooth_settings';

const defaults: AppSettings = {
  eventName: 'Click and Keep',
  subtitle: '',
  footer: 'Thank you!',
  stripCount: 1,
  countdown: 3,
  printerName: '',
  printerId: '',
  paperWidth: 576,
  serverUrl: '',
  serverToken: '',
  kioskMode: false,
  cameraFacing: 'front',
  overlayEventName: true,
  showDate: false,
  autoPrint: false,
  settingsPin: '',
  connectionMode: 'bluetooth',
  usbVendorId: 0,
  usbProductId: 0,
};

export async function loadSettings(): Promise<AppSettings> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return defaults;
  }
}

export async function saveSettings(s: AppSettings): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(s));
}
