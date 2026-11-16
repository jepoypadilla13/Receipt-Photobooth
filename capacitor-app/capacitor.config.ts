import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.sulyap.photobooth',
  appName: 'Sulyap Photobooth',
  webDir: 'www',
  android: {
    // Allow cleartext traffic to reach the Hetzner API server over LAN/hotspot.
    allowMixedContent: true,
  },
  server: {
    // Let the app load from bundled assets; API calls use window.PHOTOBOOTH_API_BASE.
    androidScheme: 'https',
  },
};

export default config;
