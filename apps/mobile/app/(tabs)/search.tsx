import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  Search as SearchIcon,
  SlidersHorizontal,
  X,
} from "lucide-react-native";
import {
  stripHtmlToText,
  type Ao3Filters,
  type SearchSort,
  type SourceFilter,
  type UnifiedWork,
} from "@wattpad2017/shared";
import { apiClient } from "../../src/api/client";
import {
  Ao3FilterSheet,
  countActiveAo3Filters,
} from "../../src/components/Ao3FilterSheet";
import { BookCoverCard } from "../../src/components/BookCoverCard";
import { StatRow } from "../../src/components/StatRow";
import {
  TopSubTabBar,
  type SubTabItem,
} from "../../src/components/TopSubTabBar";
import { TOKENS } from "../../src/theme/tokens";

const SOURCE_TABS: readonly SubTabItem<SourceFilter>[] = [
  { key: "all", label: "ALL" },
  { key: "wattpad", label: "WATTPAD" },
  { key: "ao3", label: "AO3" },
];

const QUICK_TAGS = [
  "fantasy",
  "romance",
  "slow burn",
  "mystery",
  "time travel",
  "found family",
  "scifi",
];

function parseSourceFilter(raw: string | undefined): SourceFilter {
  if (raw === "wattpad" || raw === "ao3" || raw === "all") return raw;
  return "all";
}

function parseSearchSort(raw: string | undefined): SearchSort | undefined {
  if (
    raw === "relevance" ||
    raw === "hot" ||
    raw === "votes" ||
    raw === "reads" ||
    raw === "updated" ||
    raw === "words" ||
    raw === "new"
  ) {
    return raw;
  }
  return undefined;
}

function getPreviewTags(work: UnifiedWork): string[] {
  const combined = [
    ...(work.tags.fandoms ?? []),
    ...(work.tags.relationships ?? []),
    ...work.tags.freeform,
  ];
  return combined.slice(0, 3);
}

const AO3_SORT_OPTIONS: Array<{ key: SearchSort; label: string }> = [
  { key: "votes", label: "Kudos" },
  { key: "updated", label: "Updated" },
  { key: "reads", label: "Hits" },
  { key: "words", label: "Words" },
  { key: "relevance", label: "Match" },
];

const DEFAULT_SORT_OPTIONS: Array<{ key: SearchSort; label: string }> = [
  { key: "relevance", label: "Relevance" },
  { key: "hot", label: "Hot" },
  { key: "votes", label: "Votes/Kudos" },
  { key: "reads", label: "Reads/Hits" },
  { key: "updated", label: "Updated" },
];

function getSortOptionsForSource(
  source: SourceFilter,
): Array<{ key: SearchSort; label: string }> {
  return source === "ao3" ? AO3_SORT_OPTIONS : DEFAULT_SORT_OPTIONS;
}

function coerceSortForSource(
  currentSort: SearchSort,
  source: SourceFilter,
): SearchSort {
  const allowed = getSortOptionsForSource(source);
  if (allowed.some((opt) => opt.key === currentSort)) {
    return currentSort;
  }
  return source === "ao3" ? "votes" : "relevance";
}

export default function SearchScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    q?: string;
    tag?: string;
    fandom?: string;
    source?: string;
    sort?: string;
  }>();

  const [inputText, setInputText] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [activeTag, setActiveTag] = useState("");
  const [source, setSource] = useState<SourceFilter>("all");
  const [sort, setSort] = useState<SearchSort>("relevance");
  const [ao3Filters, setAo3Filters] = useState<Ao3Filters>({});
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);

  const [results, setResults] = useState<UnifiedWork[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const lastParamsKeyRef = useRef<string>("");

  const activeFilterCount = useMemo(
    () => countActiveAo3Filters(ao3Filters),
    [ao3Filters],
  );

  const runSearch = useCallback(
    async (opts: {
      q: string;
      tag: string;
      source: SourceFilter;
      sort: SearchSort;
      ao3: Ao3Filters;
      targetPage: number;
      append: boolean;
    }) => {
      const hasCriteria = Boolean(
        opts.q.trim() ||
          opts.tag.trim() ||
          countActiveAo3Filters(opts.ao3) > 0,
      );

      if (!hasCriteria) {
        abortRef.current?.abort();
        lastParamsKeyRef.current = "";
        setLoading(false);
        setLoadingMore(false);
        setResults([]);
        setWarnings([]);
        setHasMore(false);
        setErrorMsg(null);
        setLoadMoreError(null);
        setHasSearched(false);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (opts.append) {
        setLoadingMore(true);
        setLoadMoreError(null);
      } else {
        setLoading(true);
        setLoadingMore(false);
        setErrorMsg(null);
        setLoadMoreError(null);
      }
      setHasSearched(true);

      try {
        const res = await apiClient.search({
          source: opts.source,
          q: opts.q.trim() || undefined,
          tag: opts.tag.trim() || undefined,
          sort: opts.sort,
          page: opts.targetPage,
          ao3: opts.source === "wattpad" ? undefined : opts.ao3,
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        setResults((prev) => {
          if (!opts.append) return res.items;
          const seen = new Set(prev.map((w) => w.id));
          const merged = [...prev];
          for (const item of res.items) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              merged.push(item);
            }
          }
          return merged;
        });
        setWarnings(res.warnings ?? []);
        setPage(res.page);
        setHasMore(res.hasMore);
        setErrorMsg(null);
        setLoadMoreError(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg =
          err instanceof Error ? err.message : "Search request failed.";
        if (opts.append) {
          setLoadMoreError(msg);
        } else {
          setErrorMsg(msg);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [],
  );

  // Sync incoming navigation params (from Home Browse/Shelves or Story Detail tags).
  useEffect(() => {
    const qParam = typeof params.q === "string" ? params.q.trim() : "";
    const tagParam = typeof params.tag === "string" ? params.tag.trim() : "";
    const fandomParam =
      typeof params.fandom === "string" ? params.fandom.trim() : "";
    const sourceParam =
      typeof params.source === "string" ? params.source : undefined;
    const sortParam =
      typeof params.sort === "string" ? parseSearchSort(params.sort) : undefined;

    const key = `${qParam}|${tagParam}|${fandomParam}|${sourceParam ?? ""}|${sortParam ?? ""}`;
    if (key === "||||" || key === lastParamsKeyRef.current) return;
    lastParamsKeyRef.current = key;

    const nextSource = fandomParam
      ? "ao3"
      : parseSourceFilter(sourceParam);
    const nextAo3: Ao3Filters = fandomParam ? { fandom: fandomParam } : {};
    const defaultSort: SearchSort = nextSource === "ao3" ? "votes" : "relevance";
    const nextSort: SearchSort = sortParam
      ? coerceSortForSource(sortParam, nextSource)
      : defaultSort;

    setInputText(qParam);
    setSubmittedQuery(qParam);
    setActiveTag(tagParam);
    setSource(nextSource);
    setAo3Filters(nextAo3);
    setSort(nextSort);

    if (qParam || tagParam || fandomParam) {
      void runSearch({
        q: qParam,
        tag: tagParam,
        source: nextSource,
        sort: nextSort,
        ao3: nextAo3,
        targetPage: 1,
        append: false,
      });
    } else {
      abortRef.current?.abort();
      setLoading(false);
      setLoadingMore(false);
      setResults([]);
      setWarnings([]);
      setHasMore(false);
      setErrorMsg(null);
      setLoadMoreError(null);
      setHasSearched(false);
    }
  }, [params.q, params.tag, params.fandom, params.source, params.sort, runSearch]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleSubmit = () => {
    lastParamsKeyRef.current = "";
    const q = inputText.trim();
    setSubmittedQuery(q);
    void runSearch({
      q,
      tag: activeTag,
      source,
      sort,
      ao3: ao3Filters,
      targetPage: 1,
      append: false,
    });
  };

  const handleClearInput = () => {
    setInputText("");
    setSubmittedQuery("");
    if (!activeTag && activeFilterCount === 0) {
      abortRef.current?.abort();
      lastParamsKeyRef.current = "";
      setLoading(false);
      setLoadingMore(false);
      setResults([]);
      setHasSearched(false);
      setErrorMsg(null);
      setLoadMoreError(null);
      return;
    }
    void runSearch({
      q: "",
      tag: activeTag,
      source,
      sort,
      ao3: ao3Filters,
      targetPage: 1,
      append: false,
    });
  };

  const handleSourceChange = (nextSource: SourceFilter) => {
    const nextSort = coerceSortForSource(sort, nextSource);
    setSource(nextSource);
    setSort(nextSort);
    if (hasSearched) {
      void runSearch({
        q: submittedQuery,
        tag: activeTag,
        source: nextSource,
        sort: nextSort,
        ao3: ao3Filters,
        targetPage: 1,
        append: false,
      });
    }
  };

  const handleSortChange = (nextSort: SearchSort) => {
    setSort(nextSort);
    if (hasSearched) {
      void runSearch({
        q: submittedQuery,
        tag: activeTag,
        source,
        sort: nextSort,
        ao3: ao3Filters,
        targetPage: 1,
        append: false,
      });
    }
  };

  const handleApplyAo3Filters = (
    nextFilters: Ao3Filters,
    nextSort: SearchSort,
  ) => {
    lastParamsKeyRef.current = "";
    const nextSource: SourceFilter = source === "wattpad" ? "ao3" : source;
    const nextQ = inputText.trim();
    const coercedSort = coerceSortForSource(nextSort, nextSource);
    setSource(nextSource);
    setSubmittedQuery(nextQ);
    setAo3Filters(nextFilters);
    setSort(coercedSort);
    void runSearch({
      q: nextQ,
      tag: activeTag,
      source: nextSource,
      sort: coercedSort,
      ao3: nextFilters,
      targetPage: 1,
      append: false,
    });
  };

  const handleQuickTag = (tag: string) => {
    lastParamsKeyRef.current = "";
    const nextQ = inputText.trim();
    setSubmittedQuery(nextQ);
    setActiveTag(tag);
    void runSearch({
      q: nextQ,
      tag,
      source,
      sort,
      ao3: ao3Filters,
      targetPage: 1,
      append: false,
    });
  };

  const handleClearTag = () => {
    lastParamsKeyRef.current = "";
    setActiveTag("");
    void runSearch({
      q: submittedQuery,
      tag: "",
      source,
      sort,
      ao3: ao3Filters,
      targetPage: 1,
      append: false,
    });
  };

  const handleLoadMore = () => {
    if (loading || loadingMore || !hasMore) return;
    void runSearch({
      q: submittedQuery,
      tag: activeTag,
      source,
      sort,
      ao3: ao3Filters,
      targetPage: page + 1,
      append: true,
    });
  };

  const renderResultRow = ({ item }: { item: UnifiedWork }) => {
    const preview = stripHtmlToText(item.summary);
    const previewTags = getPreviewTags(item);

    return (
      <Pressable
        style={({ pressed }) => [styles.resultRow, pressed && styles.rowPressed]}
        accessibilityRole="button"
        accessibilityLabel={`${item.title} by ${item.author.name}`}
        onPress={() =>
          router.push({
            pathname: "/story/[id]",
            params: { id: item.id },
          })
        }
      >
        <BookCoverCard work={item} width={64} compact />
        <View style={styles.resultBody}>
          <Text style={styles.resultTitle} numberOfLines={2}>
            {item.title}
          </Text>
          <Text style={styles.resultAuthor} numberOfLines={1}>
            by {item.author.name}
          </Text>
          <View style={styles.statWrap}>
            <StatRow stats={item.stats} source={item.source} size="compact" />
          </View>
          {preview ? (
            <Text style={styles.resultSynopsis} numberOfLines={2}>
              {preview}
            </Text>
          ) : null}
          {previewTags.length > 0 ? (
            <View style={styles.tagRow}>
              {previewTags.map((tag, idx) => (
                <View key={`${item.id}:tag:${idx}`} style={styles.tagChip}>
                  <Text style={styles.tagChipText} numberOfLines={1}>
                    {tag}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      </Pressable>
    );
  };

  const sortOptions = getSortOptionsForSource(source);

  return (
    <View style={styles.screen}>
      {/* Classic 2017 Orange Top Search Bar */}
      <View
        style={[
          styles.searchHeader,
          { paddingTop: insets.top + 8 },
        ]}
      >
        <View style={styles.inputBox}>
          <SearchIcon size={17} color={TOKENS.colors.textMuted} />
          <TextInput
            value={inputText}
            onChangeText={setInputText}
            placeholder="Search stories, authors, tags..."
            placeholderTextColor={TOKENS.colors.textMuted}
            style={styles.searchInput}
            accessibilityLabel="Search stories, authors, and tags"
            returnKeyType="search"
            onSubmitEditing={handleSubmit}
            autoCorrect={false}
          />
          {inputText.length > 0 ? (
            <Pressable
              onPress={handleClearInput}
              hitSlop={8}
              style={styles.clearInputBtn}
              accessibilityRole="button"
              accessibilityLabel="Clear search query"
            >
              <X size={16} color={TOKENS.colors.textMuted} />
            </Pressable>
          ) : null}
        </View>

        <Pressable
          style={[
            styles.filterBtn,
            (source === "ao3" || activeFilterCount > 0) &&
              styles.filterBtnHighlight,
          ]}
          onPress={() => setFilterSheetOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Open AO3 advanced filters"
        >
          <SlidersHorizontal size={18} color="#FFFFFF" />
          {activeFilterCount > 0 ? (
            <View style={styles.filterCountBadge}>
              <Text style={styles.filterCountText}>{activeFilterCount}</Text>
            </View>
          ) : null}
        </Pressable>
      </View>

      {/* Source selector strip (2017 uppercase underlined tabs) */}
      <TopSubTabBar
        tabs={SOURCE_TABS}
        activeKey={source}
        onChange={handleSourceChange}
      />

      {/* Compact sort & active filter chips strip */}
      <View style={styles.sortBar}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.sortScroll}
        >
          {activeTag ? (
            <Pressable
              style={styles.activeChip}
              onPress={handleClearTag}
              accessibilityRole="button"
              accessibilityLabel={`Remove tag filter ${activeTag}`}
            >
              <Text style={styles.activeChipText}>#{activeTag}</Text>
              <X size={11} color="#FFFFFF" />
            </Pressable>
          ) : null}
          {ao3Filters.fandom ? (
            <Pressable
              style={styles.activeAo3Chip}
              onPress={() => setFilterSheetOpen(true)}
              accessibilityRole="button"
              accessibilityLabel={`Edit fandom filter: ${ao3Filters.fandom}`}
            >
              <Text style={styles.activeChipText} numberOfLines={1}>
                Fandom: {ao3Filters.fandom}
              </Text>
            </Pressable>
          ) : null}
          {ao3Filters.completedOnly ? (
            <Pressable
              style={styles.activeAo3Chip}
              onPress={() => setFilterSheetOpen(true)}
              accessibilityRole="button"
              accessibilityLabel="Edit completed works filter"
            >
              <Text style={styles.activeChipText}>Completed</Text>
            </Pressable>
          ) : null}

          {sortOptions.map((opt) => {
            const active = sort === opt.key;
            return (
              <Pressable
                key={opt.key}
                style={[styles.sortChip, active && styles.sortChipActive]}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`Sort by ${opt.label}`}
                onPress={() => handleSortChange(opt.key)}
              >
                <Text
                  style={[
                    styles.sortChipText,
                    active && styles.sortChipTextActive,
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {warnings.length > 0 ? (
        <View style={styles.warningStrip}>
          <Text style={styles.warningText}>{warnings.join(" • ")}</Text>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.centeredBox}>
          <ActivityIndicator color={TOKENS.colors.brandOrange} />
          <Text style={styles.centeredText}>Searching…</Text>
        </View>
      ) : errorMsg ? (
        <View style={styles.centeredBox}>
          <Text style={styles.errorTitle}>Search Unavailable</Text>
          <Text style={styles.centeredText}>{errorMsg}</Text>
          <View style={styles.errorBtnRow}>
            <Pressable style={styles.primaryBtn} onPress={handleSubmit}>
              <Text style={styles.primaryBtnText}>RETRY</Text>
            </Pressable>
          </View>
        </View>
      ) : !hasSearched ? (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.emptySearchContent}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.quickHeading} accessibilityRole="header">
            POPULAR TAGS
          </Text>
          <View style={styles.quickWrap}>
            {QUICK_TAGS.map((tag) => (
              <Pressable
                key={tag}
                style={styles.quickChip}
                hitSlop={4}
                accessibilityRole="button"
                accessibilityLabel={`Search tag ${tag}`}
                onPress={() => handleQuickTag(tag)}
              >
                <Text style={styles.quickChipText}>#{tag}</Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.ao3HintBox}>
            <Text style={styles.ao3HintTitle}>AO3 Advanced Filters</Text>
            <Text style={styles.ao3HintBody}>
              Tap the filter icon in the top-right bar to search AO3 by Fandom,
              Include/Exclude Tags, Rating, Warnings, Completed status, or Kudos
              sort.
            </Text>
            <Pressable
              style={styles.secondaryBtn}
              accessibilityRole="button"
              onPress={() => {
                setSource("ao3");
                setFilterSheetOpen(true);
              }}
            >
              <Text style={styles.secondaryBtnText}>OPEN AO3 FILTERS</Text>
            </Pressable>
          </View>
        </ScrollView>
      ) : (
        <FlatList
          data={results}
          keyExtractor={(item) => item.id}
          renderItem={renderResultRow}
          ItemSeparatorComponent={() => <View style={styles.hairline} />}
          contentContainerStyle={styles.resultsList}
          ListEmptyComponent={
            <View style={styles.centeredBox}>
              <Text style={styles.errorTitle}>No Stories Found</Text>
              <Text style={styles.centeredText}>
                Try different keywords, switch source tabs, or relax your AO3
                filters.
              </Text>
            </View>
          }
          ListFooterComponent={
            hasMore ? (
              <View style={styles.footerBox}>
                {loadMoreError ? (
                  <Text style={styles.loadMoreErrorText}>{loadMoreError}</Text>
                ) : null}
                <Pressable
                  style={styles.loadMoreBtn}
                  onPress={handleLoadMore}
                  disabled={loadingMore}
                  accessibilityRole="button"
                >
                  {loadingMore ? (
                    <ActivityIndicator
                      size="small"
                      color={TOKENS.colors.brandOrange}
                    />
                  ) : (
                    <Text style={styles.loadMoreText}>
                      {loadMoreError
                        ? "RETRY LOAD MORE"
                        : "LOAD MORE STORIES"}
                    </Text>
                  )}
                </Pressable>
              </View>
            ) : results.length > 0 ? (
              <Text style={styles.endText}>End of results</Text>
            ) : (
              <View style={styles.footerSpacer} />
            )
          }
        />
      )}

      <Ao3FilterSheet
        visible={filterSheetOpen}
        filters={ao3Filters}
        sort={sort}
        onClose={() => setFilterSheetOpen(false)}
        onApply={handleApplyAo3Filters}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  searchHeader: {
    backgroundColor: TOKENS.colors.brandOrange,
    paddingHorizontal: 12,
    paddingBottom: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  inputBox: {
    flex: 1,
    minHeight: 44,
    backgroundColor: "#FFFFFF",
    borderRadius: TOKENS.radius.button,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    textAlignVertical: "center",
    includeFontPadding: false,
    color: TOKENS.colors.textPrimary,
    paddingVertical: 6,
  },
  clearInputBtn: {
    minWidth: 36,
    minHeight: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  filterBtn: {
    width: 44,
    height: 44,
    borderRadius: TOKENS.radius.button,
    backgroundColor: "rgba(0,0,0,0.26)",
    alignItems: "center",
    justifyContent: "center",
  },
  filterBtnHighlight: {
    backgroundColor: TOKENS.colors.brandOrangeDeep,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.65)",
  },
  filterCountBadge: {
    position: "absolute",
    top: 3,
    right: 3,
    minWidth: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3,
  },
  filterCountText: {
    fontSize: 9,
    fontWeight: "700",
    color: TOKENS.colors.brandOrangeLink,
  },
  sortBar: {
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  sortScroll: {
    paddingLeft: 12,
    paddingRight: 20,
    paddingVertical: 8,
    gap: 8,
    alignItems: "center",
  },
  sortChip: {
    minHeight: 36,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: TOKENS.radius.chip,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    backgroundColor: "#FFFFFF",
    justifyContent: "center",
  },
  sortChipActive: {
    borderColor: TOKENS.colors.completedTeal,
    backgroundColor: "#E8F8F8",
  },
  sortChipText: {
    fontSize: 11,
    fontWeight: "600",
    color: TOKENS.colors.textSecondary,
  },
  sortChipTextActive: {
    color: TOKENS.colors.tealDark,
  },
  activeChip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: TOKENS.radius.chip,
    backgroundColor: TOKENS.colors.brandOrange,
  },
  activeAo3Chip: {
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: TOKENS.radius.chip,
    backgroundColor: TOKENS.colors.ao3Crimson,
    justifyContent: "center",
    maxWidth: 180,
  },
  activeChipText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  warningStrip: {
    backgroundColor: "#FFF7E8",
    borderBottomWidth: 1,
    borderBottomColor: "#F2E4CC",
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  warningText: {
    fontSize: 12,
    color: "#8A4E00",
  },
  scroll: {
    flex: 1,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  emptySearchContent: {
    padding: 16,
    gap: 16,
  },
  quickHeading: {
    fontSize: 11,
    fontWeight: "700",
    color: TOKENS.colors.textSecondary,
    letterSpacing: 0.6,
  },
  quickWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  quickChip: {
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: TOKENS.radius.button,
    backgroundColor: TOKENS.colors.bgChip,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    justifyContent: "center",
  },
  quickChipText: {
    fontSize: 13,
    fontWeight: "500",
    color: TOKENS.colors.textPrimary,
  },
  ao3HintBox: {
    padding: 14,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    borderLeftWidth: 3,
    borderLeftColor: TOKENS.colors.ao3Crimson,
    borderRadius: TOKENS.radius.card,
    backgroundColor: TOKENS.colors.bgPrimary,
    gap: 8,
  },
  ao3HintTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
  },
  ao3HintBody: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
    lineHeight: 18,
  },
  resultsList: {
    paddingBottom: 24,
  },
  resultRow: {
    flexDirection: "row",
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
    backgroundColor: TOKENS.colors.bgPrimary,
  },
  rowPressed: {
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  resultBody: {
    flex: 1,
    gap: 3,
  },
  resultTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
    lineHeight: 18,
  },
  resultAuthor: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
  },
  statWrap: {
    marginTop: 2,
  },
  resultSynopsis: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
    lineHeight: 17,
    marginTop: 3,
  },
  tagRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 5,
    marginTop: 4,
  },
  tagChip: {
    backgroundColor: TOKENS.colors.bgChip,
    borderRadius: TOKENS.radius.chip,
    paddingHorizontal: 6,
    paddingVertical: 2,
    maxWidth: 140,
  },
  tagChipText: {
    fontSize: 10,
    color: TOKENS.colors.textPrimary,
  },
  hairline: {
    height: 1,
    backgroundColor: TOKENS.colors.borderHairline,
  },
  centeredBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 28,
    gap: 10,
  },
  errorTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
  },
  centeredText: {
    fontSize: 13,
    color: TOKENS.colors.textSecondary,
    textAlign: "center",
    lineHeight: 19,
  },
  errorBtnRow: {
    marginTop: 4,
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: TOKENS.colors.brandOrange,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: TOKENS.radius.button,
  },
  primaryBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.5,
  },
  secondaryBtn: {
    alignSelf: "flex-start",
    minHeight: 42,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderButton,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: TOKENS.radius.button,
    justifyContent: "center",
  },
  secondaryBtnText: {
    fontSize: 11,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
    letterSpacing: 0.4,
  },
  footerBox: {
    padding: 16,
    alignItems: "center",
  },
  footerSpacer: {
    height: 16,
  },
  loadMoreErrorText: {
    fontSize: 12,
    color: TOKENS.colors.ao3Crimson,
    textAlign: "center",
    marginBottom: 8,
  },
  loadMoreBtn: {
    minHeight: 44,
    minWidth: 180,
    paddingHorizontal: 20,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    borderColor: TOKENS.colors.brandOrangeLink,
    alignItems: "center",
    justifyContent: "center",
  },
  loadMoreText: {
    fontSize: 12,
    fontWeight: "700",
    color: TOKENS.colors.brandOrangeLink,
    letterSpacing: 0.5,
  },
  endText: {
    fontSize: 12,
    color: TOKENS.colors.textMuted,
    textAlign: "center",
    paddingVertical: 16,
  },
});
