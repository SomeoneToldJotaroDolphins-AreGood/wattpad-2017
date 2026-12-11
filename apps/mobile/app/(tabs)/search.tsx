import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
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
  Clock,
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
  type WattpadFilters,
} from "@wattpad2017/shared";
import { apiClient } from "../../src/api/client";
import {
  Ao3FilterSheet,
  countActiveAo3Filters,
} from "../../src/components/Ao3FilterSheet";
import { BookCoverCard } from "../../src/components/BookCoverCard";
import { StatRow } from "../../src/components/StatRow";
import { StoryCarousel } from "../../src/components/StoryCarousel";
import {
  TopSubTabBar,
  type SubTabItem,
} from "../../src/components/TopSubTabBar";
import {
  WattpadFilterSheet,
  countActiveWattpadFilters,
} from "../../src/components/WattpadFilterSheet";
import { useConfigStore } from "../../src/store/useConfigStore";
import { TOKENS } from "../../src/theme/tokens";
import {
  formatCompactCount,
  parseDirectWorkInput,
} from "../../src/utils/format";

const SOURCE_TABS: readonly SubTabItem<SourceFilter>[] = [
  { key: "all", label: "ALL" },
  { key: "wattpad", label: "WATTPAD" },
  { key: "ao3", label: "AO3" },
];

const MIXED_QUICK_TAGS = [
  "fantasy",
  "romance",
  "slow burn",
  "mystery",
  "time travel",
  "found family",
  "scifi",
];

const WATTPAD_QUICK_TAGS = [
  "fantasy",
  "romance",
  "mystery",
  "thriller",
  "scifi",
  "adventure",
  "paranormal",
];

const AO3_QUICK_TAGS = [
  "Slow Burn",
  "Found Family",
  "Hurt/Comfort",
  "Time Travel",
  "Alternate Universe",
  "Fluff",
  "Angst",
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
    raw === "new" ||
    raw === "bookmarks"
  ) {
    return raw;
  }
  return undefined;
}

function getPreviewTags(work: UnifiedWork): string[] {
  const combined = [
    ...(work.tags.relationships ?? []),
    ...work.tags.freeform,
  ];
  return combined.slice(0, 3);
}

const AO3_SORT_OPTIONS: Array<{ key: SearchSort; label: string }> = [
  { key: "votes", label: "Kudos" },
  { key: "updated", label: "Updated" },
  { key: "new", label: "Date Posted" },
  { key: "bookmarks", label: "Bookmarks" },
  { key: "reads", label: "Hits" },
  { key: "words", label: "Words" },
  { key: "relevance", label: "Match" },
];

const WATTPAD_SORT_OPTIONS: Array<{ key: SearchSort; label: string }> = [
  { key: "relevance", label: "Relevance" },
  { key: "hot", label: "Hot" },
  { key: "votes", label: "Votes" },
  { key: "reads", label: "Reads" },
  { key: "new", label: "Newest" },
];

const DEFAULT_SORT_OPTIONS: Array<{ key: SearchSort; label: string }> = [
  { key: "relevance", label: "Relevance" },
  { key: "hot", label: "Hot" },
  { key: "votes", label: "Votes/Kudos" },
  { key: "reads", label: "Reads/Hits" },
  { key: "updated", label: "Updated" },
  { key: "new", label: "Newest" },
];

function getSortOptionsForSource(
  source: SourceFilter,
): Array<{ key: SearchSort; label: string }> {
  if (source === "ao3") return AO3_SORT_OPTIONS;
  if (source === "wattpad") return WATTPAD_SORT_OPTIONS;
  return DEFAULT_SORT_OPTIONS;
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

interface ActiveFilterChipItem {
  key: string;
  label: string;
  tone: "tag" | "ao3" | "wp";
  onRemove: () => void;
}

type SearchListRow =
  | { kind: "work"; key: string; work: UnifiedWork }
  | { kind: "relatedHeader"; key: string; title: string; subtitle?: string }
  | {
      kind: "relatedCarousel";
      key: string;
      title: string;
      subtitle: string;
      items: UnifiedWork[];
    }
  | { kind: "relatedWork"; key: string; work: UnifiedWork };

export default function SearchScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    q?: string;
    tag?: string;
    fandom?: string;
    source?: string;
    sort?: string;
    browse?: string;
    completed?: string;
  }>();

  const recentSearches = useConfigStore((s) => s.recentSearches);
  const addRecentSearch = useConfigStore((s) => s.addRecentSearch);
  const removeRecentSearch = useConfigStore((s) => s.removeRecentSearch);
  const clearRecentSearches = useConfigStore((s) => s.clearRecentSearches);

  const [inputText, setInputText] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [activeTag, setActiveTag] = useState("");
  const [source, setSource] = useState<SourceFilter>("all");
  const [sort, setSort] = useState<SearchSort>("relevance");
  const [ao3Filters, setAo3Filters] = useState<Ao3Filters>({});
  const [wattpadFilters, setWattpadFilters] = useState<WattpadFilters>({});
  const [browseMode, setBrowseMode] = useState(false);

  const [ao3FilterSheetOpen, setAo3FilterSheetOpen] = useState(false);
  const [wpFilterSheetOpen, setWpFilterSheetOpen] = useState(false);

  const [results, setResults] = useState<UnifiedWork[]>([]);
  const [relatedResults, setRelatedResults] = useState<UnifiedWork[]>([]);
  const [relatedTags, setRelatedTags] = useState<string[]>([]);
  const [totalCount, setTotalCount] = useState<number | null>(null);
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

  const activeAo3Count = useMemo(
    () => (source === "wattpad" ? 0 : countActiveAo3Filters(ao3Filters)),
    [ao3Filters, source],
  );
  const activeWpCount = useMemo(
    () => (source === "ao3" ? 0 : countActiveWattpadFilters(wattpadFilters)),
    [wattpadFilters, source],
  );
  const activeFilterCount = activeAo3Count + activeWpCount;

  const runSearch = useCallback(
    async (opts: {
      q: string;
      tag: string;
      source: SourceFilter;
      sort: SearchSort;
      ao3: Ao3Filters;
      wattpad: WattpadFilters;
      targetPage: number;
      append: boolean;
      allowEmptyBrowse?: boolean;
    }) => {
      const hasCriteria = Boolean(
        opts.q.trim() ||
          opts.tag.trim() ||
          (opts.source !== "wattpad" && countActiveAo3Filters(opts.ao3) > 0) ||
          (opts.source !== "ao3" &&
            countActiveWattpadFilters(opts.wattpad) > 0) ||
          opts.allowEmptyBrowse,
      );

      if (!hasCriteria) {
        abortRef.current?.abort();
        lastParamsKeyRef.current = "";
        setLoading(false);
        setLoadingMore(false);
        setResults([]);
        setRelatedResults([]);
        setRelatedTags([]);
        setTotalCount(null);
        setWarnings([]);
        setHasMore(false);
        setErrorMsg(null);
        setLoadMoreError(null);
        setHasSearched(false);
        setBrowseMode(false);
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
        setTotalCount(null);
        setRelatedResults([]);
        setRelatedTags([]);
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
          wattpad: opts.source === "ao3" ? undefined : opts.wattpad,
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        if (!opts.append && opts.q.trim()) {
          void addRecentSearch(opts.q.trim());
        }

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
        if (!opts.append) {
          setRelatedResults(res.relatedItems ?? []);
          setRelatedTags(res.relatedTags ?? []);
          setTotalCount(typeof res.total === "number" ? res.total : null);
        } else if (res.items.length > 0) {
          const addedIds = new Set(res.items.map((w) => w.id));
          setRelatedResults((prev) => prev.filter((w) => !addedIds.has(w.id)));
        }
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
    [addRecentSearch],
  );

  // Sync incoming navigation params (from Home Browse/Shelves/Zones or Story Detail tags).
  useEffect(() => {
    const qParam = typeof params.q === "string" ? params.q.trim() : "";
    const tagParam = typeof params.tag === "string" ? params.tag.trim() : "";
    const fandomParam =
      typeof params.fandom === "string" ? params.fandom.trim() : "";
    const sourceParam =
      typeof params.source === "string" ? params.source : undefined;
    const sortParam =
      typeof params.sort === "string" ? parseSearchSort(params.sort) : undefined;
    const browseParam =
      typeof params.browse === "string" ? params.browse === "1" : false;
    const completedParam =
      typeof params.completed === "string" ? params.completed === "1" : false;

    const key = `${qParam}|${tagParam}|${fandomParam}|${sourceParam ?? ""}|${sortParam ?? ""}|${browseParam ? "1" : ""}|${completedParam ? "1" : ""}`;
    if (key === "||||||" || key === lastParamsKeyRef.current) return;
    lastParamsKeyRef.current = key;

    const nextSource = fandomParam ? "ao3" : parseSourceFilter(sourceParam);
    const nextAo3: Ao3Filters = {
      ...(fandomParam ? { fandom: fandomParam } : {}),
      ...(completedParam && nextSource !== "wattpad" ? { completedOnly: true } : {}),
    };
    const nextWattpad: WattpadFilters =
      completedParam && nextSource !== "ao3" ? { completedOnly: true } : {};
    const defaultSort: SearchSort =
      nextSource === "ao3" ? "votes" : "relevance";
    const nextSort: SearchSort = sortParam
      ? coerceSortForSource(sortParam, nextSource)
      : defaultSort;
    const shouldBrowse = browseParam || Boolean(sortParam) || completedParam;

    setInputText(qParam);
    setSubmittedQuery(qParam);
    setActiveTag(tagParam);
    setSource(nextSource);
    setAo3Filters(nextAo3);
    setWattpadFilters(nextWattpad);
    setSort(nextSort);
    setBrowseMode(shouldBrowse);

    if (qParam || tagParam || fandomParam || shouldBrowse) {
      void runSearch({
        q: qParam,
        tag: tagParam,
        source: nextSource,
        sort: nextSort,
        ao3: nextAo3,
        wattpad: nextWattpad,
        targetPage: 1,
        append: false,
        allowEmptyBrowse: shouldBrowse,
      });
    } else {
      abortRef.current?.abort();
      setLoading(false);
      setLoadingMore(false);
      setResults([]);
      setRelatedResults([]);
      setRelatedTags([]);
      setTotalCount(null);
      setWarnings([]);
      setHasMore(false);
      setErrorMsg(null);
      setLoadMoreError(null);
      setHasSearched(false);
    }
    router.setParams({
      q: "",
      tag: "",
      fandom: "",
      source: "",
      sort: "",
      browse: "",
      completed: "",
    });
  }, [
    params.q,
    params.tag,
    params.fandom,
    params.source,
    params.sort,
    params.browse,
    params.completed,
    router,
    runSearch,
  ]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleSubmit = () => {
    lastParamsKeyRef.current = "";
    const q = inputText.trim();
    const directWorkId = parseDirectWorkInput(q);
    if (directWorkId) {
      Keyboard.dismiss();
      router.push({
        pathname: "/story/[id]",
        params: { id: directWorkId },
      });
      return;
    }

    setSubmittedQuery(q);
    setBrowseMode(false);
    void runSearch({
      q,
      tag: activeTag,
      source,
      sort,
      ao3: ao3Filters,
      wattpad: wattpadFilters,
      targetPage: 1,
      append: false,
      allowEmptyBrowse: false,
    });
  };

  const handleClearInput = () => {
    setInputText("");
    setSubmittedQuery("");
    if (!activeTag && activeFilterCount === 0 && !browseMode) {
      abortRef.current?.abort();
      lastParamsKeyRef.current = "";
      setLoading(false);
      setLoadingMore(false);
      setResults([]);
      setRelatedResults([]);
      setRelatedTags([]);
      setTotalCount(null);
      setWarnings([]);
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
      wattpad: wattpadFilters,
      targetPage: 1,
      append: false,
      allowEmptyBrowse: browseMode,
    });
  };

  const handleSourceChange = (nextSource: SourceFilter) => {
    lastParamsKeyRef.current = "";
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
        wattpad: wattpadFilters,
        targetPage: 1,
        append: false,
        allowEmptyBrowse: browseMode,
      });
    }
  };

  const handleSortChange = (nextSort: SearchSort) => {
    lastParamsKeyRef.current = "";
    setSort(nextSort);
    if (hasSearched) {
      void runSearch({
        q: submittedQuery,
        tag: activeTag,
        source,
        sort: nextSort,
        ao3: ao3Filters,
        wattpad: wattpadFilters,
        targetPage: 1,
        append: false,
        allowEmptyBrowse: browseMode,
      });
    }
  };

  const handleApplyAo3Filters = (
    nextFilters: Ao3Filters,
    nextSort: SearchSort,
  ) => {
    lastParamsKeyRef.current = "";
    const nextSource: SourceFilter =
      source === "wattpad" ||
      (source === "all" && !DEFAULT_SORT_OPTIONS.some((o) => o.key === nextSort))
        ? "ao3"
        : source;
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
      wattpad: wattpadFilters,
      targetPage: 1,
      append: false,
      allowEmptyBrowse: browseMode,
    });
  };

  const handleApplyWattpadFilters = (
    nextFilters: WattpadFilters,
    nextSort: SearchSort,
  ) => {
    lastParamsKeyRef.current = "";
    const nextSource: SourceFilter =
      source === "ao3" ||
      (source === "all" && !DEFAULT_SORT_OPTIONS.some((o) => o.key === nextSort))
        ? "wattpad"
        : source;
    const nextQ = inputText.trim();
    const coercedSort = coerceSortForSource(nextSort, nextSource);
    setSource(nextSource);
    setSubmittedQuery(nextQ);
    setWattpadFilters(nextFilters);
    setSort(coercedSort);
    void runSearch({
      q: nextQ,
      tag: activeTag,
      source: nextSource,
      sort: coercedSort,
      ao3: ao3Filters,
      wattpad: nextFilters,
      targetPage: 1,
      append: false,
      allowEmptyBrowse: browseMode,
    });
  };

  const handleQuickTag = (tag: string) => {
    lastParamsKeyRef.current = "";
    const nextQ = inputText.trim();
    setSubmittedQuery(nextQ);
    setActiveTag(tag);
    setBrowseMode(false);
    void runSearch({
      q: nextQ,
      tag,
      source,
      sort,
      ao3: ao3Filters,
      wattpad: wattpadFilters,
      targetPage: 1,
      append: false,
      allowEmptyBrowse: false,
    });
  };

  const handleRelatedTagPress = (tag: string) => {
    lastParamsKeyRef.current = "";
    setInputText("");
    setSubmittedQuery("");
    setActiveTag(tag);
    setBrowseMode(false);
    void runSearch({
      q: "",
      tag,
      source,
      sort,
      ao3: ao3Filters,
      wattpad: wattpadFilters,
      targetPage: 1,
      append: false,
      allowEmptyBrowse: false,
    });
  };

  const handleRunRecentSearch = (query: string) => {
    lastParamsKeyRef.current = "";
    setInputText(query);
    setSubmittedQuery(query);
    setBrowseMode(false);
    void runSearch({
      q: query,
      tag: activeTag,
      source,
      sort,
      ao3: ao3Filters,
      wattpad: wattpadFilters,
      targetPage: 1,
      append: false,
      allowEmptyBrowse: false,
    });
  };

  const applyFilterUpdate = useCallback(
    (nextTag: string, nextAo3: Ao3Filters, nextWp: WattpadFilters) => {
      lastParamsKeyRef.current = "";
      setActiveTag(nextTag);
      setAo3Filters(nextAo3);
      setWattpadFilters(nextWp);
      void runSearch({
        q: submittedQuery,
        tag: nextTag,
        source,
        sort,
        ao3: nextAo3,
        wattpad: nextWp,
        targetPage: 1,
        append: false,
        allowEmptyBrowse: browseMode,
      });
    },
    [submittedQuery, source, sort, browseMode, runSearch],
  );

  const handleRetry = () => {
    void runSearch({
      q: submittedQuery,
      tag: activeTag,
      source,
      sort,
      ao3: ao3Filters,
      wattpad: wattpadFilters,
      targetPage: 1,
      append: false,
      allowEmptyBrowse: browseMode,
    });
  };

  const handleLoadMore = () => {
    if (loading || loadingMore || !hasMore || loadMoreError) return;
    void runSearch({
      q: submittedQuery,
      tag: activeTag,
      source,
      sort,
      ao3: ao3Filters,
      wattpad: wattpadFilters,
      targetPage: page + 1,
      append: true,
      allowEmptyBrowse: browseMode,
    });
  };

  const activeChips = useMemo<ActiveFilterChipItem[]>(() => {
    const chips: ActiveFilterChipItem[] = [];
    if (activeTag) {
      chips.push({
        key: "tag",
        label: `#${activeTag}`,
        tone: "tag",
        onRemove: () => applyFilterUpdate("", ao3Filters, wattpadFilters),
      });
    }

    if (source !== "wattpad") {
      if (ao3Filters.fandom) {
        chips.push({
          key: "ao3:fandom",
          label: `Fandom: ${ao3Filters.fandom}`,
          tone: "ao3",
          onRemove: () => {
            const { fandom: _drop, ...rest } = ao3Filters;
            applyFilterUpdate(activeTag, rest, wattpadFilters);
          },
        });
      }
      if (ao3Filters.relationships?.length) {
        chips.push({
          key: "ao3:rel",
          label: `Ship: ${ao3Filters.relationships.join(", ")}`,
          tone: "ao3",
          onRemove: () => {
            const { relationships: _drop, ...rest } = ao3Filters;
            applyFilterUpdate(activeTag, rest, wattpadFilters);
          },
        });
      }
      if (ao3Filters.characters?.length) {
        chips.push({
          key: "ao3:char",
          label: `Char: ${ao3Filters.characters.join(", ")}`,
          tone: "ao3",
          onRemove: () => {
            const { characters: _drop, ...rest } = ao3Filters;
            applyFilterUpdate(activeTag, rest, wattpadFilters);
          },
        });
      }
      if (ao3Filters.includeTags?.length) {
        chips.push({
          key: "ao3:inc",
          label: `+${ao3Filters.includeTags.join(", ")}`,
          tone: "ao3",
          onRemove: () => {
            const { includeTags: _drop, ...rest } = ao3Filters;
            applyFilterUpdate(activeTag, rest, wattpadFilters);
          },
        });
      }
      if (ao3Filters.excludeTags?.length) {
        chips.push({
          key: "ao3:exc",
          label: `-${ao3Filters.excludeTags.join(", ")}`,
          tone: "ao3",
          onRemove: () => {
            const { excludeTags: _drop, ...rest } = ao3Filters;
            applyFilterUpdate(activeTag, rest, wattpadFilters);
          },
        });
      }
      if (ao3Filters.rating) {
        chips.push({
          key: "ao3:rating",
          label: `Rating: ${ao3Filters.rating.replace("_", " ")}`,
          tone: "ao3",
          onRemove: () => {
            const { rating: _drop, ...rest } = ao3Filters;
            applyFilterUpdate(activeTag, rest, wattpadFilters);
          },
        });
      }
      if (ao3Filters.categories?.length) {
        chips.push({
          key: "ao3:cat",
          label: `Cat: ${ao3Filters.categories.map((c) => c.toUpperCase().replace("_", "/")).join(", ")}`,
          tone: "ao3",
          onRemove: () => {
            const { categories: _drop, ...rest } = ao3Filters;
            applyFilterUpdate(activeTag, rest, wattpadFilters);
          },
        });
      }
      if (ao3Filters.warnings?.length) {
        chips.push({
          key: "ao3:warn",
          label: `Warnings (${ao3Filters.warnings.length})`,
          tone: "ao3",
          onRemove: () => {
            const { warnings: _drop, ...rest } = ao3Filters;
            applyFilterUpdate(activeTag, rest, wattpadFilters);
          },
        });
      }
      if (ao3Filters.minWords || ao3Filters.maxWords) {
        const minLabel = ao3Filters.minWords
          ? formatCompactCount(ao3Filters.minWords)
          : "0";
        const maxLabel = ao3Filters.maxWords
          ? formatCompactCount(ao3Filters.maxWords)
          : "∞";
        chips.push({
          key: "ao3:words",
          label: `Words: ${minLabel}–${maxLabel}`,
          tone: "ao3",
          onRemove: () => {
            const { minWords: _a, maxWords: _b, ...rest } = ao3Filters;
            applyFilterUpdate(activeTag, rest, wattpadFilters);
          },
        });
      }
      if (ao3Filters.language) {
        chips.push({
          key: "ao3:lang",
          label: `AO3 Lang: ${ao3Filters.language.toUpperCase()}`,
          tone: "ao3",
          onRemove: () => {
            const { language: _drop, ...rest } = ao3Filters;
            applyFilterUpdate(activeTag, rest, wattpadFilters);
          },
        });
      }
      if (ao3Filters.crossover && ao3Filters.crossover !== "include") {
        chips.push({
          key: "ao3:cross",
          label:
            ao3Filters.crossover === "exclude"
              ? "No Crossovers"
              : "Crossovers Only",
          tone: "ao3",
          onRemove: () => {
            const { crossover: _drop, ...rest } = ao3Filters;
            applyFilterUpdate(activeTag, rest, wattpadFilters);
          },
        });
      }
      if (ao3Filters.completedOnly) {
        chips.push({
          key: "ao3:done",
          label: "AO3 Completed",
          tone: "ao3",
          onRemove: () => {
            const { completedOnly: _drop, ...rest } = ao3Filters;
            applyFilterUpdate(activeTag, rest, wattpadFilters);
          },
        });
      }
      if (ao3Filters.singleChapter) {
        chips.push({
          key: "ao3:oneshot",
          label: "One-shots",
          tone: "ao3",
          onRemove: () => {
            const { singleChapter: _drop, ...rest } = ao3Filters;
            applyFilterUpdate(activeTag, rest, wattpadFilters);
          },
        });
      }
    }

    if (source !== "ao3") {
      if (wattpadFilters.completedOnly) {
        chips.push({
          key: "wp:done",
          label: "WP Completed",
          tone: "wp",
          onRemove: () => {
            const { completedOnly: _drop, ...rest } = wattpadFilters;
            applyFilterUpdate(activeTag, ao3Filters, rest);
          },
        });
      }
      if (wattpadFilters.freeOnly) {
        chips.push({
          key: "wp:free",
          label: "Free Only",
          tone: "wp",
          onRemove: () => {
            const { freeOnly: _drop, ...rest } = wattpadFilters;
            applyFilterUpdate(activeTag, ao3Filters, rest);
          },
        });
      }
      if (wattpadFilters.mature && wattpadFilters.mature !== "all") {
        chips.push({
          key: "wp:mature",
          label:
            wattpadFilters.mature === "exclude"
              ? "Hide Mature"
              : "Mature Only",
          tone: "wp",
          onRemove: () => {
            const { mature: _drop, ...rest } = wattpadFilters;
            applyFilterUpdate(activeTag, ao3Filters, rest);
          },
        });
      }
      if (wattpadFilters.language) {
        chips.push({
          key: "wp:lang",
          label: `WP Lang: ${wattpadFilters.language.toUpperCase()}`,
          tone: "wp",
          onRemove: () => {
            const { language: _drop, ...rest } = wattpadFilters;
            applyFilterUpdate(activeTag, ao3Filters, rest);
          },
        });
      }
    }

    return chips;
  }, [activeTag, ao3Filters, wattpadFilters, source, applyFilterUpdate]);

  const listRows = useMemo<SearchListRow[]>(() => {
    const rows: SearchListRow[] = [];
    if (results.length === 0 && relatedResults.length > 0) {
      rows.push({
        kind: "relatedHeader",
        key: "related-header",
        title: "Related Stories",
        subtitle: submittedQuery
          ? `No exact matches for "${submittedQuery}" — showing related material`
          : "Showing related material",
      });
      for (const work of relatedResults) {
        rows.push({ kind: "relatedWork", key: `rel:${work.id}`, work });
      }
      return rows;
    }

    if (results.length > 0 && relatedResults.length > 0 && results.length <= 6) {
      for (const work of results) {
        rows.push({ kind: "work", key: work.id, work });
      }
      rows.push({
        kind: "relatedHeader",
        key: "related-header",
        title: "Related Stories",
        subtitle: "More stories you might like",
      });
      for (const work of relatedResults) {
        rows.push({ kind: "relatedWork", key: `rel:${work.id}`, work });
      }
      return rows;
    }

    if (results.length > 6 && relatedResults.length > 0) {
      const head = results.slice(0, 5);
      const tail = results.slice(5);
      for (const work of head) {
        rows.push({ kind: "work", key: work.id, work });
      }
      rows.push({
        kind: "relatedCarousel",
        key: "related-carousel",
        title: submittedQuery
          ? `Related to "${submittedQuery}"`
          : "Related Stories",
        subtitle: "Based on matching tags & topics",
        items: relatedResults,
      });
      for (const work of tail) {
        rows.push({ kind: "work", key: work.id, work });
      }
      return rows;
    }

    for (const work of results) {
      rows.push({ kind: "work", key: work.id, work });
    }
    return rows;
  }, [results, relatedResults, submittedQuery]);

  const renderWorkCard = (item: UnifiedWork) => {
    const isAo3 = item.source === "ao3";
    const preview = stripHtmlToText(item.summary);
    const previewTags = getPreviewTags(item);
    const primaryFandom = item.tags.fandoms?.[0];

    return (
      <View>
        <Pressable
          style={({ pressed }) => [
            styles.resultRow,
            isAo3 ? styles.resultRowAo3 : styles.resultRowWp,
            pressed && styles.rowPressed,
          ]}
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
            <View style={styles.resultMetaTop}>
              <View
                style={[
                  styles.resultSourcePill,
                  isAo3 ? styles.resultSourceAo3 : styles.resultSourceWp,
                ]}
              >
                <Text style={styles.resultSourceText}>
                  {isAo3 ? "AO3" : "WATTPAD"}
                </Text>
              </View>
              {isAo3 && primaryFandom ? (
                <Text style={styles.resultFandom} numberOfLines={1}>
                  {primaryFandom}
                </Text>
              ) : null}
              {item.status === "completed" ? (
                <View style={styles.resultCompletePill}>
                  <Text style={styles.resultCompleteText}>Complete</Text>
                </View>
              ) : null}
            </View>

            <Text style={styles.resultTitle} numberOfLines={2}>
              {item.title}
            </Text>
            <Text style={styles.resultAuthor} numberOfLines={1}>
              by {item.author.name}
              {isAo3 && item.stats.wordCount
                ? `  •  ${formatCompactCount(item.stats.wordCount)} words`
                : ""}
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
        <View style={styles.hairline} />
      </View>
    );
  };

  const renderSearchListRow = ({ item }: { item: SearchListRow }) => {
    if (item.kind === "work" || item.kind === "relatedWork") {
      return renderWorkCard(item.work);
    }

    if (item.kind === "relatedHeader") {
      return (
        <View style={styles.relatedHeaderBox}>
          <Text style={styles.relatedHeaderTitle} accessibilityRole="header">
            {item.title}
          </Text>
          {item.subtitle ? (
            <Text style={styles.relatedHeaderSub}>{item.subtitle}</Text>
          ) : null}
        </View>
      );
    }

    return (
      <View style={styles.relatedCarouselWrap}>
        <StoryCarousel
          variant="compact"
          title={item.title}
          subtitle={item.subtitle}
          items={item.items.map((work) => ({ work }))}
          onPressItem={({ work }) =>
            router.push({
              pathname: "/story/[id]",
              params: { id: work.id },
            })
          }
        />
      </View>
    );
  };

  const sortOptions = getSortOptionsForSource(source);
  const quickTags =
    source === "ao3"
      ? AO3_QUICK_TAGS
      : source === "wattpad"
        ? WATTPAD_QUICK_TAGS
        : MIXED_QUICK_TAGS;

  const openPrimaryFilterSheet = () => {
    if (source === "wattpad") {
      setWpFilterSheetOpen(true);
    } else {
      setAo3FilterSheetOpen(true);
    }
  };

  const sourceLabel =
    source === "wattpad"
      ? "Wattpad"
      : source === "ao3"
        ? "Archive of Our Own"
        : "Wattpad & AO3";

  return (
    <View style={styles.screen}>
      {/* Classic 2017 Orange Top Search Bar */}
      <View style={[styles.searchHeader, { paddingTop: insets.top + 8 }]}>
        <View style={styles.inputBox}>
          <SearchIcon size={17} color={TOKENS.colors.textMuted} />
          <TextInput
            value={inputText}
            onChangeText={setInputText}
            placeholder={
              source === "ao3"
                ? "Search AO3 works, fandoms, tags, or URL..."
                : source === "wattpad"
                  ? "Search Wattpad stories, authors, tags, or URL..."
                  : "Search stories, tags, or paste story URL..."
            }
            placeholderTextColor={TOKENS.colors.textMuted}
            style={styles.searchInput}
            accessibilityLabel="Search stories, authors, tags, or paste a story URL"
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
            source === "ao3" && styles.filterBtnAo3,
            (source === "wattpad" || activeFilterCount > 0) &&
              source !== "ao3" &&
              styles.filterBtnHighlight,
          ]}
          onPress={openPrimaryFilterSheet}
          accessibilityRole="button"
          accessibilityLabel={
            source === "wattpad"
              ? "Open Wattpad filters"
              : "Open AO3 advanced filters"
          }
        >
          <SlidersHorizontal size={18} color="#FFFFFF" />
          {activeFilterCount > 0 ? (
            <View style={styles.filterCountBadge}>
              <Text style={styles.filterCountText}>{activeFilterCount}</Text>
            </View>
          ) : null}
        </Pressable>
      </View>

      {/* Source selector strip */}
      <TopSubTabBar
        tabs={SOURCE_TABS}
        activeKey={source}
        onChange={handleSourceChange}
      />

      {/* Compact sort + filter launcher strip */}
      <View style={styles.sortBar}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.sortScroll}
        >
          {source === "all" ? (
            <>
              <Pressable
                style={styles.wpLauncherChip}
                onPress={() => setWpFilterSheetOpen(true)}
                accessibilityRole="button"
                accessibilityLabel="Open Wattpad filters"
              >
                <Text style={styles.wpLauncherText}>
                  WP Filters
                  {countActiveWattpadFilters(wattpadFilters) > 0
                    ? ` (${countActiveWattpadFilters(wattpadFilters)})`
                    : ""}
                </Text>
              </Pressable>
              <Pressable
                style={styles.ao3LauncherChip}
                onPress={() => setAo3FilterSheetOpen(true)}
                accessibilityRole="button"
                accessibilityLabel="Open AO3 filters"
              >
                <Text style={styles.ao3LauncherText}>
                  AO3 Filters
                  {countActiveAo3Filters(ao3Filters) > 0
                    ? ` (${countActiveAo3Filters(ao3Filters)})`
                    : ""}
                </Text>
              </Pressable>
            </>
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

      {/* Removable active filter chips */}
      {activeChips.length > 0 ? (
        <View style={styles.activeFiltersBar}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.activeFiltersScroll}
          >
            {activeChips.map((chip) => (
              <Pressable
                key={chip.key}
                style={[
                  styles.activeChip,
                  chip.tone === "ao3"
                    ? styles.activeChipAo3
                    : chip.tone === "wp"
                      ? styles.activeChipWp
                      : styles.activeChipTag,
                ]}
                onPress={chip.onRemove}
                accessibilityRole="button"
                accessibilityLabel={`Remove filter ${chip.label}`}
              >
                <Text style={styles.activeChipText} numberOfLines={1}>
                  {chip.label}
                </Text>
                <X size={11} color="#FFFFFF" />
              </Pressable>
            ))}
            {activeChips.length >= 2 ? (
              <Pressable
                style={styles.clearAllChip}
                onPress={() => applyFilterUpdate("", {}, {})}
                accessibilityRole="button"
                accessibilityLabel="Clear all filters"
              >
                <Text style={styles.clearAllChipText}>Clear all</Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </View>
      ) : null}

      {warnings.length > 0 ? (
        <View style={styles.warningStrip}>
          <Text style={styles.warningText}>{warnings.join(" • ")}</Text>
        </View>
      ) : null}

      {hasSearched &&
      !loading &&
      !errorMsg &&
      (results.length > 0 || relatedResults.length > 0) ? (
        <View style={styles.summaryStrip}>
          <Text style={styles.summaryStripText}>
            {results.length > 0
              ? totalCount !== null
                ? `${formatCompactCount(totalCount)} results`
                : `${results.length}${hasMore ? "+" : ""} stories`
              : `${relatedResults.length} related stories`}{" "}
            • {sourceLabel}
          </Text>
        </View>
      ) : null}

      {hasSearched && !loading && !errorMsg && relatedTags.length > 0 ? (
        <View style={styles.relatedTagsBar}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.relatedTagsScroll}
          >
            <Text style={styles.relatedTagsLabel}>RELATED</Text>
            {relatedTags.map((tag) => (
              <Pressable
                key={`rel-tag:${tag}`}
                style={styles.relatedTagChip}
                hitSlop={4}
                onPress={() => handleRelatedTagPress(tag)}
                accessibilityRole="button"
                accessibilityLabel={`Search related tag ${tag}`}
              >
                <Text style={styles.relatedTagChipText} numberOfLines={1}>
                  #{tag}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.centeredBox}>
          <ActivityIndicator color={TOKENS.colors.brandOrange} />
          <Text style={styles.centeredText}>Searching {sourceLabel}…</Text>
        </View>
      ) : errorMsg ? (
        <View style={styles.centeredBox}>
          <Text style={styles.errorTitle}>Search Unavailable</Text>
          <Text style={styles.centeredText}>{errorMsg}</Text>
          <View style={styles.errorBtnRow}>
            <Pressable style={styles.primaryBtn} onPress={handleRetry}>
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
          {recentSearches.length > 0 ? (
            <View style={styles.sectionBlock}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.quickHeading} accessibilityRole="header">
                  RECENT SEARCHES
                </Text>
                <Pressable
                  onPress={() => void clearRecentSearches()}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="Clear recent searches"
                >
                  <Text style={styles.clearRecentText}>Clear</Text>
                </Pressable>
              </View>
              <View style={styles.recentWrap}>
                {recentSearches.map((item) => (
                  <View key={item} style={styles.recentChip}>
                    <Pressable
                      style={styles.recentChipMain}
                      onPress={() => handleRunRecentSearch(item)}
                      accessibilityRole="button"
                      accessibilityLabel={`Search again for ${item}`}
                    >
                      <Clock size={12} color={TOKENS.colors.textSecondary} />
                      <Text style={styles.recentChipText} numberOfLines={1}>
                        {item}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void removeRecentSearch(item)}
                      hitSlop={6}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${item} from recent searches`}
                    >
                      <X size={13} color={TOKENS.colors.textMuted} />
                    </Pressable>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          <View style={styles.sectionBlock}>
            <Text style={styles.quickHeading} accessibilityRole="header">
              {source === "ao3"
                ? "POPULAR AO3 TAGS"
                : source === "wattpad"
                  ? "POPULAR WATTPAD TAGS"
                  : "POPULAR TAGS"}
            </Text>
            <View style={styles.quickWrap}>
              {quickTags.map((tag) => (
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
          </View>

          {source !== "ao3" ? (
            <View style={styles.wpHintBox}>
              <Text style={styles.hintTitle}>Wattpad Filters & Sort</Text>
              <Text style={styles.hintBody}>
                Filter Wattpad stories by Completed status, Free only (hide
                paid), Mature toggle, language, or sort by Votes, Reads, and
                Hot.
              </Text>
              <Pressable
                style={styles.secondaryBtn}
                accessibilityRole="button"
                onPress={() => {
                  if (source === "all") {
                    setSource("wattpad");
                    setSort((prev) => coerceSortForSource(prev, "wattpad"));
                  }
                  setWpFilterSheetOpen(true);
                }}
              >
                <Text style={styles.secondaryBtnText}>
                  OPEN WATTPAD FILTERS
                </Text>
              </Pressable>
            </View>
          ) : null}

          {source !== "wattpad" ? (
            <View style={styles.ao3HintBox}>
              <Text style={styles.hintTitle}>AO3 Advanced Filters</Text>
              <Text style={styles.hintBody}>
                Search AO3 by Fandom, Relationships, Characters, Include/Exclude
                Tags, Word Count range, Rating, Categories, Warnings, or
                Kudos/Bookmarks sort.
              </Text>
              <Pressable
                style={styles.secondaryBtn}
                accessibilityRole="button"
                onPress={() => {
                  if (source === "all") {
                    setSource("ao3");
                    setSort((prev) => coerceSortForSource(prev, "ao3"));
                  }
                  setAo3FilterSheetOpen(true);
                }}
              >
                <Text style={styles.secondaryBtnText}>OPEN AO3 FILTERS</Text>
              </Pressable>
            </View>
          ) : null}

          <Text style={styles.urlTipText}>
            Tip: Paste a Wattpad or AO3 story link or ID (e.g. ao3:543210 or
            wp:123456) in the search bar to open it directly.
          </Text>
        </ScrollView>
      ) : (
        <FlatList
          data={listRows}
          keyExtractor={(row) => row.key}
          renderItem={renderSearchListRow}
          contentContainerStyle={styles.resultsList}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.4}
          ListEmptyComponent={
            <View style={styles.centeredBox}>
              <Text style={styles.errorTitle}>No Stories Found</Text>
              <Text style={styles.centeredText}>
                Try different keywords, switch source tabs, or relax your active
                filters.
              </Text>
            </View>
          }
          ListFooterComponent={
            hasMore ? (
              <View style={styles.footerBox}>
                {loadMoreError ? (
                  <>
                    <Text style={styles.loadMoreErrorText}>
                      {loadMoreError}
                    </Text>
                    <Pressable
                      style={styles.loadMoreBtn}
                      onPress={() => {
                        setLoadMoreError(null);
                        void runSearch({
                          q: submittedQuery,
                          tag: activeTag,
                          source,
                          sort,
                          ao3: ao3Filters,
                          wattpad: wattpadFilters,
                          targetPage: page + 1,
                          append: true,
                          allowEmptyBrowse: browseMode,
                        });
                      }}
                      accessibilityRole="button"
                    >
                      <Text style={styles.loadMoreText}>RETRY LOAD MORE</Text>
                    </Pressable>
                  </>
                ) : loadingMore ? (
                  <View style={styles.loadingMoreRow}>
                    <ActivityIndicator
                      size="small"
                      color={TOKENS.colors.brandOrange}
                    />
                    <Text style={styles.loadingMoreLabel}>
                      Loading more stories…
                    </Text>
                  </View>
                ) : (
                  <Pressable
                    style={styles.loadMoreBtn}
                    onPress={handleLoadMore}
                    accessibilityRole="button"
                  >
                    <Text style={styles.loadMoreText}>LOAD MORE STORIES</Text>
                  </Pressable>
                )}
              </View>
            ) : listRows.length > 0 ? (
              <Text style={styles.endText}>End of results</Text>
            ) : (
              <View style={styles.footerSpacer} />
            )
          }
        />
      )}

      <Ao3FilterSheet
        visible={ao3FilterSheetOpen}
        filters={ao3Filters}
        sort={sort}
        onClose={() => setAo3FilterSheetOpen(false)}
        onApply={handleApplyAo3Filters}
      />

      <WattpadFilterSheet
        visible={wpFilterSheetOpen}
        filters={wattpadFilters}
        sort={sort}
        onClose={() => setWpFilterSheetOpen(false)}
        onApply={handleApplyWattpadFilters}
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
  filterBtnAo3: {
    backgroundColor: TOKENS.colors.ao3Crimson,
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
  wpLauncherChip: {
    minHeight: 34,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: TOKENS.radius.chip,
    borderWidth: 1,
    borderColor: TOKENS.colors.wattpadBorder,
    backgroundColor: TOKENS.colors.wattpadTintBg,
    justifyContent: "center",
  },
  wpLauncherText: {
    fontSize: 11,
    fontWeight: "700",
    color: TOKENS.colors.brandOrangeLink,
  },
  ao3LauncherChip: {
    minHeight: 34,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: TOKENS.radius.chip,
    borderWidth: 1,
    borderColor: TOKENS.colors.ao3Border,
    backgroundColor: TOKENS.colors.ao3TintBg,
    justifyContent: "center",
  },
  ao3LauncherText: {
    fontSize: 11,
    fontWeight: "700",
    color: TOKENS.colors.ao3Crimson,
  },
  sortChip: {
    minHeight: 34,
    paddingHorizontal: 11,
    paddingVertical: 6,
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
  activeFiltersBar: {
    backgroundColor: TOKENS.colors.bgPrimary,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  activeFiltersScroll: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    gap: 6,
    alignItems: "center",
  },
  activeChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minHeight: 30,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: TOKENS.radius.chip,
    maxWidth: 200,
  },
  activeChipTag: {
    backgroundColor: TOKENS.colors.tealDark,
  },
  activeChipAo3: {
    backgroundColor: TOKENS.colors.ao3Crimson,
  },
  activeChipWp: {
    backgroundColor: TOKENS.colors.brandOrangeLink,
  },
  activeChipText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#FFFFFF",
    flexShrink: 1,
  },
  clearAllChip: {
    minHeight: 30,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: TOKENS.radius.chip,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderButton,
    backgroundColor: TOKENS.colors.bgPrimary,
    justifyContent: "center",
  },
  clearAllChipText: {
    fontSize: 11,
    fontWeight: "600",
    color: TOKENS.colors.textSecondary,
  },
  summaryStrip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  summaryStripText: {
    fontSize: 11,
    fontWeight: "600",
    color: TOKENS.colors.textSecondary,
  },
  relatedTagsBar: {
    backgroundColor: TOKENS.colors.bgPrimary,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  relatedTagsScroll: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 6,
    alignItems: "center",
  },
  relatedTagsLabel: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.6,
    color: TOKENS.colors.textMuted,
    marginRight: 2,
  },
  relatedTagChip: {
    minHeight: 28,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: TOKENS.radius.chip,
    backgroundColor: TOKENS.colors.bgChip,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    justifyContent: "center",
    maxWidth: 180,
  },
  relatedTagChipText: {
    fontSize: 11,
    fontWeight: "600",
    color: TOKENS.colors.textPrimary,
  },
  relatedHeaderBox: {
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 10,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
    gap: 2,
  },
  relatedHeaderTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
    letterSpacing: 0.3,
  },
  relatedHeaderSub: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
  },
  relatedCarouselWrap: {
    paddingTop: 8,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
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
    paddingBottom: 28,
  },
  sectionBlock: {
    gap: 8,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  clearRecentText: {
    fontSize: 12,
    fontWeight: "600",
    color: TOKENS.colors.brandOrangeLink,
  },
  recentWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  recentChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    paddingLeft: 10,
    paddingRight: 8,
    paddingVertical: 6,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    backgroundColor: TOKENS.colors.bgPrimary,
    maxWidth: "100%",
  },
  recentChipMain: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    flexShrink: 1,
  },
  recentChipText: {
    fontSize: 12,
    fontWeight: "500",
    color: TOKENS.colors.textPrimary,
    maxWidth: 180,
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
    minHeight: 38,
    paddingHorizontal: 12,
    paddingVertical: 8,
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
  wpHintBox: {
    padding: 14,
    borderWidth: 1,
    borderColor: TOKENS.colors.wattpadBorder,
    borderLeftWidth: 3,
    borderLeftColor: TOKENS.colors.brandOrange,
    borderRadius: TOKENS.radius.card,
    backgroundColor: TOKENS.colors.bgPrimary,
    gap: 8,
  },
  ao3HintBox: {
    padding: 14,
    borderWidth: 1,
    borderColor: TOKENS.colors.ao3Border,
    borderLeftWidth: 3,
    borderLeftColor: TOKENS.colors.ao3Crimson,
    borderRadius: TOKENS.radius.card,
    backgroundColor: TOKENS.colors.bgPrimary,
    gap: 8,
  },
  hintTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
  },
  hintBody: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
    lineHeight: 18,
  },
  urlTipText: {
    fontSize: 11,
    color: TOKENS.colors.textMuted,
    lineHeight: 16,
    textAlign: "center",
    paddingHorizontal: 8,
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
    borderLeftWidth: 3,
  },
  resultRowWp: {
    borderLeftColor: TOKENS.colors.brandOrange,
  },
  resultRowAo3: {
    borderLeftColor: TOKENS.colors.ao3Crimson,
  },
  rowPressed: {
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  resultBody: {
    flex: 1,
    gap: 3,
  },
  resultMetaTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 1,
  },
  resultSourcePill: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 2,
  },
  resultSourceWp: {
    backgroundColor: TOKENS.colors.brandOrangeLink,
  },
  resultSourceAo3: {
    backgroundColor: TOKENS.colors.ao3Crimson,
  },
  resultSourceText: {
    fontSize: 9,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.4,
  },
  resultFandom: {
    flex: 1,
    fontSize: 11,
    fontWeight: "600",
    color: TOKENS.colors.textSecondary,
  },
  resultCompletePill: {
    backgroundColor: TOKENS.colors.tealDark,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 2,
  },
  resultCompleteText: {
    fontSize: 9,
    fontWeight: "700",
    color: "#FFFFFF",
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
    minHeight: 40,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderButton,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 14,
    paddingVertical: 9,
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
  loadingMoreRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  loadingMoreLabel: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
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
