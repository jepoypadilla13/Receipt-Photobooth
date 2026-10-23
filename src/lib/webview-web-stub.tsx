import React from 'react';
import { View, Text, StyleSheet } from 'react-native';

export function WebView(_props: unknown) {
  return (
    <View style={styles.box}>
      <Text style={styles.text}>WebView unavailable in web preview</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    padding: 8,
    backgroundColor: '#222',
  },
  text: {
    color: '#888',
    fontSize: 11,
  },
});

export default { WebView };
