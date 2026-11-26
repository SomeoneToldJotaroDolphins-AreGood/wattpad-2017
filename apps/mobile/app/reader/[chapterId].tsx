import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import * as Brightness from "expo-brightness";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  List,
  Lock,
  MessageCircle,
  Star,
  Sun,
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
import { ReaderParagraph } from "../../src/components/ReaderParagraph";
import { ReaderSettingsSheet } from "../../src/components/ReaderSettingsSheet";
import {
  getChapter,
  getDownloadedChapterIds,
  getReadingProgress,
  getWorkById,
  saveChapter,
  setWorkUnreadFlag,
  upsertReadingProgress,
} from "../../src/db/schema";
import { useReaderStore } from "../../src/store/useReaderStore";
import { getReaderPalette, TOKENS } from "../../src/theme/tokens";
import { computeReadingProgress } from "../../src/utils/format";
import {
  buildPages,
  clampPageIndex,
  pageIndexOfParagraph,
  type ReaderPage,
} from "../../src/utils/paging";

const SAVE_INTERVAL_MS = 3000;
const PARAGRAPH_GAP = 16;

interface NoteBoxProps {
  label: string;
  html: string;
  palette: ReturnType<typeof getReaderPalette>;
  fontSize: number;
}

function NoteBox({ label, html, palette, fontSize }: NoteBoxProps) {
  const [expanded, setExpanded] = useState(false);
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
        <Text style={{ color: palette.text, fontSize: fontSize - 2, lineHeight: Math.round((fontSize - 2) * 1.5) }}>
          {stripHtmlToText(html)}
        </Text>
      ) : null}
    </Pressable>
  );
}

export default function ReaderScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    chapterId: string;
    workId?: string | string[];
  }>();
  const rawChapterId = params.chapterId;
  const chapterId = Array.isArray(rawChapterId) ? rawChapterId[0] : rawChapterId;
  const workIdParam = Array.isArray(params.workId)
    ? params.workId[0]
    : params.workId;

  const theme = useReaderStore((s) => s.theme);
  const oledNight = useReaderStore((s) => s.oledNight);
  const fontFamily = useReaderStore((s) => s.fontFamily);
  const fontSize = useReaderStore((s) => s.fontSize);
  const lineSpacing = useReaderStore((s) => s.lineSpacing);
  const brightness = useReaderStore((s) => s.brightness);
  const readingMode = useReaderStore((s) => s.readingMode);
  const setTheme = useReaderStore((s) => s.setTheme);
  const palette = useMemo(() => getReaderPalette(theme, oledNight), [theme, oledNight]);

  const [work, setWork] = useState<UnifiedWork | null>(null);
  const [chapter, setChapter] = useState<UnifiedChapter | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  const [chromeVisible, setChromeVisible] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(new Set());

  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsTitle, setCommentsTitle] = useState("Comments");
  const [comments, setComments] = useState<UnifiedComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsError, setCommentsError] = useState<string | null>(null);

  const [voted, setVoted] = useState(false);
  const [chapterProgress, setChapterProgress] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [paragraphHeights, setParagraphHeights] = useState<number[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [footerHeight, setFooterHeight] = useState(0);
  const [measurePass, setMeasurePass] = useState(false);

  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollOffsetRef = useRef(0);
  const maxScrollRef = useRef(0);
  const pendingRestoreRef = useRef<{ scrollOffset: number; pageIndex: number } | null>(null);
  const restoredRef = useRef(false);
  const chapterRef = useRef<UnifiedChapter | null>(null);
  const workRef = useRef<UnifiedWork | null>(null);
  const votedRef = useRef(false);
  const pageIndexRef = useRef(0);
  const pagesRef = useRef<ReaderPage[]>([]);
  const readingModeRef = useRef(readingMode);
  const paragraphHeightsRef = useRef<number[]>([]);
  const commentsAbortRef = useRef<AbortController | null>(null);
  const scrollAnchorRef = useRef(0);
  const pendingSyncToPagingRef = useRef(false);

  chapterRef.current = chapter;
  workRef.current = work;
  votedRef.current = voted;
  pageIndexRef.current = pageIndex;
  readingModeRef.current = readingMode;
  paragraphHeightsRef.current = paragraphHeights;

  const persistProgress = useCallback(async () => {
    // Snapshot everything synchronously: chapter navigation may swap refs
    // before the async DB write runs.
    const currentChapter = chapterRef.current;
    const currentWork = workRef.current;
    if (!currentChapter) return;
    const totalParts = currentWork?.chapters.length || currentWork?.stats.parts || 1;
    const heights = paragraphHeightsRef.current;
    const totalHeight = heights.reduce((sum, h) => sum + h + PARAGRAPH_GAP, 0);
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
      setOffline(false);
      restoredRef.current = false;
      pendingRestoreRef.current = null;
      pendingSyncToPagingRef.current = false;
      scrollOffsetRef.current = 0;
      maxScrollRef.current = 0;
      setChapterProgress(0);
      setPageIndex(0);
      setMeasurePass(false);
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

      let loaded = cached;
      if (!loaded) {
        if (!parsed) {
          setError(
            "This chapter is not available offline. Open the story first to load it.",
          );
          setLoading(false);
          return;
        }
        try {
          loaded = await apiClient.getChapter(
            parsed.source,
            parsed.sourceId,
            chapterId,
            controller.signal,
          );
          if (cancelled) return;
          await saveChapter(loaded).catch(() => undefined);
        } catch (err) {
          if (cancelled || controller.signal.aborted) return;
          setError(
            err instanceof Error ? err.message : "Could not load this chapter.",
          );
          setLoading(false);
          return;
        }
      } else {
        setOffline(true);
      }

      if (cancelled || !loaded) return;
      setChapter(loaded);
      setParagraphHeights(new Array(loaded.paragraphs.length).fill(0));

      try {
        const record = await getWorkById(loaded.workId);
        if (!cancelled && record) {
          setWork(record.work);
          const progress = await getReadingProgress(loaded.workId);
          if (!cancelled && progress && progress.chapterId === loaded.id) {
            setVoted(progress.voted);
            pendingRestoreRef.current = {
              scrollOffset: progress.scrollOffset,
              pageIndex: progress.pageIndex,
            };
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
  }, [chapterId, workIdParam]);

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

  // Reader-owned screen brightness; restore system brightness on exit.
  // shortcut: setBrightnessAsync is app-global on some platforms; upgrade to
  // an in-app dim overlay if users report system brightness side effects.
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        if (!(await Brightness.isAvailableAsync())) return;
        if (active) await Brightness.setBrightnessAsync(brightness);
      } catch {
        // Brightness control is optional (permission denied / unsupported).
      }
    })();
    return () => {
      active = false;
    };
  }, [brightness]);

  useEffect(() => {
    return () => {
      void Brightness.restoreSystemBrightnessAsync().catch(() => undefined);
    };
  }, []);

  const paragraphs = chapter?.paragraphs ?? [];

  // Paging needs every paragraph measured once. A hidden full-chapter layout
  // pass measures them all; only then do we split into pages.
  const heightsMeasured =
    paragraphHeights.length > 0 && paragraphHeights.every((h) => h > 0);

  useEffect(() => {
    if (readingMode === "paging" && !measurePass && chapter && contentWidth > 0) {
      setMeasurePass(true);
    }
    if (readingMode === "scroll" && measurePass) {
      setMeasurePass(false);
    }
  }, [readingMode, measurePass, chapter, contentWidth]);

  // Re-measure when typography changes invalidate cached heights.
  useEffect(() => {
    setParagraphHeights((prev) => prev.map(() => 0));
    setMeasurePass(readingMode === "paging");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fontSize, fontFamily, lineSpacing, contentWidth]);

  const pages = useMemo(() => {
    const pageHeight = viewport.height - 32;
    if (readingMode !== "paging" || pageHeight <= 0 || !heightsMeasured) {
      return [];
    }
    return buildPages(
      paragraphHeights,
      pageHeight,
      PARAGRAPH_GAP,
      pageHeight - headerHeight,
      pageHeight - footerHeight,
    );
  }, [
    readingMode,
    paragraphHeights,
    viewport.height,
    heightsMeasured,
    headerHeight,
    footerHeight,
  ]);

  pagesRef.current = pages;

  const safePageIndex = clampPageIndex(pageIndex, pages.length);

  const measureParagraph = useCallback(
    (index: number, event: LayoutChangeEvent) => {
      const height = event.nativeEvent.layout.height;
      setParagraphHeights((prev) => {
        if (prev[index] === height) return prev;
        const next = [...prev];
        next[index] = height;
        return next;
      });
    },
    [],
  );

  // Restore saved position once content width is known (scroll mode).
  useEffect(() => {
    if (restoredRef.current || !chapter || contentWidth <= 0) return;
    const pending = pendingRestoreRef.current;
    restoredRef.current = true;
    if (!pending) return;
    if (readingMode === "paging") {
      setPageIndex(pending.pageIndex);
      return;
    }
    if (pending.scrollOffset > 0) {
      // Wait a frame so measured content exists before restoring offset.
      requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({ y: pending.scrollOffset, animated: false });
        scrollOffsetRef.current = pending.scrollOffset;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter, contentWidth]);

  // Mode switches: carry the reading position across scroll <-> paging.
  const prevModeRef = useRef(readingMode);
  useEffect(() => {
    if (prevModeRef.current === readingMode) return;
    const from = prevModeRef.current;
    prevModeRef.current = readingMode;
    if (!chapter || !restoredRef.current) return;
    if (from === "scroll" && readingMode === "paging") {
      pendingSyncToPagingRef.current = true;
    } else if (from === "paging" && readingMode === "scroll") {
      pendingSyncToPagingRef.current = false;
      const heights = paragraphHeightsRef.current;
      const lastPages = pagesRef.current;
      const page = lastPages[clampPageIndex(pageIndexRef.current, lastPages.length)];
      if (page) {
        let offset = 0;
        for (let i = 0; i < page.startIndex && i < heights.length; i++) {
          offset += (heights[i] ?? 0) + PARAGRAPH_GAP;
        }
        scrollOffsetRef.current = offset;
        requestAnimationFrame(() => {
          scrollRef.current?.scrollTo({ y: offset, animated: false });
        });
      }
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
      // Keep the paging anchor roughly in sync so mode switches land nearby.
      const heights = paragraphHeightsRef.current;
      if (heights.length > 0) {
        let acc = 0;
        let anchor = 0;
        for (let i = 0; i < heights.length; i++) {
          acc += (heights[i] ?? 0) + PARAGRAPH_GAP;
          if (acc > scrollOffsetRef.current) {
            anchor = i;
            break;
          }
          anchor = i;
        }
        scrollAnchorRef.current = anchor;
      }
      if (chromeVisible) setChromeVisible(false);
    },
    [chromeVisible],
  );

  const toggleChrome = useCallback(() => {
    setChromeVisible((visible) => !visible);
  }, []);

  const goToChapter = useCallback(
    (targetId: string | undefined) => {
      if (!targetId || !chapter) return;
      // Save the outgoing chapter's position before the route param swap.
      void persistProgress();
      setTocOpen(false);
      router.replace({
        pathname: "/reader/[chapterId]",
        params: { chapterId: targetId, workId: chapter.workId },
      });
    },
    [chapter, persistProgress, router],
  );

  const openComments = useCallback(
    async (paragraph?: UnifiedParagraph) => {
      const currentChapter = chapterRef.current;
      if (!currentChapter) return;
      // Derive the upstream work id from the chapter itself so comments work
      // even when the work record was never saved to the local library.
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
    void persistProgress();
    if (work) void setWorkUnreadFlag(work.id, false).catch(() => undefined);
    router.back();
  }, [persistProgress, router, work]);

  const totalParts = work?.chapters.length || work?.stats.parts || 1;

  const renderParagraph = (paragraph: UnifiedParagraph, index: number) => (
    <View
      key={paragraph.paragraphId ?? `p-${index}`}
      onLayout={(event) => measureParagraph(index, event)}
    >
      <ReaderParagraph
        paragraph={paragraph}
        palette={palette}
        fontSize={fontSize}
        fontFamily={fontFamily}
        lineSpacing={lineSpacing}
        contentWidth={contentWidth}
        onCommentsPress={(p) => void openComments(p)}
      />
    </View>
  );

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

  const currentPage = pages[safePageIndex];

  // Hidden measurement pass: lay out the entire chapter off-screen so every
  // paragraph reports a real height before paging splits it.
  const measurementLayer =
    measurePass && chapter && contentWidth > 0 ? (
      <View
        style={[styles.measureLayer, { width: contentWidth }]}
        pointerEvents="none"
      >
        {chapterHeader}
        {paragraphs.map((p, i) => renderParagraph(p, i))}
        {chapterFooter}
      </View>
    ) : null;

  return (
    <View style={[styles.screen, { backgroundColor: palette.bg }]}>
      <StatusBar hidden={!chromeVisible} style={theme === "night" ? "light" : "dark"} animated />

      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator color={TOKENS.colors.brandOrange} />
        </View>
      ) : error || !chapter ? (
        <View style={styles.centerBox}>
          <Text style={[styles.errorText, { color: palette.secondary }]}>
            {error ?? "Chapter unavailable."}
          </Text>
          <Pressable style={styles.errorBackButton} onPress={handleBack}>
            <Text style={styles.errorBackLabel}>GO BACK</Text>
          </Pressable>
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
        <View
          style={styles.pageContainer}
          onLayout={(event) =>
            setViewport({
              width: event.nativeEvent.layout.width,
              height: event.nativeEvent.layout.height,
            })
          }
        >
          {paragraphs.length === 0 ? (
            <ScrollView
              style={styles.pageInner}
              contentContainerStyle={styles.pageInnerContent}
              showsVerticalScrollIndicator={false}
              onLayout={(e) => setContentWidth(e.nativeEvent.layout.width)}
            >
              {chapterHeader}
              <Text style={[styles.emptyChapterText, { color: palette.secondary }]}>
                No readable text in this chapter.
              </Text>
              {chapterFooter}
            </ScrollView>
          ) : currentPage ? (
            <ScrollView
              style={styles.pageInner}
              contentContainerStyle={styles.pageInnerContent}
              showsVerticalScrollIndicator={false}
              onLayout={(e) => setContentWidth(e.nativeEvent.layout.width)}
            >
              {safePageIndex === 0 ? chapterHeader : null}
              {paragraphs
                .slice(currentPage.startIndex, currentPage.endIndex + 1)
                .map((p, i) => renderParagraph(p, currentPage.startIndex + i))}
              {safePageIndex === pages.length - 1 ? chapterFooter : null}
            </ScrollView>
          ) : (
            <View
              style={styles.pageInner}
              onLayout={(e) => setContentWidth(e.nativeEvent.layout.width)}
            >
              <ActivityIndicator color={TOKENS.colors.brandOrange} />
            </View>
          )}
          <Pressable
            style={styles.pageTapLeft}
            onPress={() => {
              if (safePageIndex > 0) setPageIndex(safePageIndex - 1);
              else if (chapter.prevChapterId) goToChapter(chapter.prevChapterId);
            }}
          />
          <Pressable
            style={styles.pageTapRight}
            onPress={() => {
              if (safePageIndex < pages.length - 1) setPageIndex(safePageIndex + 1);
              else if (chapter.nextChapterId) goToChapter(chapter.nextChapterId);
            }}
          />
          <Pressable style={styles.pageTapCenter} onPress={toggleChrome} />
          <Text style={[styles.pageCounter, { color: palette.secondary }]}>
            {safePageIndex + 1} / {Math.max(1, pages.length)}
          </Text>
          {measurementLayer}
        </View>
      ) : (
        <View style={styles.scrollWrap}>
          <ScrollView
            ref={scrollRef}
            style={styles.scroll}
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: Math.max(insets.bottom, 24) + 48 },
            ]}
            onScroll={handleScroll}
            scrollEventThrottle={64}
            showsVerticalScrollIndicator={false}
            onLayout={(event) => setContentWidth(event.nativeEvent.layout.width)}
          >
            <Pressable
              onPress={toggleChrome}
              style={{ width: contentWidth || undefined }}
            >
              {chapterHeader}
              {paragraphs.map((p, i) => renderParagraph(p, i))}
              {chapterFooter}
            </Pressable>
          </ScrollView>
        </View>
      )}

      {/* Center-tap chrome overlay: slim top + bottom bars, zero persistent chrome. */}
      {chromeVisible && chapter ? (
        <View style={styles.chromeOverlay} pointerEvents="box-none">
          <View
            style={[
              styles.topBar,
              {
                paddingTop: insets.top,
                backgroundColor: palette.bg,
                borderBottomWidth: theme === "night" ? StyleSheet.hairlineWidth : 2.5,
                borderBottomColor:
                  theme === "night" ? palette.border : TOKENS.colors.brandOrange,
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
                <Text style={[styles.topBarSubtitle, { color: palette.secondary }]} numberOfLines={1}>
                  {work.title}
                </Text>
              ) : null}
            </View>
            <Pressable
              onPress={() => setTocOpen(true)}
              hitSlop={8}
              style={styles.chromeButton}
              accessibilityLabel="Table of contents"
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
            <View style={styles.readerProgressTrack}>
              <View
                style={[
                  styles.readerProgressFill,
                  {
                    width: `${Math.round(
                      (readingMode === "paging" && pages.length > 0
                        ? (safePageIndex + 1) / pages.length
                        : chapterProgress) * 100,
                    )}%`,
                  },
                ]}
              />
            </View>
            <View style={styles.bottomBar}>
              <Text style={[styles.partIndicator, { color: palette.secondary }]}>
                {chapter.source === "ao3" ? "Chapter" : "Part"} {chapter.index + 1} of{" "}
                {totalParts}
              </Text>
              <View style={styles.bottomActions}>
                <Pressable
                  onPress={handleVote}
                  hitSlop={8}
                  style={styles.chromeButton}
                  accessibilityLabel={voted ? "Remove vote" : "Vote"}
                >
                  <Star
                    size={20}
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
                  <MessageCircle size={20} color={palette.secondary} />
                </Pressable>
                <Pressable
                  onPress={cycleTheme}
                  hitSlop={8}
                  style={styles.chromeButton}
                  accessibilityLabel="Toggle reading theme"
                >
                  <Sun size={20} color={palette.secondary} />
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
        onClose={() => setCommentsOpen(false)}
      />

      {/* Table of Contents modal */}
      <Modal visible={tocOpen} transparent animationType="slide" onRequestClose={() => setTocOpen(false)}>
        <View style={styles.modalBackdrop}>
          <Pressable style={styles.modalDismiss} onPress={() => setTocOpen(false)} />
          <View style={[styles.tocSheet, { paddingBottom: Math.max(insets.bottom, 12) }]}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Table of Contents</Text>
              <Pressable onPress={() => setTocOpen(false)} hitSlop={10}>
                <X size={20} color={TOKENS.colors.textPrimary} />
              </Pressable>
            </View>
            <FlatList
              data={work?.chapters ?? []}
              keyExtractor={(ch) => ch.id}
              ItemSeparatorComponent={() => <View style={styles.hairline} />}
              ListEmptyComponent={
                <Text style={styles.emptyTocText}>No chapter list available.</Text>
              }
              renderItem={({ item }) => {
                const isCurrent = item.id === chapter?.id;
                const isRead = chapter ? item.index < chapter.index : false;
                const isOffline = downloadedIds.has(item.id);
                return (
                  <Pressable
                    style={({ pressed }) => [styles.tocRow, pressed && styles.tocRowPressed]}
                    onPress={() => goToChapter(item.id)}
                  >
                    <Text
                      style={[
                        styles.tocChapterTitle,
                        isRead && styles.tocChapterRead,
                        isCurrent && styles.tocChapterCurrent,
                      ]}
                      numberOfLines={2}
                    >
                      {item.title}
                    </Text>
                    <View style={styles.tocIcons}>
                      {item.isLocked ? <Lock size={13} color={TOKENS.colors.textMuted} /> : null}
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
  scrollWrap: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: TOKENS.layout.readerHorizontalMargin,
    paddingTop: 24,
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
  pageContainer: {
    flex: 1,
    paddingHorizontal: TOKENS.layout.readerHorizontalMargin,
    paddingVertical: 16,
  },
  pageInner: {
    flex: 1,
  },
  pageInnerContent: {
    flexGrow: 1,
  },
  measureLayer: {
    position: "absolute",
    top: 0,
    left: -10000,
    opacity: 0,
  },
  pageTapLeft: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: "25%",
  },
  pageTapRight: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    width: "25%",
  },
  pageTapCenter: {
    position: "absolute",
    left: "35%",
    right: "35%",
    top: "30%",
    bottom: "30%",
  },
  pageCounter: {
    position: "absolute",
    bottom: 4,
    alignSelf: "center",
    fontSize: 10,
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
    gap: 4,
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
  chromeSpacer: {
    flex: 1,
  },
  bottomBarWrapper: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  readerProgressTrack: {
    height: 3,
    width: "100%",
    backgroundColor: TOKENS.colors.progressTrackLight,
    overflow: "hidden",
  },
  readerProgressFill: {
    height: "100%",
    backgroundColor: TOKENS.colors.completedTeal,
  },
  bottomBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 48,
    paddingHorizontal: 16,
  },
  partIndicator: {
    fontSize: 12,
    fontWeight: "500",
  },
  bottomActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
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
    maxHeight: "75%",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: TOKENS.colors.borderHairline,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
  },
  hairline: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: TOKENS.colors.borderHairline,
  },
  emptyTocText: {
    padding: 24,
    textAlign: "center",
    color: TOKENS.colors.textSecondary,
    fontSize: 13,
  },
  tocRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 10,
  },
  tocRowPressed: {
    backgroundColor: TOKENS.colors.bgSectionBand,
  },
  tocChapterTitle: {
    flex: 1,
    fontSize: 14,
    color: TOKENS.colors.textPrimary,
    lineHeight: 19,
  },
  tocChapterRead: {
    color: TOKENS.colors.textMuted,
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
});
