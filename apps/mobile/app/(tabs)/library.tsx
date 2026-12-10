import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import {
  ArrowLeft,
  ArrowUpDown,
  BookOpen,
  Check,
  ChevronRight,
  Filter,
  LayoutGrid,
  List,
  MoreVertical,
  Plus,
  Trash2,
} from "lucide-react-native";
import type { SourceFilter, UnifiedWork } from "@wattpad2017/shared";
import { apiClient } from "../../src/api/client";
import { AppHeader } from "../../src/components/AppHeader";
import { BookCoverCard } from "../../src/components/BookCoverCard";
import { ExportPdfModal } from "../../src/components/ExportPdfModal";
import { ReadingListModal } from "../../src/components/ReadingListModal";
import {
  TopSubTabBar,
  type SubTabItem,
} from "../../src/components/TopSubTabBar";
import {
  downloadWorkOffline,
  type DownloadWorkProgress,
} from "../../src/db/downloadManager";
import { deleteLocalCoverFile } from "../../src/db/cacheManager";
import { seedDemoLibraryIfEmpty } from "../../src/db/mockSeed";
import {
  countUnreadUpdates,
  createReadingList,
  deleteReadingList,
  getLibraryWorks,
  getReadingLists,
  removeWorkFromLibrary,
  removeWorkFromReadingList,
  updateWorkLibraryStatus,
  upsertReadingProgress,
  type LibraryWorkRecord,
  type ReadingListRecord,
} from "../../src/db/schema";
import {
  useConfigStore,
  type LibrarySort,
} from "../../src/store/useConfigStore";
import { TOKENS } from "../../src/theme/tokens";
import { normalizeProgressFraction } from "../../src/utils/format";

type LibrarySubTab = "current" | "archive" | "lists";

const SUB_TABS: readonly SubTabItem<LibrarySubTab>[] = [
  { key: "current", label: "Current Reads" },
  { key: "archive", label: "Archive" },
  { key: "lists", label: "Reading Lists" },
];

const SORT_LABELS: Record<LibrarySort, string> = {
  lastRead: "Last Read",
  title: "Title",
  author: "Author",
  unread: "Unread",
};

const SORT_ORDER: readonly LibrarySort[] = [
  "lastRead",
  "title",
  "author",
  "unread",
];

function getProgressFraction(record: LibraryWorkRecord): number {
  if (!record.progress) return 0;
  return normalizeProgressFraction(
    record.progress.percentComplete,
    record.progress.chapterIndex,
    record.work.stats.parts || record.work.chapters.length,
  );
}

function sortWorks(
  records: readonly LibraryWorkRecord[],
  sort: LibrarySort,
): LibraryWorkRecord[] {
  const copy = [...records];
  switch (sort) {
    case "title":
      copy.sort((a, b) => a.work.title.localeCompare(b.work.title));
      break;
    case "author":
      copy.sort((a, b) => a.work.author.name.localeCompare(b.work.author.name));
      break;
    case "unread":
      copy.sort((a, b) => {
        if (a.hasUnreadUpdate !== b.hasUnreadUpdate) {
          return a.hasUnreadUpdate ? -1 : 1;
        }
        return (b.lastReadAt ?? b.addedAt) - (a.lastReadAt ?? a.addedAt);
      });
      break;
    case "lastRead":
    default:
      copy.sort(
        (a, b) => (b.lastReadAt ?? b.addedAt) - (a.lastReadAt ?? a.addedAt),
      );
      break;
  }
  return copy;
}

export default function LibraryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const params = useLocalSearchParams<{
    tab?: string;
    listId?: string;
  }>();

  const viewMode = useConfigStore((s) => s.libraryViewMode);
  const setViewMode = useConfigStore((s) => s.setLibraryViewMode);
  const sort = useConfigStore((s) => s.librarySort);
  const setSort = useConfigStore((s) => s.setLibrarySort);
  const setUnreadUpdatesCount = useConfigStore((s) => s.setUnreadUpdatesCount);

  const [activeTab, setActiveTab] = useState<LibrarySubTab>("current");
  const [showFilterBar, setShowFilterBar] = useState(false);
  const [filterText, setFilterText] = useState("");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");

  const [works, setWorks] = useState<LibraryWorkRecord[]>([]);
  const [lists, setLists] = useState<ReadingListRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [menuTarget, setMenuTarget] = useState<LibraryWorkRecord | null>(null);
  const [listModalWork, setListModalWork] = useState<UnifiedWork | null>(null);
  const [exportTarget, setExportTarget] = useState<LibraryWorkRecord | null>(
    null,
  );
  const [selectedListId, setSelectedListId] = useState<string | null>(null);
  const [newListName, setNewListName] = useState("");
  const [downloadProgress, setDownloadProgress] =
    useState<DownloadWorkProgress | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const modalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingMenuActionRef = useRef<(() => void) | null>(null);
  const lastNavKeyRef = useRef<string>("");

  useEffect(() => {
    const tabParam = typeof params.tab === "string" ? params.tab : "";
    const listIdParam = typeof params.listId === "string" ? params.listId : "";
    const key = `${tabParam}|${listIdParam}`;
    if (key === "|" || key === lastNavKeyRef.current) return;
    lastNavKeyRef.current = key;
    if (
      tabParam === "current" ||
      tabParam === "archive" ||
      tabParam === "lists"
    ) {
      setActiveTab(tabParam);
    }
    if (listIdParam) {
      setActiveTab("lists");
      setSelectedListId(listIdParam);
    }
    router.setParams({ tab: "", listId: "" });
  }, [params.tab, params.listId, router]);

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
        setMenuTarget(null);
        modalTimerRef.current = setTimeout(flushPendingMenuAction, 450);
        return;
      }
      setMenuTarget(null);
      action();
    },
    [flushPendingMenuAction],
  );

  const loadLibrary = useCallback(async () => {
    try {
      const [allWorks, allLists, unreadCount] = await Promise.all([
        getLibraryWorks(),
        getReadingLists(),
        countUnreadUpdates(),
      ]);
      setWorks(allWorks);
      setLists(allLists);
      setUnreadUpdatesCount(unreadCount);
    } catch {
      // Keep previous state intact if SQLite is momentarily unavailable
    } finally {
      setLoading(false);
    }
  }, [setUnreadUpdatesCount]);

  useFocusEffect(
    useCallback(() => {
      void loadLibrary();
    }, [loadLibrary]),
  );

  const filteredWorks = useMemo(() => {
    const statusTarget = activeTab === "archive" ? "archive" : "current";
    const query = filterText.trim().toLowerCase();

    const subset = works.filter((record) => {
      if (record.libraryStatus !== statusTarget) return false;
      if (sourceFilter !== "all" && record.work.source !== sourceFilter) {
        return false;
      }
      if (query) {
        const haystack = `${record.work.title} ${record.work.author.name}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });

    return sortWorks(subset, sort);
  }, [activeTab, filterText, sort, sourceFilter, works]);

  const gridColumnWidth = useMemo(() => {
    const horizontalPadding = TOKENS.layout.libraryGridPadding * 2;
    const totalGap = TOKENS.layout.libraryGridGap * 2;
    return Math.floor((windowWidth - horizontalPadding - totalGap) / 3);
  }, [windowWidth]);

  const cycleSort = () => {
    const idx = SORT_ORDER.indexOf(sort);
    const next = SORT_ORDER[(idx + 1) % SORT_ORDER.length] ?? "lastRead";
    setSort(next);
  };

  const handleSeedDemo = async () => {
    if (seeding) return;
    setSeeding(true);
    try {
      await seedDemoLibraryIfEmpty();
      await loadLibrary();
    } finally {
      setSeeding(false);
    }
  };

  const handleOpenStory = (record: LibraryWorkRecord) => {
    router.push({
      pathname: "/story/[id]",
      params: { id: record.work.id },
    });
  };

  const handleArchiveToggle = async (record: LibraryWorkRecord) => {
    const nextStatus =
      record.libraryStatus === "archive" ? "current" : "archive";
    setMenuTarget(null);
    try {
      await updateWorkLibraryStatus(record.work.id, nextStatus);
      await loadLibrary();
    } catch {
      Alert.alert("Library Error", "Could not update story archive status.");
    }
  };

  const handleRemove = (record: LibraryWorkRecord) => {
    closeMenuAndRun(() => {
      Alert.alert(
        "Remove from Library",
        `Remove "${record.work.title}" and its downloaded chapters?`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Remove",
            style: "destructive",
            onPress: () => {
              if (downloadProgress?.workId === record.work.id) {
                downloadAbortRef.current?.abort();
              }
              void removeWorkFromLibrary(record.work.id)
                .then(() => {
                  deleteLocalCoverFile(record.localCoverUri);
                  return loadLibrary();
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

  const handleCreateList = async () => {
    const trimmed = newListName.trim();
    if (!trimmed) return;
    try {
      await createReadingList(trimmed);
      setNewListName("");
      await loadLibrary();
    } catch {
      Alert.alert("Reading Lists", "Could not create reading list.");
    }
  };

  const handleDownloadOffline = async (record: LibraryWorkRecord) => {
    setMenuTarget(null);

    downloadAbortRef.current?.abort();
    const controller = new AbortController();
    downloadAbortRef.current = controller;

    let workToDownload = record.work;
    if (workToDownload.chapters.length === 0) {
      try {
        workToDownload = await apiClient.getWork(
          record.work.source,
          record.work.sourceId,
          controller.signal,
        );
      } catch {
        if (!controller.signal.aborted) {
          Alert.alert(
            "Download Failed",
            "Could not fetch chapter list.",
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
        onProgress: setDownloadProgress,
      });
      await loadLibrary();
      if (!result.aborted) {
        if (result.rateLimited) {
          Alert.alert(
            "Download Paused",
            `AO3 rate limit reached — saved ${result.downloaded + result.skipped} of ${workToDownload.chapters.length} chapters. Resume anytime.`,
          );
        } else if (result.failed > 0) {
          Alert.alert(
            "Download Incomplete",
            `Saved ${result.downloaded + result.skipped} chapters (${result.failed} unavailable or locked).`,
          );
        }
      }
    } catch {
      if (!controller.signal.aborted) {
        Alert.alert("Download Failed", "Could not finish offline download.");
      }
    } finally {
      if (downloadAbortRef.current === controller) {
        downloadAbortRef.current = null;
        setDownloadProgress(null);
      }
    }
  };

  const handleMarkCompleted = async (record: LibraryWorkRecord) => {
    setMenuTarget(null);
    const lastIdx = Math.max(0, record.work.chapters.length - 1);
    const lastChapterId =
      record.work.chapters[lastIdx]?.id ??
      record.progress?.chapterId ??
      "completed";
    try {
      await upsertReadingProgress({
        workId: record.work.id,
        chapterId: lastChapterId,
        chapterIndex: lastIdx,
        scrollOffset: 0,
        pageIndex: 0,
        percentComplete: 1,
        voted: record.progress?.voted ?? false,
        updatedAt: Date.now(),
      });
      await loadLibrary();
    } catch {
      Alert.alert("Library Error", "Could not update reading progress.");
    }
  };

  const handleDeleteList = (list: ReadingListRecord) => {
    Alert.alert(
      "Delete Reading List",
      `Delete "${list.name}"? Stories will remain in your Library.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void deleteReadingList(list.id)
              .then(() => {
                if (selectedListId === list.id) setSelectedListId(null);
                return loadLibrary();
              })
              .catch(() => {
                Alert.alert("Reading Lists", "Could not delete reading list.");
              });
          },
        },
      ],
    );
  };

  const selectedList = useMemo(
    () => lists.find((l) => l.id === selectedListId) ?? null,
    [lists, selectedListId],
  );

  const selectedListWorks = useMemo(() => {
    if (!selectedList) return [];
    const byId = new Map(works.map((w) => [w.work.id, w]));
    return selectedList.workIds
      .map((id) => byId.get(id))
      .filter((item): item is LibraryWorkRecord => Boolean(item));
  }, [selectedList, works]);

  const renderGridItem = ({ item }: { item: LibraryWorkRecord }) => {
    const progress = getProgressFraction(item);
    const isDownloaded = item.downloadedChapters > 0;

    return (
      <Pressable
        onPress={() => handleOpenStory(item)}
        onLongPress={() => setMenuTarget(item)}
        style={[styles.gridItem, { width: gridColumnWidth }]}
      >
        <BookCoverCard
          work={item.work}
          localCoverUri={item.localCoverUri}
          progress={progress}
          showProgressBar
          isDownloaded={isDownloaded}
          hasUnreadUpdate={item.hasUnreadUpdate}
          width={gridColumnWidth}
        />
        <Text numberOfLines={2} style={styles.gridTitle}>
          {item.work.title}
        </Text>
      </Pressable>
    );
  };

  const renderListItem = ({ item }: { item: LibraryWorkRecord }) => {
    const progress = getProgressFraction(item);
    const isDownloaded = item.downloadedChapters > 0;
    const totalParts = item.work.stats.parts || item.work.chapters.length;
    const currentPart = item.progress ? item.progress.chapterIndex + 1 : 0;
    const unit = item.work.source === "ao3" ? "Chapter" : "Part";

    return (
      <Pressable
        onPress={() => handleOpenStory(item)}
        onLongPress={() => setMenuTarget(item)}
        style={styles.listRow}
      >
        <BookCoverCard
          work={item.work}
          localCoverUri={item.localCoverUri}
          progress={progress}
          isDownloaded={isDownloaded}
          hasUnreadUpdate={item.hasUnreadUpdate}
          compact
          width={56}
        />

        <View style={styles.listBody}>
          <Text numberOfLines={2} style={styles.listTitle}>
            {item.work.title}
          </Text>
          <Text numberOfLines={1} style={styles.listAuthor}>
            by {item.work.author.name}
          </Text>

          <View style={styles.listMetaRow}>
            <Text style={styles.listProgressText}>
              {currentPart > 0
                ? totalParts > 0
                  ? `${unit} ${currentPart} of ${totalParts}`
                  : `${unit} ${currentPart}`
                : `${totalParts} ${unit}${totalParts === 1 ? "" : "s"}`}
            </Text>
            {isDownloaded ? (
              <View style={styles.listOfflinePill}>
                <Check size={10} color={TOKENS.colors.offlineBadgeBg} strokeWidth={3} />
                <Text style={styles.listOfflineText}>
                  {item.downloadedChapters} offline
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.listProgressTrack}>
            <View
              style={[
                styles.listProgressFill,
                { width: `${Math.round(progress * 100)}%` },
              ]}
            />
          </View>
        </View>

        <Pressable
          onPress={() => setMenuTarget(item)}
          hitSlop={10}
          accessibilityLabel={`Options for ${item.work.title}`}
          style={styles.overflowButton}
        >
          <MoreVertical size={18} color={TOKENS.colors.textSecondary} />
        </Pressable>
      </Pressable>
    );
  };

  return (
    <View style={styles.screen}>
      <AppHeader
        title="Library"
        showBrandMark
        variant="orange"
        rightSlot={
          <>
            <Pressable
              onPress={() => setViewMode(viewMode === "grid" ? "list" : "grid")}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={
                viewMode === "grid"
                  ? "Switch to list view"
                  : "Switch to grid view"
              }
              style={styles.headerAction}
            >
              {viewMode === "grid" ? (
                <List size={20} color="#FFFFFF" />
              ) : (
                <LayoutGrid size={20} color="#FFFFFF" />
              )}
            </Pressable>
            <Pressable
              onPress={cycleSort}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`Sort library (currently ${SORT_LABELS[sort]})`}
              style={styles.headerAction}
            >
              <ArrowUpDown size={19} color="#FFFFFF" />
            </Pressable>
            <Pressable
              onPress={() => setShowFilterBar((prev) => !prev)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Filter local library"
              accessibilityState={{ expanded: showFilterBar }}
              style={styles.headerAction}
            >
              <Filter size={19} color="#FFFFFF" />
            </Pressable>
          </>
        }
      />

      <TopSubTabBar
        tabs={SUB_TABS}
        activeKey={activeTab}
        onChange={(next) => {
          lastNavKeyRef.current = "";
          setActiveTab(next);
          if (next !== "lists") setSelectedListId(null);
        }}
      />

      {downloadProgress ? (
        <View style={styles.dlBanner}>
          <View style={styles.dlBannerTop}>
            <Text style={styles.dlBannerText} numberOfLines={1}>
              Downloading {downloadProgress.completed}/{downloadProgress.total}:{" "}
              {downloadProgress.currentChapterTitle}
            </Text>
            <Pressable onPress={() => downloadAbortRef.current?.abort()}>
              <Text style={styles.dlCancelText}>CANCEL</Text>
            </Pressable>
          </View>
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
        </View>
      ) : null}

      {activeTab !== "lists" ? (
        <View style={styles.statusStrip}>
          <Text style={styles.statusText}>
            {filteredWorks.length}{" "}
            {filteredWorks.length === 1 ? "story" : "stories"} • Sorted by{" "}
            {SORT_LABELS[sort]}
          </Text>
          <View style={styles.sourceChips}>
            {(["all", "wattpad", "ao3"] as const).map((src) => {
              const active = sourceFilter === src;
              return (
                <Pressable
                  key={src}
                  onPress={() => setSourceFilter(src)}
                  hitSlop={4}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={
                    src === "all"
                      ? "All sources"
                      : src === "wattpad"
                        ? "Wattpad only"
                        : "Archive of Our Own only"
                  }
                  style={[
                    styles.sourceChip,
                    active && styles.sourceChipActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.sourceChipText,
                      active && styles.sourceChipTextActive,
                    ]}
                  >
                    {src === "all" ? "All" : src === "wattpad" ? "WP" : "AO3"}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      {showFilterBar && activeTab !== "lists" ? (
        <View style={styles.filterBar}>
          <TextInput
            value={filterText}
            onChangeText={setFilterText}
            placeholder="Filter by title or author..."
            placeholderTextColor={TOKENS.colors.textMuted}
            style={styles.filterBarInput}
            clearButtonMode="while-editing"
          />
        </View>
      ) : null}

      {activeTab === "lists" ? (
        selectedList ? (
          <View style={styles.listsContainer}>
            <View style={styles.listDetailBar}>
              <Pressable
                onPress={() => {
                  lastNavKeyRef.current = "";
                  setSelectedListId(null);
                }}
                hitSlop={8}
                style={styles.listBackBtn}
              >
                <ArrowLeft size={18} color={TOKENS.colors.textPrimary} />
                <Text style={styles.listDetailTitle} numberOfLines={1}>
                  {selectedList.name}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => handleDeleteList(selectedList)}
                hitSlop={8}
                accessibilityLabel="Delete reading list"
              >
                <Trash2 size={17} color={TOKENS.colors.ao3Crimson} />
              </Pressable>
            </View>
            <FlatList
              data={selectedListWorks}
              keyExtractor={(item) => item.work.id}
              ItemSeparatorComponent={() => <View style={styles.hairline} />}
              ListEmptyComponent={
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyTitle}>This list is empty</Text>
                  <Text style={styles.emptySubtitle}>
                    Long-press any book in your Library or tap + on a Story
                    Detail screen to add it here.
                  </Text>
                </View>
              }
              renderItem={({ item }) => (
                <View style={styles.listRow}>
                  <Pressable
                    onPress={() => handleOpenStory(item)}
                    style={styles.listItemTap}
                  >
                    <BookCoverCard
                      work={item.work}
                      localCoverUri={item.localCoverUri}
                      isDownloaded={item.downloadedChapters > 0}
                      compact
                      width={48}
                    />
                    <View style={styles.listBody}>
                      <Text numberOfLines={2} style={styles.listTitle}>
                        {item.work.title}
                      </Text>
                      <Text numberOfLines={1} style={styles.listAuthor}>
                        by {item.work.author.name}
                      </Text>
                    </View>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      void removeWorkFromReadingList(
                        selectedList.id,
                        item.work.id,
                      )
                        .then(loadLibrary)
                        .catch(() => {
                          Alert.alert(
                            "Reading Lists",
                            "Could not remove story from reading list.",
                          );
                        });
                    }}
                    hitSlop={8}
                    accessibilityLabel={`Remove ${item.work.title} from list`}
                    style={styles.overflowButton}
                  >
                    <Trash2 size={16} color={TOKENS.colors.textMuted} />
                  </Pressable>
                </View>
              )}
            />
          </View>
        ) : (
          <KeyboardAvoidingView
            style={styles.listsContainer}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
          >
            <View style={styles.newListRow}>
              <TextInput
                value={newListName}
                onChangeText={setNewListName}
                placeholder="Create a new reading list..."
                placeholderTextColor={TOKENS.colors.textMuted}
                style={styles.filterInput}
                onSubmitEditing={() => void handleCreateList()}
              />
              <Pressable
                onPress={() => void handleCreateList()}
                disabled={!newListName.trim()}
                accessibilityRole="button"
                accessibilityLabel="Create reading list"
                accessibilityState={{ disabled: !newListName.trim() }}
                style={[
                  styles.createListBtn,
                  !newListName.trim() && styles.createListBtnDisabled,
                ]}
              >
                <Plus
                  size={16}
                  color={
                    newListName.trim()
                      ? "#FFFFFF"
                      : TOKENS.colors.disabledText
                  }
                />
                <Text
                  style={[
                    styles.createListBtnText,
                    !newListName.trim() && styles.createListBtnTextDisabled,
                  ]}
                >
                  ADD
                </Text>
              </Pressable>
            </View>

            <FlatList
              data={lists}
              keyExtractor={(item) => item.id}
              keyboardShouldPersistTaps="handled"
              ItemSeparatorComponent={() => <View style={styles.hairline} />}
              ListEmptyComponent={
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyTitle}>No Reading Lists yet</Text>
                  <Text style={styles.emptySubtitle}>
                    Organize Wattpad and AO3 works into local offline lists.
                  </Text>
                </View>
              }
              renderItem={({ item }) => (
                <Pressable
                  onPress={() => setSelectedListId(item.id)}
                  onLongPress={() => handleDeleteList(item)}
                  style={styles.readingListRow}
                >
                  <View style={styles.readingListIcon}>
                    <BookOpen size={18} color={TOKENS.colors.brandOrange} />
                  </View>
                  <View style={styles.readingListInfo}>
                    <Text style={styles.listTitle}>{item.name}</Text>
                    <Text style={styles.listAuthor}>
                      {item.workIds.length}{" "}
                      {item.workIds.length === 1 ? "story" : "stories"}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={TOKENS.colors.textMuted} />
                </Pressable>
              )}
            />
          </KeyboardAvoidingView>
        )
      ) : (
        <FlatList
          key={viewMode}
          data={filteredWorks}
          keyExtractor={(item) => item.work.id}
          numColumns={viewMode === "grid" ? 3 : 1}
          renderItem={viewMode === "grid" ? renderGridItem : renderListItem}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          style={
            viewMode === "grid" ? styles.gridCanvas : styles.listCanvas
          }
          contentContainerStyle={
            viewMode === "grid"
              ? styles.gridContent
              : styles.listContent
          }
          columnWrapperStyle={
            viewMode === "grid" ? styles.gridRow : undefined
          }
          ItemSeparatorComponent={
            viewMode === "list"
              ? () => <View style={styles.hairline} />
              : undefined
          }
          ListEmptyComponent={
            loading ? undefined : (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>
                  {activeTab === "archive"
                    ? "Your Archive is empty"
                    : "Your Library is empty"}
                </Text>
                <Text style={styles.emptySubtitle}>
                  Stories you add from Wattpad or AO3 stay cached offline in
                  SQLite.
                </Text>
                {works.length === 0 ? (
                  <Pressable
                    onPress={() => void handleSeedDemo()}
                    style={styles.primaryCta}
                  >
                    <Text style={styles.primaryCtaText}>
                      LOAD SAMPLE WATTPAD + AO3 BOOKS
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            )
          }
        />
      )}

      {/* Flat 2017 compact action sheet modal */}
      <Modal
        visible={menuTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuTarget(null)}
        onDismiss={flushPendingMenuAction}
      >
        <Pressable
          style={styles.modalScrim}
          onPress={() => setMenuTarget(null)}
        >
          {menuTarget ? (
            <Pressable
              style={[
                styles.actionSheet,
                { paddingBottom: Math.max(16, insets.bottom + 8) },
              ]}
              onPress={() => {}}
            >
              <View style={styles.actionSheetHeader}>
                <Text numberOfLines={1} style={styles.actionSheetTitle}>
                  {menuTarget.work.title}
                </Text>
                <Text style={styles.actionSheetAuthor}>
                  by {menuTarget.work.author.name}
                </Text>
              </View>
              <View style={styles.hairline} />

              <Pressable
                onPress={() => {
                  const target = menuTarget;
                  setMenuTarget(null);
                  handleOpenStory(target);
                }}
                style={({ pressed }) => [
                  styles.actionRow,
                  pressed && styles.actionRowPressed,
                ]}
              >
                <Text style={styles.actionRowText}>Story Details</Text>
              </Pressable>
              <View style={styles.hairline} />

              <Pressable
                onPress={() => {
                  const target = menuTarget;
                  closeMenuAndRun(() => void handleDownloadOffline(target));
                }}
                style={({ pressed }) => [
                  styles.actionRow,
                  pressed && styles.actionRowPressed,
                ]}
              >
                <Text style={styles.actionRowText}>Download Offline</Text>
              </Pressable>
              <View style={styles.hairline} />

              <Pressable
                onPress={() => {
                  const target = menuTarget;
                  closeMenuAndRun(() => setExportTarget(target));
                }}
                style={({ pressed }) => [
                  styles.actionRow,
                  pressed && styles.actionRowPressed,
                ]}
              >
                <Text style={styles.actionRowText}>Export as PDF</Text>
              </Pressable>
              <View style={styles.hairline} />

              <Pressable
                onPress={() => {
                  const target = menuTarget;
                  closeMenuAndRun(() => setListModalWork(target.work));
                }}
                style={({ pressed }) => [
                  styles.actionRow,
                  pressed && styles.actionRowPressed,
                ]}
              >
                <Text style={styles.actionRowText}>Add to Reading List</Text>
              </Pressable>
              <View style={styles.hairline} />

              <Pressable
                onPress={() => void handleMarkCompleted(menuTarget)}
                style={({ pressed }) => [
                  styles.actionRow,
                  pressed && styles.actionRowPressed,
                ]}
              >
                <Text style={styles.actionRowText}>Mark as Completed</Text>
              </Pressable>
              <View style={styles.hairline} />

              <Pressable
                onPress={() => void handleArchiveToggle(menuTarget)}
                style={({ pressed }) => [
                  styles.actionRow,
                  pressed && styles.actionRowPressed,
                ]}
              >
                <Text style={styles.actionRowText}>
                  {menuTarget.libraryStatus === "archive"
                    ? "Move to Current Reads"
                    : "Move to Archive"}
                </Text>
              </Pressable>
              <View style={styles.hairline} />

              <Pressable
                onPress={() => handleRemove(menuTarget)}
                style={({ pressed }) => [
                  styles.actionRow,
                  pressed && styles.actionRowPressed,
                ]}
              >
                <Text style={[styles.actionRowText, styles.actionDestructive]}>
                  Remove from Library
                </Text>
              </Pressable>
            </Pressable>
          ) : null}
        </Pressable>
      </Modal>

      <ReadingListModal
        visible={listModalWork !== null}
        work={listModalWork}
        onClose={() => setListModalWork(null)}
        onUpdated={() => void loadLibrary()}
      />

      <ExportPdfModal
        visible={exportTarget !== null}
        work={exportTarget?.work ?? null}
        downloadedCount={exportTarget?.downloadedChapters ?? 0}
        onClose={() => setExportTarget(null)}
        onLibraryUpdated={() => void loadLibrary()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: TOKENS.colors.bgPrimary,
  },
  headerAction: {
    minWidth: 40,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: TOKENS.radius.button,
  },
  statusStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: TOKENS.colors.bgPrimary,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  statusText: {
    fontSize: 11,
    color: TOKENS.colors.textSecondary,
  },
  sourceChips: {
    flexDirection: "row",
    gap: 4,
  },
  sourceChip: {
    minHeight: 32,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: TOKENS.radius.chip,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    backgroundColor: TOKENS.colors.bgChip,
    justifyContent: "center",
  },
  sourceChipActive: {
    borderColor: TOKENS.colors.completedTeal,
    backgroundColor: "#E8F8F8",
  },
  sourceChipText: {
    fontSize: 11,
    fontWeight: "600",
    color: TOKENS.colors.textSecondary,
  },
  sourceChipTextActive: {
    color: TOKENS.colors.tealDark,
    fontWeight: "700",
  },
  filterBar: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: TOKENS.colors.bgPrimary,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  filterBarInput: {
    minHeight: 42,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: TOKENS.colors.bgSectionBand,
    borderRadius: TOKENS.radius.button,
    fontSize: 13,
    textAlignVertical: "center",
    includeFontPadding: false,
    color: TOKENS.colors.textPrimary,
  },
  filterInput: {
    flex: 1,
    minHeight: 42,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: TOKENS.colors.bgSectionBand,
    borderRadius: TOKENS.radius.button,
    fontSize: 13,
    textAlignVertical: "center",
    includeFontPadding: false,
    color: TOKENS.colors.textPrimary,
  },
  gridCanvas: {
    flex: 1,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  listCanvas: {
    flex: 1,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  gridContent: {
    padding: TOKENS.layout.libraryGridPadding,
    paddingBottom: 28,
  },
  gridRow: {
    gap: TOKENS.layout.libraryGridGap,
    marginBottom: 16,
  },
  gridItem: {
    alignItems: "flex-start",
  },
  gridTitle: {
    ...TOKENS.typography.cardTitle,
    color: TOKENS.colors.textPrimary,
    marginTop: 5,
  },
  listContent: {
    paddingBottom: 24,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: TOKENS.colors.bgPrimary,
    gap: 12,
  },
  listBody: {
    flex: 1,
    gap: 3,
  },
  listTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: TOKENS.colors.textPrimary,
  },
  listAuthor: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
  },
  listMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 4,
  },
  listProgressText: {
    fontSize: 11,
    color: TOKENS.colors.textSecondary,
  },
  listOfflinePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  listOfflineText: {
    fontSize: 11,
    fontWeight: "500",
    color: TOKENS.colors.offlineText,
  },
  listProgressTrack: {
    height: TOKENS.layout.progressBarHeight,
    backgroundColor: TOKENS.colors.progressTrackLight,
    marginTop: 4,
    overflow: "hidden",
  },
  listProgressFill: {
    height: "100%",
    backgroundColor: TOKENS.colors.completedTeal,
  },
  overflowButton: {
    width: 32,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  hairline: {
    height: 1,
    backgroundColor: TOKENS.colors.borderHairline,
  },
  listsContainer: {
    flex: 1,
    backgroundColor: TOKENS.colors.bgPrimary,
  },
  newListRow: {
    flexDirection: "row",
    gap: 8,
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  createListBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 14,
    minHeight: 42,
    borderRadius: TOKENS.radius.button,
    backgroundColor: TOKENS.colors.brandOrange,
  },
  createListBtnDisabled: {
    backgroundColor: TOKENS.colors.disabledBg,
    borderWidth: 1,
    borderColor: TOKENS.colors.disabledBorder,
  },
  createListBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.4,
  },
  createListBtnTextDisabled: {
    color: TOKENS.colors.disabledText,
  },
  readingListRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 14,
    gap: 12,
  },
  readingListIcon: {
    width: 36,
    height: 36,
    borderRadius: TOKENS.radius.button,
    backgroundColor: TOKENS.colors.bgSectionBand,
    alignItems: "center",
    justifyContent: "center",
  },
  readingListInfo: {
    flex: 1,
    gap: 2,
  },
  emptyBox: {
    alignItems: "center",
    paddingHorizontal: 28,
    paddingVertical: 56,
    gap: 8,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
  },
  emptySubtitle: {
    fontSize: 13,
    lineHeight: 19,
    color: TOKENS.colors.textSecondary,
    textAlign: "center",
  },
  primaryCta: {
    marginTop: 12,
    height: 44,
    paddingHorizontal: 18,
    borderRadius: TOKENS.radius.button,
    backgroundColor: TOKENS.colors.brandOrange,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryCtaText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.5,
  },
  modalScrim: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.42)",
    justifyContent: "flex-end",
  },
  actionSheet: {
    backgroundColor: TOKENS.colors.bgPrimary,
    borderTopWidth: 1,
    borderTopColor: TOKENS.colors.borderHairline,
    paddingBottom: 16,
  },
  actionSheetHeader: {
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  actionSheetTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
  },
  actionSheetAuthor: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
    marginTop: 2,
  },
  actionRow: {
    paddingHorizontal: 16,
    paddingVertical: 15,
  },
  actionRowPressed: {
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  actionRowText: {
    fontSize: 14,
    fontWeight: "500",
    color: TOKENS.colors.textPrimary,
  },
  actionDestructive: {
    color: TOKENS.colors.ao3Crimson,
  },
  dlBanner: {
    backgroundColor: "#FFF7E8",
    borderBottomWidth: 1,
    borderBottomColor: "#F2E4CC",
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 5,
  },
  dlBannerTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  dlBannerText: {
    flex: 1,
    fontSize: 11,
    color: TOKENS.colors.textPrimary,
  },
  dlCancelText: {
    fontSize: 11,
    fontWeight: "700",
    color: TOKENS.colors.brandOrangeLink,
  },
  dlTrack: {
    height: 3,
    backgroundColor: TOKENS.colors.borderHairline,
    overflow: "hidden",
  },
  dlFill: {
    height: 3,
    backgroundColor: TOKENS.colors.brandOrange,
  },
  listDetailBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  listBackBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
    marginRight: 10,
  },
  listDetailTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
    flex: 1,
  },
  listItemTap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
});
