import { useCallback, useRef } from 'react';
import { StyleSheet, StatusBar, Linking } from 'react-native';
import Constants from 'expo-constants';
import { WebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Buffer } from 'buffer';
import {
  scanDevices,
  scanAndConnect,
  setPairedDevice,
  getPairedDevice,
  isPaired,
  printReceipt,
} from './lib/bluetooth';
import {
  listUsbDevices,
  connectUsbPrinter,
  disconnectUsb,
  isUsbConnected,
  printUsbBytes,
} from './lib/usb-printer';

const SERVER_URL = 'https://photobooth.jepoybiz.com';

// Installed into the WebView before any page script runs. Exposes a
// Promise-based BLE API the PWA can detect and call instead of Web Bluetooth
// (which Android System WebView doesn't support).
const BRIDGE_INIT = `
(function() {
  if (window.__NATIVE_BRIDGE__) return;
  var pending = new Map();
  function callNative(method, args) {
    return new Promise(function(resolve, reject) {
      var id = String(Date.now()) + '_' + Math.random().toString(36).slice(2);
      pending.set(id, { resolve: resolve, reject: reject });
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'bridge_call', id: id, method: method, args: args || {}
      }));
    });
  }
  window.__NATIVE_BRIDGE__ = {
    isNative: true,
    scan: function(timeoutMs) { return callNative('scan', { timeoutMs: timeoutMs || 10000 }); },
    connect: function(deviceId) { return callNative('connect', { deviceId: deviceId }); },
    disconnect: function() { return callNative('disconnect'); },
    printBytes: function(bytesBase64) { return callNative('print', { bytesBase64: bytesBase64 }); },
    isConnected: function() { return callNative('isConnected'); },
    getAppVersion: function() { return callNative('getAppVersion'); },
    openUrl: function(url) { return callNative('openUrl', { url: url }); },
    usbList: function() { return callNative('usbList'); },
    usbConnect: function(vendorId, productId) { return callNative('usbConnect', { vendorId: vendorId, productId: productId }); },
    usbDisconnect: function() { return callNative('usbDisconnect'); },
    usbIsConnected: function() { return callNative('usbIsConnected'); },
    usbPrintBytes: function(bytesBase64) { return callNative('usbPrint', { bytesBase64: bytesBase64 }); },
    _resolve: function(id, result) {
      var p = pending.get(id);
      if (p) { pending.delete(id); p.resolve(result); }
    },
    _reject: function(id, err) {
      var p = pending.get(id);
      if (p) { pending.delete(id); p.reject(new Error(err)); }
    }
  };
})();
true;
`;

type BridgeCall = {
  type: 'bridge_call';
  id: string;
  method:
    | 'scan' | 'connect' | 'disconnect' | 'print' | 'isConnected'
    | 'getAppVersion' | 'openUrl'
    | 'usbList' | 'usbConnect' | 'usbDisconnect' | 'usbIsConnected' | 'usbPrint';
  args: Record<string, unknown>;
};

export default function WebViewScreen() {
  const webviewRef = useRef<WebView>(null);

  const inject = useCallback((js: string) => {
    webviewRef.current?.injectJavaScript(js);
  }, []);

  const handleBridgeCall = useCallback(async (msg: BridgeCall) => {
    try {
      let result: unknown;
      switch (msg.method) {
        case 'scan': {
          const timeoutMs = Number(msg.args.timeoutMs) || 10000;
          result = await scanDevices(timeoutMs);
          break;
        }
        case 'connect': {
          const deviceId = String(msg.args.deviceId);
          const connected = await scanAndConnect(deviceId, () => {});
          await setPairedDevice(connected);
          result = { id: connected.id, name: connected.name };
          break;
        }
        case 'disconnect': {
          await setPairedDevice(null);
          result = true;
          break;
        }
        case 'print': {
          const device = getPairedDevice();
          if (!device) throw new Error('No printer connected');
          const bytes = new Uint8Array(Buffer.from(String(msg.args.bytesBase64), 'base64'));
          await printReceipt(device, bytes);
          result = true;
          break;
        }
        case 'isConnected': {
          result = isPaired();
          break;
        }
        case 'getAppVersion': {
          result = Constants.expoConfig?.version ?? '0.0.0';
          break;
        }
        case 'openUrl': {
          const url = String(msg.args.url);
          await Linking.openURL(url);
          result = true;
          break;
        }
        case 'usbList': {
          const devices = await listUsbDevices();
          result = devices;
          break;
        }
        case 'usbConnect': {
          const vendorId = Number(msg.args.vendorId);
          const productId = Number(msg.args.productId);
          await connectUsbPrinter(vendorId, productId);
          result = { vendorId, productId };
          break;
        }
        case 'usbDisconnect': {
          await disconnectUsb();
          result = true;
          break;
        }
        case 'usbIsConnected': {
          result = isUsbConnected();
          break;
        }
        case 'usbPrint': {
          const bytes = new Uint8Array(Buffer.from(String(msg.args.bytesBase64), 'base64'));
          await printUsbBytes(bytes);
          result = true;
          break;
        }
        default:
          throw new Error('Unknown bridge method: ' + msg.method);
      }
      inject(
        `window.__NATIVE_BRIDGE__._resolve(${JSON.stringify(msg.id)}, ${JSON.stringify(result)}); true;`
      );
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      inject(
        `window.__NATIVE_BRIDGE__._reject(${JSON.stringify(msg.id)}, ${JSON.stringify(errMsg)}); true;`
      );
    }
  }, [inject]);

  const handleMessage = useCallback((event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      if (msg && msg.type === 'bridge_call') handleBridgeCall(msg as BridgeCall);
    } catch {
      // Ignore malformed messages (e.g. existing PWA postMessage traffic).
    }
  }, [handleBridgeCall]);

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <StatusBar barStyle="light-content" />
      <WebView
        {...({
          ref: webviewRef,
          source: { uri: SERVER_URL },
          originWhitelist: ['*'],
          injectedJavaScriptBeforeContentLoaded: BRIDGE_INIT,
          onMessage: handleMessage,
          javaScriptEnabled: true,
          domStorageEnabled: true,
          allowsInlineMediaPlayback: true,
          mediaPlaybackRequiresUserAction: false,
          // Android-only — grants camera/mic permissions requested by the PWA.
          onPermissionRequest: (request: { grant: (r: string[]) => void; resources: string[] }) => {
            request.grant(request.resources);
          },
          style: styles.webview,
        } as WebViewProps)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  webview: { flex: 1, backgroundColor: '#000' },
});
