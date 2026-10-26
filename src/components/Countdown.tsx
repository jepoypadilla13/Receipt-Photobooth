import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { colors, type as typeTokens } from '../theme';

type Props = {
  count: number;
  onDone: () => void;
};

export default function Countdown({ count, onDone }: Props) {
  const [current, setCurrent] = useState(count);
  const scale = useRef(new Animated.Value(1.6)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const ringScale = useRef(new Animated.Value(0)).current;
  const ringOpacity = useRef(new Animated.Value(0.6)).current;

  useEffect(() => {
    let remaining = count;
    setCurrent(remaining);

    function tick() {
      scale.setValue(1.6);
      opacity.setValue(0);
      ringScale.setValue(0.4);
      ringOpacity.setValue(0.7);

      Animated.parallel([
        Animated.timing(scale, {
          toValue: 1,
          duration: 320,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: 220,
          useNativeDriver: true,
        }),
        Animated.timing(ringScale, {
          toValue: 1.4,
          duration: 900,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(ringOpacity, {
          toValue: 0,
          duration: 900,
          useNativeDriver: true,
        }),
      ]).start();

      setTimeout(() => {
        remaining -= 1;
        if (remaining <= 0) {
          onDone();
        } else {
          setCurrent(remaining);
          tick();
        }
      }, 900);
    }

    tick();
  }, []);

  return (
    <View style={styles.overlay} pointerEvents="none">
      <Animated.View
        style={[
          styles.ring,
          { opacity: ringOpacity, transform: [{ scale: ringScale }] },
        ]}
      />
      <Animated.Text
        style={[
          styles.number,
          { opacity, transform: [{ scale }] },
        ]}
      >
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
    ...typeTokens.display,
    fontSize: 220,
    color: colors.textPrimary,
    textShadowColor: 'rgba(0,0,0,0.4)',
    textShadowOffset: { width: 0, height: 4 },
    textShadowRadius: 12,
  },
  ring: {
    position: 'absolute',
    width: 260,
    height: 260,
    borderRadius: 130,
    borderWidth: 3,
    borderColor: colors.textPrimary,
  },
});
