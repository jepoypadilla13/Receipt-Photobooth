import { useState, useCallback, useRef } from 'react';
import { Device } from 'react-native-ble-plx';
import { scanAndConnect, printReceipt, stopScan } from '../lib/bluetooth';

type BluetoothState = {
  device: Device | null;
  isConnected: boolean;
  isScanning: boolean;
  isPrinting: boolean;
  error: string | null;
};

type BluetoothActions = {
  scan: (deviceId: string, onFound?: (device: Device) => void) => Promise<Device | null>;
  disconnect: () => Promise<void>;
  print: (bytes: Uint8Array) => Promise<void>;
};

export function useBluetooth(): BluetoothState & BluetoothActions {
  const [state, setState] = useState<BluetoothState>({
    device: null,
    isConnected: false,
    isScanning: false,
    isPrinting: false,
    error: null,
  });

  const deviceRef = useRef<Device | null>(null);

  const scan = useCallback(async (
    deviceId: string,
    onFound?: (device: Device) => void
  ): Promise<Device | null> => {
    setState(prev => ({ ...prev, isScanning: true, error: null }));
    try {
      const found = await scanAndConnect(deviceId, onFound ?? (() => {}));
      deviceRef.current = found;
      setState(prev => ({ ...prev, isScanning: false, device: found, isConnected: true }));
      return found;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Scan failed';
      setState(prev => ({ ...prev, isScanning: false, error: msg }));
      return null;
    }
  }, []);

  const disconnect = useCallback(async () => {
    stopScan();
    if (deviceRef.current) {
      try {
        await deviceRef.current.cancelConnection();
      } catch {}
      deviceRef.current = null;
    }
    setState(prev => ({ ...prev, device: null, isConnected: false }));
  }, []);

  const print = useCallback(async (bytes: Uint8Array) => {
    const dev = deviceRef.current ?? state.device;
    if (!dev) {
      setState(prev => ({ ...prev, error: 'No printer connected' }));
      return;
    }
    setState(prev => ({ ...prev, isPrinting: true, error: null }));
    try {
      await printReceipt(dev, bytes);
      setState(prev => ({ ...prev, isPrinting: false }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Print failed';
      setState(prev => ({ ...prev, isPrinting: false, error: msg }));
    }
  }, [state.device]);

  return { ...state, scan, disconnect, print };
}
