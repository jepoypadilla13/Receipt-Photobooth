import React, { forwardRef, useImperativeHandle } from 'react';
import { View, Text, StyleSheet, ViewProps } from 'react-native';

type CameraFacing = 'front' | 'back';
type PictureOptions = { base64?: boolean; quality?: number };
type Picture = { uri: string; base64?: string; width: number; height: number };

type CameraViewHandle = {
  takePictureAsync: (opts?: PictureOptions) => Promise<Picture | null>;
};

type CameraViewProps = ViewProps & { facing?: CameraFacing };

export const CameraView = forwardRef<CameraViewHandle, CameraViewProps>(
  (props, ref) => {
    useImperativeHandle(ref, () => ({
      takePictureAsync: async () => ({
        uri: 'https://picsum.photos/seed/photobooth/640/480',
        base64: undefined,
        width: 640,
        height: 480,
      }),
    }));
    return (
      <View {...props} style={[styles.box, props.style]}>
        <Text style={styles.text}>Camera preview unavailable on web</Text>
        <Text style={styles.sub}>facing: {props.facing ?? 'front'}</Text>
      </View>
    );
  }
);

export function useCameraPermissions() {
  const permission = { granted: true, status: 'granted' as const };
  const request = async () => permission;
  return [permission, request] as const;
}

const styles = StyleSheet.create({
  box: {
    backgroundColor: '#111',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  text: {
    color: '#aaa',
    fontSize: 14,
  },
  sub: {
    color: '#555',
    fontSize: 12,
  },
});
