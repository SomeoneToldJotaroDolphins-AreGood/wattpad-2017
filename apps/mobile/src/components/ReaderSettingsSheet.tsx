import { useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Sun, X } from "lucide-react-native";
import { TOKENS } from "../theme/tokens";
import type { ReaderThemeKey } from "../theme/tokens";
import {
  useReaderStore,
  type ReaderFontKey,
  type ReaderLineSpacing,
  type ReaderMode,
} from "../store/useReaderStore";

export interface ReaderSettingsSheetProps {
  visible: boolean;
  onClose: () => void;
}

const THEME_SWATCHES: { key: ReaderThemeKey; label: string; bg: string; text: string }[] = [
  { key: "light", label: "WHITE", bg: TOKENS.colors.readerLightBg, text: TOKENS.colors.readerLightText },
  { key: "sepia", label: "SEPIA", bg: TOKENS.colors.readerSepiaBg, text: TOKENS.colors.readerSepiaText },
  { key: "night", label: "NIGHT", bg: TOKENS.colors.readerOledBg, text: TOKENS.colors.readerNightText },
];

const FONT_OPTIONS: { key: ReaderFontKey; label: string }[] = [
  { key: "georgia", label: "Georgia" },
  { key: "merriweather", label: "Book Serif" },
  { key: "system", label: "System" },
  { key: "mono", label: "Mono" },
];

const SPACING_OPTIONS: { key: ReaderLineSpacing; label: string }[] = [
  { key: "compact", label: "COMPACT" },
  { key: "normal", label: "NORMAL" },
  { key: "relaxed", label: "RELAXED" },
];

const MODE_OPTIONS: { key: ReaderMode; label: string }[] = [
  { key: "scroll", label: "SCROLLING" },
  { key: "paging", label: "PAGING" },
];

export function ReaderSettingsSheet({ visible, onClose }: ReaderSettingsSheetProps) {
  const insets = useSafeAreaInsets();
  const theme = useReaderStore((s) => s.theme);
  const oledNight = useReaderStore((s) => s.oledNight);
  const fontFamily = useReaderStore((s) => s.fontFamily);
  const fontSize = useReaderStore((s) => s.fontSize);
  const lineSpacing = useReaderStore((s) => s.lineSpacing);
  const brightness = useReaderStore((s) => s.brightness);
  const readingMode = useReaderStore((s) => s.readingMode);
  const setTheme = useReaderStore((s) => s.setTheme);
  const setOledNight = useReaderStore((s) => s.setOledNight);
  const setFontFamily = useReaderStore((s) => s.setFontFamily);
  const stepFontSize = useReaderStore((s) => s.stepFontSize);
  const setLineSpacing = useReaderStore((s) => s.setLineSpacing);
  const setBrightness = useReaderStore((s) => s.setBrightness);
  const setReadingMode = useReaderStore((s) => s.setReadingMode);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.dismissArea} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <View style={styles.header}>
            <Text style={styles.title}>Reading Settings</Text>
            <Pressable onPress={onClose} hitSlop={10}>
              <X size={20} color={TOKENS.colors.textPrimary} />
            </Pressable>
          </View>

          <ScrollView style={styles.body} showsVerticalScrollIndicator={false}>
            <Text style={styles.sectionLabel}>THEME</Text>
            <View style={styles.swatchRow}>
              {THEME_SWATCHES.map((swatch) => {
                const active = theme === swatch.key;
                return (
                  <Pressable
                    key={swatch.key}
                    style={[
                      styles.swatch,
                      { backgroundColor: swatch.bg, borderColor: active ? TOKENS.colors.completedTeal : TOKENS.colors.borderButton },
                      active && styles.swatchActive,
                    ]}
                    onPress={() => setTheme(swatch.key)}
                  >
                    <Text style={[styles.swatchLabel, { color: swatch.text }]}>{swatch.label}</Text>
                  </Pressable>
                );
              })}
            </View>
            {theme === "night" ? (
              <Pressable style={styles.toggleRow} onPress={() => setOledNight(!oledNight)}>
                <View style={[styles.checkbox, oledNight && styles.checkboxActive]}>
                  {oledNight ? <View style={styles.checkboxDot} /> : null}
                </View>
                <Text style={styles.toggleLabel}>Pure black (OLED) night background</Text>
              </Pressable>
            ) : null}

            <Text style={styles.sectionLabel}>FONT</Text>
            <View style={styles.optionRow}>
              {FONT_OPTIONS.map((option) => (
                <Pressable
                  key={option.key}
                  style={[styles.optionChip, fontFamily === option.key && styles.optionChipActive]}
                  onPress={() => setFontFamily(option.key)}
                >
                  <Text
                    style={[
                      styles.optionChipLabel,
                      fontFamily === option.key && styles.optionChipLabelActive,
                    ]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.sizeRow}>
              <Pressable
                style={styles.sizeButton}
                onPress={() => stepFontSize(-1)}
                accessibilityLabel="Decrease font size"
              >
                <Text style={styles.sizeButtonLabel}>Aa−</Text>
              </Pressable>
              <Text style={styles.sizeValue}>{fontSize}px</Text>
              <Pressable
                style={styles.sizeButton}
                onPress={() => stepFontSize(1)}
                accessibilityLabel="Increase font size"
              >
                <Text style={styles.sizeButtonLabel}>Aa+</Text>
              </Pressable>
            </View>

            <Text style={styles.sectionLabel}>LINE SPACING</Text>
            <View style={styles.optionRow}>
              {SPACING_OPTIONS.map((option) => (
                <Pressable
                  key={option.key}
                  style={[styles.optionChip, lineSpacing === option.key && styles.optionChipActive]}
                  onPress={() => setLineSpacing(option.key)}
                >
                  <Text
                    style={[
                      styles.optionChipLabel,
                      lineSpacing === option.key && styles.optionChipLabelActive,
                    ]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.sectionLabel}>BRIGHTNESS</Text>
            <BrightnessSlider value={brightness} onChange={setBrightness} />

            <Text style={styles.sectionLabel}>READING MODE</Text>
            <View style={styles.optionRow}>
              {MODE_OPTIONS.map((option) => (
                <Pressable
                  key={option.key}
                  style={[styles.modeButton, readingMode === option.key && styles.optionChipActive]}
                  onPress={() => setReadingMode(option.key)}
                >
                  <Text
                    style={[
                      styles.optionChipLabel,
                      readingMode === option.key && styles.optionChipLabelActive,
                    ]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function BrightnessSlider({
  value,
  onChange,
}: {
  value: number;
  onChange: (value: number) => void;
}) {
  const [trackWidth, setTrackWidth] = useState(0);
  const applyTouch = (locationX: number): void => {
    if (trackWidth <= 0) return;
    const next = Math.max(0.1, Math.min(1, locationX / trackWidth));
    onChange(Math.round(next * 100) / 100);
  };
  const fillPercent = Math.max(0, Math.min(1, value)) * 100;

  return (
    <View style={styles.sliderRow}>
      <Sun size={16} color={TOKENS.colors.textSecondary} />
      <View
        style={styles.sliderTrack}
        onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={(event) => applyTouch(event.nativeEvent.locationX)}
        onResponderMove={(event) => applyTouch(event.nativeEvent.locationX)}
      >
        <View style={styles.sliderRail} />
        <View style={[styles.sliderFill, { width: `${fillPercent}%` }]} />
        <View style={[styles.sliderThumb, { left: `${fillPercent}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
  },
  dismissArea: {
    flex: 1,
  },
  sheet: {
    backgroundColor: TOKENS.colors.bgChip,
    borderTopWidth: 1,
    borderTopColor: "#DDDDDD",
    maxHeight: "78%",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: TOKENS.colors.bgPrimary,
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: "#DDDDDD",
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
  },
  body: {
    paddingHorizontal: 16,
  },
  sectionLabel: {
    ...TOKENS.typography.subTabLabel,
    color: TOKENS.colors.readerLightSecondary,
    marginTop: 18,
    marginBottom: 10,
  },
  swatchRow: {
    flexDirection: "row",
    gap: 10,
  },
  swatch: {
    flex: 1,
    height: 44,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  swatchActive: {
    borderWidth: 2,
  },
  swatchLabel: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.6,
  },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 12,
  },
  checkbox: {
    width: 16,
    height: 16,
    borderRadius: 3,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderButton,
    backgroundColor: TOKENS.colors.bgPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxActive: {
    borderColor: TOKENS.colors.completedTeal,
  },
  checkboxDot: {
    width: 8,
    height: 8,
    borderRadius: 2,
    backgroundColor: TOKENS.colors.completedTeal,
  },
  toggleLabel: {
    fontSize: 13,
    color: TOKENS.colors.textPrimary,
  },
  optionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  optionChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderButton,
    backgroundColor: TOKENS.colors.bgPrimary,
  },
  optionChipActive: {
    borderColor: TOKENS.colors.completedTeal,
    backgroundColor: "#E8F8F8",
  },
  optionChipLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: TOKENS.colors.readerLightSecondary,
    letterSpacing: 0.3,
  },
  optionChipLabelActive: {
    color: TOKENS.colors.tealDark,
  },
  sizeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 20,
    marginTop: 14,
  },
  sizeButton: {
    width: 72,
    height: 40,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderButton,
    backgroundColor: TOKENS.colors.bgPrimary,
    alignItems: "center",
    justifyContent: "center",
  },
  sizeButtonLabel: {
    fontSize: 15,
    fontWeight: "600",
    color: TOKENS.colors.textPrimary,
  },
  sizeValue: {
    fontSize: 14,
    fontWeight: "600",
    color: TOKENS.colors.textSecondary,
    minWidth: 48,
    textAlign: "center",
  },
  sliderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 6,
  },
  sliderTrack: {
    flex: 1,
    height: 24,
    justifyContent: "center",
  },
  sliderRail: {
    height: 3,
    borderRadius: 2,
    backgroundColor: TOKENS.colors.progressTrackLight,
  },
  sliderFill: {
    position: "absolute",
    left: 0,
    height: 3,
    borderRadius: 2,
    backgroundColor: TOKENS.colors.brandOrange,
  },
  sliderThumb: {
    position: "absolute",
    width: 16,
    height: 16,
    marginLeft: -8,
    borderRadius: 8,
    backgroundColor: TOKENS.colors.brandOrange,
  },
  modeButton: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderButton,
    backgroundColor: TOKENS.colors.bgPrimary,
    alignItems: "center",
  },
});
