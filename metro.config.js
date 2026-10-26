const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

const webStubs = {
  'react-native-ble-plx': path.resolve(__dirname, 'src/lib/ble-plx-web-stub.ts'),
  'react-native-webview': path.resolve(__dirname, 'src/lib/webview-web-stub.tsx'),
  'expo-camera': path.resolve(__dirname, 'src/lib/expo-camera-web-stub.tsx'),
  'react-native-earl-thermal-printer': path.resolve(__dirname, 'src/lib/earl-thermal-web-stub.ts'),
};

const originalResolveRequest = config.resolver.resolveRequest;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web' && webStubs[moduleName]) {
    return context.resolveRequest(context, webStubs[moduleName], platform);
  }
  if (originalResolveRequest) {
    return originalResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
