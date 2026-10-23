import React, { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';

type Props = {
  count: number;
  onDone: () => void;
};

export default function Countdown({ count, onDone }: Props) {
  const [current, setCurrent] = useState(count);
  const scale = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let remaining = count;
    setCurrent(remaining);

    function tick() {
      scale.setValue(1.4);
      Animated.timing(scale, {
        toValue: 1,
        duration: 700,
        useNativeDriver: true,
      }).start(() => {
        remaining -= 1;
        if (remaining <= 0) {
          onDone();
        } else {
          setCurrent(remaining);
          tick();
        }
      });
    }

    tick();
  }, []);

  return (
    <View style={styles.overlay}>
      <Animated.Text style={[styles.number, { transform: [{ scale }] }]}>
        {current}
      </Animated.Text>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  number: {
    fontSize: 180,
    fontWeight: '700',
    color: '#ffffff',
  },
});
