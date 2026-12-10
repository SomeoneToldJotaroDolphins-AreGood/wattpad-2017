import { useEffect, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Check, X } from "lucide-react-native";
import type {
  Ao3Category,
  Ao3Filters,
  Ao3Rating,
  SearchSort,
} from "@wattpad2017/shared";
import { TOKENS } from "../theme/tokens";

export interface Ao3FilterSheetProps {
  visible: boolean;
  filters: Ao3Filters;
  sort: SearchSort;
  onClose: () => void;
  onApply: (filters: Ao3Filters, sort: SearchSort) => void;
}

const RATING_OPTIONS: Array<{ value: Ao3Rating | undefined; label: string }> = [
  { value: undefined, label: "Any" },
  { value: "general", label: "General" },
  { value: "teen", label: "Teen" },
  { value: "mature", label: "Mature" },
  { value: "explicit", label: "Explicit" },
  { value: "not_rated", label: "Not Rated" },
];

const CATEGORY_OPTIONS: Array<{ value: Ao3Category; label: string }> = [
  { value: "gen", label: "Gen" },
  { value: "f_m", label: "F/M" },
  { value: "m_m", label: "M/M" },
  { value: "f_f", label: "F/F" },
  { value: "multi", label: "Multi" },
  { value: "other", label: "Other" },
];

const WARNING_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "no_warnings", label: "No Warnings Apply" },
  { value: "creator_chose_not_to_use", label: "Creator Chose Not To Use" },
  { value: "violence", label: "Graphic Violence" },
  { value: "major_death", label: "Major Character Death" },
  { value: "noncon", label: "Rape/Non-Con" },
  { value: "underage", label: "Underage" },
];

const SORT_OPTIONS: Array<{ value: SearchSort; label: string }> = [
  { value: "votes", label: "Kudos" },
  { value: "updated", label: "Date Updated" },
  { value: "bookmarks", label: "Bookmarks" },
  { value: "reads", label: "Hits" },
  { value: "words", label: "Word Count" },
  { value: "new", label: "Date Posted" },
  { value: "relevance", label: "Best Match" },
];

function coerceAo3Sort(value: SearchSort): SearchSort {
  return SORT_OPTIONS.some((opt) => opt.value === value) ? value : "votes";
}

const WORD_PRESETS: Array<{
  label: string;
  min?: number;
  max?: number;
}> = [
  { label: "Any" },
  { label: "<10K", max: 10000 },
  { label: "5K+", min: 5000 },
  { label: "20K+", min: 20000 },
  { label: "50K+", min: 50000 },
];

const LANGUAGE_OPTIONS: Array<{ value: string | undefined; label: string }> = [
  { value: undefined, label: "Any" },
  { value: "en", label: "English" },
  { value: "es", label: "Español" },
  { value: "fr", label: "Français" },
  { value: "de", label: "Deutsch" },
  { value: "tr", label: "Türkçe" },
  { value: "zh", label: "中文" },
];

const CROSSOVER_OPTIONS: Array<{
  value: "include" | "exclude" | "only";
  label: string;
}> = [
  { value: "include", label: "Any" },
  { value: "exclude", label: "Exclude" },
  { value: "only", label: "Only" },
];

function splitCommaTags(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseWordInput(raw: string): number | undefined {
  const digits = raw.replace(/[^0-9]/g, "");
  if (!digits) return undefined;
  const n = Number.parseInt(digits, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * Classic flat 2017 AO3 Advanced Filter Sheet.
 */
export function Ao3FilterSheet({
  visible,
  filters,
  sort,
  onClose,
  onApply,
}: Ao3FilterSheetProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const maxBodyHeight = Math.min(500, Math.max(240, Math.round(windowHeight * 0.6)));
  const [fandom, setFandom] = useState(filters.fandom ?? "");
  const [relationshipsRaw, setRelationshipsRaw] = useState(
    (filters.relationships ?? []).join(", "),
  );
  const [charactersRaw, setCharactersRaw] = useState(
    (filters.characters ?? []).join(", "),
  );
  const [includeTagsRaw, setIncludeTagsRaw] = useState(
    (filters.includeTags ?? []).join(", "),
  );
  const [excludeTagsRaw, setExcludeTagsRaw] = useState(
    (filters.excludeTags ?? []).join(", "),
  );
  const [rating, setRating] = useState<Ao3Rating | undefined>(filters.rating);
  const [categories, setCategories] = useState<Ao3Category[]>(
    filters.categories ?? [],
  );
  const [warnings, setWarnings] = useState<string[]>(filters.warnings ?? []);
  const [completedOnly, setCompletedOnly] = useState(
    Boolean(filters.completedOnly),
  );
  const [singleChapter, setSingleChapter] = useState(
    Boolean(filters.singleChapter),
  );
  const [crossover, setCrossover] = useState<"include" | "exclude" | "only">(
    filters.crossover ?? "include",
  );
  const [minWordsRaw, setMinWordsRaw] = useState(
    filters.minWords ? String(filters.minWords) : "",
  );
  const [maxWordsRaw, setMaxWordsRaw] = useState(
    filters.maxWords ? String(filters.maxWords) : "",
  );
  const [language, setLanguage] = useState<string | undefined>(
    filters.language,
  );
  const [selectedSort, setSelectedSort] = useState<SearchSort>(() =>
    coerceAo3Sort(sort),
  );

  useEffect(() => {
    if (!visible) return;
    setFandom(filters.fandom ?? "");
    setRelationshipsRaw((filters.relationships ?? []).join(", "));
    setCharactersRaw((filters.characters ?? []).join(", "));
    setIncludeTagsRaw((filters.includeTags ?? []).join(", "));
    setExcludeTagsRaw((filters.excludeTags ?? []).join(", "));
    setRating(filters.rating);
    setCategories(filters.categories ?? []);
    setWarnings(filters.warnings ?? []);
    setCompletedOnly(Boolean(filters.completedOnly));
    setSingleChapter(Boolean(filters.singleChapter));
    setCrossover(filters.crossover ?? "include");
    setMinWordsRaw(filters.minWords ? String(filters.minWords) : "");
    setMaxWordsRaw(filters.maxWords ? String(filters.maxWords) : "");
    setLanguage(filters.language);
    setSelectedSort(coerceAo3Sort(sort));
  }, [visible, filters, sort]);

  const toggleWarning = (code: string) => {
    setWarnings((prev) =>
      prev.includes(code)
        ? prev.filter((item) => item !== code)
        : [...prev, code],
    );
  };

  const toggleCategory = (cat: Ao3Category) => {
    setCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat],
    );
  };

  const handleReset = () => {
    setFandom("");
    setRelationshipsRaw("");
    setCharactersRaw("");
    setIncludeTagsRaw("");
    setExcludeTagsRaw("");
    setRating(undefined);
    setCategories([]);
    setWarnings([]);
    setCompletedOnly(false);
    setSingleChapter(false);
    setCrossover("include");
    setMinWordsRaw("");
    setMaxWordsRaw("");
    setLanguage(undefined);
    setSelectedSort("votes");
  };

  const handleApply = () => {
    const relationships = splitCommaTags(relationshipsRaw);
    const characters = splitCommaTags(charactersRaw);
    const includeTags = splitCommaTags(includeTagsRaw);
    const excludeTags = splitCommaTags(excludeTagsRaw);
    const minWords = parseWordInput(minWordsRaw);
    const maxWords = parseWordInput(maxWordsRaw);

    const next: Ao3Filters = {};
    if (fandom.trim()) next.fandom = fandom.trim();
    if (relationships.length > 0) next.relationships = relationships;
    if (characters.length > 0) next.characters = characters;
    if (includeTags.length > 0) next.includeTags = includeTags;
    if (excludeTags.length > 0) next.excludeTags = excludeTags;
    if (rating) next.rating = rating;
    if (categories.length > 0) next.categories = categories;
    if (warnings.length > 0) next.warnings = warnings;
    if (completedOnly) next.completedOnly = true;
    if (singleChapter) next.singleChapter = true;
    if (crossover !== "include") next.crossover = crossover;
    if (minWords && maxWords && minWords > maxWords) {
      next.minWords = maxWords;
      next.maxWords = minWords;
    } else {
      if (minWords) next.minWords = minWords;
      if (maxWords) next.maxWords = maxWords;
    }
    if (language) next.language = language;

    onApply(next, selectedSort);
    onClose();
  };

  const parsedMin = parseWordInput(minWordsRaw);
  const parsedMax = parseWordInput(maxWordsRaw);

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
              <View style={styles.ao3Badge}>
                <Text style={styles.ao3BadgeText}>AO3</Text>
              </View>
              <Text style={styles.headerTitle}>Filter & Sort</Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Close AO3 filters"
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
              <Text style={styles.label}>FANDOM</Text>
              <TextInput
                value={fandom}
                onChangeText={setFandom}
                placeholder="e.g. Harry Potter, Marvel Cinematic Universe"
                placeholderTextColor={TOKENS.colors.textMuted}
                style={styles.input}
                autoCorrect={false}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>RELATIONSHIPS (COMMA SEPARATED)</Text>
              <TextInput
                value={relationshipsRaw}
                onChangeText={setRelationshipsRaw}
                placeholder="e.g. Sherlock Holmes/John Watson, Geralt/Jaskier"
                placeholderTextColor={TOKENS.colors.textMuted}
                style={styles.input}
                autoCorrect={false}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>CHARACTERS (COMMA SEPARATED)</Text>
              <TextInput
                value={charactersRaw}
                onChangeText={setCharactersRaw}
                placeholder="e.g. Hermione Granger, Peter Parker"
                placeholderTextColor={TOKENS.colors.textMuted}
                style={styles.input}
                autoCorrect={false}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>INCLUDE TAGS (COMMA SEPARATED)</Text>
              <TextInput
                value={includeTagsRaw}
                onChangeText={setIncludeTagsRaw}
                placeholder="e.g. Slow Burn, Found Family, Time Travel"
                placeholderTextColor={TOKENS.colors.textMuted}
                style={styles.input}
                autoCorrect={false}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>EXCLUDE TAGS (COMMA SEPARATED)</Text>
              <TextInput
                value={excludeTagsRaw}
                onChangeText={setExcludeTagsRaw}
                placeholder="e.g. Unhappy Ending, Crossover"
                placeholderTextColor={TOKENS.colors.textMuted}
                style={styles.input}
                autoCorrect={false}
              />
            </View>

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
              <Text style={styles.label}>WORD COUNT</Text>
              <View style={styles.optionWrap}>
                {WORD_PRESETS.map((preset) => {
                  const active =
                    parsedMin === preset.min && parsedMax === preset.max;
                  return (
                    <Pressable
                      key={preset.label}
                      style={[
                        styles.optionChip,
                        active && styles.optionChipActive,
                      ]}
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        setMinWordsRaw(preset.min ? String(preset.min) : "");
                        setMaxWordsRaw(preset.max ? String(preset.max) : "");
                      }}
                    >
                      <Text
                        style={[
                          styles.optionText,
                          active && styles.optionTextActive,
                        ]}
                      >
                        {preset.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <View style={styles.wordRangeRow}>
                <TextInput
                  value={minWordsRaw}
                  onChangeText={setMinWordsRaw}
                  placeholder="Min words"
                  placeholderTextColor={TOKENS.colors.textMuted}
                  keyboardType="number-pad"
                  style={[styles.input, styles.wordInput]}
                  accessibilityLabel="Minimum word count"
                />
                <Text style={styles.wordDash}>—</Text>
                <TextInput
                  value={maxWordsRaw}
                  onChangeText={setMaxWordsRaw}
                  placeholder="Max words"
                  placeholderTextColor={TOKENS.colors.textMuted}
                  keyboardType="number-pad"
                  style={[styles.input, styles.wordInput]}
                  accessibilityLabel="Maximum word count"
                />
              </View>
            </View>

            <View style={styles.field}>
              <Text style={styles.label}>RATING</Text>
              <View style={styles.optionWrap}>
                {RATING_OPTIONS.map((opt) => {
                  const active = rating === opt.value;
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
                      onPress={() => setRating(opt.value)}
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
              <Text style={styles.label}>CATEGORIES</Text>
              <View style={styles.optionWrap}>
                {CATEGORY_OPTIONS.map((opt) => {
                  const active = categories.includes(opt.value);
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
                      onPress={() => toggleCategory(opt.value)}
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
              <Text style={styles.label}>ARCHIVE WARNINGS</Text>
              <View style={styles.optionWrap}>
                {WARNING_OPTIONS.map((opt) => {
                  const active = warnings.includes(opt.value);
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
                      onPress={() => toggleWarning(opt.value)}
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
              <Text style={styles.label}>CROSSOVERS</Text>
              <View style={styles.optionWrap}>
                {CROSSOVER_OPTIONS.map((opt) => {
                  const active = crossover === opt.value;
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
                      onPress={() => setCrossover(opt.value)}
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
                  <Check size={13} color={TOKENS.colors.textOnOrange} strokeWidth={3} />
                ) : null}
              </View>
              <Text style={styles.checkLabel}>Completed works only</Text>
            </Pressable>

            <Pressable
              style={styles.checkRow}
              onPress={() => setSingleChapter((prev) => !prev)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: singleChapter }}
            >
              <View
                style={[styles.checkbox, singleChapter && styles.checkboxOn]}
              >
                {singleChapter ? (
                  <Check size={13} color={TOKENS.colors.textOnOrange} strokeWidth={3} />
                ) : null}
              </View>
              <Text style={styles.checkLabel}>One-shots only (single chapter)</Text>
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
              <Text style={styles.applyBtnText}>APPLY AO3 FILTERS</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function countActiveAo3Filters(filters: Ao3Filters): number {
  let count = 0;
  if (filters.fandom?.trim()) count += 1;
  if (filters.relationships?.length) count += filters.relationships.length;
  if (filters.characters?.length) count += filters.characters.length;
  if (filters.includeTags?.length) count += filters.includeTags.length;
  if (filters.excludeTags?.length) count += filters.excludeTags.length;
  if (filters.rating) count += 1;
  if (filters.categories?.length) count += filters.categories.length;
  if (filters.warnings?.length) count += filters.warnings.length;
  if (filters.completedOnly) count += 1;
  if (filters.singleChapter) count += 1;
  if (filters.crossover && filters.crossover !== "include") count += 1;
  if (filters.minWords || filters.maxWords) count += 1;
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
  ao3Badge: {
    backgroundColor: TOKENS.colors.ao3Crimson,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 2,
  },
  ao3BadgeText: {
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
  body: {
    maxHeight: 460,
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
  input: {
    minHeight: 42,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    borderRadius: TOKENS.radius.button,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 13,
    textAlignVertical: "center",
    includeFontPadding: false,
    color: TOKENS.colors.textPrimary,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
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
    borderColor: TOKENS.colors.completedTeal,
    backgroundColor: "#E8F8F8",
  },
  optionText: {
    fontSize: 12,
    fontWeight: "500",
    color: TOKENS.colors.textSecondary,
  },
  optionTextActive: {
    color: TOKENS.colors.tealDark,
    fontWeight: "600",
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
    backgroundColor: TOKENS.colors.completedTeal,
    borderColor: TOKENS.colors.completedTeal,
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
    backgroundColor: TOKENS.colors.ao3Crimson,
    alignItems: "center",
    justifyContent: "center",
  },
  wordRangeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 4,
  },
  wordInput: {
    flex: 1,
  },
  wordDash: {
    color: TOKENS.colors.textMuted,
    fontSize: 13,
  },
  applyBtnText: {
    fontSize: 13,
    fontWeight: "700",
    color: TOKENS.colors.textOnOrange,
    letterSpacing: 0.6,
  },
});
