import { useEffect, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Check, X } from "lucide-react-native";
import type { SearchSort, WattpadFilters } from "@wattpad2017/shared";
import { TOKENS } from "../theme/tokens";

export interface WattpadFilterSheetProps {
  visible: boolean;
  filters: WattpadFilters;
  sort: SearchSort;
  onClose: () => void;
  onApply: (filters: WattpadFilters, sort: SearchSort) => void;
}

const SORT_OPTIONS: Array<{ value: SearchSort; label: string }> = [
  { value: "relevance", label: "Relevance" },
  { value: "hot", label: "Hot" },
  { value: "votes", label: "Votes" },
  { value: "reads", label: "Reads" },
  { value: "new", label: "Newest" },
];

function coerceWattpadSort(value: SearchSort): SearchSort {
  return SORT_OPTIONS.some((opt) => opt.value === value) ? value : "relevance";
}

const MATURE_OPTIONS: Array<{
  value: "all" | "exclude" | "only";
  label: string;
}> = [
  { value: "all", label: "Show All" },
  { value: "exclude", label: "Hide Mature" },
  { value: "only", label: "Mature Only" },
];

const LANGUAGE_OPTIONS: Array<{ value: string | undefined; label: string }> = [
  { value: undefined, label: "Any" },
  { value: "en", label: "English" },
  { value: "tr", label: "Türkçe" },
  { value: "es", label: "Español" },
  { value: "fr", label: "Français" },
  { value: "de", label: "Deutsch" },
  { value: "pt", label: "Português" },
  { value: "it", label: "Italiano" },
  { value: "ru", label: "Русский" },
  { value: "id", label: "Bahasa Indonesia" },
  { value: "tl", label: "Filipino" },
  { value: "pl", label: "Polski" },
  { value: "ar", label: "العربية" },
  { value: "vi", label: "Tiếng Việt" },
  { value: "uk", label: "Українська" },
  { value: "nl", label: "Nederlands" },
  { value: "ro", label: "Română" },
  { value: "cs", label: "Česky" },
  { value: "hi", label: "हिन्दी" },
  { value: "ms", label: "Bahasa Melayu" },
  { value: "he", label: "עברית" },
];

/**
 * Classic flat 2017 Wattpad Filter & Sort Sheet.
 */
export function WattpadFilterSheet({
  visible,
  filters,
  sort,
  onClose,
  onApply,
}: WattpadFilterSheetProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const maxBodyHeight = Math.min(460, Math.max(220, Math.round(windowHeight * 0.56)));

  const [completedOnly, setCompletedOnly] = useState(
    Boolean(filters.completedOnly),
  );
  const [freeOnly, setFreeOnly] = useState(Boolean(filters.freeOnly));
  const [mature, setMature] = useState<"all" | "exclude" | "only">(
    filters.mature ?? "all",
  );
  const [language, setLanguage] = useState<string | undefined>(
    filters.language,
  );
  const [selectedSort, setSelectedSort] = useState<SearchSort>(() =>
    coerceWattpadSort(sort),
  );

  useEffect(() => {
    if (!visible) return;
    setCompletedOnly(Boolean(filters.completedOnly));
    setFreeOnly(Boolean(filters.freeOnly));
    setMature(filters.mature ?? "all");
    setLanguage(filters.language);
    setSelectedSort(coerceWattpadSort(sort));
  }, [visible, filters, sort]);

  const handleReset = () => {
    setCompletedOnly(false);
    setFreeOnly(false);
    setMature("all");
    setLanguage(undefined);
    setSelectedSort("relevance");
  };

  const handleApply = () => {
    const next: WattpadFilters = {};
    if (completedOnly) next.completedOnly = true;
    if (freeOnly) next.freeOnly = true;
    if (mature !== "all") next.mature = mature;
    if (language) next.language = language;

    onApply(next, selectedSort);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <Pressable style={styles.dismissArea} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            { paddingBottom: Math.max(insets.bottom, 12) },
          ]}
        >
          <View style={styles.header}>
            <View style={styles.headerTitleRow}>
              <View style={styles.wpBadge}>
                <Text style={styles.wpBadgeText}>WP</Text>
              </View>
              <Text style={styles.headerTitle}>Wattpad Filter & Sort</Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Close Wattpad filters"
            >
              <X size={20} color={TOKENS.colors.textPrimary} />
            </Pressable>
          </View>

          <ScrollView
            style={{ maxHeight: maxBodyHeight }}
            contentContainerStyle={styles.bodyContent}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.field}>
              <Text style={styles.label}>SORT BY</Text>
              <View style={styles.optionWrap}>
                {SORT_OPTIONS.map((opt) => {
                  const active = selectedSort === opt.value;
                  return (
                    <Pressable
                      key={opt.value}
                      style={[
                        styles.optionChip,
                        active && styles.optionChipActive,
                      ]}
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => setSelectedSort(opt.value)}
                    >
                      <Text
                        style={[
                          styles.optionText,
                          active && styles.optionTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>LANGUAGE</Text>
              <View style={styles.optionWrap}>
                {LANGUAGE_OPTIONS.map((opt) => {
                  const active = language === opt.value;
                  return (
                    <Pressable
                      key={opt.label}
                      style={[
                        styles.optionChip,
                        active && styles.optionChipActive,
                      ]}
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => setLanguage(opt.value)}
                    >
                      <Text
                        style={[
                          styles.optionText,
                          active && styles.optionTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>MATURE CONTENT</Text>
              <View style={styles.optionWrap}>
                {MATURE_OPTIONS.map((opt) => {
                  const active = mature === opt.value;
                  return (
                    <Pressable
                      key={opt.value}
                      style={[
                        styles.optionChip,
                        active && styles.optionChipActive,
                      ]}
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => setMature(opt.value)}
                    >
                      <Text
                        style={[
                          styles.optionText,
                          active && styles.optionTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <Pressable
              style={styles.checkRow}
              onPress={() => setCompletedOnly((prev) => !prev)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: completedOnly }}
            >
              <View
                style={[styles.checkbox, completedOnly && styles.checkboxOn]}
              >
                {completedOnly ? (
                  <Check
                    size={13}
                    color={TOKENS.colors.textOnOrange}
                    strokeWidth={3}
                  />
                ) : null}
              </View>
              <Text style={styles.checkLabel}>Completed stories only</Text>
            </Pressable>

            <Pressable
              style={styles.checkRow}
              onPress={() => setFreeOnly((prev) => !prev)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: freeOnly }}
            >
              <View style={[styles.checkbox, freeOnly && styles.checkboxOn]}>
                {freeOnly ? (
                  <Check
                    size={13}
                    color={TOKENS.colors.textOnOrange}
                    strokeWidth={3}
                  />
                ) : null}
              </View>
              <Text style={styles.checkLabel}>
                Free stories only (hide paid)
              </Text>
            </Pressable>
          </ScrollView>

          <View style={styles.footer}>
            <Pressable
              style={styles.resetBtn}
              onPress={handleReset}
              accessibilityRole="button"
            >
              <Text style={styles.resetBtnText}>RESET</Text>
            </Pressable>
            <Pressable
              style={styles.applyBtn}
              onPress={handleApply}
              accessibilityRole="button"
            >
              <Text style={styles.applyBtnText}>APPLY FILTERS</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function countActiveWattpadFilters(filters: WattpadFilters): number {
  let count = 0;
  if (filters.completedOnly) count += 1;
  if (filters.freeOnly) count += 1;
  if (filters.mature && filters.mature !== "all") count += 1;
  if (filters.language?.trim()) count += 1;
  return count;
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
    backgroundColor: TOKENS.colors.bgPrimary,
    maxHeight: "86%",
    borderTopWidth: 1,
    borderTopColor: TOKENS.colors.borderHairline,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  headerTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  wpBadge: {
    backgroundColor: TOKENS.colors.brandOrangeLink,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 2,
  },
  wpBadgeText: {
    fontSize: 10,
    fontWeight: "700",
    color: TOKENS.colors.textOnOrange,
    letterSpacing: 0.4,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
  },
  closeBtn: {
    minWidth: 40,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  bodyContent: {
    padding: 16,
    gap: 14,
  },
  field: {
    gap: 6,
  },
  label: {
    fontSize: 11,
    fontWeight: "700",
    color: TOKENS.colors.textSecondary,
    letterSpacing: 0.5,
  },
  optionWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  optionChip: {
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    backgroundColor: TOKENS.colors.bgPrimary,
    justifyContent: "center",
  },
  optionChipActive: {
    borderColor: TOKENS.colors.brandOrange,
    backgroundColor: TOKENS.colors.wattpadTintBg,
  },
  optionText: {
    fontSize: 12,
    fontWeight: "500",
    color: TOKENS.colors.textSecondary,
  },
  optionTextActive: {
    color: TOKENS.colors.brandOrangeLink,
    fontWeight: "700",
  },
  checkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 4,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: TOKENS.radius.chip,
    borderWidth: 1.5,
    borderColor: TOKENS.colors.textMuted,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: TOKENS.colors.bgPrimary,
  },
  checkboxOn: {
    backgroundColor: TOKENS.colors.brandOrange,
    borderColor: TOKENS.colors.brandOrange,
  },
  checkLabel: {
    fontSize: 14,
    color: TOKENS.colors.textPrimary,
    fontWeight: "500",
  },
  footer: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: TOKENS.colors.borderHairline,
  },
  resetBtn: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    alignItems: "center",
    justifyContent: "center",
  },
  resetBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: TOKENS.colors.textSecondary,
    letterSpacing: 0.5,
  },
  applyBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: TOKENS.radius.button,
    backgroundColor: TOKENS.colors.brandOrange,
    alignItems: "center",
    justifyContent: "center",
  },
  applyBtnText: {
    fontSize: 13,
    fontWeight: "700",
    color: TOKENS.colors.textOnOrange,
    letterSpacing: 0.6,
  },
});
