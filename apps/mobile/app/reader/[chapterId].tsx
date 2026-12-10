import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from "react-native";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import * as Brightness from "expo-brightness";
import {
  ArrowLeft,
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  List,
  Lock,
  MessageCircle,
  Moon,
  Pause,
  Play,
  Search,
  Star,
  Sun,
  Trash2,
  X,
} from "lucide-react-native";
import {
  parseWorkId,
  stripHtmlToText,
  type UnifiedChapter,
  type UnifiedComment,
  type UnifiedParagraph,
  type UnifiedWork,
  type WorkId,
} from "@wattpad2017/shared";
import { apiClient } from "../../src/api/client";
import { ReaderCommentsSheet } from "../../src/components/ReaderCommentsSheet";
import { ReaderPagingStage } from "../../src/components/ReaderPagingStage";
import { ReaderParagraph } from "../../src/components/ReaderParagraph";
import { ReaderSettingsSheet } from "../../src/components/ReaderSettingsSheet";
import {
  addBookmark,
  deleteBookmark,
  getBookmarksForWork,
  getChapter,
  getDownloadedChapterIds,
  getReadingProgress,
  getWorkById,
  markWorkUpdateEventsSeen,
  saveChapter,
  upsertReadingProgress,
  type BookmarkRecord,
} from "../../src/db/schema";
import {
  MAX_AUTO_SCROLL_SPEED,
  MIN_AUTO_SCROLL_SPEED,
} from "../../src/store/readerSettings";
import { useReaderStore } from "../../src/store/useReaderStore";
import { getReaderPalette, TOKENS } from "../../src/theme/tokens";
import { computeReadingProgress, formatRelativeTime } from "../../src/utils/format";
import {
  buildPages,
  buildPagingLayoutSignature,
  clampPageIndex,
  createParagraphMeasureBuffer,
  isMeasurementComplete,
  pageIndexOfParagraph,
  recordMeasuredHeight,
  type ParagraphMeasureBuffer,
  type ReaderPage,
} from "../../src/utils/paging";
import {
  MARGIN_PX,
  PARAGRAPH_GAP_PX,
  buildBookmarkExcerpt,
  countChapterWords,
  estimateReadingMinutesLeft,
  findParagraphMatches,
  formatReadingTimeLeft,
} from "../../src/utils/readerHelpers";

const SAVE_INTERVAL_MS = 3000;
const AUTO_SCROLL_BASE_PX_PER_SEC = 36;
const EMPTY_PAGING_MEASUREMENT = { signature: "", heights: [] as number[] };

interface NoteBoxProps {
  label: string;
  html: string;
  palette: ReturnType<typeof getReaderPalette>;
  fontSize: number;
  defaultExpanded: boolean;
}

function NoteBox({
  label,
  html,
  palette,
  fontSize,
  defaultExpanded,
}: NoteBoxProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  useEffect(() => {
    setExpanded(defaultExpanded);
  }, [defaultExpanded]);

  return (
    <Pressable
      style={[
        styles.noteBox,
        { backgroundColor: palette.noteBg, borderLeftColor: TOKENS.colors.completedTeal },
      ]}
      onPress={() => setExpanded((v) => !v)}
    >
      <View style={styles.noteHeader}>
        <Text style={[styles.noteLabel, { color: palette.secondary }]}>
          {label}
        </Text>
        <ChevronDown
          size={14}
          color={palette.secondary}
          style={expanded ? styles.chevronExpanded : undefined}
        />
      </View>
      {expanded ? (
        <Text
          style={{
            color: palette.text,
            fontSize: fontSize - 2,
            lineHeight: Math.round((fontSize - 2) * 1.5),
          }}
        >
          {stripHtmlToText(html)}
        </Text>
      ) : null}
    </Pressable>
  );
}

interface ProgressScrubberProps {
  fraction: number;
  trackColor: string;
  onScrub: (fraction: number) => void;
}

function ProgressScrubber({
  fraction,
  trackColor,
  onScrub,
}: ProgressScrubberProps) {
  const [width, setWidth] = useState(0);
  const clamped = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));

  const applyTouch = (locationX: number): void => {
    if (width <= 0) return;
    const next = Math.max(0, Math.min(1, locationX / width));
    onScrub(next);
  };

  return (
    <View
      style={styles.scrubberTouchArea}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(event) => applyTouch(event.nativeEvent.locationX)}
      onResponderMove={(event) => applyTouch(event.nativeEvent.locationX)}
    >
      <View
        style={[styles.readerProgressTrack, { backgroundColor: trackColor }]}
        pointerEvents="none"
      >
        <View
          style={[
            styles.readerProgressFill,
            { width: `${Math.round(clamped * 100)}%` },
          ]}
        />
      </View>
      <View
        style={[
          styles.scrubberThumb,
          { left: `${Math.round(clamped * 1000) / 10}%` },
        ]}
        pointerEvents="none"
      />
    </View>
  );
}

export default function ReaderScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    chapterId: string;
    workId?: string | string[];
    paragraphIndex?: string | string[];
  }>();
  const rawChapterId = params.chapterId;
  const chapterId = Array.isArray(rawChapterId) ? rawChapterId[0] : rawChapterId;
  const workIdParam = Array.isArray(params.workId)
    ? params.workId[0]
    : params.workId;
  const rawParagraphParam = Array.isArray(params.paragraphIndex)
    ? params.paragraphIndex[0]
    : params.paragraphIndex;
  const parsedParagraphParam = useMemo(() => {
    if (rawParagraphParam === undefined) return null;
    const n = Number.parseInt(rawParagraphParam, 10);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }, [rawParagraphParam]);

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
  const autoScrollSpeed = useReaderStore((s) => s.autoScrollSpeed);
  const setTheme = useReaderStore((s) => s.setTheme);
  const setAutoScrollSpeed = useReaderStore((s) => s.setAutoScrollSpeed);

  const palette = useMemo(() => getReaderPalette(theme, oledNight), [theme, oledNight]);
  const horizontalMargin = MARGIN_PX[margins];
  const paragraphGap = PARAGRAPH_GAP_PX[paragraphSpacing];

  const [work, setWork] = useState<UnifiedWork | null>(null);
  const [chapter, setChapter] = useState<UnifiedChapter | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [chromeVisible, setChromeVisible] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [tocTab, setTocTab] = useState<"chapters" | "bookmarks">("chapters");
  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(new Set());
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const [autoScrolling, setAutoScrolling] = useState(false);

  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsTitle, setCommentsTitle] = useState("Comments");
  const [comments, setComments] = useState<UnifiedComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsError, setCommentsError] = useState<string | null>(null);

  const [voted, setVoted] = useState(false);
  const [chapterProgress, setChapterProgress] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [pagingMeasurement, setPagingMeasurement] = useState<{
    signature: string;
    heights: number[];
  }>(EMPTY_PAGING_MEASUREMENT);
  const [scrollJumpTick, setScrollJumpTick] = useState(0);
  const [reloadTick, setReloadTick] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [footerHeight, setFooterHeight] = useState(0);

  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollOffsetRef = useRef(0);
  const maxScrollRef = useRef(0);
  const scrollViewHeightRef = useRef(0);
  const scrollContentHeightRef = useRef(0);
  const pendingRestoreRef = useRef<{ scrollOffset: number; pageIndex: number } | null>(null);
  const pendingJumpParagraphRef = useRef<number | null>(null);
  const restoredRef = useRef(false);
  const chapterRef = useRef<UnifiedChapter | null>(null);
  const workRef = useRef<UnifiedWork | null>(null);
  const votedRef = useRef(false);
  const pageIndexRef = useRef(0);
  const pagesRef = useRef<ReaderPage[]>([]);
  const readingModeRef = useRef(readingMode);
  const measureBufferRef = useRef<ParagraphMeasureBuffer | null>(null);
  const scrollParagraphHeightsRef = useRef<number[]>([]);
  const activeLayoutSignatureRef = useRef("");
  const paragraphCountRef = useRef(0);
  const currentPagingAnchorRef = useRef(0);
  const pendingRelayoutAnchorRef = useRef<number | null>(null);
  const lastPaginationContextRef = useRef<{ chapterId: string; key: string } | null>(null);
  const paragraphHeightsRef = useRef<number[]>([]);
  const paragraphYsRef = useRef<number[]>([]);
  const headerHeightRef = useRef(0);
  const paragraphGapRef = useRef(paragraphGap);
  const commentsAbortRef = useRef<AbortController | null>(null);
  const scrollAnchorRef = useRef(0);
  const pendingSyncToPagingRef = useRef(false);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedBrightnessRef = useRef<number | null>(null);
  const appliedCustomBrightnessRef = useRef(false);
  const brightnessRef = useRef(brightness);
  const useSystemBrightnessRef = useRef(useSystemBrightness);

  chapterRef.current = chapter;
  workRef.current = work;
  votedRef.current = voted;
  pageIndexRef.current = pageIndex;
  readingModeRef.current = readingMode;
  headerHeightRef.current = headerHeight;
  paragraphGapRef.current = paragraphGap;
  brightnessRef.current = brightness;
  useSystemBrightnessRef.current = useSystemBrightness;

  const flashStatus = useCallback((message: string) => {
    if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    setStatusMessage(message);
    statusTimerRef.current = setTimeout(() => {
      setStatusMessage(null);
    }, 1800);
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    };
  }, []);

  const persistProgress = useCallback(async () => {
    // Snapshot everything synchronously: chapter navigation may swap refs
    // before the async DB write runs.
    const currentChapter = chapterRef.current;
    const currentWork = workRef.current;
    if (!currentChapter || currentChapter.isLocked || !restoredRef.current) return;
    const totalParts = currentWork?.chapters.length || currentWork?.stats.parts || 1;
    const heights = paragraphHeightsRef.current;
    const gap = paragraphGapRef.current;
    const totalHeight = heights.reduce((sum, h) => sum + h + gap, 0);
    const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
    let withinChapter = 0;
    if (readingModeRef.current === "paging" && pagesRef.current.length > 0) {
      withinChapter = clamp01((pageIndexRef.current + 1) / pagesRef.current.length);
    } else if (maxScrollRef.current > 0) {
      withinChapter = clamp01(scrollOffsetRef.current / maxScrollRef.current);
    } else if (totalHeight > 0) {
      withinChapter = clamp01(scrollOffsetRef.current / totalHeight);
    } else if (currentChapter.paragraphs.length === 0) {
      withinChapter = 1;
    }
    const percentComplete = clamp01(
      computeReadingProgress(currentChapter.index, totalParts) -
        (1 - withinChapter) / Math.max(1, totalParts),
    );
    const snapshot = {
      workId: currentChapter.workId,
      chapterId: currentChapter.id,
      chapterIndex: currentChapter.index,
      scrollOffset: scrollOffsetRef.current,
      pageIndex: pageIndexRef.current,
      percentComplete,
      voted: votedRef.current,
      updatedAt: Date.now(),
    };
    try {
      await upsertReadingProgress(snapshot);
    } catch {
      // Progress persistence is best-effort; never interrupt reading.
    }
  }, []);

  // SQLite-first chapter loading with relay fallback + auto-cache.
  useEffect(() => {
    if (!chapterId) {
      setError("Missing chapter.");
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setError(null);
      setChapter(null);
      setWork(null);
      setVoted(false);
      votedRef.current = false;
      setAutoScrolling(false);
      setSearchOpen(false);
      setSearchQuery("");
      setActiveMatchIdx(0);
      restoredRef.current = false;
      pendingRestoreRef.current = null;
      pendingJumpParagraphRef.current = parsedParagraphParam;
      pendingSyncToPagingRef.current = false;
      scrollOffsetRef.current = 0;
      maxScrollRef.current = 0;
      scrollViewHeightRef.current = 0;
      scrollContentHeightRef.current = 0;
      scrollAnchorRef.current = 0;
      paragraphYsRef.current = [];
      measureBufferRef.current = null;
      setPagingMeasurement(EMPTY_PAGING_MEASUREMENT);
      scrollParagraphHeightsRef.current = [];
      paragraphHeightsRef.current = [];
      pendingRelayoutAnchorRef.current = null;
      currentPagingAnchorRef.current = 0;
      lastPaginationContextRef.current = null;
      setChapterProgress(0);
      setPageIndex(0);
      setHeaderHeight(0);
      setFooterHeight(0);

      const parsed = workIdParam ? parseWorkId(workIdParam) : null;
      const scopedWorkId = parsed ? (workIdParam as WorkId) : undefined;

      let cached: UnifiedChapter | null = null;
      try {
        cached = await getChapter(chapterId, scopedWorkId);
      } catch {
        cached = null;
      }
      if (cancelled) return;

      const hasUsableCache =
        Boolean(cached) &&
        !cached?.isLocked &&
        (cached?.paragraphs.length ?? 0) > 0;

      let loaded = hasUsableCache ? cached : null;
      if (!loaded) {
        if (!parsed) {
          if (cached) {
            loaded = cached;
          } else {
            setError(
              "This chapter is not available offline. Open the story first to load it.",
            );
            setLoading(false);
            return;
          }
        } else {
          try {
            const remote = await apiClient.getChapter(
              parsed.source,
              parsed.sourceId,
              chapterId,
              controller.signal,
            );
            if (cancelled) return;
            loaded = remote;
            if (!loaded.isLocked && loaded.paragraphs.length > 0) {
              await saveChapter(loaded).catch(() => undefined);
            }
          } catch (err) {
            if (cancelled || controller.signal.aborted) return;
            if (cached) {
              loaded = cached;
            } else {
              setError(
                err instanceof Error ? err.message : "Could not load this chapter.",
              );
              setLoading(false);
              return;
            }
          }
        }
      }

      if (cancelled || !loaded) return;
      setChapter(loaded);
      scrollParagraphHeightsRef.current = new Array(loaded.paragraphs.length).fill(0);
      paragraphHeightsRef.current = new Array(loaded.paragraphs.length).fill(0);
      paragraphYsRef.current = new Array(loaded.paragraphs.length).fill(0);

      try {
        const [record, loadedBookmarks] = await Promise.all([
          getWorkById(loaded.workId),
          getBookmarksForWork(loaded.workId).catch(() => []),
        ]);
        if (!cancelled) {
          setBookmarks(loadedBookmarks);
        }
        if (!cancelled && record) {
          setWork(record.work);
          const progress = await getReadingProgress(loaded.workId);
          if (!cancelled && progress) {
            setVoted(progress.voted);
            votedRef.current = progress.voted;
            if (progress.chapterId === loaded.id && parsedParagraphParam === null) {
              pendingRestoreRef.current = {
                scrollOffset: progress.scrollOffset,
                pageIndex: progress.pageIndex,
              };
            }
          }
          const ids = await getDownloadedChapterIds(loaded.workId);
          if (!cancelled) setDownloadedIds(new Set(ids));
        }
      } catch {
        // Metadata is optional for reading; chapter body is already available.
      }
      if (!cancelled) setLoading(false);
    };

    void load();
    return () => {
      cancelled = true;
      controller.abort();
      commentsAbortRef.current?.abort();
    };
  }, [chapterId, workIdParam, parsedParagraphParam, reloadTick]);

  // Persist position every 3s and on unmount.
  useEffect(() => {
    const interval = setInterval(() => {
      void persistProgress();
    }, SAVE_INTERVAL_MS);
    return () => {
      clearInterval(interval);
      void persistProgress();
    };
  }, [persistProgress]);

  // Disable iOS interactive swipe-back while paging horizontally so page swipes don't pop the screen.
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: readingMode !== "paging" });
  }, [navigation, readingMode]);

  // Reader-owned screen brightness (or system brightness when Auto is enabled).
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        if (!(await Brightness.isAvailableAsync())) return;
        if (!active) return;

        if (Platform.OS === "ios") {
          if (useSystemBrightness) {
            if (
              appliedCustomBrightnessRef.current &&
              savedBrightnessRef.current !== null
            ) {
              await Brightness.setBrightnessAsync(savedBrightnessRef.current);
            }
            appliedCustomBrightnessRef.current = false;
            savedBrightnessRef.current = null;
          } else {
            if (savedBrightnessRef.current === null) {
              const current = await Brightness.getBrightnessAsync();
              if (!active) return;
              if (Number.isFinite(current) && current >= 0 && current <= 1) {
                savedBrightnessRef.current = current;
              }
            }
            await Brightness.setBrightnessAsync(brightness);
            appliedCustomBrightnessRef.current = true;
          }
          return;
        }

        if (useSystemBrightness) {
          await Brightness.restoreSystemBrightnessAsync();
        } else {
          await Brightness.setBrightnessAsync(brightness);
        }
      } catch {
        // Brightness control is optional (permission denied / unsupported).
      }
    })();
    return () => {
      active = false;
    };
  }, [brightness, useSystemBrightness]);

  useEffect(() => {
    if (Platform.OS !== "ios") return;
    const subscription = AppState.addEventListener("change", (nextState) => {
      void (async () => {
        try {
          if (!(await Brightness.isAvailableAsync())) return;
          if (nextState === "inactive" || nextState === "background") {
            if (
              appliedCustomBrightnessRef.current &&
              savedBrightnessRef.current !== null
            ) {
              await Brightness.setBrightnessAsync(savedBrightnessRef.current);
            }
          } else if (nextState === "active" && !useSystemBrightnessRef.current) {
            const current = await Brightness.getBrightnessAsync();
            if (Number.isFinite(current) && current >= 0 && current <= 1) {
              savedBrightnessRef.current = current;
            }
            await Brightness.setBrightnessAsync(brightnessRef.current);
            appliedCustomBrightnessRef.current = true;
          }
        } catch {
          // Brightness control is optional.
        }
      })();
    });
    return () => {
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (Platform.OS === "ios") {
        if (
          appliedCustomBrightnessRef.current &&
          savedBrightnessRef.current !== null
        ) {
          void Brightness.setBrightnessAsync(savedBrightnessRef.current).catch(
            () => undefined,
          );
        }
        return;
      }
      void Brightness.restoreSystemBrightnessAsync().catch(() => undefined);
    };
  }, []);

  const paragraphs = chapter?.paragraphs ?? [];
  paragraphCountRef.current = paragraphs.length;

  const layoutSignature = useMemo(
    () =>
      buildPagingLayoutSignature({
        chapterId: chapter?.id ?? "",
        paragraphCount: paragraphs.length,
        contentWidth,
        fontSize,
        fontFamily,
        lineSpacing,
        textAlign,
        paragraphIndent,
        showInlineComments,
      }),
    [
      chapter?.id,
      paragraphs.length,
      contentWidth,
      fontSize,
      fontFamily,
      lineSpacing,
      textAlign,
      paragraphIndent,
      showInlineComments,
    ],
  );
  activeLayoutSignatureRef.current = layoutSignature;

  // Paging needs every paragraph measured once per layout signature. A hidden
  // measurement layer keyed by `layoutSignature` remounts cleanly on formatting
  // changes so every paragraph re-fires `onLayout`.
  const heightsMeasured = isMeasurementComplete(
    pagingMeasurement,
    layoutSignature,
    paragraphs.length,
  );
  const needsMeasurement =
    readingMode === "paging" && layoutSignature.length > 0 && !heightsMeasured;

  paragraphHeightsRef.current =
    readingMode === "paging" && heightsMeasured
      ? pagingMeasurement.heights
      : scrollParagraphHeightsRef.current;

  const pages = useMemo(() => {
    const pageHeight = viewport.height;
    if (readingMode !== "paging" || pageHeight <= 0 || !heightsMeasured) {
      return [];
    }
    return buildPages(
      pagingMeasurement.heights,
      pageHeight,
      paragraphGap,
      pageHeight - headerHeight,
      pageHeight - footerHeight,
    );
  }, [
    readingMode,
    pagingMeasurement.heights,
    viewport.height,
    heightsMeasured,
    paragraphGap,
    headerHeight,
    footerHeight,
  ]);

  pagesRef.current = pages;

  const safePageIndex = clampPageIndex(pageIndex, pages.length);
  const paginationKey = `${layoutSignature}|${paragraphGap}`;

  if (
    readingMode === "paging" &&
    pages.length > 0 &&
    restoredRef.current &&
    pendingRelayoutAnchorRef.current === null &&
    lastPaginationContextRef.current?.chapterId === chapter?.id &&
    lastPaginationContextRef.current?.key === paginationKey
  ) {
    currentPagingAnchorRef.current = pages[safePageIndex]?.startIndex ?? 0;
  }

  useEffect(() => {
    if (readingMode !== "paging" || !chapter) return;
    const prev = lastPaginationContextRef.current;
    if (
      prev &&
      prev.chapterId === chapter.id &&
      prev.key !== paginationKey &&
      restoredRef.current &&
      !pendingSyncToPagingRef.current &&
      pendingJumpParagraphRef.current === null &&
      pendingRelayoutAnchorRef.current === null
    ) {
      pendingRelayoutAnchorRef.current = currentPagingAnchorRef.current;
    }
    lastPaginationContextRef.current = { chapterId: chapter.id, key: paginationKey };
    if (
      pages.length > 0 &&
      pendingRelayoutAnchorRef.current !== null &&
      !pendingSyncToPagingRef.current &&
      pendingJumpParagraphRef.current === null
    ) {
      const anchor = pendingRelayoutAnchorRef.current;
      pendingRelayoutAnchorRef.current = null;
      setPageIndex(clampPageIndex(pageIndexOfParagraph(pages, anchor), pages.length));
    }
  }, [readingMode, chapter, paginationKey, pages]);

  const measurePagingParagraph = useCallback(
    (index: number, height: number, signature: string) => {
      if (signature !== activeLayoutSignatureRef.current) return;
      const count = paragraphCountRef.current;
      let buffer = measureBufferRef.current;
      if (!buffer || buffer.signature !== signature || buffer.heights.length !== count) {
        buffer = createParagraphMeasureBuffer(signature, count);
        measureBufferRef.current = buffer;
      }
      if (recordMeasuredHeight(buffer, index, height)) {
        setPagingMeasurement({
          signature,
          heights: buffer.heights.map((h) => h ?? 0),
        });
      }
    },
    [],
  );

  const measureScrollParagraph = useCallback(
    (index: number, event: LayoutChangeEvent) => {
      const { height, y } = event.nativeEvent.layout;
      paragraphYsRef.current[index] = y;
      scrollParagraphHeightsRef.current[index] = height;
      if (pendingJumpParagraphRef.current === index && !restoredRef.current) {
        setScrollJumpTick((t) => t + 1);
      }
    },
    [],
  );

  const computeParagraphScrollY = useCallback((targetIndex: number): number => {
    const directY = paragraphYsRef.current[targetIndex];
    if (typeof directY === "number" && directY > 0) return directY;
    const heights = paragraphHeightsRef.current;
    const gap = paragraphGapRef.current;
    let offset = headerHeightRef.current > 0 ? headerHeightRef.current + 24 : 0;
    for (let i = 0; i < targetIndex && i < heights.length; i++) {
      offset += (heights[i] ?? 0) + gap;
    }
    return offset;
  }, []);

  const jumpToParagraph = useCallback(
    (paragraphIndex: number, animated = true) => {
      if (readingModeRef.current === "paging") {
        const list = pagesRef.current;
        if (list.length > 0) {
          setPageIndex(clampPageIndex(pageIndexOfParagraph(list, paragraphIndex), list.length));
        }
        return;
      }
      const targetY = Math.max(0, computeParagraphScrollY(paragraphIndex) - 24);
      scrollOffsetRef.current = targetY;
      scrollAnchorRef.current = paragraphIndex;
      requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({ y: targetY, animated });
      });
    },
    [computeParagraphScrollY],
  );

  // Restore saved position or jump to requested bookmark paragraph once content width is known.
  useEffect(() => {
    if (loading || restoredRef.current || !chapter || contentWidth <= 0) return;
    const jumpTarget = pendingJumpParagraphRef.current;
    if (jumpTarget !== null) {
      if (readingMode === "paging") {
        if (pages.length === 0) return;
        restoredRef.current = true;
        pendingJumpParagraphRef.current = null;
        setPageIndex(clampPageIndex(pageIndexOfParagraph(pages, jumpTarget), pages.length));
        return;
      }
      const measuredY = paragraphYsRef.current[jumpTarget] ?? 0;
      const measuredH = scrollParagraphHeightsRef.current[jumpTarget] ?? 0;
      if (
        jumpTarget > 0 &&
        jumpTarget < paragraphs.length &&
        measuredY === 0 &&
        measuredH === 0
      ) {
        return;
      }
      restoredRef.current = true;
      pendingJumpParagraphRef.current = null;
      jumpToParagraph(jumpTarget, false);
      return;
    }

    if (readingMode === "paging" && paragraphs.length > 0 && pages.length === 0) {
      return;
    }

    const pending = pendingRestoreRef.current;
    restoredRef.current = true;
    if (!pending) return;
    if (readingMode === "paging") {
      setPageIndex(clampPageIndex(pending.pageIndex, pages.length));
      return;
    }
    if (pending.scrollOffset > 0) {
      requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({ y: pending.scrollOffset, animated: false });
        scrollOffsetRef.current = pending.scrollOffset;
      });
    }
  }, [
    loading,
    chapter,
    contentWidth,
    pages,
    paragraphs.length,
    scrollJumpTick,
    readingMode,
    jumpToParagraph,
  ]);

  // Mode switches: carry the reading position across scroll <-> paging.
  const prevModeRef = useRef(readingMode);
  useEffect(() => {
    if (prevModeRef.current === readingMode) return;
    const from = prevModeRef.current;
    prevModeRef.current = readingMode;
    if (readingMode !== "scroll") setAutoScrolling(false);
    if (!chapter || !restoredRef.current) return;
    if (from === "scroll" && readingMode === "paging") {
      pendingSyncToPagingRef.current = true;
    } else if (from === "paging" && readingMode === "scroll") {
      pendingSyncToPagingRef.current = false;
      pendingJumpParagraphRef.current = currentPagingAnchorRef.current;
      restoredRef.current = false;
      setScrollJumpTick((t) => t + 1);
    }
  }, [readingMode, chapter]);

  useEffect(() => {
    if (
      readingMode === "paging" &&
      pendingSyncToPagingRef.current &&
      pages.length > 0
    ) {
      pendingSyncToPagingRef.current = false;
      setPageIndex(
        clampPageIndex(
          pageIndexOfParagraph(pages, scrollAnchorRef.current),
          pages.length,
        ),
      );
    }
  }, [readingMode, pages]);

  // Auto-scroll loop (Scroll mode only).
  useEffect(() => {
    if (!autoScrolling || readingMode !== "scroll" || !chapter) return;
    setChromeVisible(false);
    let rafId = 0;
    let lastTs: number | null = null;
    let active = true;

    const tick = (ts: number) => {
      if (!active) return;
      if (scrollViewHeightRef.current > 0 && maxScrollRef.current <= 0) {
        setAutoScrolling(false);
        return;
      }
      if (lastTs !== null) {
        const dtSec = Math.min(0.1, (ts - lastTs) / 1000);
        const deltaY = dtSec * AUTO_SCROLL_BASE_PX_PER_SEC * autoScrollSpeed;
        const nextY = scrollOffsetRef.current + deltaY;
        const maxY = maxScrollRef.current;
        if (maxY > 0 && nextY >= maxY) {
          scrollOffsetRef.current = maxY;
          scrollRef.current?.scrollTo({ y: maxY, animated: false });
          setAutoScrolling(false);
          return;
        }
        scrollOffsetRef.current = nextY;
        scrollRef.current?.scrollTo({ y: nextY, animated: false });
      }
      lastTs = ts;
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      active = false;
      cancelAnimationFrame(rafId);
    };
  }, [autoScrolling, autoScrollSpeed, readingMode, chapter]);

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      scrollOffsetRef.current = contentOffset.y;
      const maxScroll = Math.max(
        0,
        contentSize.height - layoutMeasurement.height,
      );
      maxScrollRef.current = maxScroll;
      if (maxScroll > 0) {
        setChapterProgress(Math.max(0, Math.min(1, contentOffset.y / maxScroll)));
      }
      const heights = paragraphHeightsRef.current;
      const gap = paragraphGapRef.current;
      if (heights.length > 0) {
        let acc = headerHeightRef.current;
        let anchor = 0;
        for (let i = 0; i < heights.length; i++) {
          acc += (heights[i] ?? 0) + gap;
          if (acc > scrollOffsetRef.current) {
            anchor = i;
            break;
          }
          anchor = i;
        }
        scrollAnchorRef.current = anchor;
      }
    },
    [],
  );

  const toggleChrome = useCallback(() => {
    if (autoScrolling) {
      setAutoScrolling(false);
      return;
    }
    setChromeVisible((visible) => !visible);
  }, [autoScrolling]);

  const goToChapter = useCallback(
    (targetId: string | undefined, targetParagraph?: number) => {
      if (!targetId || !chapter) return;
      setAutoScrolling(false);
      void persistProgress();
      setTocOpen(false);
      router.replace({
        pathname: "/reader/[chapterId]",
        params:
          targetParagraph !== undefined
            ? {
                chapterId: targetId,
                workId: chapter.workId,
                paragraphIndex: String(targetParagraph),
              }
            : { chapterId: targetId, workId: chapter.workId },
      });
    },
    [chapter, persistProgress, router],
  );

  const openComments = useCallback(
    async (paragraph?: UnifiedParagraph) => {
      const currentChapter = chapterRef.current;
      if (!currentChapter) return;
      const parsedWork = parseWorkId(currentChapter.workId);
      if (!parsedWork) return;
      commentsAbortRef.current?.abort();
      const controller = new AbortController();
      commentsAbortRef.current = controller;
      setCommentsTitle(
        paragraph ? "Paragraph Comments" : `${currentChapter.title} — Comments`,
      );
      setCommentsOpen(true);
      setCommentsLoading(true);
      setCommentsError(null);
      setComments([]);
      try {
        const result = await apiClient.getComments(
          currentChapter.source,
          parsedWork.sourceId,
          currentChapter.id,
          paragraph?.paragraphId,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setComments(result.comments);
      } catch (err) {
        if (controller.signal.aborted) return;
        setCommentsError(
          err instanceof Error ? err.message : "Could not load comments.",
        );
      } finally {
        if (!controller.signal.aborted) setCommentsLoading(false);
      }
    },
    [],
  );

  const handleVote = useCallback(() => {
    setVoted((prev) => {
      const next = !prev;
      votedRef.current = next;
      void persistProgress();
      return next;
    });
  }, [persistProgress]);

  const cycleTheme = useCallback(() => {
    setTheme(theme === "light" ? "sepia" : theme === "sepia" ? "night" : "light");
  }, [theme, setTheme]);

  const handleBack = useCallback(() => {
    setAutoScrolling(false);
    void persistProgress();
    if (work) void markWorkUpdateEventsSeen(work.id).catch(() => undefined);
    router.back();
  }, [persistProgress, router, work]);

  // Search in chapter.
  const searchMatches = useMemo(
    () => (searchOpen ? findParagraphMatches(paragraphs, searchQuery) : []),
    [searchOpen, paragraphs, searchQuery],
  );
  const safeMatchIdx =
    searchMatches.length > 0
      ? Math.max(0, Math.min(searchMatches.length - 1, activeMatchIdx))
      : 0;
  const activeMatch = searchMatches[safeMatchIdx];

  useEffect(() => {
    if (!searchOpen) return;
    setActiveMatchIdx(0);
    const first = searchMatches[0];
    if (first) jumpToParagraph(first.paragraphIndex);
    // Only auto-jump on query/results update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, searchOpen]);

  const stepSearchMatch = useCallback(
    (delta: number) => {
      if (searchMatches.length === 0) return;
      const nextIdx =
        (safeMatchIdx + delta + searchMatches.length) % searchMatches.length;
      setActiveMatchIdx(nextIdx);
      const match = searchMatches[nextIdx];
      if (match) jumpToParagraph(match.paragraphIndex);
    },
    [searchMatches, safeMatchIdx, jumpToParagraph],
  );

  const toggleSearch = useCallback(() => {
    setSearchOpen((prev) => {
      if (prev) {
        setSearchQuery("");
        setActiveMatchIdx(0);
        return false;
      }
      setChromeVisible(true);
      setAutoScrolling(false);
      return true;
    });
  }, []);

  // Bookmarks.
  const currentPage = pages[safePageIndex];
  const currentParagraphIndex =
    readingMode === "paging"
      ? (currentPage?.startIndex ?? 0)
      : scrollAnchorRef.current;

  const matchingBookmark = useMemo(() => {
    if (!chapter) return undefined;
    return bookmarks.find(
      (b) =>
        b.chapterId === chapter.id &&
        b.paragraphIndex === currentParagraphIndex,
    );
  }, [bookmarks, chapter, currentParagraphIndex]);

  const handleToggleBookmark = useCallback(async () => {
    if (!chapter) return;
    try {
      if (matchingBookmark) {
        await deleteBookmark(matchingBookmark.id);
        setBookmarks((prev) => prev.filter((b) => b.id !== matchingBookmark.id));
        flashStatus("Bookmark removed");
        return;
      }
      const created = await addBookmark({
        workId: chapter.workId,
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        chapterIndex: chapter.index,
        paragraphIndex: currentParagraphIndex,
        scrollOffset: scrollOffsetRef.current,
        excerpt: buildBookmarkExcerpt(
          paragraphs[currentParagraphIndex],
          chapter.title,
        ),
      });
      setBookmarks((prev) => [created, ...prev]);
      flashStatus("Bookmark saved");
    } catch {
      flashStatus("Could not save bookmark");
    }
  }, [chapter, matchingBookmark, currentParagraphIndex, paragraphs, flashStatus]);

  const handleDeleteBookmark = useCallback(async (id: string) => {
    try {
      await deleteBookmark(id);
      setBookmarks((prev) => prev.filter((b) => b.id !== id));
    } catch {
      // Non-fatal.
    }
  }, []);

  const handleSelectBookmark = useCallback(
    (bm: BookmarkRecord) => {
      setTocOpen(false);
      setChromeVisible(false);
      if (chapter && bm.chapterId === chapter.id) {
        jumpToParagraph(bm.paragraphIndex);
        return;
      }
      goToChapter(bm.chapterId, bm.paragraphIndex);
    },
    [chapter, jumpToParagraph, goToChapter],
  );

  const handlePagingViewportLayout = useCallback((width: number, height: number) => {
    setContentWidth((prev) => (prev === width ? prev : width));
    setViewport((prev) =>
      prev.width === width && prev.height === height ? prev : { width, height },
    );
  }, []);

  const handleScrub = useCallback(
    (fraction: number) => {
      const clamped = Math.max(0, Math.min(1, fraction));
      if (readingMode === "paging") {
        if (pages.length > 0) {
          setPageIndex(
            clampPageIndex(Math.round(clamped * (pages.length - 1)), pages.length),
          );
        }
        return;
      }
      const maxY = maxScrollRef.current;
      if (maxY <= 0) return;
      const nextY = clamped * maxY;
      scrollOffsetRef.current = nextY;
      setChapterProgress(clamped);
      scrollRef.current?.scrollTo({ y: nextY, animated: false });
    },
    [readingMode, pages.length],
  );

  const totalParts = work?.chapters.length || work?.stats.parts || 1;
  const chapterWords = useMemo(
    () => chapter?.wordCount ?? countChapterWords(paragraphs),
    [chapter?.wordCount, paragraphs],
  );
  const currentFraction =
    readingMode === "paging" && pages.length > 0
      ? (safePageIndex + 1) / pages.length
      : chapterProgress;
  const minutesLeft = estimateReadingMinutesLeft(chapterWords, currentFraction);
  const timeLeftLabel = formatReadingTimeLeft(minutesLeft);
  const isNight = theme === "night";

  const renderParagraph = (
    paragraph: UnifiedParagraph,
    index: number,
    isMeasurementLayer = false,
  ) => {
    const onLayout = isMeasurementLayer
      ? (event: LayoutChangeEvent) =>
          measurePagingParagraph(index, event.nativeEvent.layout.height, layoutSignature)
      : readingMode === "scroll"
        ? (event: LayoutChangeEvent) => measureScrollParagraph(index, event)
        : undefined;
    return (
      <View
        key={`${isMeasurementLayer ? "m" : "p"}-${index}-${paragraph.paragraphId ?? ""}`}
        collapsable={isMeasurementLayer ? false : undefined}
        style={{ marginBottom: paragraphGap }}
        onLayout={onLayout}
      >
        <ReaderParagraph
          paragraph={paragraph}
          palette={palette}
          fontSize={fontSize}
          fontFamily={fontFamily}
          lineSpacing={lineSpacing}
          contentWidth={contentWidth}
          textAlign={textAlign}
          paragraphIndent={paragraphIndent}
          showInlineComments={showInlineComments}
          highlightQuery={searchOpen ? searchQuery : undefined}
          isActiveMatch={activeMatch?.paragraphIndex === index}
          onCommentsPress={(p) => void openComments(p)}
        />
      </View>
    );
  };

  const chapterHeader = chapter ? (
    <View
      style={styles.chapterHeader}
      onLayout={(e) => setHeaderHeight(e.nativeEvent.layout.height)}
    >
      <Text style={[styles.chapterTitle, { color: palette.text }]}>
        {chapter.title}
      </Text>
      <View style={[styles.titleRule, { backgroundColor: TOKENS.colors.brandOrange }]} />
      {chapter.source === "ao3" && chapter.startNotes ? (
        <NoteBox
          label="AUTHOR'S START NOTE"
          html={chapter.startNotes}
          palette={palette}
          fontSize={fontSize}
          defaultExpanded={autoExpandNotes}
        />
      ) : null}
    </View>
  ) : null;

  const chapterFooter = chapter ? (
    <View
      style={styles.chapterFooter}
      onLayout={(e) => setFooterHeight(e.nativeEvent.layout.height)}
    >
      {chapter.source === "ao3" && chapter.endNotes ? (
        <NoteBox
          label="AUTHOR'S END NOTE"
          html={chapter.endNotes}
          palette={palette}
          fontSize={fontSize}
          defaultExpanded={autoExpandNotes}
        />
      ) : null}
      <View style={styles.endBlock}>
        <Text style={[styles.endLabel, { color: palette.secondary }]}>
          End of {chapter.source === "ao3" ? "Chapter" : "Part"}{" "}
          {chapter.index + 1}
        </Text>
        {chapter.nextChapterId ? (
          <Pressable
            style={({ pressed }) => [
              styles.nextButton,
              pressed && { backgroundColor: TOKENS.colors.brandOrangePressed },
            ]}
            onPress={() => goToChapter(chapter.nextChapterId)}
          >
            <Text style={styles.nextButtonLabel}>
              {chapter.source === "ao3"
                ? "CONTINUE TO NEXT CHAPTER"
                : "CONTINUE TO NEXT PART"}
            </Text>
          </Pressable>
        ) : (
          <Pressable style={styles.backToStoryButton} onPress={handleBack}>
            <Text style={[styles.backToStoryLabel, { color: palette.secondary }]}>
              Back to Story
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  ) : null;

  // Hidden measurement pass: lay out the entire chapter off-screen so every
  // paragraph reports a real height before paging splits it.
  const measurementLayer =
    needsMeasurement && chapter ? (
      <View
        key={layoutSignature}
        collapsable={false}
        style={[styles.measureLayer, { width: contentWidth }]}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {chapterHeader}
        {paragraphs.map((p, i) => renderParagraph(p, i, true))}
        {chapterFooter}
      </View>
    ) : null;

  const modalSurface = isNight
    ? {
        bg: oledNight ? "#0B0B0B" : "#181818",
        border: "#3A3A3A",
        text: "#E2E2E2",
        muted: "#8E8E8E",
        pressed: "#262626",
      }
    : {
        bg: TOKENS.colors.bgPrimary,
        border: TOKENS.colors.borderHairline,
        text: TOKENS.colors.textPrimary,
        muted: TOKENS.colors.textMuted,
        pressed: TOKENS.colors.bgSectionBand,
      };

  const renderPagingPageContent = (targetPageIdx: number) => {
    const targetPage = pages[targetPageIdx];
    if (!targetPage) return null;
    return (
      <>
        {targetPageIdx === 0 ? chapterHeader : null}
        {paragraphs
          .slice(targetPage.startIndex, targetPage.endIndex + 1)
          .map((p, i) => renderParagraph(p, targetPage.startIndex + i))}
        {targetPageIdx === pages.length - 1 ? chapterFooter : null}
      </>
    );
  };

  const renderPagingEmptyContent = () => (
    <>
      {chapterHeader}
      <Text style={[styles.emptyChapterText, { color: palette.secondary }]}>
        No readable text in this chapter.
      </Text>
      {chapterFooter}
    </>
  );

  const scrollPadTop = Math.max(insets.top + 12, 24);
  const pagePadTop = Math.max(insets.top + 8, 16);

  return (
    <View style={[styles.screen, { backgroundColor: palette.bg }]}>
      <StatusBar
        hidden={!chromeVisible}
        style={isNight ? "light" : "dark"}
        animated
      />

      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator color={TOKENS.colors.brandOrange} />
        </View>
      ) : error || !chapter ? (
        <View style={styles.centerBox}>
          <Text style={[styles.errorText, { color: palette.secondary }]}>
            {error ?? "Chapter unavailable."}
          </Text>
          <View style={styles.errorActions}>
            <Pressable
              style={styles.errorBackButton}
              onPress={() => setReloadTick((t) => t + 1)}
              accessibilityRole="button"
            >
              <Text style={styles.errorBackLabel}>RETRY</Text>
            </Pressable>
            <Pressable
              style={[styles.errorSecondaryButton, { borderColor: palette.border }]}
              onPress={handleBack}
              accessibilityRole="button"
            >
              <Text style={[styles.errorSecondaryLabel, { color: palette.secondary }]}>
                GO BACK
              </Text>
            </Pressable>
          </View>
        </View>
      ) : chapter.isLocked ? (
        <View style={styles.centerBox}>
          <Lock size={28} color={palette.secondary} />
          <Text style={[styles.errorText, { color: palette.secondary }]}>
            {chapter.source === "wattpad"
              ? "This part is locked on Wattpad and cannot be read here."
              : "This work is archive-locked. Add your AO3 session cookie in Settings to read it."}
          </Text>
          <Pressable style={styles.errorBackButton} onPress={handleBack}>
            <Text style={styles.errorBackLabel}>GO BACK</Text>
          </Pressable>
        </View>
      ) : readingMode === "paging" ? (
        <ReaderPagingStage
          chapterKey={chapter.id}
          pageIndex={safePageIndex}
          pageCount={pages.length}
          isReady={paragraphs.length === 0 || Boolean(currentPage)}
          isEmptyChapter={paragraphs.length === 0}
          hasPrevChapter={Boolean(chapter.prevChapterId)}
          hasNextChapter={Boolean(chapter.nextChapterId)}
          chapterUnitLabel={chapter.source === "ao3" ? "Chapter" : "Part"}
          theme={theme}
          oledNight={oledNight}
          palette={palette}
          horizontalPaddingLeft={horizontalMargin + insets.left}
          horizontalPaddingRight={horizontalMargin + insets.right}
          topPadding={pagePadTop}
          bottomInset={insets.bottom}
          chromeVisible={chromeVisible}
          edgeTapsEnabled={pagingEdgeTaps}
          renderPageContent={renderPagingPageContent}
          renderEmptyContent={renderPagingEmptyContent}
          measurementLayer={measurementLayer}
          onViewportLayout={handlePagingViewportLayout}
          onPageChange={(nextIdx) =>
            setPageIndex(clampPageIndex(nextIdx, pages.length))
          }
          onNavigateChapter={(dir) =>
            goToChapter(
              dir === "next" ? chapter.nextChapterId : chapter.prevChapterId,
            )
          }
          onToggleChrome={toggleChrome}
          onDismissChrome={() => setChromeVisible(false)}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      ) : (
        <View style={styles.scrollWrap}>
          <ScrollView
            ref={scrollRef}
            style={styles.scroll}
            contentContainerStyle={{
              paddingLeft: horizontalMargin + insets.left,
              paddingRight: horizontalMargin + insets.right,
              paddingTop: scrollPadTop,
              paddingBottom: Math.max(insets.bottom, 24) + 48,
              flexGrow: 1,
            }}
            onLayout={(event) => {
              scrollViewHeightRef.current = event.nativeEvent.layout.height;
              maxScrollRef.current = Math.max(
                0,
                scrollContentHeightRef.current - scrollViewHeightRef.current,
              );
            }}
            onContentSizeChange={(_w, h) => {
              scrollContentHeightRef.current = h;
              maxScrollRef.current = Math.max(
                0,
                scrollContentHeightRef.current - scrollViewHeightRef.current,
              );
            }}
            onScroll={handleScroll}
            onScrollBeginDrag={() => {
              if (autoScrolling) setAutoScrolling(false);
              if (chromeVisible && !searchOpen) setChromeVisible(false);
            }}
            scrollEventThrottle={64}
            showsVerticalScrollIndicator={false}
          >
            <Pressable
              onPress={toggleChrome}
              style={styles.scrollInner}
              onLayout={(event) => setContentWidth(event.nativeEvent.layout.width)}
            >
              {chapterHeader}
              {paragraphs.map((p, i) => renderParagraph(p, i))}
              {chapterFooter}
            </Pressable>
          </ScrollView>
        </View>
      )}

      {/* Compact auto-scroll bar: shown strictly while auto-scroll is active. */}
      {autoScrolling && readingMode === "scroll" && chapter ? (
        <View
          style={[
            styles.autoScrollBar,
            {
              bottom: Math.max(insets.bottom + 10, 14),
              backgroundColor: palette.noteBg,
              borderColor: palette.border,
            },
          ]}
        >
          <Pressable
            onPress={() => setAutoScrollSpeed(autoScrollSpeed - 0.5)}
            disabled={autoScrollSpeed <= MIN_AUTO_SCROLL_SPEED}
            hitSlop={6}
            style={styles.autoScrollBtn}
            accessibilityLabel="Decrease auto-scroll speed"
          >
            <Text
              style={[
                styles.autoScrollBtnText,
                {
                  color:
                    autoScrollSpeed <= MIN_AUTO_SCROLL_SPEED
                      ? palette.border
                      : palette.text,
                },
              ]}
            >
              −
            </Text>
          </Pressable>
          <Text style={[styles.autoScrollSpeed, { color: palette.text }]}>
            {autoScrollSpeed.toFixed(1)}x
          </Text>
          <Pressable
            onPress={() => setAutoScrollSpeed(autoScrollSpeed + 0.5)}
            disabled={autoScrollSpeed >= MAX_AUTO_SCROLL_SPEED}
            hitSlop={6}
            style={styles.autoScrollBtn}
            accessibilityLabel="Increase auto-scroll speed"
          >
            <Text
              style={[
                styles.autoScrollBtnText,
                {
                  color:
                    autoScrollSpeed >= MAX_AUTO_SCROLL_SPEED
                      ? palette.border
                      : palette.text,
                },
              ]}
            >
              +
            </Text>
          </Pressable>
          <View style={[styles.autoScrollDivider, { backgroundColor: palette.border }]} />
          <Pressable
            onPress={() => setAutoScrolling(false)}
            hitSlop={6}
            style={styles.autoScrollPauseBtn}
            accessibilityLabel="Pause auto-scroll"
          >
            <Pause size={14} color={TOKENS.colors.brandOrange} />
          </Pressable>
        </View>
      ) : null}

      {/* Center-tap chrome overlay: slim top + bottom bars, zero persistent chrome. */}
      {chromeVisible && chapter ? (
        <View style={styles.chromeOverlay} pointerEvents="box-none">
          <View>
            <View
              style={[
                styles.topBar,
                {
                  paddingTop: insets.top,
                  backgroundColor: palette.bg,
                  borderBottomWidth: isNight ? StyleSheet.hairlineWidth : 2.5,
                  borderBottomColor: isNight
                    ? palette.border
                    : TOKENS.colors.brandOrange,
                },
              ]}
            >
              <Pressable onPress={handleBack} hitSlop={8} style={styles.chromeButton}>
                <ArrowLeft size={22} color={palette.text} />
              </Pressable>
              <View style={styles.topBarTitles}>
                <Text style={[styles.topBarTitle, { color: palette.text }]} numberOfLines={1}>
                  {chapter.title}
                </Text>
                {work ? (
                  <Text
                    style={[styles.topBarSubtitle, { color: palette.secondary }]}
                    numberOfLines={1}
                  >
                    {work.title}
                  </Text>
                ) : null}
              </View>
              <Pressable
                onPress={toggleSearch}
                hitSlop={8}
                style={styles.chromeButton}
                accessibilityLabel="Find in chapter"
              >
                <Search
                  size={19}
                  color={searchOpen ? TOKENS.colors.brandOrange : palette.text}
                />
              </Pressable>
              <Pressable
                onPress={() => setTocOpen(true)}
                hitSlop={8}
                style={styles.chromeButton}
                accessibilityLabel="Table of contents and bookmarks"
              >
                <List size={20} color={palette.text} />
              </Pressable>
              <Pressable
                onPress={() => setSettingsOpen(true)}
                hitSlop={8}
                style={styles.chromeButton}
                accessibilityLabel="Reading settings"
              >
                <Text style={[styles.aaLabel, { color: palette.text }]}>Aa</Text>
              </Pressable>
            </View>

            {searchOpen ? (
              <View
                style={[
                  styles.searchStrip,
                  {
                    backgroundColor: palette.noteBg,
                    borderBottomColor: palette.border,
                  },
                ]}
              >
                <Search size={15} color={palette.secondary} />
                <TextInput
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  placeholder="Find in chapter..."
                  placeholderTextColor={palette.secondary}
                  autoFocus
                  returnKeyType="search"
                  onSubmitEditing={() => stepSearchMatch(1)}
                  style={[styles.searchInput, { color: palette.text }]}
                />
                <Text style={[styles.searchCount, { color: palette.secondary }]}>
                  {searchMatches.length > 0
                    ? `${safeMatchIdx + 1}/${searchMatches.length}`
                    : searchQuery.trim()
                      ? "0/0"
                      : ""}
                </Text>
                <Pressable
                  onPress={() => stepSearchMatch(-1)}
                  disabled={searchMatches.length === 0}
                  hitSlop={6}
                  style={styles.searchNavBtn}
                  accessibilityLabel="Previous match"
                >
                  <ChevronUp
                    size={18}
                    color={
                      searchMatches.length > 0 ? palette.text : palette.border
                    }
                  />
                </Pressable>
                <Pressable
                  onPress={() => stepSearchMatch(1)}
                  disabled={searchMatches.length === 0}
                  hitSlop={6}
                  style={styles.searchNavBtn}
                  accessibilityLabel="Next match"
                >
                  <ChevronDown
                    size={18}
                    color={
                      searchMatches.length > 0 ? palette.text : palette.border
                    }
                  />
                </Pressable>
                <Pressable
                  onPress={toggleSearch}
                  hitSlop={6}
                  style={styles.searchNavBtn}
                  accessibilityLabel="Close search"
                >
                  <X size={17} color={palette.secondary} />
                </Pressable>
              </View>
            ) : null}
          </View>

          <View style={styles.chromeSpacer} pointerEvents="none" />

          <View
            style={[
              styles.bottomBarWrapper,
              {
                paddingBottom: insets.bottom,
                backgroundColor: palette.bg,
                borderTopColor: palette.border,
              },
            ]}
          >
            <ProgressScrubber
              fraction={currentFraction}
              trackColor={isNight ? "#333333" : TOKENS.colors.progressTrackLight}
              onScrub={handleScrub}
            />
            <View style={styles.bottomStatusRow}>
              <Text
                style={[styles.partIndicator, { color: palette.secondary }]}
                numberOfLines={1}
              >
                {chapter.source === "ao3" ? "Chapter" : "Part"} {chapter.index + 1} of{" "}
                {totalParts}
                {readingMode === "paging" && pages.length > 0
                  ? ` · Page ${safePageIndex + 1}/${pages.length}`
                  : ` · ${Math.round(currentFraction * 100)}%`}
                {` · ${statusMessage ?? timeLeftLabel}`}
              </Text>
            </View>
            <View style={styles.bottomBar}>
              <View style={styles.chapterNavCluster}>
                <Pressable
                  onPress={() => goToChapter(chapter.prevChapterId)}
                  disabled={!chapter.prevChapterId}
                  hitSlop={8}
                  style={styles.chromeButton}
                  accessibilityLabel="Previous chapter"
                >
                  <ChevronLeft
                    size={21}
                    color={chapter.prevChapterId ? palette.text : palette.border}
                  />
                </Pressable>
                <Pressable
                  onPress={() => goToChapter(chapter.nextChapterId)}
                  disabled={!chapter.nextChapterId}
                  hitSlop={8}
                  style={styles.chromeButton}
                  accessibilityLabel="Next chapter"
                >
                  <ChevronRight
                    size={21}
                    color={chapter.nextChapterId ? palette.text : palette.border}
                  />
                </Pressable>
              </View>
              <View style={styles.bottomActions}>
                {readingMode === "scroll" ? (
                  <Pressable
                    onPress={() => setAutoScrolling(true)}
                    hitSlop={8}
                    style={styles.chromeButton}
                    accessibilityLabel="Start auto-scroll"
                  >
                    <Play size={19} color={palette.secondary} />
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => void handleToggleBookmark()}
                  hitSlop={8}
                  style={styles.chromeButton}
                  accessibilityLabel={
                    matchingBookmark ? "Remove bookmark" : "Bookmark position"
                  }
                >
                  <Bookmark
                    size={19}
                    color={
                      matchingBookmark
                        ? TOKENS.colors.brandOrange
                        : palette.secondary
                    }
                    fill={
                      matchingBookmark ? TOKENS.colors.brandOrange : "transparent"
                    }
                  />
                </Pressable>
                <Pressable
                  onPress={handleVote}
                  hitSlop={8}
                  style={styles.chromeButton}
                  accessibilityLabel={voted ? "Remove vote" : "Vote"}
                >
                  <Star
                    size={19}
                    color={voted ? TOKENS.colors.brandOrange : palette.secondary}
                    fill={voted ? TOKENS.colors.brandOrange : "transparent"}
                  />
                </Pressable>
                <Pressable
                  onPress={() => void openComments()}
                  hitSlop={8}
                  style={styles.chromeButton}
                  accessibilityLabel="Comments"
                >
                  <MessageCircle size={19} color={palette.secondary} />
                </Pressable>
                <Pressable
                  onPress={cycleTheme}
                  hitSlop={8}
                  style={styles.chromeButton}
                  accessibilityLabel="Toggle reading theme"
                >
                  {isNight ? (
                    <Sun size={19} color={palette.secondary} />
                  ) : (
                    <Moon size={19} color={palette.secondary} />
                  )}
                </Pressable>
              </View>
            </View>
          </View>
        </View>
      ) : null}

      <ReaderSettingsSheet visible={settingsOpen} onClose={() => setSettingsOpen(false)} />

      <ReaderCommentsSheet
        visible={commentsOpen}
        title={commentsTitle}
        comments={comments}
        loading={commentsLoading}
        error={commentsError}
        nightMode={isNight}
        onClose={() => setCommentsOpen(false)}
      />

      {/* Table of Contents & Bookmarks modal */}
      <Modal visible={tocOpen} transparent animationType="slide" onRequestClose={() => setTocOpen(false)}>
        <View style={styles.modalBackdrop}>
          <Pressable style={styles.modalDismiss} onPress={() => setTocOpen(false)} />
          <View
            style={[
              styles.tocSheet,
              {
                backgroundColor: modalSurface.bg,
                borderTopColor: modalSurface.border,
                paddingBottom: Math.max(insets.bottom, 12),
              },
            ]}
          >
            <View style={[styles.sheetHeader, { borderBottomColor: modalSurface.border }]}>
              <Text style={[styles.sheetTitle, { color: modalSurface.text }]}>
                {tocTab === "chapters" ? "Table of Contents" : "Bookmarks"}
              </Text>
              <Pressable onPress={() => setTocOpen(false)} hitSlop={10}>
                <X size={20} color={modalSurface.text} />
              </Pressable>
            </View>
            <View style={[styles.tocTabs, { borderBottomColor: modalSurface.border }]}>
              <Pressable
                style={[
                  styles.tocTabBtn,
                  tocTab === "chapters" && styles.tocTabBtnActive,
                ]}
                onPress={() => setTocTab("chapters")}
              >
                <Text
                  style={[
                    styles.tocTabLabel,
                    {
                      color:
                        tocTab === "chapters"
                          ? TOKENS.colors.completedTeal
                          : modalSurface.muted,
                    },
                  ]}
                >
                  CHAPTERS
                </Text>
              </Pressable>
              <Pressable
                style={[
                  styles.tocTabBtn,
                  tocTab === "bookmarks" && styles.tocTabBtnActive,
                ]}
                onPress={() => setTocTab("bookmarks")}
              >
                <Text
                  style={[
                    styles.tocTabLabel,
                    {
                      color:
                        tocTab === "bookmarks"
                          ? TOKENS.colors.completedTeal
                          : modalSurface.muted,
                    },
                  ]}
                >
                  BOOKMARKS ({bookmarks.length})
                </Text>
              </Pressable>
            </View>

            {tocTab === "chapters" ? (
              <FlatList
                data={work?.chapters ?? []}
                keyExtractor={(ch) => ch.id}
                ItemSeparatorComponent={() => (
                  <View style={[styles.hairline, { backgroundColor: modalSurface.border }]} />
                )}
                ListEmptyComponent={
                  <Text style={[styles.emptyTocText, { color: modalSurface.muted }]}>
                    No chapter list available.
                  </Text>
                }
                renderItem={({ item }) => {
                  const isCurrent = item.id === chapter?.id;
                  const isRead = chapter ? item.index < chapter.index : false;
                  const isOffline = downloadedIds.has(item.id);
                  return (
                    <Pressable
                      style={({ pressed }) => [
                        styles.tocRow,
                        pressed && { backgroundColor: modalSurface.pressed },
                      ]}
                      onPress={() => goToChapter(item.id)}
                    >
                      <Text
                        style={[
                          styles.tocChapterTitle,
                          { color: isRead ? modalSurface.muted : modalSurface.text },
                          isCurrent && styles.tocChapterCurrent,
                        ]}
                        numberOfLines={2}
                      >
                        {item.title}
                      </Text>
                      <View style={styles.tocIcons}>
                        {item.isLocked ? <Lock size={13} color={modalSurface.muted} /> : null}
                        {isOffline ? (
                          <View style={styles.offlineTick}>
                            <Text style={styles.offlineTickText}>✓</Text>
                          </View>
                        ) : null}
                        {isCurrent ? <ChevronRight size={16} color={TOKENS.colors.brandOrange} /> : null}
                      </View>
                    </Pressable>
                  );
                }}
              />
            ) : (
              <FlatList
                data={bookmarks}
                keyExtractor={(bm) => bm.id}
                ItemSeparatorComponent={() => (
                  <View style={[styles.hairline, { backgroundColor: modalSurface.border }]} />
                )}
                ListEmptyComponent={
                  <Text style={[styles.emptyTocText, { color: modalSurface.muted }]}>
                    No bookmarks yet. Tap the bookmark icon in the reader bar to save a spot.
                  </Text>
                }
                renderItem={({ item }) => (
                  <Pressable
                    style={({ pressed }) => [
                      styles.bookmarkRow,
                      pressed && { backgroundColor: modalSurface.pressed },
                    ]}
                    onPress={() => handleSelectBookmark(item)}
                  >
                    <View style={styles.bookmarkInfo}>
                      <Text
                        style={[styles.bookmarkTitle, { color: modalSurface.text }]}
                        numberOfLines={1}
                      >
                        {item.chapterTitle}
                      </Text>
                      <Text
                        style={[styles.bookmarkExcerpt, { color: modalSurface.muted }]}
                        numberOfLines={2}
                      >
                        {item.excerpt}
                      </Text>
                      <Text style={[styles.bookmarkMeta, { color: modalSurface.muted }]}>
                        {formatRelativeTime(item.createdAt)}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => void handleDeleteBookmark(item.id)}
                      hitSlop={10}
                      style={styles.bookmarkDeleteBtn}
                      accessibilityLabel="Delete bookmark"
                    >
                      <Trash2 size={16} color={modalSurface.muted} />
                    </Pressable>
                  </Pressable>
                )}
              />
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  centerBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
    gap: 16,
  },
  errorText: {
    fontSize: 14,
    lineHeight: 21,
    textAlign: "center",
  },
  errorBackButton: {
    backgroundColor: TOKENS.colors.brandOrange,
    borderRadius: TOKENS.radius.button,
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  errorBackLabel: {
    color: TOKENS.colors.textOnOrange,
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: 0.6,
  },
  errorActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  errorSecondaryButton: {
    borderWidth: 1,
    borderRadius: TOKENS.radius.button,
    paddingHorizontal: 22,
    paddingVertical: 11,
  },
  errorSecondaryLabel: {
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: 0.6,
  },
  scrollWrap: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollInner: {
    width: "100%",
    flexShrink: 1,
  },
  chapterHeader: {
    marginBottom: 24,
  },
  chapterTitle: {
    fontSize: 22,
    fontWeight: "700",
    lineHeight: 28,
  },
  titleRule: {
    width: 40,
    height: 2,
    marginTop: 10,
    marginBottom: 14,
  },
  noteBox: {
    borderLeftWidth: 3,
    borderRadius: TOKENS.radius.button,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 10,
    gap: 6,
  },
  noteHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  noteLabel: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.6,
  },
  chevronExpanded: {
    transform: [{ rotate: "180deg" }],
  },
  chapterFooter: {
    marginTop: 12,
  },
  endBlock: {
    alignItems: "center",
    paddingVertical: 28,
    gap: 14,
  },
  endLabel: {
    fontSize: 12,
    letterSpacing: 0.4,
  },
  nextButton: {
    backgroundColor: TOKENS.colors.brandOrange,
    borderRadius: TOKENS.radius.button,
    paddingHorizontal: 28,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  nextButtonLabel: {
    color: TOKENS.colors.textOnOrange,
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: 0.6,
  },
  backToStoryButton: {
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  backToStoryLabel: {
    fontSize: 13,
    fontWeight: "600",
  },
  emptyChapterText: {
    fontSize: 14,
    textAlign: "center",
    paddingVertical: 24,
  },
  measureLayer: {
    position: "absolute",
    top: 0,
    left: -10000,
    opacity: 0,
  },
  autoScrollBar: {
    position: "absolute",
    right: 14,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: TOKENS.radius.button,
    paddingHorizontal: 6,
    height: 34,
    gap: 4,
  },
  autoScrollBtn: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  autoScrollBtnText: {
    fontSize: 15,
    fontWeight: "700",
  },
  autoScrollSpeed: {
    fontSize: 11,
    fontWeight: "600",
    minWidth: 28,
    textAlign: "center",
  },
  autoScrollDivider: {
    width: StyleSheet.hairlineWidth,
    height: 16,
    marginHorizontal: 2,
  },
  autoScrollPauseBtn: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  chromeOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: "space-between",
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: TOKENS.layout.topBarHeight,
    paddingHorizontal: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 2,
  },
  topBarTitles: {
    flex: 1,
    marginHorizontal: 8,
  },
  topBarTitle: {
    fontSize: 15,
    fontWeight: "600",
  },
  topBarSubtitle: {
    fontSize: 11,
    marginTop: 1,
  },
  chromeButton: {
    padding: 6,
  },
  aaLabel: {
    fontSize: 17,
    fontWeight: "600",
  },
  searchStrip: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 4,
  },
  searchCount: {
    fontSize: 11,
    fontWeight: "600",
    minWidth: 32,
    textAlign: "right",
  },
  searchNavBtn: {
    padding: 4,
  },
  chromeSpacer: {
    flex: 1,
  },
  bottomBarWrapper: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  scrubberTouchArea: {
    height: 24,
    justifyContent: "center",
    marginHorizontal: 16,
  },
  readerProgressTrack: {
    height: 3,
    width: "100%",
    overflow: "hidden",
  },
  readerProgressFill: {
    height: "100%",
    backgroundColor: TOKENS.colors.completedTeal,
  },
  scrubberThumb: {
    position: "absolute",
    marginLeft: -6,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: TOKENS.colors.completedTeal,
  },
  bottomStatusRow: {
    paddingHorizontal: 16,
    paddingBottom: 2,
  },
  bottomBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 42,
    paddingHorizontal: 12,
  },
  chapterNavCluster: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  partIndicator: {
    fontSize: 11,
    fontWeight: "500",
  },
  bottomActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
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
    maxHeight: "75%",
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: "700",
  },
  tocTabs: {
    flexDirection: "row",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tocTabBtn: {
    flex: 1,
    height: TOKENS.layout.subTabBarHeight,
    alignItems: "center",
    justifyContent: "center",
    borderBottomWidth: 3,
    borderBottomColor: "transparent",
  },
  tocTabBtnActive: {
    borderBottomColor: TOKENS.colors.completedTeal,
  },
  tocTabLabel: {
    ...TOKENS.typography.subTabLabel,
  },
  hairline: {
    height: StyleSheet.hairlineWidth,
  },
  emptyTocText: {
    padding: 24,
    textAlign: "center",
    fontSize: 13,
    lineHeight: 19,
  },
  tocRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 10,
  },
  tocChapterTitle: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
  },
  tocChapterCurrent: {
    color: TOKENS.colors.brandOrange,
    fontWeight: "600",
  },
  tocIcons: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  offlineTick: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: TOKENS.colors.offlineBadgeBg,
    alignItems: "center",
    justifyContent: "center",
  },
  offlineTickText: {
    color: "#FFFFFF",
    fontSize: 10,
    fontWeight: "700",
    lineHeight: 12,
  },
  bookmarkRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
  },
  bookmarkInfo: {
    flex: 1,
    gap: 3,
  },
  bookmarkTitle: {
    fontSize: 13,
    fontWeight: "600",
  },
  bookmarkExcerpt: {
    fontSize: 12,
    lineHeight: 17,
  },
  bookmarkMeta: {
    fontSize: 11,
  },
  bookmarkDeleteBtn: {
    padding: 6,
  },
});
