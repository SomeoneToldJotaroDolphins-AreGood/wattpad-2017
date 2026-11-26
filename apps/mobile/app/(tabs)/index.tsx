import { useCallback, useEffect, useMemo, useState } from "react";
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
import { useQuery } from "@tanstack/react-query";
import { Plus, X } from "lucide-react-native";
import {
  stripHtmlToText,
  type SourceFilter,
  type UnifiedWork,
} from "@wattpad2017/shared";
import { apiClient } from "../../src/api/client";
import { AppHeader } from "../../src/components/AppHeader";
import { BookCoverCard } from "../../src/components/BookCoverCard";
import {
  StoryCarousel,
  type StoryCarouselItem,
} from "../../src/components/StoryCarousel";
import { TopSubTabBar } from "../../src/components/TopSubTabBar";
import { NavSearchIcon } from "../../src/components/WattpadIcons";
import {
  getLibraryWorks,
  type LibraryWorkRecord,
} from "../../src/db/schema";
import { useConfigStore } from "../../src/store/useConfigStore";
import { TOKENS } from "../../src/theme/tokens";
import {
  computeReadingProgress,
  getAo3CoverPalette,
} from "../../src/utils/format";

type HomeSubTab = "recommended" | "browse";

const HOME_TABS: Array<{ key: HomeSubTab; label: string }> = [
  { key: "recommended", label: "RECOMMENDED" },
  { key: "browse", label: "BROWSE" },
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
  const raw = record.progress.percentComplete;
  if (raw > 0) {
    // Canonical scale is 0..1; normalize any >1 percentage defensively.
    const normalized = raw > 1 ? raw / 100 : raw;
    return Math.min(1, Math.max(0, normalized));
  }
  const total = record.work.stats.parts || record.work.chapters.length;
  return computeReadingProgress(record.progress.chapterIndex, total);
}

export default function HomeScreen() {
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();

  const configVersion = useConfigStore((s) => s.configVersion);
  const pinnedFandoms = useConfigStore((s) => s.pinnedFandoms);
  const addPinnedFandom = useConfigStore((s) => s.addPinnedFandom);
  const removePinnedFandom = useConfigStore((s) => s.removePinnedFandom);

  const [activeTab, setActiveTab] = useState<HomeSubTab>("recommended");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [continueRecords, setContinueRecords] = useState<LibraryWorkRecord[]>(
    [],
  );
  const [featuredIndex, setFeaturedIndex] = useState(0);
  const [newFandomText, setNewFandomText] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  const loadContinueReading = useCallback(async () => {
    try {
      const current = await getLibraryWorks("current");
      const sorted = [...current].sort((a, b) => {
        const aTime = a.lastReadAt ?? a.progress?.updatedAt ?? a.addedAt;
        const bTime = b.lastReadAt ?? b.progress?.updatedAt ?? b.addedAt;
        return bTime - aTime;
      });
      setContinueRecords(sorted.slice(0, 12));
    } catch {
      setContinueRecords([]);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadContinueReading();
    }, [loadContinueReading]),
  );

  const discoverQuery = useQuery({
    queryKey: ["discover", sourceFilter, configVersion],
    enabled: activeTab === "recommended",
    staleTime: 5 * 60 * 1000,
    retry: 1,
    queryFn: ({ signal }) => apiClient.discover(sourceFilter, signal),
  });

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await loadContinueReading();
      if (activeTab === "recommended") {
        await discoverQuery.refetch();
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
        const subtitle =
          partNum > 0
            ? total > 0
              ? `Part ${partNum} of ${total}`
              : `Part ${partNum}`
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

  const handleOpenContinueItem = (item: StoryCarouselItem) => {
    const match = continueRecords.find((r) => r.work.id === item.work.id);
    const chapterId =
      match?.progress?.chapterId ?? item.work.chapters[0]?.id ?? null;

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

  const handleOpenStory = (work: UnifiedWork) => {
    router.push({
      pathname: "/story/[id]",
      params: { id: work.id },
    });
  };

  const handleFeaturedScroll = (
    event: NativeSyntheticEvent<NativeScrollEvent>,
  ) => {
    const offsetX = event.nativeEvent.contentOffset.x;
    const idx = Math.round(offsetX / Math.max(1, windowWidth));
    if (idx !== featuredIndex) setFeaturedIndex(idx);
  };

  const handleOpenGenre = (genre: GenreTile) => {
    router.push({
      pathname: "/(tabs)/search",
      params: {
        tag: genre.tag,
        source: genre.tag === "fanfiction" ? "all" : sourceFilter,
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

  const handleAddPinnedFandom = async () => {
    const trimmed = newFandomText.trim();
    if (!trimmed) return;
    await addPinnedFandom(trimmed);
    setNewFandomText("");
  };

  const featuredWorks = discoverQuery.data?.featured ?? [];
  const shelves = discoverQuery.data?.shelves ?? [];
  const warnings = discoverQuery.data?.warnings ?? [];

  return (
    <View style={styles.screen}>
      <AppHeader
        title="Home"
        showBrandMark
        variant="orange"
        rightSlot={
          <View style={styles.headerRight}>
            <View
              style={styles.headerSourceRow}
              accessibilityRole="tablist"
              accessibilityLabel="Source filter"
            >
              {(["all", "wattpad", "ao3"] as const).map((src) => {
                const active = sourceFilter === src;
                return (
                  <Pressable
                    key={src}
                    onPress={() => {
                      setSourceFilter(src);
                      setFeaturedIndex(0);
                    }}
                    hitSlop={{ top: 6, bottom: 6, left: 2, right: 2 }}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={
                      src === "all"
                        ? "All sources"
                        : src === "wattpad"
                          ? "Wattpad only"
                          : "Archive of Our Own only"
                    }
                    style={[
                      styles.headerChip,
                      active && styles.headerChipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.headerChipText,
                        active && styles.headerChipTextActive,
                      ]}
                    >
                      {src === "all" ? "All" : src === "wattpad" ? "WP" : "AO3"}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Pressable
              onPress={() => router.push("/(tabs)/search")}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Search Wattpad and AO3"
              style={styles.searchBtn}
            >
              <NavSearchIcon size={19} color="#FFFFFF" />
            </Pressable>
          </View>
        }
      />

      <TopSubTabBar
        tabs={HOME_TABS}
        activeKey={activeTab}
        onChange={setActiveTab}
      />

      {activeTab === "recommended" ? (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={TOKENS.colors.brandOrange}
              colors={[TOKENS.colors.brandOrange]}
            />
          }
        >
          {/* Featured 16:9 Banner Carousel (zero ads) */}
          {featuredWorks.length > 0 ? (
            <View style={styles.featuredWrapper}>
              <FlatList
                key={sourceFilter}
                data={featuredWorks}
                keyExtractor={(item) => `featured:${item.id}`}
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={handleFeaturedScroll}
                renderItem={({ item }) => (
                  <FeaturedBannerSlide
                    work={item}
                    width={windowWidth}
                    onPress={() => handleOpenStory(item)}
                  />
                )}
              />
              {featuredWorks.length > 1 ? (
                <View style={styles.dotRow}>
                  {featuredWorks.map((item, idx) => (
                    <View
                      key={item.id}
                      style={[
                        styles.dot,
                        idx === featuredIndex && styles.dotActive,
                      ]}
                    />
                  ))}
                </View>
              ) : null}
              <View style={styles.band} />
            </View>
          ) : null}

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

          {/* Loading / error states */}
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

          {/* Remote Discover Shelves */}
          {shelves.map((shelf, idx) => (
            <StoryCarousel
              key={shelf.id}
              title={shelf.title}
              subtitle={
                shelf.source === "ao3"
                  ? "Archive of Our Own"
                  : "Wattpad Picks"
              }
              variant="rich"
              items={shelf.items.map((work) => ({ work }))}
              onActionPress={() =>
                router.push({
                  pathname: "/(tabs)/search",
                  params: {
                    source: shelf.source,
                    sort:
                      shelf.source === "ao3"
                        ? "votes"
                        : shelf.id.includes("hot")
                          ? "hot"
                          : "reads",
                  },
                })
              }
              onPressItem={(item) => handleOpenStory(item.work)}
              showDividerBand={idx < shelves.length - 1}
            />
          ))}
        </ScrollView>
      ) : (
        /* BROWSE Sub-Tab: Classic 2017 2-column genre & pinned AO3 fandom grid */
        <KeyboardAvoidingView
          style={styles.scroll}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.browseContent}
            keyboardShouldPersistTaps="handled"
          >
          <Text style={styles.browseHeading} accessibilityRole="header">
            Genres
          </Text>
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
                accessibilityLabel={`Browse ${genre.label} stories`}
              >
                <Text style={styles.genreLabel}>{genre.label}</Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.bandFull} />

          <View style={styles.pinnedSection}>
            <View style={styles.pinnedHeader}>
              <View style={styles.ao3Pill}>
                <Text style={styles.ao3PillText}>AO3</Text>
              </View>
              <Text
                style={styles.browseHeadingInline}
                accessibilityRole="header"
              >
                Pinned Fandoms
              </Text>
            </View>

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
  const ao3Palette = getAo3CoverPalette(work.tags.fandoms, work.title);
  const hook = stripHtmlToText(work.summary);

  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.bannerSlide,
        {
          width,
          height,
          backgroundColor: mediaRequest ? "#222222" : ao3Palette.background,
        },
      ]}
      accessibilityRole="button"
      accessibilityLabel={`Featured story ${work.title}`}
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
          <Text style={styles.bannerKicker}>
            {work.source === "ao3" ? "FEATURED ON AO3" : "FEATURED ON WATTPAD"}
          </Text>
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

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  headerSourceRow: {
    flexDirection: "row",
    borderRadius: TOKENS.radius.chip,
    backgroundColor: "rgba(0,0,0,0.28)",
    padding: 2,
  },
  headerChip: {
    minWidth: 34,
    minHeight: 32,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  headerChipActive: {
    backgroundColor: "#FFFFFF",
  },
  headerChipText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  headerChipTextActive: {
    color: TOKENS.colors.brandOrangeLink,
  },
  searchBtn: {
    minWidth: 40,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
    padding: 4,
  },
  scroll: {
    flex: 1,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  scrollContent: {
    paddingBottom: 24,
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
  dotActive: {
    backgroundColor: TOKENS.colors.completedTeal,
    width: 14,
  },
  band: {
    height: 8,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  bandFull: {
    height: 8,
    backgroundColor: TOKENS.colors.bgSectionBand,
    marginVertical: 16,
    marginHorizontal: -14,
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
  secondaryBtn: {
    alignSelf: "flex-start",
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: TOKENS.radius.button,
    marginTop: 4,
  },
  secondaryBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: TOKENS.colors.textSecondary,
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
  browseHeading: {
    ...TOKENS.typography.sectionHeader,
    color: TOKENS.colors.textPrimary,
    marginBottom: 10,
  },
  browseHeadingInline: {
    ...TOKENS.typography.sectionHeader,
    color: TOKENS.colors.textPrimary,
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
  pinnedHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  ao3Pill: {
    backgroundColor: TOKENS.colors.ao3Crimson,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 2,
  },
  ao3PillText: {
    fontSize: 10,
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
});
