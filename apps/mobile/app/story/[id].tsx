import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useQuery } from "@tanstack/react-query";
import {
  Archive,
  ArrowLeft,
  Check,
  ChevronRight,
  Download,
  FileDown,
  ListPlus,
  Lock,
  MoreVertical,
  Plus,
  Share2,
  Trash2,
  X,
} from "lucide-react-native";
import {
  parseWorkId,
  stripHtmlToText,
  type ChapterStub,
  type UnifiedWork,
  type WorkId,
} from "@wattpad2017/shared";
import { apiClient } from "../../src/api/client";
import { BookCoverCard } from "../../src/components/BookCoverCard";
import { ExportPdfModal } from "../../src/components/ExportPdfModal";
import { ReadingListModal } from "../../src/components/ReadingListModal";
import { StatRow } from "../../src/components/StatRow";
import { TagGroup, type TagGroupKind } from "../../src/components/TagGroup";
import {
  downloadWorkOffline,
  type DownloadWorkProgress,
} from "../../src/db/downloadManager";
import { deleteLocalCoverFile } from "../../src/db/cacheManager";
import {
  getDownloadedChapterIds,
  getWorkById,
  removeWorkFromLibrary,
  updateWorkLibraryStatus,
  upsertWork,
  type LibraryWorkRecord,
} from "../../src/db/schema";
import { useConfigStore } from "../../src/store/useConfigStore";
import { useRecommendationStore } from "../../src/store/useRecommendationStore";
import { TOKENS } from "../../src/theme/tokens";
import {
  formatCompactCount,
  formatRelativeTime,
  getAo3CoverPalette,
} from "../../src/utils/format";

export default function StoryDetailScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id: rawId } = useLocalSearchParams<{ id?: string | string[] }>();
  const id = Array.isArray(rawId) ? rawId[0] : rawId;

  const configVersion = useConfigStore((s) => s.configVersion);

  const parsed = useMemo(() => (id ? parseWorkId(id) : null), [id]);
  const workId = parsed ? (id as WorkId) : null;

  const [localRecord, setLocalRecord] = useState<LibraryWorkRecord | null>(
    null,
  );
  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(new Set());
  const [localLoaded, setLocalLoaded] = useState(false);

  const [synopsisExpanded, setSynopsisExpanded] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [listModalOpen, setListModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [heroLocalFailed, setHeroLocalFailed] = useState(false);
  const [heroRemoteFailed, setHeroRemoteFailed] = useState(false);

  const [downloadProgress, setDownloadProgress] =
    useState<DownloadWorkProgress | null>(null);
  const [downloadStatusMsg, setDownloadStatusMsg] = useState<string | null>(
    null,
  );
  const downloadAbortRef = useRef<AbortController | null>(null);
  const modalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingMenuActionRef = useRef<(() => void) | null>(null);

  const loadLocalState = useCallback(async () => {
    if (!workId) {
      setLocalLoaded(true);
      return;
    }
    try {
      const [record, dlIds] = await Promise.all([
        getWorkById(workId),
        getDownloadedChapterIds(workId),
      ]);
      setLocalRecord(record);
      setDownloadedIds(new Set(dlIds));
    } finally {
      setLocalLoaded(true);
    }
  }, [workId]);

  useFocusEffect(
    useCallback(() => {
      void loadLocalState();
    }, [loadLocalState]),
  );

  const remoteQuery = useQuery({
    queryKey: ["work", workId, configVersion],
    enabled: Boolean(parsed),
    staleTime: 5 * 60 * 1000,
    retry: 1,
    queryFn: ({ signal }) => {
      if (!parsed) throw new Error("Invalid story ID");
      return apiClient.getWork(parsed.source, parsed.sourceId, signal);
    },
  });

  // If the work is already saved in local SQLite, keep its metadata fresh when online.
  const lastSyncedRef = useRef<string>("");
  useEffect(() => {
    if (!remoteQuery.data || !localRecord) return;
    if (remoteQuery.data.isLocked && !localRecord.work.isLocked) return;
    const syncKey = `${remoteQuery.data.id}:${remoteQuery.dataUpdatedAt}`;
    if (lastSyncedRef.current === syncKey) return;
    lastSyncedRef.current = syncKey;
    void upsertWork(remoteQuery.data)
      .then(() => loadLocalState())
      .catch(() => {
        // Non-fatal: cached local metadata remains intact.
      });
  }, [remoteQuery.data, remoteQuery.dataUpdatedAt, localRecord, loadLocalState]);

  useEffect(() => {
    return () => {
      downloadAbortRef.current?.abort();
      if (modalTimerRef.current) clearTimeout(modalTimerRef.current);
      pendingMenuActionRef.current = null;
    };
  }, []);

  const flushPendingMenuAction = useCallback(() => {
    if (modalTimerRef.current) {
      clearTimeout(modalTimerRef.current);
      modalTimerRef.current = null;
    }
    const action = pendingMenuActionRef.current;
    pendingMenuActionRef.current = null;
    action?.();
  }, []);

  const closeMenuAndRun = useCallback(
    (action: () => void) => {
      if (modalTimerRef.current) {
        clearTimeout(modalTimerRef.current);
        modalTimerRef.current = null;
      }
      if (Platform.OS === "ios") {
        pendingMenuActionRef.current = action;
        setMenuOpen(false);
        modalTimerRef.current = setTimeout(flushPendingMenuAction, 450);
        return;
      }
      setMenuOpen(false);
      action();
    },
    [flushPendingMenuAction],
  );

  const work: UnifiedWork | null =
    remoteQuery.data ?? localRecord?.work ?? null;

  const recordedViewIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!work || work.isLocked) return;
    if (recordedViewIdRef.current === work.id) return;
    recordedViewIdRef.current = work.id;
    useRecommendationStore.getState().recordViewedWork(work);
  }, [work]);

  useEffect(() => {
    setAvatarFailed(false);
  }, [work?.author.avatarUrl, configVersion]);

  useEffect(() => {
    setHeroLocalFailed(false);
    setHeroRemoteFailed(false);
  }, [localRecord?.localCoverUri, work?.coverUrl, configVersion]);

  const inLibrary = Boolean(localRecord);
  const totalChapters = work
    ? work.chapters.length || work.stats.parts
    : 0;
  const readableChapters = work
    ? work.chapters.filter((ch) => !ch.isLocked)
    : [];
  const allDownloaded =
    readableChapters.length > 0 &&
    readableChapters.every((ch) => downloadedIds.has(ch.id));

  const coverHeroSource = useMemo(() => {
    if (!work) return null;
    if (localRecord?.localCoverUri && !heroLocalFailed) {
      return {
        kind: "local" as const,
        source: { uri: localRecord.localCoverUri },
      };
    }
    if (work.coverUrl && !heroRemoteFailed) {
      const req = apiClient.getMediaRequest(work.coverUrl);
      if (req) {
        return { kind: "remote" as const, source: req };
      }
    }
    return null;
  }, [
    work,
    localRecord?.localCoverUri,
    heroLocalFailed,
    heroRemoteFailed,
    configVersion,
  ]);

  const authorAvatarSource = useMemo(() => {
    if (!work?.author.avatarUrl || avatarFailed) return null;
    return apiClient.getMediaRequest(work.author.avatarUrl);
  }, [work?.author.avatarUrl, avatarFailed, configVersion]);

  const handleToggleLibrary = async () => {
    if (!work) return;
    if (inLibrary) {
      setListModalOpen(true);
      return;
    }
    try {
      await upsertWork(work, { libraryStatus: "current" });
      await loadLocalState();
    } catch {
      Alert.alert("Library Error", "Could not save this story to your Library.");
    }
  };

  const handleRead = async (chapter?: ChapterStub) => {
    if (!work) return;
    let targetChapterId = chapter?.id;
    if (!targetChapterId) {
      const savedProgress = localRecord?.progress;
      if (savedProgress) {
        const hasValidSavedId =
          Boolean(savedProgress.chapterId) &&
          savedProgress.chapterId !== "completed";
        const matchesSaved =
          hasValidSavedId &&
          (work.chapters.length === 0 ||
            work.chapters.some((ch) => ch.id === savedProgress.chapterId));
        if (matchesSaved) {
          targetChapterId = savedProgress.chapterId;
        } else {
          const fallbackIdx = Math.max(
            0,
            Math.min(savedProgress.chapterIndex, work.chapters.length - 1),
          );
          targetChapterId = work.chapters[fallbackIdx]?.id;
        }
      }
      if (!targetChapterId) {
        targetChapterId = work.chapters[0]?.id;
      }
    }

    if (!targetChapterId) {
      Alert.alert(
        "No Chapters Available",
        "This story does not list any readable chapters yet.",
      );
      return;
    }

    // Ensure story metadata is persisted in SQLite so progress & offline cache work.
    try {
      await upsertWork(work);
      await loadLocalState();
    } catch {
      // Proceed to reader even if local library upsert fails transiently.
    }

    setTocOpen(false);
    router.push({
      pathname: "/reader/[chapterId]",
      params: {
        chapterId: targetChapterId,
        workId: work.id,
      },
    });
  };

  const handleDownloadAll = async () => {
    if (!work) return;

    // Tap again while downloading to cancel gracefully.
    if (downloadProgress) {
      downloadAbortRef.current?.abort();
      return;
    }

    const controller = new AbortController();
    downloadAbortRef.current = controller;

    let workToDownload = work;
    if (workToDownload.chapters.length === 0 && parsed) {
      try {
        workToDownload = await apiClient.getWork(
          parsed.source,
          parsed.sourceId,
          controller.signal,
        );
      } catch {
        if (!controller.signal.aborted) {
          Alert.alert(
            "Unable to Load Chapters",
            "Check your internet connection to fetch the chapter list before downloading.",
          );
        }
        if (downloadAbortRef.current === controller) {
          downloadAbortRef.current = null;
        }
        return;
      }
    }

    if (controller.signal.aborted) return;

    if (workToDownload.chapters.length === 0) {
      if (downloadAbortRef.current === controller) {
        downloadAbortRef.current = null;
      }
      Alert.alert("Nothing to Download", "This work has no chapters listed.");
      return;
    }

    setDownloadStatusMsg(null);
    setDownloadProgress({
      workId: workToDownload.id,
      completed: 0,
      total: workToDownload.chapters.length,
      skipped: 0,
      failed: 0,
      currentChapterTitle: workToDownload.chapters[0]?.title ?? "",
    });

    try {
      const result = await downloadWorkOffline(workToDownload, {
        signal: controller.signal,
        onProgress: (prog) => {
          setDownloadProgress(prog);
        },
      });

      await loadLocalState();

      if (result.aborted) {
        setDownloadStatusMsg(
          `Download paused (${result.downloaded + result.skipped} saved offline).`,
        );
      } else if (result.rateLimited) {
        setDownloadStatusMsg(
          `AO3 rate limit reached — saved ${result.downloaded + result.skipped} of ${workToDownload.chapters.length}. Resume anytime.`,
        );
      } else if (result.failed > 0) {
        setDownloadStatusMsg(
          `Saved ${result.downloaded + result.skipped} chapters (${result.failed} unavailable or locked).`,
        );
      } else {
        setDownloadStatusMsg(
          `All ${workToDownload.chapters.length} chapters saved offline.`,
        );
      }
    } catch (err) {
      setDownloadStatusMsg(
        err instanceof Error ? err.message : "Download failed.",
      );
    } finally {
      downloadAbortRef.current = null;
      setDownloadProgress(null);
    }
  };

  const handleShare = async () => {
    if (!work) return;
    const platformLabel = work.source === "ao3" ? "AO3" : "Wattpad";
    try {
      await Share.share({
        message: `${work.title} by ${work.author.name} (${platformLabel} #${work.sourceId})`,
      });
    } catch {
      // User dismissed or share unavailable.
    }
  };

  const handleArchiveToggle = async () => {
    if (!work || !localRecord) return;
    const nextStatus =
      localRecord.libraryStatus === "archive" ? "current" : "archive";
    setMenuOpen(false);
    try {
      await updateWorkLibraryStatus(work.id, nextStatus);
      await loadLocalState();
    } catch {
      Alert.alert("Library Error", "Could not update archive status.");
    }
  };

  const handleRemoveFromLibrary = () => {
    if (!work) return;
    closeMenuAndRun(() => {
      Alert.alert(
        "Remove from Library",
        `Remove "${work.title}" and all downloaded chapters from this device?`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Remove",
            style: "destructive",
            onPress: () => {
              downloadAbortRef.current?.abort();
              const coverUri = localRecord?.localCoverUri;
              void removeWorkFromLibrary(work.id)
                .then(() => {
                  deleteLocalCoverFile(coverUri);
                  return loadLocalState();
                })
                .catch(() => {
                  Alert.alert("Library Error", "Could not remove story.");
                });
            },
          },
        ],
      );
    });
  };

  const handleTagPress = (tag: string, kind: TagGroupKind) => {
    if (!work) return;
    if (kind === "fandom") {
      router.push({
        pathname: "/(tabs)/search",
        params: { fandom: tag, source: "ao3" },
      });
      return;
    }
    router.push({
      pathname: "/(tabs)/search",
      params: { tag, source: work.source },
    });
  };

  if (!parsed) {
    return (
      <View style={styles.centeredScreen}>
        <Text style={styles.errorTitle}>Invalid Story ID</Text>
        <Pressable style={styles.backFallbackBtn} onPress={() => router.back()}>
          <Text style={styles.backFallbackText}>GO BACK</Text>
        </Pressable>
      </View>
    );
  }

  if (!work && (!localLoaded || remoteQuery.isLoading)) {
    return (
      <View style={styles.centeredScreen}>
        <ActivityIndicator color={TOKENS.colors.brandOrange} />
        <Text style={styles.loadingText}>Loading story details…</Text>
      </View>
    );
  }

  if (!work) {
    return (
      <View style={styles.centeredScreen}>
        <Text style={styles.errorTitle}>Story Unavailable Offline</Text>
        <Text style={styles.loadingText}>
          {remoteQuery.error instanceof Error
            ? remoteQuery.error.message
            : "Check your internet connection to load this story."}
        </Text>
        <View style={styles.errorActions}>
          <Pressable
            style={styles.backFallbackBtn}
            onPress={() => void remoteQuery.refetch()}
          >
            <Text style={styles.backFallbackText}>RETRY</Text>
          </Pressable>
          <Pressable
            style={styles.secondaryFallbackBtn}
            onPress={() => router.back()}
          >
            <Text style={styles.secondaryFallbackText}>BACK</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const ao3Palette = getAo3CoverPalette(work.tags.fandoms, work.id);
  const summaryText = stripHtmlToText(work.summary);
  const currentChapterIndex = localRecord?.progress?.chapterIndex ?? -1;
  const authorInitial = (work.author.name.trim()[0] ?? "?").toUpperCase();
  const updatedLabel = work.updatedAt ? formatRelativeTime(work.updatedAt) : "";

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom + 24, 32) }}
      >
        {/* 2017 Blurred-Cover Hero Header (~240px) */}
        <View
          style={[
            styles.hero,
            {
              paddingTop: insets.top,
              backgroundColor: coverHeroSource
                ? "#1C1C1C"
                : ao3Palette.background,
            },
          ]}
        >
          {coverHeroSource ? (
            <Image
              source={coverHeroSource.source}
              style={StyleSheet.absoluteFill}
              resizeMode="cover"
              blurRadius={18}
              onError={() => {
                if (coverHeroSource.kind === "local") {
                  setHeroLocalFailed(true);
                } else {
                  setHeroRemoteFailed(true);
                }
              }}
            />
          ) : null}
          <View style={styles.heroScrim} />

          {/* Floating transparent top bar */}
          <View style={styles.heroNav}>
            <Pressable
              onPress={() => router.back()}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Back"
              style={styles.heroIconBtn}
            >
              <ArrowLeft size={22} color="#FFFFFF" />
            </Pressable>
            <View style={styles.heroNavRight}>
              <Pressable
                onPress={() => void handleShare()}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Share story"
                style={styles.heroIconBtn}
              >
                <Share2 size={20} color="#FFFFFF" />
              </Pressable>
              <Pressable
                onPress={() => setMenuOpen(true)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="More options"
                style={styles.heroIconBtn}
              >
                <MoreVertical size={20} color="#FFFFFF" />
              </Pressable>
            </View>
          </View>

          {/* Centered crisp 120×188 Cover */}
          <View style={styles.heroCoverWrap}>
            <BookCoverCard
              work={work}
              width={120}
              localCoverUri={localRecord?.localCoverUri}
              isDownloaded={downloadedIds.size > 0}
            />
          </View>
        </View>

        {/* Title & Author Block */}
        <View style={styles.titleBlock}>
          <Text style={styles.storyTitle}>{work.title}</Text>
          <View style={styles.authorRow}>
            {authorAvatarSource ? (
              <Image
                source={authorAvatarSource}
                style={styles.avatarImg}
                onError={() => setAvatarFailed(true)}
              />
            ) : (
              <View style={styles.avatarFallback}>
                <Text style={styles.avatarFallbackText}>{authorInitial}</Text>
              </View>
            )}
            <Text style={styles.authorName}>{work.author.name}</Text>
          </View>
        </View>

        {/* Classic 3-Column StatRow */}
        <StatRow stats={work.stats} source={work.source} size="detail" />

        {/* Signature 2017 CTA Row: Flex-1 #FF500A READ + Square + + Download All */}
        <View style={styles.ctaSection}>
          <View style={styles.ctaRow}>
            <Pressable
              style={({ pressed }) => [
                styles.readBtn,
                pressed && styles.readBtnPressed,
              ]}
              accessibilityRole="button"
              onPress={() => void handleRead()}
            >
              <Text style={styles.readBtnText}>
                {localRecord?.progress ? "CONTINUE READING" : "READ"}
              </Text>
            </Pressable>

            <Pressable
              style={[
                styles.squareBtn,
                inLibrary && styles.squareBtnActive,
              ]}
              onPress={() => void handleToggleLibrary()}
              accessibilityRole="button"
              accessibilityLabel={
                inLibrary ? "Manage reading lists" : "Add to library"
              }
            >
              {inLibrary ? (
                <Check size={20} color="#FFFFFF" strokeWidth={2.5} />
              ) : (
                <Plus size={20} color={TOKENS.colors.textPrimary} />
              )}
            </Pressable>

            <Pressable
              style={[
                styles.squareBtn,
                allDownloaded && !downloadProgress && styles.squareBtnOffline,
              ]}
              onPress={() => void handleDownloadAll()}
              accessibilityRole="button"
              accessibilityLabel={
                downloadProgress ? "Cancel download" : "Download all chapters"
              }
            >
              {downloadProgress ? (
                <Text style={styles.dlProgressLabel}>
                  {downloadProgress.completed}/{downloadProgress.total}
                </Text>
              ) : allDownloaded ? (
                <Check
                  size={19}
                  color={TOKENS.colors.completedTeal}
                  strokeWidth={2.5}
                />
              ) : (
                <Download size={19} color={TOKENS.colors.textPrimary} />
              )}
            </Pressable>
          </View>

          {downloadProgress ? (
            <View style={styles.dlBanner}>
              <View style={styles.dlTrack}>
                <View
                  style={[
                    styles.dlFill,
                    {
                      width: `${Math.round(
                        (downloadProgress.completed /
                          Math.max(1, downloadProgress.total)) *
                          100,
                      )}%`,
                    },
                  ]}
                />
              </View>
              <View style={styles.dlMetaRow}>
                <Text style={styles.dlMetaText} numberOfLines={1}>
                  Downloading {downloadProgress.completed} of{" "}
                  {downloadProgress.total}: {downloadProgress.currentChapterTitle}
                </Text>
                <Pressable onPress={() => downloadAbortRef.current?.abort()}>
                  <Text style={styles.dlCancelText}>CANCEL</Text>
                </Pressable>
              </View>
            </View>
          ) : downloadStatusMsg ? (
            <Text style={styles.dlDoneText}>{downloadStatusMsg}</Text>
          ) : null}
        </View>

        {/* Status & Meta Badges */}
        <View style={styles.metaRow}>
          <View
            style={[
              styles.sourceBadge,
              work.source === "ao3"
                ? styles.sourceBadgeAo3
                : styles.sourceBadgeWp,
            ]}
          >
            <Text style={styles.sourceBadgeText}>
              {work.source === "ao3" ? "AO3" : "WATTPAD"}
            </Text>
          </View>

          <View
            style={[
              styles.statusBadge,
              work.status === "completed"
                ? styles.statusCompleted
                : styles.statusOngoing,
            ]}
          >
            <Text style={styles.statusBadgeText}>
              {work.status === "completed"
                ? "Completed"
                : work.status === "ongoing"
                  ? "Ongoing"
                  : "Unknown"}
            </Text>
          </View>

          {work.rating ? (
            <View style={styles.metaChip}>
              <Text style={styles.metaChipText}>{work.rating}</Text>
            </View>
          ) : null}

          {work.stats.wordCount ? (
            <Text style={styles.metaText}>
              {formatCompactCount(work.stats.wordCount)} words
            </Text>
          ) : null}

          {updatedLabel ? (
            <Text style={styles.metaText}>Updated {updatedLabel}</Text>
          ) : null}
        </View>

        <View style={styles.hairline} />

        {/* Synopsis & Collapsible Grouped Tags */}
        <View style={styles.bodySection}>
          {summaryText ? (
            <View style={styles.synopsisBlock}>
              <Text
                style={styles.synopsisText}
                numberOfLines={synopsisExpanded ? undefined : 4}
              >
                {summaryText}
              </Text>
              {summaryText.length > 180 ? (
                <Pressable
                  onPress={() => setSynopsisExpanded((prev) => !prev)}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: synopsisExpanded }}
                >
                  <Text style={styles.readMoreText}>
                    {synopsisExpanded ? "Show less" : "Read more"}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          <TagGroup tags={work.tags} onTagPress={handleTagPress} />
        </View>

        <View style={styles.sectionBand} />

        {/* Full-Width 48px Table of Contents Row */}
        <Pressable
          style={({ pressed }) => [
            styles.tocRow,
            pressed && styles.tocRowPressed,
          ]}
          onPress={() => setTocOpen(true)}
          accessibilityRole="button"
        >
          <Text style={styles.tocLabel}>Table of Contents</Text>
          <View style={styles.tocRight}>
            <Text style={styles.tocCount}>
              {totalChapters}{" "}
              {work.source === "ao3"
                ? totalChapters === 1
                  ? "Chapter"
                  : "Chapters"
                : totalChapters === 1
                  ? "Part"
                  : "Parts"}
            </Text>
            <ChevronRight size={18} color={TOKENS.colors.textMuted} />
          </View>
        </Pressable>
        <View style={styles.hairline} />

        {/* Full-Width 48px Export as PDF Row */}
        <Pressable
          style={({ pressed }) => [
            styles.tocRow,
            pressed && styles.tocRowPressed,
          ]}
          onPress={() => setExportModalOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Export story as PDF"
        >
          <View style={styles.exportRowLeft}>
            <FileDown size={17} color={TOKENS.colors.textPrimary} />
            <Text style={styles.tocLabel}>Export as PDF</Text>
          </View>
          <View style={styles.tocRight}>
            {allDownloaded ? (
              <Text style={styles.tocCount}>Ready offline</Text>
            ) : downloadedIds.size > 0 ? (
              <Text style={styles.tocCount}>
                {downloadedIds.size} offline
              </Text>
            ) : null}
            <ChevronRight size={18} color={TOKENS.colors.textMuted} />
          </View>
        </Pressable>
        <View style={styles.hairline} />
      </ScrollView>

      {/* Table of Contents Modal */}
      <Modal
        visible={tocOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setTocOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={styles.modalDismiss}
            onPress={() => setTocOpen(false)}
          />
          <View
            style={[
              styles.tocSheet,
              { paddingBottom: Math.max(insets.bottom, 12) },
            ]}
          >
            <View style={styles.sheetHeader}>
              <View style={styles.sheetHeaderText}>
                <Text style={styles.sheetTitle}>Table of Contents</Text>
                <Text style={styles.sheetSubtitle}>
                  {downloadedIds.size} of {work.chapters.length} cached offline
                </Text>
              </View>
              <Pressable
                onPress={() => setTocOpen(false)}
                hitSlop={10}
                style={styles.tocCloseBtn}
                accessibilityRole="button"
                accessibilityLabel="Close table of contents"
              >
                <X size={20} color={TOKENS.colors.textPrimary} />
              </Pressable>
            </View>

            <FlatList
              data={work.chapters}
              keyExtractor={(ch) => ch.id}
              ItemSeparatorComponent={() => <View style={styles.hairline} />}
              ListEmptyComponent={
                <Text style={styles.emptyTocText}>
                  {remoteQuery.isLoading
                    ? "Loading chapters…"
                    : "No chapter list available yet."}
                </Text>
              }
              renderItem={({ item }) => {
                const isRead =
                  currentChapterIndex >= 0 && item.index < currentChapterIndex;
                const isCurrent = item.index === currentChapterIndex;
                const isOffline = downloadedIds.has(item.id);

                return (
                  <Pressable
                    style={({ pressed }) => [
                      styles.chapterRow,
                      pressed && styles.tocRowPressed,
                    ]}
                    accessibilityRole="button"
                    onPress={() => void handleRead(item)}
                  >
                    <View style={styles.chapterMain}>
                      <Text
                        style={[
                          styles.chapterTitle,
                          isRead && styles.chapterTitleRead,
                          isCurrent && styles.chapterTitleCurrent,
                        ]}
                        numberOfLines={2}
                      >
                        {item.title}
                      </Text>
                      {item.wordCount ? (
                        <Text style={styles.chapterMeta}>
                          {formatCompactCount(item.wordCount)} words
                        </Text>
                      ) : null}
                    </View>
                    <View style={styles.chapterIcons}>
                      {item.isLocked ? (
                        <Lock size={14} color={TOKENS.colors.textMuted} />
                      ) : null}
                      {isOffline ? (
                        <View style={styles.offlineTick}>
                          <Check size={11} color="#FFFFFF" strokeWidth={3} />
                        </View>
                      ) : null}
                    </View>
                  </Pressable>
                );
              }}
            />
          </View>
        </View>
      </Modal>

      {/* Overflow Menu Modal */}
      <Modal
        visible={menuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuOpen(false)}
        onDismiss={flushPendingMenuAction}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setMenuOpen(false)}
        >
          <Pressable
            style={[
              styles.menuSheet,
              { paddingBottom: Math.max(insets.bottom + 8, 16) },
            ]}
            onPress={() => {}}
          >
            <Pressable
              style={styles.menuRow}
              accessibilityRole="button"
              onPress={() => {
                closeMenuAndRun(() => setExportModalOpen(true));
              }}
            >
              <FileDown size={18} color={TOKENS.colors.textPrimary} />
              <Text style={styles.menuRowText}>Export as PDF</Text>
            </Pressable>

            <Pressable
              style={styles.menuRow}
              accessibilityRole="button"
              onPress={() => {
                closeMenuAndRun(() => setListModalOpen(true));
              }}
            >
              <ListPlus size={18} color={TOKENS.colors.textPrimary} />
              <Text style={styles.menuRowText}>Add to Reading List</Text>
            </Pressable>

            {localRecord ? (
              <>
                <Pressable
                  style={styles.menuRow}
                  accessibilityRole="button"
                  onPress={() => void handleArchiveToggle()}
                >
                  <Archive size={18} color={TOKENS.colors.textPrimary} />
                  <Text style={styles.menuRowText}>
                    {localRecord.libraryStatus === "archive"
                      ? "Move to Current Reads"
                      : "Move to Archive"}
                  </Text>
                </Pressable>

                <Pressable
                  style={styles.menuRow}
                  accessibilityRole="button"
                  onPress={handleRemoveFromLibrary}
                >
                  <Trash2 size={18} color={TOKENS.colors.ao3Crimson} />
                  <Text style={[styles.menuRowText, styles.dangerText]}>
                    Remove from Library
                  </Text>
                </Pressable>
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      <ReadingListModal
        visible={listModalOpen}
        work={work}
        onClose={() => setListModalOpen(false)}
        onUpdated={() => void loadLocalState()}
      />

      <ExportPdfModal
        visible={exportModalOpen}
        work={work}
        downloadedCount={downloadedIds.size}
        onClose={() => setExportModalOpen(false)}
        onLibraryUpdated={() => void loadLocalState()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: TOKENS.colors.bgPrimary,
  },
  scroll: {
    flex: 1,
  },
  centeredScreen: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: TOKENS.colors.bgPrimary,
    padding: 24,
    gap: 10,
  },
  errorTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
  },
  loadingText: {
    fontSize: 13,
    color: TOKENS.colors.textSecondary,
    textAlign: "center",
  },
  errorActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 6,
  },
  backFallbackBtn: {
    backgroundColor: TOKENS.colors.brandOrange,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: TOKENS.radius.button,
  },
  backFallbackText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.5,
  },
  secondaryFallbackBtn: {
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: TOKENS.radius.button,
  },
  secondaryFallbackText: {
    fontSize: 12,
    fontWeight: "700",
    color: TOKENS.colors.textSecondary,
    letterSpacing: 0.5,
  },
  hero: {
    minHeight: 248,
    paddingBottom: 20,
    overflow: "hidden",
  },
  heroScrim: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.36)",
  },
  heroNav: {
    height: 48,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  heroNavRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  heroIconBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  heroCoverWrap: {
    alignItems: "center",
    marginTop: 6,
  },
  titleBlock: {
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 14,
    alignItems: "center",
    gap: 8,
    backgroundColor: TOKENS.colors.bgPrimary,
  },
  storyTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
    textAlign: "center",
    lineHeight: 25,
  },
  authorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  avatarImg: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: TOKENS.colors.borderHairline,
  },
  avatarFallback: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: TOKENS.colors.brandOrange,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarFallbackText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  authorName: {
    fontSize: 13,
    fontWeight: "500",
    color: TOKENS.colors.textSecondary,
  },
  ctaSection: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 8,
  },
  ctaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  readBtn: {
    flex: 1,
    height: 44,
    borderRadius: TOKENS.radius.button,
    backgroundColor: TOKENS.colors.brandOrange,
    alignItems: "center",
    justifyContent: "center",
  },
  readBtnPressed: {
    backgroundColor: TOKENS.colors.brandOrangePressed,
  },
  readBtnText: {
    fontSize: 14,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.7,
  },
  squareBtn: {
    width: 44,
    height: 44,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderButton,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  squareBtnActive: {
    backgroundColor: TOKENS.colors.completedTeal,
    borderColor: TOKENS.colors.completedTeal,
  },
  squareBtnOffline: {
    borderColor: TOKENS.colors.completedTeal,
    backgroundColor: "#E8F8F8",
  },
  dlProgressLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: TOKENS.colors.brandOrangeLink,
  },
  dlBanner: {
    gap: 5,
  },
  dlTrack: {
    height: 3,
    backgroundColor: TOKENS.colors.borderHairline,
    overflow: "hidden",
  },
  dlFill: {
    height: 3,
    backgroundColor: TOKENS.colors.completedTeal,
  },
  dlMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  dlMetaText: {
    flex: 1,
    fontSize: 11,
    color: TOKENS.colors.textSecondary,
  },
  dlCancelText: {
    fontSize: 11,
    fontWeight: "700",
    color: TOKENS.colors.brandOrangeLink,
  },
  dlDoneText: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
  },
  metaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  sourceBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: TOKENS.radius.chip,
  },
  sourceBadgeWp: {
    backgroundColor: TOKENS.colors.brandOrangeLink,
  },
  sourceBadgeAo3: {
    backgroundColor: TOKENS.colors.ao3Crimson,
  },
  sourceBadgeText: {
    fontSize: 10,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.4,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: TOKENS.radius.chip,
  },
  statusCompleted: {
    backgroundColor: TOKENS.colors.tealDark,
  },
  statusOngoing: {
    backgroundColor: "#5F5A54",
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  metaChip: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: TOKENS.radius.chip,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
  },
  metaChipText: {
    fontSize: 11,
    color: TOKENS.colors.textSecondary,
    fontWeight: "500",
  },
  metaText: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
  },
  hairline: {
    height: 1,
    backgroundColor: TOKENS.colors.borderHairline,
  },
  sectionBand: {
    height: 8,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  bodySection: {
    padding: 16,
    gap: 14,
  },
  synopsisBlock: {
    gap: 6,
  },
  synopsisText: {
    fontSize: 14,
    lineHeight: 21,
    color: TOKENS.colors.textPrimary,
  },
  readMoreText: {
    fontSize: 13,
    fontWeight: "600",
    color: TOKENS.colors.brandOrangeLink,
  },
  tocRow: {
    height: 48,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: TOKENS.colors.bgPrimary,
  },
  tocRowPressed: {
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  tocLabel: {
    fontSize: 15,
    fontWeight: "600",
    color: TOKENS.colors.textPrimary,
  },
  exportRowLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  tocRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  tocCount: {
    fontSize: 13,
    color: TOKENS.colors.textSecondary,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
  },
  modalDismiss: {
    flex: 1,
  },
  tocSheet: {
    backgroundColor: TOKENS.colors.bgPrimary,
    maxHeight: "80%",
    borderTopWidth: 1,
    borderTopColor: TOKENS.colors.borderHairline,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  sheetHeaderText: {
    flex: 1,
    marginRight: 10,
  },
  tocCloseBtn: {
    minWidth: 40,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
  },
  sheetSubtitle: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
    marginTop: 2,
  },
  emptyTocText: {
    padding: 24,
    textAlign: "center",
    fontSize: 13,
    color: TOKENS.colors.textSecondary,
  },
  chapterRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 13,
    gap: 12,
  },
  chapterMain: {
    flex: 1,
    gap: 2,
  },
  chapterTitle: {
    fontSize: 14,
    color: TOKENS.colors.textPrimary,
    fontWeight: "500",
  },
  chapterTitleRead: {
    color: TOKENS.colors.textMuted,
  },
  chapterTitleCurrent: {
    color: TOKENS.colors.brandOrangeLink,
    fontWeight: "700",
  },
  chapterMeta: {
    fontSize: 11,
    color: TOKENS.colors.textMuted,
  },
  chapterIcons: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  offlineTick: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: TOKENS.colors.offlineBadgeBg,
    alignItems: "center",
    justifyContent: "center",
  },
  menuSheet: {
    backgroundColor: TOKENS.colors.bgPrimary,
    borderTopWidth: 1,
    borderTopColor: TOKENS.colors.borderHairline,
    paddingTop: 6,
  },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  menuRowText: {
    fontSize: 15,
    color: TOKENS.colors.textPrimary,
    fontWeight: "500",
  },
  dangerText: {
    color: TOKENS.colors.ao3Crimson,
  },
});
