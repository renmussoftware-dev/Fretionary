import React from 'react';
import type { StyleProp, TextStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

// The app's small icon vocabulary. These replace the emoji and text glyphs
// (lock, play, pause, heart, close) that rendered differently on every
// platform and OS version.
const NAMES = {
  lock: 'lock-closed',
  play: 'play',
  pause: 'pause',
  stop: 'stop',
  heart: 'heart',
  close: 'close',
  flame: 'flame',
  chevronDown: 'chevron-down',
} as const;

export type IconName = keyof typeof NAMES;

interface Props {
  name: IconName;
  size: number;
  // Leave unset inside a <Text> to take that text's color.
  color?: string;
  style?: StyleProp<TextStyle>;
}

export default function Icon({ name, size, color, style }: Props) {
  return <Ionicons name={NAMES[name]} size={size} color={color} style={style} />;
}
