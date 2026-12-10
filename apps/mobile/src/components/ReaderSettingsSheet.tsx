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
  type ReaderMargin,
  type ReaderMode,
  type ReaderParagraphSpacing,
  type ReaderTextAlign,
} from "../store/useReaderStore";
import { resolveReaderFontFamily } from "./ReaderParagraph";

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

const ALIGN_OPTIONS: { key: ReaderTextAlign; label: string }[] = [
  { key: "left", label: "LEFT" },
  { key: "justify", label: "JUSTIFY" },
];

const SPACING_OPTIONS: { key: ReaderLineSpacing; label: string }[] = [
  { key: "compact", label: "COMPACT" },
  { key: "normal", label: "NORMAL" },
  { key: "relaxed", label: "RELAXED" },
];

const PARAGRAPH_SPACING_OPTIONS: { key: ReaderParagraphSpacing; label: string }[] = [
  { key: "compact", label: "COMPACT" },
  { key: "normal", label: "NORMAL" },
  { key: "wide", label: "WIDE" },
];

const MARGIN_OPTIONS: { key: ReaderMargin; label: string }[] = [
  { key: "narrow", label: "NARROW" },
  { key: "normal", label: "NORMAL" },
  { key: "wide", label: "WIDE" },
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
  const textAlign = useReaderStore((s) => s.textAlign);
  const margins = useReaderStore((s) => s.margins);
  const paragraphSpacing = useReaderStore((s) => s.paragraphSpacing);
  const paragraphIndent = useReaderStore((s) => s.paragraphIndent);
  const useSystemBrightness = useReaderStore((s) => s.useSystemBrightness);
  const brightness = useReaderStore((s) => s.brightness);
  const readingMode = useReaderStore((s) => s.readingMode);
  const pagingEdgeTaps = useReaderStore((s) => s.pagingEdgeTaps);
  const showInlineComments = useReaderStore((s) => s.showInlineComments);
  const autoExpandNotes = useReaderStore((s) => s.autoExpandNotes);

  const setTheme = useReaderStore((s) => s.setTheme);
  const setOledNight = useReaderStore((s) => s.setOledNight);
  const setFontFamily = useReaderStore((s) => s.setFontFamily);
  const stepFontSize = useReaderStore((s) => s.stepFontSize);
  const setLineSpacing = useReaderStore((s) => s.setLineSpacing);
  const setTextAlign = useReaderStore((s) => s.setTextAlign);
  const setMargins = useReaderStore((s) => s.setMargins);
  const setParagraphSpacing = useReaderStore((s) => s.setParagraphSpacing);
  const setParagraphIndent = useReaderStore((s) => s.setParagraphIndent);
  const setUseSystemBrightness = useReaderStore((s) => s.setUseSystemBrightness);
  const setBrightness = useReaderStore((s) => s.setBrightness);
  const setReadingMode = useReaderStore((s) => s.setReadingMode);
  const setPagingEdgeTaps = useReaderStore((s) => s.setPagingEdgeTaps);
  const setShowInlineComments = useReaderStore((s) => s.setShowInlineComments);
  const setAutoExpandNotes = useReaderStore((s) => s.setAutoExpandNotes);
  const resetDefaults = useReaderStore((s) => s.resetDefaults);

  const isNight = theme === "night";
  const surface = {
    sheetBg: isNight ? (oledNight ? "#0B0B0B" : "#181818") : TOKENS.colors.bgChip,
    headerBg: isNight ? (oledNight ? "#141414" : "#222222") : TOKENS.colors.bgPrimary,
    chipBg: isNight ? (oledNight ? "#141414" : "#222222") : TOKENS.colors.bgPrimary,
    border: isNight ? "#3A3A3A" : TOKENS.colors.borderButton,
    headerBorder: isNight ? "#3A3A3A" : "#DDDDDD",
    textPrimary: isNight ? "#E2E2E2" : TOKENS.colors.textPrimary,
    textSecondary: isNight ? "#A8A8A8" : TOKENS.colors.readerLightSecondary,
    activeChipBg: isNight ? "#103435" : "#E8F8F8",
    activeChipText: isNight ? "#4FD1D1" : TOKENS.colors.tealDark,
    railBg: isNight ? "#383838" : TOKENS.colors.progressTrackLight,
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.dismissArea} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: surface.sheetBg,
              borderTopColor: surface.headerBorder,
              paddingBottom: Math.max(insets.bottom, 12),
            },
          ]}
        >
          <View
            style={[
              styles.header,
              {
                backgroundColor: surface.headerBg,
                borderBottomColor: surface.headerBorder,
              },
            ]}
          >
            <Text style={[styles.title, { color: surface.textPrimary }]}>
              Reading Settings
            </Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close reading settings">
              <X size={20} color={surface.textPrimary} />
            </Pressable>
          </View>

          <ScrollView style={styles.body} showsVerticalScrollIndicator={false}>
            <Text style={[styles.sectionLabel, { color: surface.textSecondary }]}>
              THEME
            </Text>
            <View style={styles.swatchRow}>
              {THEME_SWATCHES.map((swatch) => {
                const active = theme === swatch.key;
                return (
                  <Pressable
                    key={swatch.key}
                    style={[
                      styles.swatch,
                      {
                        backgroundColor: swatch.bg,
                        borderColor: active ? TOKENS.colors.completedTeal : surface.border,
                      },
                      active && styles.swatchActive,
                    ]}
                    onPress={() => setTheme(swatch.key)}
                  >
                    <Text style={[styles.swatchLabel, { color: swatch.text }]}>
                      {swatch.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {isNight ? (
              <CheckboxRow
                label="Pure black (OLED) night background"
                checked={oledNight}
                onToggle={() => setOledNight(!oledNight)}
                surface={surface}
              />
            ) : null}

            <Text style={[styles.sectionLabel, { color: surface.textSecondary }]}>
              FONT
            </Text>
            <View style={styles.optionRow}>
              {FONT_OPTIONS.map((option) => {
                const active = fontFamily === option.key;
                return (
                  <Pressable
                    key={option.key}
                    style={[
                      styles.optionChip,
                      {
                        backgroundColor: active ? surface.activeChipBg : surface.chipBg,
                        borderColor: active ? TOKENS.colors.completedTeal : surface.border,
                      },
                    ]}
                    onPress={() => setFontFamily(option.key)}
                  >
                    <Text
                      style={[
                        styles.optionChipLabel,
                        {
                          color: active ? surface.activeChipText : surface.textSecondary,
                          fontFamily: resolveReaderFontFamily(option.key),
                        },
                      ]}
                    >
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.sizeRow}>
              <Pressable
                style={[
                  styles.sizeButton,
                  { backgroundColor: surface.chipBg, borderColor: surface.border },
                ]}
                onPress={() => stepFontSize(-1)}
                accessibilityLabel="Decrease font size"
              >
                <Text style={[styles.sizeButtonLabel, { color: surface.textPrimary }]}>
                  Aa−
                </Text>
              </Pressable>
              <Text style={[styles.sizeValue, { color: surface.textSecondary }]}>
                {fontSize}px
              </Text>
              <Pressable
                style={[
                  styles.sizeButton,
                  { backgroundColor: surface.chipBg, borderColor: surface.border },
                ]}
                onPress={() => stepFontSize(1)}
                accessibilityLabel="Increase font size"
              >
                <Text style={[styles.sizeButtonLabel, { color: surface.textPrimary }]}>
                  Aa+
                </Text>
              </Pressable>
            </View>

            <Text style={[styles.sectionLabel, { color: surface.textSecondary }]}>
              ALIGNMENT
            </Text>
            <View style={styles.optionRow}>
              {ALIGN_OPTIONS.map((option) => {
                const active = textAlign === option.key;
                return (
                  <Pressable
                    key={option.key}
                    style={[
                      styles.modeButton,
                      {
                        backgroundColor: active ? surface.activeChipBg : surface.chipBg,
                        borderColor: active ? TOKENS.colors.completedTeal : surface.border,
                      },
                    ]}
                    onPress={() => setTextAlign(option.key)}
                  >
                    <Text
                      style={[
                        styles.optionChipLabel,
                        { color: active ? surface.activeChipText : surface.textSecondary },
                      ]}
                    >
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={[styles.sectionLabel, { color: surface.textSecondary }]}>
              LINE SPACING
            </Text>
            <View style={styles.optionRow}>
              {SPACING_OPTIONS.map((option) => {
                const active = lineSpacing === option.key;
                return (
                  <Pressable
                    key={option.key}
                    style={[
                      styles.modeButton,
                      {
                        backgroundColor: active ? surface.activeChipBg : surface.chipBg,
                        borderColor: active ? TOKENS.colors.completedTeal : surface.border,
                      },
                    ]}
                    onPress={() => setLineSpacing(option.key)}
                  >
                    <Text
                      style={[
                        styles.optionChipLabel,
                        { color: active ? surface.activeChipText : surface.textSecondary },
                      ]}
                    >
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={[styles.sectionLabel, { color: surface.textSecondary }]}>
              PARAGRAPH SPACING
            </Text>
            <View style={styles.optionRow}>
              {PARAGRAPH_SPACING_OPTIONS.map((option) => {
                const active = paragraphSpacing === option.key;
                return (
                  <Pressable
                    key={option.key}
                    style={[
                      styles.modeButton,
                      {
                        backgroundColor: active ? surface.activeChipBg : surface.chipBg,
                        borderColor: active ? TOKENS.colors.completedTeal : surface.border,
                      },
                    ]}
                    onPress={() => setParagraphSpacing(option.key)}
                  >
                    <Text
                      style={[
                        styles.optionChipLabel,
                        { color: active ? surface.activeChipText : surface.textSecondary },
                      ]}
                    >
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <CheckboxRow
              label="First-line paragraph indent"
              checked={paragraphIndent}
              onToggle={() => setParagraphIndent(!paragraphIndent)}
              surface={surface}
            />

            <Text style={[styles.sectionLabel, { color: surface.textSecondary }]}>
              PAGE MARGINS
            </Text>
            <View style={styles.optionRow}>
              {MARGIN_OPTIONS.map((option) => {
                const active = margins === option.key;
                return (
                  <Pressable
                    key={option.key}
                    style={[
                      styles.modeButton,
                      {
                        backgroundColor: active ? surface.activeChipBg : surface.chipBg,
                        borderColor: active ? TOKENS.colors.completedTeal : surface.border,
                      },
                    ]}
                    onPress={() => setMargins(option.key)}
                  >
                    <Text
                      style={[
                        styles.optionChipLabel,
                        { color: active ? surface.activeChipText : surface.textSecondary },
                      ]}
                    >
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={[styles.sectionLabel, { color: surface.textSecondary }]}>
              BRIGHTNESS
            </Text>
            <CheckboxRow
              label="Use system brightness"
              checked={useSystemBrightness}
              onToggle={() => setUseSystemBrightness(!useSystemBrightness)}
              surface={surface}
              compactTop
            />
            <BrightnessSlider
              value={brightness}
              useSystem={useSystemBrightness}
              onChange={setBrightness}
              iconColor={surface.textSecondary}
              railColor={surface.railBg}
              valueColor={surface.textSecondary}
            />

            <Text style={[styles.sectionLabel, { color: surface.textSecondary }]}>
              READING MODE
            </Text>
            <View style={styles.optionRow}>
              {MODE_OPTIONS.map((option) => {
                const active = readingMode === option.key;
                return (
                  <Pressable
                    key={option.key}
                    style={[
                      styles.modeButton,
                      {
                        backgroundColor: active ? surface.activeChipBg : surface.chipBg,
                        borderColor: active ? TOKENS.colors.completedTeal : surface.border,
                      },
                    ]}
                    onPress={() => setReadingMode(option.key)}
                  >
                    <Text
                      style={[
                        styles.optionChipLabel,
                        { color: active ? surface.activeChipText : surface.textSecondary },
                      ]}
                    >
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {readingMode === "paging" ? (
              <>
                <CheckboxRow
                  label="Tap screen edges to turn pages"
                  checked={pagingEdgeTaps}
                  onToggle={() => setPagingEdgeTaps(!pagingEdgeTaps)}
                  surface={surface}
                />
                <Text style={[styles.modeHint, { color: surface.textSecondary }]}>
                  Swipe horizontally or use the bottom arrows anytime. Tapping the page opens reader options.
                </Text>
              </>
            ) : null}

            <Text style={[styles.sectionLabel, { color: surface.textSecondary }]}>
              READING OPTIONS
            </Text>
            <CheckboxRow
              label="Show inline comment bubbles"
              checked={showInlineComments}
              onToggle={() => setShowInlineComments(!showInlineComments)}
              surface={surface}
              compactTop
            />
            <CheckboxRow
              label="Auto-expand author notes"
              checked={autoExpandNotes}
              onToggle={() => setAutoExpandNotes(!autoExpandNotes)}
              surface={surface}
            />

            <Pressable
              style={[
                styles.resetButton,
                { backgroundColor: surface.chipBg, borderColor: surface.border },
              ]}
              onPress={resetDefaults}
            >
              <Text style={[styles.resetButtonLabel, { color: surface.textSecondary }]}>
                RESET TO DEFAULTS
              </Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

interface SurfacePalette {
  chipBg: string;
  border: string;
  textPrimary: string;
}

function CheckboxRow({
  label,
  checked,
  onToggle,
  surface,
  compactTop = false,
}: {
  label: string;
  checked: boolean;
  onToggle: () => void;
  surface: SurfacePalette;
  compactTop?: boolean;
}) {
  return (
    <Pressable
      style={[styles.toggleRow, compactTop && styles.toggleRowCompact]}
      onPress={onToggle}
    >
      <View
        style={[
          styles.checkbox,
          { backgroundColor: surface.chipBg, borderColor: surface.border },
          checked && styles.checkboxActive,
        ]}
      >
        {checked ? <View style={styles.checkboxDot} /> : null}
      </View>
      <Text style={[styles.toggleLabel, { color: surface.textPrimary }]}>
        {label}
      </Text>
    </Pressable>
  );
}

function BrightnessSlider({
  value,
  useSystem,
  onChange,
  iconColor,
  railColor,
  valueColor,
}: {
  value: number;
  useSystem: boolean;
  onChange: (value: number) => void;
  iconColor: string;
  railColor: string;
  valueColor: string;
}) {
  const [trackWidth, setTrackWidth] = useState(0);
  const applyTouch = (locationX: number): void => {
    if (trackWidth <= 0) return;
    const next = Math.max(0.1, Math.min(1, locationX / trackWidth));
    onChange(Math.round(next * 100) / 100);
  };
  const fillPercent = Math.max(0, Math.min(1, value)) * 100;

  return (
    <View style={[styles.sliderRow, useSystem && styles.sliderDimmed]}>
      <Sun size={16} color={iconColor} />
      <View
        style={styles.sliderTrack}
        onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(event) => applyTouch(event.nativeEvent.locationX)}
        onResponderMove={(event) => applyTouch(event.nativeEvent.locationX)}
      >
        <View
          style={[styles.sliderRail, { backgroundColor: railColor }]}
          pointerEvents="none"
        />
        <View
          style={[styles.sliderFill, { width: `${fillPercent}%` }]}
          pointerEvents="none"
        />
        <View
          style={[styles.sliderThumb, { left: `${fillPercent}%` }]}
          pointerEvents="none"
        />
      </View>
      <Text style={[styles.brightnessLabel, { color: valueColor }]}>
        {useSystem ? "Auto" : `${Math.round(fillPercent)}%`}
      </Text>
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
    borderTopWidth: 1,
    maxHeight: "82%",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: 1,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
  },
  body: {
    paddingHorizontal: 16,
  },
  sectionLabel: {
    ...TOKENS.typography.subTabLabel,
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
  toggleRowCompact: {
    marginTop: 2,
    marginBottom: 6,
  },
  checkbox: {
    width: 16,
    height: 16,
    borderRadius: 3,
    borderWidth: 1,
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
  },
  optionChipLabel: {
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.3,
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
    alignItems: "center",
    justifyContent: "center",
  },
  sizeButtonLabel: {
    fontSize: 15,
    fontWeight: "600",
  },
  sizeValue: {
    fontSize: 14,
    fontWeight: "600",
    minWidth: 48,
    textAlign: "center",
  },
  sliderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 6,
  },
  sliderDimmed: {
    opacity: 0.55,
  },
  sliderTrack: {
    flex: 1,
    height: 24,
    justifyContent: "center",
  },
  sliderRail: {
    height: 3,
    borderRadius: 2,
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
  brightnessLabel: {
    fontSize: 12,
    fontWeight: "600",
    minWidth: 36,
    textAlign: "right",
  },
  modeButton: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    alignItems: "center",
  },
  modeHint: {
    fontSize: 11,
    lineHeight: 15,
    marginTop: 4,
    paddingLeft: 24,
  },
  resetButton: {
    marginTop: 22,
    marginBottom: 16,
    paddingVertical: 10,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    alignItems: "center",
  },
  resetButtonLabel: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.6,
  },
});
