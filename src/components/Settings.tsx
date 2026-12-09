import React from 'react';
import { View, Text } from 'react-native';
import PillSelector from './PillSelector';
import {
  SPACE, makeStyles,
  setThemeName, useThemeName, type ThemeName,
} from '../constants/theme';
import { useStore } from '../store/useStore';

const THEME_OPTIONS = [
  { label: 'Dark', value: 'dark' },
  { label: 'Light', value: 'light' },
];

const HAND_OPTIONS = [
  { label: 'Right-handed', value: 'right' },
  { label: 'Left-handed', value: 'left' },
];

const USAGE_OPTIONS = [
  { label: 'Share', value: 'on' },
  { label: "Don't share", value: 'off' },
];

/**
 * App-wide settings, shown in Tools → Settings. Only things that apply to
 * the whole app live here. Controls for one screen stay on that screen:
 * note labels, label size and fret range on the Fretboard, the practice
 * reminder on Progress.
 */
export default function Settings() {
  const styles = useStyles();
  const themeName = useThemeName();
  const leftHanded = useStore(s => s.leftHanded);
  const setLeftHanded = useStore(s => s.setLeftHanded);
  const shareUsageData = useStore(s => s.shareUsageData);
  const setShareUsageData = useStore(s => s.setShareUsageData);

  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        <PillSelector label="Appearance" options={THEME_OPTIONS} value={themeName}
          onChange={v => v && setThemeName(v as ThemeName)} allowDeselect={false} />
      </View>

      <View style={styles.card}>
        <PillSelector label="Playing hand" options={HAND_OPTIONS} value={leftHanded ? 'left' : 'right'}
          onChange={v => v && setLeftHanded(v === 'left')} allowDeselect={false} />
        <Text style={styles.note}>
          Left-handed mirrors every neck and chord box. It does not change the Maps diagrams you draw yourself.
        </Text>
      </View>

      {/* Anonymous usage events only (utils/track.ts): which features get
          used, never anything typed or identifying. */}
      <View style={styles.card}>
        <PillSelector label="Anonymous usage data" options={USAGE_OPTIONS} value={shareUsageData ? 'on' : 'off'}
          onChange={v => v && setShareUsageData(v === 'on')} allowDeselect={false} />
        <Text style={styles.note}>
          Lets Fretionary see which features get used, with no name, email or anything you type. Choose Don't share to send nothing.
        </Text>
      </View>

      <Text style={styles.footer}>
        Note labels, label size and fret range are on the Fretboard tab. The daily reminder is at the bottom of the Progress tab.
      </Text>
    </View>
  );
}

const useStyles = makeStyles(COLORS => ({
  wrap: { gap: SPACE.lg },
  card: {
    paddingBottom: SPACE.lg,
    borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  note: {
    fontSize: 12, color: COLORS.textMuted, lineHeight: 18,
    paddingHorizontal: SPACE.lg, marginTop: SPACE.sm,
  },
  footer: {
    fontSize: 12, color: COLORS.textFaint, lineHeight: 18,
    paddingHorizontal: SPACE.lg,
  },
}));
