import { useCallback, useEffect, useState } from 'react';
import { Device } from 'react-native-ble-plx';
import {
  printReceipt,
  getPairedDevice,
  subscribePaired,
} from '../lib/bluetooth';

type BluetoothState = {
  device: Device | null;
  isConnected: boolean;
  isPrinting: boolean;
  error: string | null;
};

type BluetoothActions = {
  print: (bytes: Uint8Array) => Promise<void>;
};

export function useBluetooth(): BluetoothState & BluetoothActions {
  const [device, setDevice] = useState<Device | null>(() => getPairedDevice());
  const [isPrinting, setIsPrinting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => subscribePaired(setDevice), []);

  const print = useCallback(async (bytes: Uint8Array) => {
    const dev = getPairedDevice();
    if (!dev) {
      setError('No printer connected');
      return;
    }
    setIsPrinting(true);
    setError(null);
    try {
      await printReceipt(dev, bytes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Print failed');
    } finally {
      setIsPrinting(false);
    }
  }, []);

  return {
    device,
    isConnected: device !== null,
    isPrinting,
    error,
    print,
  };
}
