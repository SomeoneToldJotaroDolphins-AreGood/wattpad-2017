import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ChevronRight, Plus, X } from "lucide-react-native";
import {
  stripHtmlToText,
  type SearchSort,
  type SourceFilter,
  type UnifiedWork,
  type WorkId,
} from "@wattpad2017/shared";
import { apiClient } from "../../src/api/client";
import { AppHeader } from "../../src/components/AppHeader";
import { BookCoverCard } from "../../src/components/BookCoverCard";
import { ForYouSection } from "../../src/components/ForYouSection";
import { StatRow } from "../../src/components/StatRow";
import {
  StoryCarousel,
  type StoryCarouselItem,
} from "../../src/components/StoryCarousel";
import { TopSubTabBar } from "../../src/components/TopSubTabBar";
import {
  NavSearchIcon,
  WattpadLogoMark,
} from "../../src/components/WattpadIcons";
import {
  getLibraryWorks,
  getReadingLists,
  type LibraryWorkRecord,
} from "../../src/db/schema";
import {
  buildTasteProfile,
  planRecommendationQueries,
  rankRecommendations,
  type TasteChip,
} from "../../src/recommendations/engine";
import { fetchRecommendationCandidates } from "../../src/recommendations/fetcher";
import { useConfigStore } from "../../src/store/useConfigStore";
import { useRecommendationStore } from "../../src/store/useRecommendationStore";
import { TOKENS } from "../../src/theme/tokens";
import {
  formatCompactCount,
  getAo3CoverPalette,
  normalizeProgressFraction,
} from "../../src/utils/format";

type HomeSubTab = "recommended" | "browse";
type FeedSortMode = "popular" | "fresh" | "completed";

const HOME_TABS: Array<{ key: HomeSubTab; label: string }> = [
  { key: "recommended", label: "RECOMMENDED" },
  { key: "browse", label: "BROWSE" },
];

const FEED_MODES: Array<{ key: FeedSortMode; label: string }> = [
  { key: "popular", label: "Popular" },
  { key: "fresh", label: "Fresh" },
  { key: "completed", label: "Completed" },
];

const AO3_TROPES = [
  "Slow Burn",
  "Found Family",
  "Hurt/Comfort",
  "Time Travel",
  "Alternate Universe",
  "Enemies to Lovers",
];

interface GenreTile {
  label: string;
  tag: string;
  bg: string;
}

const GENRE_TILES: GenreTile[] = [
  { label: "Fantasy", tag: "fantasy", bg: "#3B5998" },
  { label: "Romance", tag: "romance", bg: "#C0395B" },
  { label: "Sci-Fi", tag: "scifi", bg: "#2B6E7D" },
  { label: "Fanfiction", tag: "fanfiction", bg: "#990000" },
  { label: "Mystery", tag: "mystery", bg: "#4A4E69" },
  { label: "Thriller", tag: "thriller", bg: "#2F3E46" },
  { label: "Adventure", tag: "adventure", bg: "#A44F11" },
  { label: "Historical", tag: "historical", bg: "#6C584C" },
  { label: "Paranormal", tag: "paranormal", bg: "#5B3E6E" },
  { label: "Poetry", tag: "poetry", bg: "#3A6B5C" },
];

function getRecordProgress(record: LibraryWorkRecord): number {
  if (!record.progress) return 0;
  const total = record.work.stats.parts || record.work.chapters.length;
  return normalizeProgressFraction(
    record.progress.percentComplete,
    record.progress.chapterIndex,
    total,
  );
}

function getPreviewTags(work: UnifiedWork): string[] {
  const combined = [
    ...(work.tags.relationships ?? []),
    ...work.tags.freeform,
  ];
  return combined.slice(0, 3);
}

function FeedItemSeparator() {
  return <View style={styles.hairline} />;
}

export default function HomeScreen() {
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();

  const configVersion = useConfigStore((s) => s.configVersion);
  const pinnedFandoms = useConfigStore((s) => s.pinnedFandoms);
  const recentSearches = useConfigStore((s) => s.recentSearches);
  const configHydrated = useConfigStore((s) => s.hydrated);
  const addPinnedFandom = useConfigStore((s) => s.addPinnedFandom);
  const removePinnedFandom = useConfigStore((s) => s.removePinnedFandom);

  const recentViews = useRecommendationStore((s) => s.recentViews);
  const dismissedWorks = useRecommendationStore((s) => s.dismissedWorks);
  const recHydrated = useRecommendationStore((s) => s.hydrated);
  const dismissWork = useRecommendationStore((s) => s.dismissWork);
  const undoDismissWork = useRecommendationStore((s) => s.undoDismissWork);

  const [activeTab, setActiveTab] = useState<HomeSubTab>("recommended");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [feedSort, setFeedSort] = useState<FeedSortMode>("popular");
  const [allLibraryRecords, setAllLibraryRecords] = useState<
    LibraryWorkRecord[]
  >([]);
  const [readingListWorkIds, setReadingListWorkIds] = useState<Set<WorkId>>(
    () => new Set(),
  );
  const [localLoaded, setLocalLoaded] = useState(false);
  const [profileNow, setProfileNow] = useState(() => Date.now());
  const [refreshSeed, setRefreshSeed] = useState(0);
  const [lastDismissed, setLastDismissed] = useState<{
    workId: WorkId;
    title: string;
  } | null>(null);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [wpFeaturedIndex, setWpFeaturedIndex] = useState(0);
  const [ao3SpotlightIndex, setAo3SpotlightIndex] = useState(0);
  const [newFandomText, setNewFandomText] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    return () => {
      if (dismissTimerRef.current) {
        clearTimeout(dismissTimerRef.current);
      }
    };
  }, []);

  const loadLocalReadingData = useCallback(async () => {
    try {
      const [works, lists] = await Promise.all([
        getLibraryWorks(),
        getReadingLists(),
      ]);
      setAllLibraryRecords(works);
      const listIds = new Set<WorkId>();
      for (const list of lists) {
        for (const workId of list.workIds) {
          listIds.add(workId);
        }
      }
      setReadingListWorkIds(listIds);
      setProfileNow(Date.now());
    } catch {
      setAllLibraryRecords([]);
      setReadingListWorkIds(new Set());
    } finally {
      setLocalLoaded(true);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadLocalReadingData();
    }, [loadLocalReadingData]),
  );

  const continueRecords = useMemo(() => {
    return allLibraryRecords
      .filter((r) => r.libraryStatus === "current")
      .sort((a, b) => {
        const aTime = a.lastReadAt ?? a.progress?.updatedAt ?? a.addedAt;
        const bTime = b.lastReadAt ?? b.progress?.updatedAt ?? b.addedAt;
        return bTime - aTime;
      })
      .slice(0, 12);
  }, [allLibraryRecords]);

  const tasteProfile = useMemo(
    () =>
      buildTasteProfile({
        libraryWorks: allLibraryRecords,
        readingListWorkIds,
        pinnedFandoms,
        recentSearches,
        recentViews,
        dismissedWorks,
        nowMs: profileNow,
      }),
    [
      allLibraryRecords,
      readingListWorkIds,
      pinnedFandoms,
      recentSearches,
      recentViews,
      dismissedWorks,
      profileNow,
    ],
  );

  const seedQueries = useMemo(
    () => planRecommendationQueries(tasteProfile, sourceFilter, refreshSeed),
    [tasteProfile, sourceFilter, refreshSeed],
  );

  const seedSignature = useMemo(
    () => JSON.stringify(seedQueries),
    [seedQueries],
  );

  const discoverQuery = useQuery({
    queryKey: ["discover", sourceFilter, configVersion],
    enabled: activeTab === "recommended",
    staleTime: 5 * 60 * 1000,
    retry: 1,
    queryFn: ({ signal }) => apiClient.discover(sourceFilter, signal),
  });

  const forYouQuery = useQuery({
    queryKey: [
      "for-you-candidates",
      sourceFilter,
      seedSignature,
      configVersion,
    ],
    enabled:
      activeTab === "recommended" &&
      localLoaded &&
      configHydrated &&
      recHydrated &&
      seedQueries.length > 0,
    staleTime: 10 * 60 * 1000,
    retry: 1,
    queryFn: ({ signal }) =>
      fetchRecommendationCandidates(apiClient, seedQueries, signal),
  });

  const feedQuery = useInfiniteQuery({
    queryKey: ["home-feed", sourceFilter, feedSort, configVersion],
    enabled:
      activeTab === "recommended" &&
      (discoverQuery.isFetched || feedSort !== "popular"),
    initialPageParam: feedSort === "popular" ? 2 : 1,
    staleTime: 3 * 60 * 1000,
    retry: 1,
    queryFn: ({ pageParam, signal }) => {
      const mappedSort: SearchSort =
        feedSort === "fresh"
          ? "updated"
          : feedSort === "completed"
            ? "votes"
            : sourceFilter === "ao3"
              ? "votes"
              : "hot";
      return apiClient.search({
        source: sourceFilter,
        sort: mappedSort,
        page: pageParam,
        limit: 20,
        ...(feedSort === "completed"
          ? {
              wattpad: { completedOnly: true },
              ao3: { completedOnly: true },
            }
          : {}),
        signal,
      });
    },
    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? lastPage.page + 1 : undefined,
  });

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await loadLocalReadingData();
      if (activeTab === "recommended") {
        await Promise.all([
          discoverQuery.refetch(),
          forYouQuery.refetch(),
          feedQuery.refetch(),
        ]);
      }
    } finally {
      setRefreshing(false);
    }
  };

  const continueItems = useMemo<StoryCarouselItem[]>(() => {
    return continueRecords
      .filter((record) =>
        sourceFilter === "all" ? true : record.work.source === sourceFilter,
      )
      .map((record) => {
        const total = record.work.stats.parts || record.work.chapters.length;
        const partNum = record.progress ? record.progress.chapterIndex + 1 : 0;
        const unit = record.work.source === "ao3" ? "Chapter" : "Part";
        const subtitle =
          partNum > 0
            ? total > 0
              ? `${unit} ${partNum} of ${total}`
              : `${unit} ${partNum}`
            : `by ${record.work.author.name}`;
        return {
          work: record.work,
          localCoverUri: record.localCoverUri,
          progress: getRecordProgress(record),
          isDownloaded: record.downloadedChapters > 0,
          hasUnreadUpdate: record.hasUnreadUpdate,
          subtitle,
        };
      });
  }, [continueRecords, sourceFilter]);

  const featuredWorks = discoverQuery.data?.featured ?? [];
  const shelves = discoverQuery.data?.shelves ?? [];
  const warnings = discoverQuery.data?.warnings ?? [];

  const forYouItems = useMemo(() => {
    const candidatePool: UnifiedWork[] = [
      ...(forYouQuery.data?.items ?? []),
      ...featuredWorks,
    ];
    for (const shelf of shelves) {
      candidatePool.push(...shelf.items);
    }
    return rankRecommendations({
      candidates: candidatePool,
      profile: tasteProfile,
      sourceFilter,
      limit: 16,
      refreshSeed,
      nowMs: profileNow,
    });
  }, [
    forYouQuery.data?.items,
    featuredWorks,
    shelves,
    tasteProfile,
    sourceFilter,
    refreshSeed,
    profileNow,
  ]);

  const wattpadFeatured = useMemo(
    () => featuredWorks.filter((w) => w.source === "wattpad"),
    [featuredWorks],
  );
  const ao3Featured = useMemo(
    () => featuredWorks.filter((w) => w.source === "ao3"),
    [featuredWorks],
  );
  const wattpadShelves = useMemo(
    () => shelves.filter((s) => s.source === "wattpad"),
    [shelves],
  );
  const ao3Shelves = useMemo(
    () => shelves.filter((s) => s.source === "ao3"),
    [shelves],
  );

  const curatedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const rec of forYouItems.slice(0, 4)) ids.add(rec.work.id);
    for (const w of featuredWorks) ids.add(w.id);
    for (const shelf of shelves) {
      for (const w of shelf.items) ids.add(w.id);
    }
    return ids;
  }, [forYouItems, featuredWorks, shelves]);

  const feedItems = useMemo(() => {
    const pages = feedQuery.data?.pages ?? [];
    const seen = new Set<string>();
    const out: UnifiedWork[] = [];
    for (const page of pages) {
      for (const work of page.items) {
        if (seen.has(work.id)) continue;
        if (feedSort === "popular" && curatedIds.has(work.id)) continue;
        seen.add(work.id);
        out.push(work);
      }
    }
    return out;
  }, [feedQuery.data?.pages, feedSort, curatedIds]);

  const handleOpenContinueItem = (item: StoryCarouselItem) => {
    const match = continueRecords.find((r) => r.work.id === item.work.id);
    const savedId = match?.progress?.chapterId;
    const hasValidSavedId =
      Boolean(savedId) &&
      savedId !== "completed" &&
      (item.work.chapters.length === 0 ||
        item.work.chapters.some((ch) => ch.id === savedId));
    let chapterId: string | null = hasValidSavedId ? savedId! : null;
    if (!chapterId && match?.progress && item.work.chapters.length > 0) {
      const fallbackIdx = Math.max(
        0,
        Math.min(match.progress.chapterIndex, item.work.chapters.length - 1),
      );
      chapterId = item.work.chapters[fallbackIdx]?.id ?? null;
    }
    if (!chapterId) {
      chapterId = item.work.chapters[0]?.id ?? null;
    }

    if (chapterId) {
      router.push({
        pathname: "/reader/[chapterId]",
        params: { chapterId, workId: item.work.id },
      });
      return;
    }

    router.push({
      pathname: "/story/[id]",
      params: { id: item.work.id },
    });
  };

  const handleOpenStory = useCallback(
    (work: UnifiedWork) => {
      router.push({
        pathname: "/story/[id]",
        params: { id: work.id },
      });
    },
    [router],
  );

  const handleWpFeaturedScroll = (
    event: NativeSyntheticEvent<NativeScrollEvent>,
  ) => {
    const offsetX = event.nativeEvent.contentOffset.x;
    const rawIdx = Math.round(offsetX / Math.max(1, windowWidth));
    const idx = Math.max(
      0,
      Math.min(Math.max(0, wattpadFeatured.length - 1), rawIdx),
    );
    if (idx !== wpFeaturedIndex) setWpFeaturedIndex(idx);
  };

  const handleAo3SpotlightScroll = (
    event: NativeSyntheticEvent<NativeScrollEvent>,
  ) => {
    const offsetX = event.nativeEvent.contentOffset.x;
    const rawIdx = Math.round(offsetX / Math.max(1, windowWidth));
    const idx = Math.max(
      0,
      Math.min(Math.max(0, ao3Featured.length - 1), rawIdx),
    );
    if (idx !== ao3SpotlightIndex) setAo3SpotlightIndex(idx);
  };

  const handleOpenGenre = (genre: GenreTile) => {
    router.push({
      pathname: "/(tabs)/search",
      params: {
        tag: genre.tag,
        source: "wattpad",
      },
    });
  };

  const handleOpenFandom = (fandom: string) => {
    router.push({
      pathname: "/(tabs)/search",
      params: {
        fandom,
        source: "ao3",
      },
    });
  };

  const handleOpenAo3Trope = (trope: string) => {
    router.push({
      pathname: "/(tabs)/search",
      params: {
        tag: trope,
        source: "ao3",
        sort: "votes",
      },
    });
  };

  const handleAddPinnedFandom = async () => {
    const trimmed = newFandomText.trim();
    if (!trimmed) return;
    await addPinnedFandom(trimmed);
    setNewFandomText("");
  };

  const handleRefreshForYou = useCallback(() => {
    setProfileNow(Date.now());
    setRefreshSeed((prev) => prev + 1);
    setLastDismissed(null);
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
  }, []);

  const handleDismissForYou = useCallback(
    (work: UnifiedWork) => {
      dismissWork(work);
      setLastDismissed({ workId: work.id, title: work.title });
      if (dismissTimerRef.current) {
        clearTimeout(dismissTimerRef.current);
      }
      dismissTimerRef.current = setTimeout(() => {
        setLastDismissed(null);
        dismissTimerRef.current = null;
      }, 6000);
    },
    [dismissWork],
  );

  const handleUndoDismiss = useCallback(
    (workId: WorkId) => {
      undoDismissWork(workId);
      setLastDismissed(null);
      if (dismissTimerRef.current) {
        clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
    },
    [undoDismissWork],
  );

  const handlePressTasteChip = useCallback(
    (chip: TasteChip) => {
      if (chip.kind === "fandom") {
        router.push({
          pathname: "/(tabs)/search",
          params: { fandom: chip.label, source: "ao3" },
        });
        return;
      }
      if (chip.kind === "relationship") {
        router.push({
          pathname: "/(tabs)/search",
          params: { tag: chip.label, source: "ao3", sort: "votes" },
        });
        return;
      }
      if (chip.kind === "search") {
        router.push({
          pathname: "/(tabs)/search",
          params: { q: chip.label, source: sourceFilter },
        });
        return;
      }
      router.push({
        pathname: "/(tabs)/search",
        params: {
          tag: chip.label,
          source: chip.sourceHint ?? sourceFilter,
        },
      });
    },
    [router, sourceFilter],
  );

  const clampedWpFeaturedIndex = Math.max(
    0,
    Math.min(Math.max(0, wattpadFeatured.length - 1), wpFeaturedIndex),
  );
  const clampedAo3SpotlightIndex = Math.max(
    0,
    Math.min(Math.max(0, ao3Featured.length - 1), ao3SpotlightIndex),
  );

  const showWattpadZone =
    sourceFilter !== "ao3" &&
    (wattpadFeatured.length > 0 || wattpadShelves.length > 0);
  const showAo3Zone =
    sourceFilter !== "wattpad" &&
    (ao3Featured.length > 0 || ao3Shelves.length > 0);

  const feedTitle =
    sourceFilter === "wattpad"
      ? "More on Wattpad"
      : sourceFilter === "ao3"
        ? "More on Archive of Our Own"
        : "Keep Exploring";

  const feedHeaderElement = (
    <View>
      {/* Continue Reading (SQLite offline-first) */}
      <StoryCarousel
        title="Continue reading"
        subtitle="Stories you've recently read"
        items={continueItems}
        showProgress
        variant="rich"
        actionLabel="LIBRARY"
        onActionPress={() => router.push("/(tabs)/library")}
        onPressItem={handleOpenContinueItem}
        onLongPressItem={(item) => handleOpenStory(item.work)}
      />

      {/* Personalized For You Recommendations */}
      <ForYouSection
        items={forYouItems}
        tasteChips={tasteProfile.topTasteChips}
        signalStrength={tasteProfile.signalStrength}
        libraryCount={tasteProfile.libraryCount}
        isLoading={
          !localLoaded ||
          !configHydrated ||
          !recHydrated ||
          (forYouQuery.isLoading && forYouItems.length === 0)
        }
        isRefreshing={forYouQuery.isFetching && forYouItems.length > 0}
        warnings={forYouQuery.data?.warnings}
        errorMessage={
          forYouQuery.isError && forYouItems.length === 0
            ? forYouQuery.error instanceof Error
              ? forYouQuery.error.message
              : "Could not load personalized recommendations."
            : null
        }
        lastDismissed={lastDismissed}
        onPressWork={handleOpenStory}
        onDismissWork={handleDismissForYou}
        onUndoDismiss={handleUndoDismiss}
        onRefresh={handleRefreshForYou}
        onPressTasteChip={handlePressTasteChip}
        onOpenBrowse={() => setActiveTab("browse")}
      />

      {/* Loading / error states for initial discover */}
      {discoverQuery.isLoading && shelves.length === 0 ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator color={TOKENS.colors.brandOrange} />
          <Text style={styles.loadingText}>Loading stories…</Text>
        </View>
      ) : discoverQuery.isError && shelves.length === 0 ? (
        <View style={styles.noticeCard}>
          <Text style={styles.noticeTitle}>Couldn’t Load Stories</Text>
          <Text style={styles.noticeBody}>
            {discoverQuery.error instanceof Error
              ? discoverQuery.error.message
              : "Check your internet connection and try again."}
          </Text>
          <View style={styles.errorActions}>
            <Pressable
              style={styles.noticeBtn}
              onPress={() => void discoverQuery.refetch()}
            >
              <Text style={styles.noticeBtnText}>RETRY</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {warnings.length > 0 ? (
        <View style={styles.warningStrip}>
          <Text style={styles.warningText}>{warnings.join(" • ")}</Text>
        </View>
      ) : null}

      {/* ======================== WATTPAD ZONE ======================== */}
      {showWattpadZone ? (
        <View style={styles.zoneContainer}>
          <View style={[styles.zoneBanner, styles.zoneBannerWattpad]}>
            <View style={styles.zoneBannerLeft}>
              <View style={styles.zoneIconBadgeWp}>
                <WattpadLogoMark size={18} color="#FFFFFF" />
              </View>
              <View style={styles.zoneTitleCol}>
                <Text style={styles.zoneTitleWp}>Wattpad</Text>
                <Text style={styles.zoneSubtitle} numberOfLines={1}>
                  Originals & Community Picks
                </Text>
              </View>
            </View>
            <Pressable
              style={({ pressed }) => [
                styles.zoneActionBtn,
                styles.zoneActionBtnWp,
                pressed && styles.pressed,
              ]}
              onPress={() =>
                router.push({
                  pathname: "/(tabs)/search",
                  params: { source: "wattpad", sort: "hot", browse: "1" },
                })
              }
              accessibilityRole="button"
              accessibilityLabel="Explore Wattpad stories"
            >
              <Text style={styles.zoneActionTextWp}>EXPLORE</Text>
              <ChevronRight size={14} color={TOKENS.colors.brandOrangeLink} />
            </Pressable>
          </View>

          {wattpadFeatured.length > 0 ? (
            <View style={styles.featuredWrapper}>
              <FlatList
                key={`wp-featured:${sourceFilter}`}
                data={wattpadFeatured}
                keyExtractor={(item) => `wp-featured:${item.id}`}
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={handleWpFeaturedScroll}
                renderItem={({ item }) => (
                  <FeaturedBannerSlide
                    work={item}
                    width={windowWidth}
                    onPress={() => handleOpenStory(item)}
                  />
                )}
              />
              {wattpadFeatured.length > 1 ? (
                <View style={styles.dotRow}>
                  {wattpadFeatured.map((item, idx) => (
                    <View
                      key={item.id}
                      style={[
                        styles.dot,
                        idx === clampedWpFeaturedIndex && styles.dotActiveWp,
                      ]}
                    />
                  ))}
                </View>
              ) : null}
              <View style={styles.band} />
            </View>
          ) : null}

          {wattpadShelves.map((shelf, idx) => (
            <StoryCarousel
              key={shelf.id}
              title={shelf.title}
              subtitle="Wattpad Picks"
              accent="wattpad"
              variant="rich"
              actionLabel="SEE ALL"
              items={shelf.items.map((work) => ({ work }))}
              onActionPress={() =>
                router.push({
                  pathname: "/(tabs)/search",
                  params: {
                    source: "wattpad",
                    sort: shelf.id.includes("new")
                      ? "new"
                      : shelf.id.includes("hot")
                        ? "hot"
                        : "reads",
                    browse: "1",
                    ...(shelf.id === "wp-completed" ? { completed: "1" } : {}),
                  },
                })
              }
              onPressItem={(item) => handleOpenStory(item.work)}
              showDividerBand={idx < wattpadShelves.length - 1}
            />
          ))}
        </View>
      ) : null}

      {showWattpadZone && showAo3Zone ? (
        <View style={styles.zoneDividerBand} />
      ) : null}

      {/* =================== ARCHIVE OF OUR OWN ZONE =================== */}
      {showAo3Zone ? (
        <View style={styles.zoneContainer}>
          <View style={[styles.zoneBanner, styles.zoneBannerAo3]}>
            <View style={styles.zoneBannerLeft}>
              <View style={styles.zonePillAo3}>
                <Text style={styles.zonePillAo3Text}>AO3</Text>
              </View>
              <View style={styles.zoneTitleCol}>
                <Text style={styles.zoneTitleAo3}>Archive of Our Own</Text>
                <Text style={styles.zoneSubtitle} numberOfLines={1}>
                  Fanfiction, Fandoms & Tag Archive
                </Text>
              </View>
            </View>
            <Pressable
              style={({ pressed }) => [
                styles.zoneActionBtn,
                styles.zoneActionBtnAo3,
                pressed && styles.pressed,
              ]}
              onPress={() =>
                router.push({
                  pathname: "/(tabs)/search",
                  params: { source: "ao3", sort: "votes", browse: "1" },
                })
              }
              accessibilityRole="button"
              accessibilityLabel="Explore Archive of Our Own stories"
            >
              <Text style={styles.zoneActionTextAo3}>FILTER AO3</Text>
              <ChevronRight size={14} color={TOKENS.colors.ao3Crimson} />
            </Pressable>
          </View>

          {ao3Featured.length > 0 ? (
            <View style={styles.featuredWrapper}>
              <FlatList
                key={`ao3-spotlight:${sourceFilter}`}
                data={ao3Featured}
                keyExtractor={(item) => `ao3-spotlight:${item.id}`}
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={handleAo3SpotlightScroll}
                renderItem={({ item }) => (
                  <Ao3SpotlightSlide
                    work={item}
                    width={windowWidth}
                    onPress={() => handleOpenStory(item)}
                  />
                )}
              />
              {ao3Featured.length > 1 ? (
                <View style={styles.dotRow}>
                  {ao3Featured.map((item, idx) => (
                    <View
                      key={item.id}
                      style={[
                        styles.dot,
                        idx === clampedAo3SpotlightIndex && styles.dotActiveAo3,
                      ]}
                    />
                  ))}
                </View>
              ) : null}
              <View style={styles.band} />
            </View>
          ) : null}

          {ao3Shelves.map((shelf, idx) => (
            <StoryCarousel
              key={shelf.id}
              title={shelf.title}
              subtitle="Archive of Our Own"
              accent="ao3"
              variant="rich"
              actionLabel="SEE ALL"
              items={shelf.items.map((work) => ({ work }))}
              onActionPress={() =>
                router.push({
                  pathname: "/(tabs)/search",
                  params: {
                    source: "ao3",
                    sort: "votes",
                    browse: "1",
                    ...(shelf.id === "ao3-completed" ? { completed: "1" } : {}),
                  },
                })
              }
              onPressItem={(item) => handleOpenStory(item.work)}
              showDividerBand={idx < ao3Shelves.length - 1}
            />
          ))}
        </View>
      ) : null}

      {/* ================= ENDLESS DISCOVERY FEED HEADER ================= */}
      <View style={styles.feedHeaderWrap}>
        <View style={styles.feedHeaderTop}>
          <View style={styles.feedHeaderTitles}>
            <Text style={styles.feedTitle} accessibilityRole="header">
              {feedTitle}
            </Text>
            <Text style={styles.feedSubtitle}>
              Scroll endlessly to discover more stories
            </Text>
          </View>
        </View>

        <View style={styles.feedModeRow} accessibilityRole="tablist">
          {FEED_MODES.map((mode) => {
            const active = feedSort === mode.key;
            return (
              <Pressable
                key={mode.key}
                onPress={() => setFeedSort(mode.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={[styles.modeChip, active && styles.modeChipActive]}
              >
                <Text
                  style={[
                    styles.modeChipText,
                    active && styles.modeChipTextActive,
                  ]}
                >
                  {mode.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );

  const feedFooterElement =
    feedQuery.isFetchingNextPage || (feedQuery.isLoading && feedItems.length === 0) ? (
      <View style={styles.feedFooter}>
        <ActivityIndicator size="small" color={TOKENS.colors.brandOrange} />
        <Text style={styles.feedFooterText}>Loading more stories…</Text>
      </View>
    ) : feedQuery.isFetchNextPageError || (feedQuery.isError && feedItems.length > 0) ? (
      <View style={styles.feedFooter}>
        <Text style={styles.feedErrorText}>
          {feedQuery.error instanceof Error
            ? feedQuery.error.message
            : "Could not load more stories."}
        </Text>
        <Pressable
          style={styles.retryPillBtn}
          onPress={() => void feedQuery.fetchNextPage()}
          accessibilityRole="button"
        >
          <Text style={styles.retryPillText}>RETRY</Text>
        </Pressable>
      </View>
    ) : !feedQuery.hasNextPage && feedItems.length > 0 ? (
      <View style={styles.feedFooter}>
        <Text style={styles.feedFooterText}>
          You've reached the end of this feed.
        </Text>
      </View>
    ) : (
      <View style={styles.feedFooterSpacer} />
    );

  return (
    <View style={styles.screen}>
      <AppHeader
        title="Home"
        showBrandMark
        variant="orange"
        rightSlot={
          <Pressable
            onPress={() => router.push("/(tabs)/search")}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Search Wattpad and AO3"
            style={styles.searchBtn}
          >
            <NavSearchIcon size={20} color="#FFFFFF" />
          </Pressable>
        }
      />

      <TopSubTabBar
        tabs={HOME_TABS}
        activeKey={activeTab}
        onChange={setActiveTab}
      />

      {activeTab === "recommended" ? (
        <View style={styles.flex}>
          {/* Dedicated Platform Filter Bar */}
          <View
            style={styles.sourceBar}
            accessibilityRole="tablist"
            accessibilityLabel="Filter home feed by platform"
          >
            <Pressable
              onPress={() => {
                setSourceFilter("all");
                setWpFeaturedIndex(0);
                setAo3SpotlightIndex(0);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: sourceFilter === "all" }}
              style={[
                styles.sourcePill,
                sourceFilter === "all" && styles.sourcePillAllActive,
              ]}
            >
              <Text
                style={[
                  styles.sourcePillText,
                  sourceFilter === "all" && styles.sourcePillAllTextActive,
                ]}
              >
                All Sources
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                setSourceFilter("wattpad");
                setWpFeaturedIndex(0);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: sourceFilter === "wattpad" }}
              style={[
                styles.sourcePill,
                sourceFilter === "wattpad" && styles.sourcePillWpActive,
              ]}
            >
              <View style={styles.dotWp} />
              <Text
                style={[
                  styles.sourcePillText,
                  sourceFilter === "wattpad" && styles.sourcePillWpTextActive,
                ]}
              >
                Wattpad
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                setSourceFilter("ao3");
                setAo3SpotlightIndex(0);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: sourceFilter === "ao3" }}
              style={[
                styles.sourcePill,
                sourceFilter === "ao3" && styles.sourcePillAo3Active,
              ]}
            >
              <View style={styles.miniAo3Pill}>
                <Text style={styles.miniAo3PillText}>AO3</Text>
              </View>
              <Text
                style={[
                  styles.sourcePillText,
                  sourceFilter === "ao3" && styles.sourcePillAo3TextActive,
                ]}
              >
                Archive of Our Own
              </Text>
            </Pressable>
          </View>

          <FlatList
            data={feedItems}
            keyExtractor={(item) => `feed:${item.id}`}
            renderItem={({ item }) => (
              <HomeFeedCard
                work={item}
                onPress={() => handleOpenStory(item)}
              />
            )}
            ItemSeparatorComponent={FeedItemSeparator}
            ListHeaderComponent={feedHeaderElement}
            ListFooterComponent={feedFooterElement}
            ListEmptyComponent={
              feedQuery.isError && !feedQuery.isLoading ? (
                <View style={styles.feedEmptyBox}>
                  <Text style={styles.feedErrorText}>
                    {feedQuery.error instanceof Error
                      ? feedQuery.error.message
                      : "Could not load endless feed."}
                  </Text>
                  <Pressable
                    style={styles.retryPillBtn}
                    onPress={() => void feedQuery.refetch()}
                  >
                    <Text style={styles.retryPillText}>RETRY FEED</Text>
                  </Pressable>
                </View>
              ) : undefined
            }
            onEndReached={() => {
              if (
                feedQuery.hasNextPage &&
                !feedQuery.isFetchingNextPage &&
                !feedQuery.isFetchNextPageError
              ) {
                void feedQuery.fetchNextPage();
              }
            }}
            onEndReachedThreshold={0.45}
            contentContainerStyle={styles.scrollContent}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => void handleRefresh()}
                tintColor={TOKENS.colors.brandOrange}
                colors={[TOKENS.colors.brandOrange]}
              />
            }
          />
        </View>
      ) : (
        /* BROWSE Sub-Tab: Distinct Wattpad Genres + AO3 Fandoms & Tropes */
        <KeyboardAvoidingView
          style={styles.scroll}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.browseContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* Wattpad Section */}
            <View style={styles.browseSectionHeader}>
              <View style={styles.zoneIconBadgeWp}>
                <WattpadLogoMark size={16} color="#FFFFFF" />
              </View>
              <View style={styles.zoneTitleCol}>
                <Text style={styles.browseHeadingInline} accessibilityRole="header">
                  Wattpad Genres
                </Text>
                <Text style={styles.browseSubheading}>
                  Tap a category to browse Wattpad stories
                </Text>
              </View>
            </View>

            <View style={styles.genreGrid}>
              {GENRE_TILES.map((genre) => (
                <Pressable
                  key={genre.tag}
                  style={({ pressed }) => [
                    styles.genreTile,
                    { backgroundColor: genre.bg },
                    pressed && styles.pressed,
                  ]}
                  onPress={() => handleOpenGenre(genre)}
                  accessibilityRole="button"
                  accessibilityLabel={`Browse ${genre.label} stories on Wattpad`}
                >
                  <Text style={styles.genreLabel}>{genre.label}</Text>
                </Pressable>
              ))}
            </View>

            <View style={styles.bandFull} />

            {/* AO3 Section */}
            <View style={styles.pinnedSection}>
              <View style={styles.browseSectionHeader}>
                <View style={styles.ao3Pill}>
                  <Text style={styles.ao3PillText}>AO3</Text>
                </View>
                <View style={styles.zoneTitleCol}>
                  <Text
                    style={styles.browseHeadingInline}
                    accessibilityRole="header"
                  >
                    Archive of Our Own
                  </Text>
                  <Text style={styles.browseSubheading}>
                    Pinned fandoms & popular archive tropes
                  </Text>
                </View>
              </View>

              <Text style={styles.subLabel}>PINNED FANDOMS</Text>
              <View style={styles.fandomGrid}>
                {pinnedFandoms.map((fandom) => (
                  <View key={fandom} style={styles.fandomTile}>
                    <Pressable
                      style={styles.fandomTileMain}
                      onPress={() => handleOpenFandom(fandom)}
                      accessibilityRole="button"
                      accessibilityLabel={`Search AO3 fandom ${fandom}`}
                    >
                      <Text style={styles.fandomTileText} numberOfLines={2}>
                        {fandom}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void removePinnedFandom(fandom)}
                      hitSlop={6}
                      accessibilityRole="button"
                      accessibilityLabel={`Unpin ${fandom}`}
                      style={styles.unpinBtn}
                    >
                      <X size={15} color={TOKENS.colors.textSecondary} />
                    </Pressable>
                  </View>
                ))}
              </View>

              <View style={styles.addFandomRow}>
                <TextInput
                  value={newFandomText}
                  onChangeText={setNewFandomText}
                  placeholder="Pin an AO3 fandom shortcut..."
                  placeholderTextColor={TOKENS.colors.textMuted}
                  style={styles.addFandomInput}
                  accessibilityLabel="AO3 fandom name to pin"
                  onSubmitEditing={() => void handleAddPinnedFandom()}
                  returnKeyType="done"
                />
                <Pressable
                  style={[
                    styles.addFandomBtn,
                    !newFandomText.trim() && styles.addFandomBtnDisabled,
                  ]}
                  onPress={() => void handleAddPinnedFandom()}
                  disabled={!newFandomText.trim()}
                  accessibilityRole="button"
                  accessibilityLabel="Pin AO3 fandom"
                  accessibilityState={{ disabled: !newFandomText.trim() }}
                >
                  <Plus
                    size={15}
                    color={
                      newFandomText.trim()
                        ? "#FFFFFF"
                        : TOKENS.colors.disabledText
                    }
                  />
                  <Text
                    style={[
                      styles.addFandomBtnText,
                      !newFandomText.trim() && styles.addFandomBtnTextDisabled,
                    ]}
                  >
                    PIN
                  </Text>
                </Pressable>
              </View>

              <Text style={[styles.subLabel, styles.tropesSubLabel]}>
                POPULAR AO3 TROPES
              </Text>
              <View style={styles.tropesWrap}>
                {AO3_TROPES.map((trope) => (
                  <Pressable
                    key={trope}
                    style={({ pressed }) => [
                      styles.tropeChip,
                      pressed && styles.pressed,
                    ]}
                    onPress={() => handleOpenAo3Trope(trope)}
                    accessibilityRole="button"
                    accessibilityLabel={`Search AO3 trope ${trope}`}
                  >
                    <Text style={styles.tropeChipText}>{trope}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </View>
  );
}

function FeaturedBannerSlide({
  work,
  width,
  onPress,
}: {
  work: UnifiedWork;
  width: number;
  onPress: () => void;
}) {
  const configVersion = useConfigStore((s) => s.configVersion);
  const [bannerImgError, setBannerImgError] = useState(false);

  useEffect(() => {
    setBannerImgError(false);
  }, [work.coverUrl, configVersion]);

  const height = Math.round(width * (9 / 16));
  const mediaRequest =
    work.coverUrl && !bannerImgError
      ? apiClient.getMediaRequest(work.coverUrl)
      : null;
  const hook = stripHtmlToText(work.summary);

  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.bannerSlide,
        {
          width,
          height,
          backgroundColor: "#222222",
        },
      ]}
      accessibilityRole="button"
      accessibilityLabel={`Featured Wattpad story ${work.title}`}
    >
      {mediaRequest ? (
        <Image
          source={mediaRequest}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          blurRadius={16}
          onError={() => setBannerImgError(true)}
        />
      ) : null}
      <View style={styles.bannerScrim} />
      <View style={styles.bannerContent}>
        <BookCoverCard work={work} width={76} compact />
        <View style={styles.bannerTextCol}>
          <Text style={styles.bannerKicker}>FEATURED ON WATTPAD</Text>
          <Text style={styles.bannerTitle} numberOfLines={2}>
            {work.title}
          </Text>
          <Text style={styles.bannerAuthor} numberOfLines={1}>
            by {work.author.name}
          </Text>
          {hook ? (
            <Text style={styles.bannerHook} numberOfLines={2}>
              {hook}
            </Text>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

function Ao3SpotlightSlide({
  work,
  width,
  onPress,
}: {
  work: UnifiedWork;
  width: number;
  onPress: () => void;
}) {
  const palette = getAo3CoverPalette(work.tags.fandoms, work.id);
  const hook = stripHtmlToText(work.summary);
  const primaryFandom = work.tags.fandoms?.[0] ?? "Archive of Our Own";
  const primaryRel = work.tags.relationships?.[0];

  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.ao3SpotlightSlide,
        {
          width,
          backgroundColor: palette.background,
        },
      ]}
      accessibilityRole="button"
      accessibilityLabel={`Featured AO3 work ${work.title}`}
    >
      <View style={styles.ao3SpotlightAccent} />
      <View style={styles.ao3SpotlightContent}>
        <View style={styles.ao3SpotlightTop}>
          <View style={styles.ao3BadgeOnCard}>
            <Text style={styles.ao3BadgeOnCardText}>AO3</Text>
          </View>
          <Text
            style={[styles.ao3SpotlightFandom, { color: palette.subtext }]}
            numberOfLines={1}
          >
            {primaryFandom.toUpperCase()}
          </Text>
          {work.status === "completed" ? (
            <View style={styles.ao3CompletePill}>
              <Text style={styles.ao3CompletePillText}>COMPLETE</Text>
            </View>
          ) : null}
        </View>

        <Text
          style={[styles.ao3SpotlightTitle, { color: palette.text }]}
          numberOfLines={2}
        >
          {work.title}
        </Text>

        <Text
          style={[styles.ao3SpotlightAuthor, { color: palette.subtext }]}
          numberOfLines={1}
        >
          by {work.author.name}
          {primaryRel ? `  •  ${primaryRel}` : ""}
        </Text>

        {hook ? (
          <Text
            style={[styles.ao3SpotlightHook, { color: palette.text }]}
            numberOfLines={2}
          >
            {hook}
          </Text>
        ) : null}

        <View style={[styles.ao3SpotlightStats, { borderTopColor: palette.rule }]}>
          <Text style={[styles.ao3SpotlightStatText, { color: palette.subtext }]}>
            {formatCompactCount(work.stats.votes)} Kudos
          </Text>
          <Text style={[styles.ao3SpotlightStatDot, { color: palette.subtext }]}>
            •
          </Text>
          <Text style={[styles.ao3SpotlightStatText, { color: palette.subtext }]}>
            {formatCompactCount(work.stats.reads)} Hits
          </Text>
          {work.stats.wordCount ? (
            <>
              <Text
                style={[styles.ao3SpotlightStatDot, { color: palette.subtext }]}
              >
                •
              </Text>
              <Text
                style={[styles.ao3SpotlightStatText, { color: palette.subtext }]}
              >
                {formatCompactCount(work.stats.wordCount)} Words
              </Text>
            </>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

function HomeFeedCard({
  work,
  onPress,
}: {
  work: UnifiedWork;
  onPress: () => void;
}) {
  const isAo3 = work.source === "ao3";
  const preview = stripHtmlToText(work.summary);
  const previewTags = getPreviewTags(work);
  const primaryFandom = work.tags.fandoms?.[0];

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.feedCard,
        isAo3 ? styles.feedCardAo3 : styles.feedCardWp,
        pressed && styles.feedCardPressed,
      ]}
      accessibilityRole="button"
      accessibilityLabel={`${work.title} by ${work.author.name}`}
    >
      <BookCoverCard work={work} width={68} compact />
      <View style={styles.feedCardBody}>
        <View style={styles.feedCardMetaTop}>
          <View
            style={[
              styles.feedSourceBadge,
              isAo3 ? styles.feedSourceBadgeAo3 : styles.feedSourceBadgeWp,
            ]}
          >
            <Text style={styles.feedSourceBadgeText}>
              {isAo3 ? "AO3" : "WATTPAD"}
            </Text>
          </View>
          {isAo3 && primaryFandom ? (
            <Text style={styles.feedFandomLabel} numberOfLines={1}>
              {primaryFandom}
            </Text>
          ) : null}
          {work.status === "completed" ? (
            <View style={styles.feedCompleteBadge}>
              <Text style={styles.feedCompleteBadgeText}>Complete</Text>
            </View>
          ) : null}
        </View>

        <Text style={styles.feedCardTitle} numberOfLines={2}>
          {work.title}
        </Text>
        <Text style={styles.feedCardAuthor} numberOfLines={1}>
          by {work.author.name}
          {isAo3 && work.stats.wordCount
            ? `  •  ${formatCompactCount(work.stats.wordCount)} words`
            : ""}
        </Text>

        <View style={styles.feedStatWrap}>
          <StatRow stats={work.stats} source={work.source} size="compact" />
        </View>

        {preview ? (
          <Text style={styles.feedCardSynopsis} numberOfLines={2}>
            {preview}
          </Text>
        ) : null}

        {previewTags.length > 0 ? (
          <View style={styles.feedTagRow}>
            {previewTags.map((tag, idx) => (
              <View key={`${work.id}:t:${idx}`} style={styles.feedTagChip}>
                <Text style={styles.feedTagChipText} numberOfLines={1}>
                  {tag}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  flex: {
    flex: 1,
  },
  searchBtn: {
    minWidth: 42,
    minHeight: 42,
    alignItems: "center",
    justifyContent: "center",
    padding: 4,
  },
  sourceBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: TOKENS.colors.bgPrimary,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  sourcePill: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 34,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    backgroundColor: TOKENS.colors.bgPrimary,
  },
  sourcePillAllActive: {
    borderColor: TOKENS.colors.completedTeal,
    backgroundColor: "#E8F8F8",
  },
  sourcePillWpActive: {
    borderColor: TOKENS.colors.brandOrange,
    backgroundColor: TOKENS.colors.wattpadTintBg,
  },
  sourcePillAo3Active: {
    borderColor: TOKENS.colors.ao3Crimson,
    backgroundColor: TOKENS.colors.ao3TintBg,
  },
  sourcePillText: {
    fontSize: 12,
    fontWeight: "600",
    color: TOKENS.colors.textSecondary,
  },
  sourcePillAllTextActive: {
    color: TOKENS.colors.tealDark,
    fontWeight: "700",
  },
  sourcePillWpTextActive: {
    color: TOKENS.colors.brandOrangeLink,
    fontWeight: "700",
  },
  sourcePillAo3TextActive: {
    color: TOKENS.colors.ao3Crimson,
    fontWeight: "700",
  },
  dotWp: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: TOKENS.colors.brandOrange,
  },
  miniAo3Pill: {
    backgroundColor: TOKENS.colors.ao3Crimson,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 2,
  },
  miniAo3PillText: {
    fontSize: 8,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.3,
  },
  scroll: {
    flex: 1,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  scrollContent: {
    paddingBottom: 24,
  },
  zoneContainer: {
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  zoneBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
  },
  zoneBannerWattpad: {
    backgroundColor: TOKENS.colors.wattpadTintBg,
    borderLeftWidth: 4,
    borderLeftColor: TOKENS.colors.brandOrange,
    borderBottomColor: TOKENS.colors.wattpadBorder,
  },
  zoneBannerAo3: {
    backgroundColor: TOKENS.colors.ao3TintBg,
    borderLeftWidth: 4,
    borderLeftColor: TOKENS.colors.ao3Crimson,
    borderBottomColor: TOKENS.colors.ao3Border,
  },
  zoneBannerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flex: 1,
    marginRight: 8,
  },
  zoneIconBadgeWp: {
    width: 28,
    height: 28,
    borderRadius: TOKENS.radius.button,
    backgroundColor: TOKENS.colors.brandOrangeLink,
    alignItems: "center",
    justifyContent: "center",
  },
  zonePillAo3: {
    backgroundColor: TOKENS.colors.ao3Crimson,
    paddingHorizontal: 7,
    paddingVertical: 5,
    borderRadius: TOKENS.radius.button,
    alignItems: "center",
    justifyContent: "center",
  },
  zonePillAo3Text: {
    fontSize: 11,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.5,
  },
  zoneTitleCol: {
    flex: 1,
    gap: 1,
  },
  zoneTitleWp: {
    fontSize: 15,
    fontWeight: "700",
    color: TOKENS.colors.brandOrangeLink,
  },
  zoneTitleAo3: {
    fontSize: 15,
    fontWeight: "700",
    color: TOKENS.colors.ao3Crimson,
  },
  zoneSubtitle: {
    fontSize: 11,
    color: TOKENS.colors.textSecondary,
  },
  zoneActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    backgroundColor: "#FFFFFF",
    minHeight: 32,
  },
  zoneActionBtnWp: {
    borderColor: TOKENS.colors.wattpadBorder,
  },
  zoneActionBtnAo3: {
    borderColor: TOKENS.colors.ao3Border,
  },
  zoneActionTextWp: {
    fontSize: 11,
    fontWeight: "700",
    color: TOKENS.colors.brandOrangeLink,
    letterSpacing: 0.4,
  },
  zoneActionTextAo3: {
    fontSize: 11,
    fontWeight: "700",
    color: TOKENS.colors.ao3Crimson,
    letterSpacing: 0.4,
  },
  zoneDividerBand: {
    height: 12,
    backgroundColor: TOKENS.colors.bgSectionBand,
  },
  featuredWrapper: {
    backgroundColor: TOKENS.colors.bgPrimary,
  },
  bannerSlide: {
    justifyContent: "center",
    overflow: "hidden",
  },
  bannerScrim: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.44)",
  },
  bannerContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 16,
  },
  bannerTextCol: {
    flex: 1,
    gap: 3,
  },
  bannerKicker: {
    fontSize: 10,
    fontWeight: "700",
    color: "#FFE0B2",
    letterSpacing: 0.7,
  },
  bannerTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: "#FFFFFF",
    lineHeight: 21,
  },
  bannerAuthor: {
    fontSize: 12,
    color: "rgba(255,255,255,0.85)",
  },
  bannerHook: {
    fontSize: 12,
    color: "rgba(255,255,255,0.92)",
    lineHeight: 16,
    marginTop: 2,
  },
  ao3SpotlightSlide: {
    minHeight: 176,
    flexDirection: "row",
    overflow: "hidden",
  },
  ao3SpotlightAccent: {
    width: 5,
    backgroundColor: TOKENS.colors.ao3Crimson,
  },
  ao3SpotlightContent: {
    flex: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
    justifyContent: "space-between",
    gap: 6,
  },
  ao3SpotlightTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  ao3BadgeOnCard: {
    backgroundColor: TOKENS.colors.ao3Crimson,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 2,
  },
  ao3BadgeOnCardText: {
    fontSize: 9,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.4,
  },
  ao3SpotlightFandom: {
    flex: 1,
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  ao3CompletePill: {
    backgroundColor: TOKENS.colors.tealDark,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 2,
  },
  ao3CompletePillText: {
    fontSize: 9,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.4,
  },
  ao3SpotlightTitle: {
    fontSize: 17,
    fontWeight: "700",
    lineHeight: 22,
  },
  ao3SpotlightAuthor: {
    fontSize: 12,
    fontWeight: "500",
  },
  ao3SpotlightHook: {
    fontSize: 12,
    lineHeight: 17,
    opacity: 0.92,
  },
  ao3SpotlightStats: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingTop: 8,
    marginTop: 2,
    borderTopWidth: 1,
  },
  ao3SpotlightStatText: {
    fontSize: 11,
    fontWeight: "600",
  },
  ao3SpotlightStatDot: {
    fontSize: 10,
  },
  dotRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 8,
    backgroundColor: TOKENS.colors.bgPrimary,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 1,
    backgroundColor: TOKENS.colors.borderHairline,
  },
  dotActiveWp: {
    backgroundColor: TOKENS.colors.brandOrange,
    width: 14,
  },
  dotActiveAo3: {
    backgroundColor: TOKENS.colors.ao3Crimson,
    width: 14,
  },
  band: {
    height: 8,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  bandFull: {
    height: 8,
    backgroundColor: TOKENS.colors.bgSectionBand,
    marginVertical: 18,
    marginHorizontal: -14,
  },
  feedHeaderWrap: {
    marginTop: 10,
    backgroundColor: TOKENS.colors.bgPrimary,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  feedHeaderTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  feedHeaderTitles: {
    gap: 2,
  },
  feedTitle: {
    ...TOKENS.typography.sectionHeader,
    color: TOKENS.colors.textPrimary,
  },
  feedSubtitle: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
  },
  feedModeRow: {
    flexDirection: "row",
    gap: 8,
  },
  modeChip: {
    minHeight: 32,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: TOKENS.radius.chip,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    backgroundColor: TOKENS.colors.bgPrimary,
    justifyContent: "center",
  },
  modeChipActive: {
    borderColor: TOKENS.colors.completedTeal,
    backgroundColor: "#E8F8F8",
  },
  modeChipText: {
    fontSize: 12,
    fontWeight: "600",
    color: TOKENS.colors.textSecondary,
  },
  modeChipTextActive: {
    color: TOKENS.colors.tealDark,
    fontWeight: "700",
  },
  feedCard: {
    flexDirection: "row",
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
    backgroundColor: TOKENS.colors.bgPrimary,
    borderLeftWidth: 3,
  },
  feedCardWp: {
    borderLeftColor: TOKENS.colors.brandOrange,
  },
  feedCardAo3: {
    borderLeftColor: TOKENS.colors.ao3Crimson,
  },
  feedCardPressed: {
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  feedCardBody: {
    flex: 1,
    gap: 3,
  },
  feedCardMetaTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 1,
  },
  feedSourceBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 2,
  },
  feedSourceBadgeWp: {
    backgroundColor: TOKENS.colors.brandOrangeLink,
  },
  feedSourceBadgeAo3: {
    backgroundColor: TOKENS.colors.ao3Crimson,
  },
  feedSourceBadgeText: {
    fontSize: 9,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.4,
  },
  feedFandomLabel: {
    flex: 1,
    fontSize: 11,
    fontWeight: "600",
    color: TOKENS.colors.textSecondary,
  },
  feedCompleteBadge: {
    backgroundColor: TOKENS.colors.tealDark,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 2,
  },
  feedCompleteBadgeText: {
    fontSize: 9,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  feedCardTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
    lineHeight: 18,
  },
  feedCardAuthor: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
  },
  feedStatWrap: {
    marginTop: 2,
  },
  feedCardSynopsis: {
    fontSize: 12,
    color: TOKENS.colors.textBodySecondary,
    lineHeight: 17,
    marginTop: 2,
  },
  feedTagRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 5,
    marginTop: 4,
  },
  feedTagChip: {
    backgroundColor: TOKENS.colors.bgChip,
    borderRadius: TOKENS.radius.chip,
    paddingHorizontal: 6,
    paddingVertical: 2,
    maxWidth: 150,
  },
  feedTagChipText: {
    fontSize: 10,
    color: TOKENS.colors.textPrimary,
  },
  hairline: {
    height: 1,
    backgroundColor: TOKENS.colors.borderHairline,
  },
  feedFooter: {
    paddingVertical: 20,
    paddingHorizontal: 16,
    alignItems: "center",
    gap: 8,
  },
  feedFooterText: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
  },
  feedFooterSpacer: {
    height: 20,
  },
  feedEmptyBox: {
    paddingVertical: 28,
    paddingHorizontal: 16,
    alignItems: "center",
    gap: 10,
  },
  feedErrorText: {
    fontSize: 12,
    color: TOKENS.colors.ao3Crimson,
    textAlign: "center",
  },
  retryPillBtn: {
    minHeight: 38,
    paddingHorizontal: 18,
    borderRadius: TOKENS.radius.button,
    backgroundColor: TOKENS.colors.brandOrange,
    alignItems: "center",
    justifyContent: "center",
  },
  retryPillText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.5,
  },
  noticeCard: {
    margin: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    borderRadius: TOKENS.radius.card,
    backgroundColor: TOKENS.colors.bgPrimary,
    gap: 8,
  },
  noticeTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
  },
  noticeBody: {
    fontSize: 13,
    color: TOKENS.colors.textSecondary,
    lineHeight: 19,
  },
  errorActions: {
    flexDirection: "row",
    gap: 8,
    marginTop: 4,
  },
  noticeBtn: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: TOKENS.colors.brandOrange,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: TOKENS.radius.button,
    marginTop: 4,
  },
  noticeBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.5,
  },
  loadingBox: {
    paddingVertical: 32,
    alignItems: "center",
    gap: 10,
  },
  loadingText: {
    fontSize: 13,
    color: TOKENS.colors.textSecondary,
  },
  warningStrip: {
    backgroundColor: "#FFF7E8",
    borderBottomWidth: 1,
    borderBottomColor: "#F2E4CC",
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  warningText: {
    fontSize: 12,
    color: "#8A4E00",
  },
  browseContent: {
    padding: 14,
    paddingBottom: 28,
  },
  browseSectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 12,
  },
  browseHeadingInline: {
    ...TOKENS.typography.sectionHeader,
    color: TOKENS.colors.textPrimary,
  },
  browseSubheading: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
  },
  subLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: TOKENS.colors.textSecondary,
    letterSpacing: 0.5,
  },
  tropesSubLabel: {
    marginTop: 8,
  },
  genreGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 10,
  },
  genreTile: {
    width: "48.2%",
    height: 62,
    borderRadius: TOKENS.radius.card,
    paddingHorizontal: 14,
    justifyContent: "center",
  },
  genreLabel: {
    fontSize: 15,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.2,
    includeFontPadding: false,
  },
  pressed: {
    opacity: 0.84,
  },
  pinnedSection: {
    gap: 10,
  },
  ao3Pill: {
    backgroundColor: TOKENS.colors.ao3Crimson,
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: TOKENS.radius.button,
  },
  ao3PillText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  fandomGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 8,
  },
  fandomTile: {
    width: "48.5%",
    minHeight: 54,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    borderLeftWidth: 3,
    borderLeftColor: TOKENS.colors.ao3Crimson,
    borderRadius: TOKENS.radius.card,
    backgroundColor: TOKENS.colors.bgPrimary,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 10,
    paddingRight: 6,
    paddingVertical: 8,
  },
  fandomTileMain: {
    flex: 1,
    minHeight: 38,
    justifyContent: "center",
    paddingRight: 4,
  },
  fandomTileText: {
    fontSize: 12,
    fontWeight: "600",
    color: TOKENS.colors.textPrimary,
    lineHeight: 16,
  },
  unpinBtn: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
  },
  addFandomRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 4,
  },
  addFandomInput: {
    flex: 1,
    minHeight: 44,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    borderRadius: TOKENS.radius.button,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    textAlignVertical: "center",
    includeFontPadding: false,
    color: TOKENS.colors.textPrimary,
    backgroundColor: TOKENS.colors.bgPrimary,
  },
  addFandomBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: TOKENS.radius.button,
    backgroundColor: TOKENS.colors.brandOrange,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  addFandomBtnDisabled: {
    backgroundColor: TOKENS.colors.disabledBg,
    borderWidth: 1,
    borderColor: TOKENS.colors.disabledBorder,
  },
  addFandomBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.4,
  },
  addFandomBtnTextDisabled: {
    color: TOKENS.colors.disabledText,
  },
  tropesWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  tropeChip: {
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    borderColor: TOKENS.colors.ao3Border,
    backgroundColor: TOKENS.colors.ao3TintBg,
    justifyContent: "center",
  },
  tropeChipText: {
    fontSize: 12,
    fontWeight: "600",
    color: TOKENS.colors.ao3Crimson,
  },
});
