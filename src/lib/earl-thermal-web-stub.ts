// Web-platform stub for react-native-earl-thermal-printer. Metro aliases the
// native module to this file on `platform === 'web'` so the app bundles for web.

export type IUSBPrinter = {
  device_name: string;
  device_id: number;
  vendor_id: number;
  product_id: number;
};

const notAvailable = async <T>(): Promise<T> => {
  throw new Error('USB printing is unavailable in the web preview.');
};

export const USBPrinter = {
  init: () => notAvailable<string>(),
  getDeviceList: async (): Promise<IUSBPrinter[]> => [],
  connectPrinter: () => notAvailable<IUSBPrinter>(),
  closeConn: () => {},
  printRawData: () => notAvailable<void>(),
  printText: () => notAvailable<void>(),
  printBill: () => notAvailable<void>(),
  printImage: () => notAvailable<void>(),
  printQrCode: () => notAvailable<void>(),
};

export const BLEPrinter = USBPrinter;
export const NetPrinter = USBPrinter;
