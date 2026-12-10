import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Easing,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type ViewInstance,
} from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { ChevronLeft, ChevronRight, ChevronUp } from "lucide-react-native";
import { TOKENS, type ReaderPalette, type ReaderThemeKey } from "../theme/tokens";
import {
  DUO_ANIMATION_CONFIG,
  computeDragProgress,
  getDuoThemeVisuals,
  resolvePagingTapAction,
  shouldCapturePagingDrag,
  shouldCommitPagingDrag,
  type PagingDirection,
} from "../utils/pagingInteraction";

type TransitionTarget =
  | { kind: "page"; index: number }
  | { kind: "chapter"; direction: PagingDirection }
  | { kind: "boundary" };

interface ActiveTransition {
  fromIndex: number;
  target: TransitionTarget;
  direction: PagingDirection;
  interactive: boolean;
  committing?: boolean;
}

export interface ReaderPagingStageProps {
  chapterKey: string;
  pageIndex: number;
  pageCount: number;
  isReady: boolean;
  isEmptyChapter: boolean;
  hasPrevChapter: boolean;
  hasNextChapter: boolean;
  chapterUnitLabel: "Chapter" | "Part";
  theme: ReaderThemeKey;
  oledNight: boolean;
  palette: ReaderPalette;
  horizontalPaddingLeft: number;
  horizontalPaddingRight: number;
  topPadding: number;
  bottomInset: number;
  chromeVisible: boolean;
  edgeTapsEnabled: boolean;
  renderPageContent: (targetPageIndex: number) => ReactNode;
  renderEmptyContent: () => ReactNode;
  measurementLayer: ReactNode;
  onViewportLayout: (width: number, height: number) => void;
  onPageChange: (nextPageIndex: number) => void;
  onNavigateChapter: (direction: PagingDirection) => void;
  onToggleChrome: () => void;
  onDismissChrome: () => void;
  onOpenSettings: () => void;
}

export function ReaderPagingStage({
  chapterKey,
  pageIndex,
  pageCount,
  isReady,
  isEmptyChapter,
  hasPrevChapter,
  hasNextChapter,
  chapterUnitLabel,
  theme,
  oledNight,
  palette,
  horizontalPaddingLeft,
  horizontalPaddingRight,
  topPadding,
  bottomInset,
  chromeVisible,
  edgeTapsEnabled,
  renderPageContent,
  renderEmptyContent,
  measurementLayer,
  onViewportLayout,
  onPageChange,
  onNavigateChapter,
  onToggleChrome,
  onDismissChrome,
  onOpenSettings,
}: ReaderPagingStageProps) {
  const [reduceMotion, setReduceMotion] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [transition, setTransition] = useState<ActiveTransition | null>(null);

  const progress = useRef(new Animated.Value(0)).current;
  const progressNumRef = useRef(0);
  const stageRef = useRef<ViewInstance>(null);
  const stageOffsetRef = useRef({ x: 0, y: 0 });
  const stageSizeRef = useRef({ width: 0, height: 0 });
  const transitionRef = useRef<ActiveTransition | null>(null);
  const suppressNextTapRef = useRef(false);
  const suppressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Latest-prop refs so PanResponder handlers never read stale closures.
  const pageIndexRef = useRef(pageIndex);
  const pageCountRef = useRef(pageCount);
  const isReadyRef = useRef(isReady);
  const isEmptyChapterRef = useRef(isEmptyChapter);
  const hasPrevChapterRef = useRef(hasPrevChapter);
  const hasNextChapterRef = useRef(hasNextChapter);
  const chromeVisibleRef = useRef(chromeVisible);
  const edgeTapsEnabledRef = useRef(edgeTapsEnabled);
  const reduceMotionRef = useRef(reduceMotion);
  const onPageChangeRef = useRef(onPageChange);
  const onNavigateChapterRef = useRef(onNavigateChapter);
  const onDismissChromeRef = useRef(onDismissChrome);

  pageIndexRef.current = pageIndex;
  pageCountRef.current = pageCount;
  isReadyRef.current = isReady;
  isEmptyChapterRef.current = isEmptyChapter;
  hasPrevChapterRef.current = hasPrevChapter;
  hasNextChapterRef.current = hasNextChapter;
  chromeVisibleRef.current = chromeVisible;
  edgeTapsEnabledRef.current = edgeTapsEnabled;
  reduceMotionRef.current = reduceMotion;
  onPageChangeRef.current = onPageChange;
  onNavigateChapterRef.current = onNavigateChapter;
  onDismissChromeRef.current = onDismissChrome;

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setReduceMotion(Boolean(enabled));
      })
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      (enabled) => setReduceMotion(Boolean(enabled)),
    );
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (suppressTimerRef.current) clearTimeout(suppressTimerRef.current);
      progress.stopAnimation();
    };
  }, [progress]);

  // Clear any in-flight page transition when switching chapters or re-measuring.
  useEffect(() => {
    progress.stopAnimation();
    progress.setValue(0);
    progressNumRef.current = 0;
    transitionRef.current = null;
    setTransition(null);
  }, [chapterKey, isReady, progress]);

  // Reset animated progress synchronously once React commits the resting state.
  useLayoutEffect(() => {
    if (transition === null) {
      progress.setValue(0);
      progressNumRef.current = 0;
    }
  }, [transition, progress]);

  const visuals = useMemo(
    () => getDuoThemeVisuals(theme, oledNight),
    [theme, oledNight],
  );

  const resolveTarget = useCallback(
    (fromIdx: number, direction: PagingDirection): TransitionTarget => {
      if (direction === "next") {
        if (!isEmptyChapterRef.current && fromIdx < pageCountRef.current - 1) {
          return { kind: "page", index: fromIdx + 1 };
        }
        if (hasNextChapterRef.current) {
          return { kind: "chapter", direction: "next" };
        }
        return { kind: "boundary" };
      }
      if (!isEmptyChapterRef.current && fromIdx > 0) {
        return { kind: "page", index: fromIdx - 1 };
      }
      if (hasPrevChapterRef.current) {
        return { kind: "chapter", direction: "prev" };
      }
      return { kind: "boundary" };
    },
    [],
  );

  const commitTransitionTarget = useCallback((target: TransitionTarget) => {
    if (target.kind === "page") {
      onPageChangeRef.current(target.index);
      transitionRef.current = null;
      setTransition(null);
      return;
    }
    if (target.kind === "chapter") {
      onNavigateChapterRef.current(target.direction);
      return;
    }
    transitionRef.current = null;
    setTransition(null);
  }, []);

  const triggerTurn = useCallback(
    (direction: PagingDirection) => {
      if (chromeVisibleRef.current) {
        onDismissChromeRef.current();
        return;
      }
      if (!isReadyRef.current) return;

      let baseIndex = pageIndexRef.current;
      const inFlight = transitionRef.current;
      if (inFlight) {
        progress.stopAnimation();
        if (
          (!inFlight.interactive || inFlight.committing) &&
          inFlight.target.kind === "page"
        ) {
          baseIndex = inFlight.target.index;
          onPageChangeRef.current(baseIndex);
        }
      }

      const target = resolveTarget(baseIndex, direction);
      if (target.kind === "boundary") {
        transitionRef.current = null;
        setTransition(null);
        return;
      }

      if (reduceMotionRef.current) {
        transitionRef.current = null;
        setTransition(null);
        if (target.kind === "page") {
          onPageChangeRef.current(target.index);
        } else {
          onNavigateChapterRef.current(target.direction);
        }
        return;
      }

      const nextTransition: ActiveTransition = {
        fromIndex: baseIndex,
        target,
        direction,
        interactive: false,
      };
      transitionRef.current = nextTransition;
      progress.setValue(0);
      progressNumRef.current = 0;
      setTransition(nextTransition);

      Animated.timing(progress, {
        toValue: 1,
        duration: DUO_ANIMATION_CONFIG.durationMs,
        easing: Easing.bezier(0.22, 1, 0.36, 1),
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (!finished) return;
        commitTransitionTarget(target);
      });
    },
    [commitTransitionTarget, progress, resolveTarget],
  );

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gesture) =>
          !chromeVisibleRef.current &&
          isReadyRef.current &&
          shouldCapturePagingDrag(gesture.dx, gesture.dy),
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (_, gesture) => {
          progress.stopAnimation();
          const direction: PagingDirection = gesture.dx < 0 ? "next" : "prev";
          const fromIndex = pageIndexRef.current;
          const target = resolveTarget(fromIndex, direction);
          const nextTransition: ActiveTransition = {
            fromIndex,
            target,
            direction,
            interactive: true,
          };
          transitionRef.current = nextTransition;
          const initialProgress = computeDragProgress(
            gesture.dx,
            stageSizeRef.current.width,
            target.kind !== "boundary",
          );
          progress.setValue(initialProgress);
          progressNumRef.current = initialProgress;
          setTransition(nextTransition);
        },
        onPanResponderMove: (_, gesture) => {
          let active = transitionRef.current;
          const direction: PagingDirection =
            Math.abs(gesture.dx) <= 4 && active
              ? active.direction
              : gesture.dx < 0
                ? "next"
                : "prev";
          if (!active || active.direction !== direction) {
            const fromIndex = pageIndexRef.current;
            const target = resolveTarget(fromIndex, direction);
            active = {
              fromIndex,
              target,
              direction,
              interactive: true,
            };
            transitionRef.current = active;
            setTransition(active);
          }
          const alignedDx =
            active.direction === "next"
              ? Math.min(0, gesture.dx)
              : Math.max(0, gesture.dx);
          const nextP = computeDragProgress(
            alignedDx,
            stageSizeRef.current.width,
            active.target.kind !== "boundary",
          );
          progress.setValue(nextP);
          progressNumRef.current = nextP;
        },
        onPanResponderRelease: (_, gesture) => {
          suppressNextTapRef.current = true;
          if (suppressTimerRef.current) clearTimeout(suppressTimerRef.current);
          suppressTimerRef.current = setTimeout(() => {
            suppressNextTapRef.current = false;
          }, 150);

          const active = transitionRef.current;
          if (!active) return;
          const currentP = progressNumRef.current;
          const canTurn = active.target.kind !== "boundary";
          const shouldCommit = shouldCommitPagingDrag(
            currentP,
            gesture.vx,
            active.direction,
            canTurn,
          );

          if (shouldCommit) {
            if (reduceMotionRef.current) {
              commitTransitionTarget(active.target);
              return;
            }
            active.committing = true;
            const remainingMs = Math.max(
              140,
              Math.round((1 - currentP) * 260),
            );
            Animated.timing(progress, {
              toValue: 1,
              duration: remainingMs,
              easing: Easing.bezier(0.22, 1, 0.36, 1),
              useNativeDriver: true,
            }).start(({ finished }) => {
              if (!finished) return;
              commitTransitionTarget(active.target);
            });
            return;
          }

          if (reduceMotionRef.current) {
            transitionRef.current = null;
            setTransition(null);
            return;
          }
          const cancelMs = Math.max(
            110,
            Math.round(currentP * DUO_ANIMATION_CONFIG.cancelDurationMs),
          );
          Animated.timing(progress, {
            toValue: 0,
            duration: cancelMs,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }).start(({ finished }) => {
            if (!finished) return;
            transitionRef.current = null;
            setTransition(null);
          });
        },
        onPanResponderTerminate: () => {
          const active = transitionRef.current;
          if (!active) return;
          if (reduceMotionRef.current) {
            progress.setValue(0);
            progressNumRef.current = 0;
            transitionRef.current = null;
            setTransition(null);
            return;
          }
          const currentP = progressNumRef.current;
          Animated.timing(progress, {
            toValue: 0,
            duration: Math.max(
              110,
              Math.round(currentP * DUO_ANIMATION_CONFIG.cancelDurationMs),
            ),
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }).start(({ finished }) => {
            if (!finished) return;
            transitionRef.current = null;
            setTransition(null);
          });
        },
      }),
    [commitTransitionTarget, progress, resolveTarget],
  );

  const handleStageLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    stageSizeRef.current = { width, height };
    setStageSize((prev) =>
      prev.width === width && prev.height === height ? prev : { width, height },
    );
    stageRef.current?.measureInWindow((wx, wy) => {
      if (Number.isFinite(wx) && Number.isFinite(wy)) {
        stageOffsetRef.current = { x: wx, y: wy };
      }
    });
  }, []);

  const handleInnerMeasureLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      onViewportLayout(width, height);
    },
    [onViewportLayout],
  );

  const handleTap = useCallback(
    (event: GestureResponderEvent) => {
      if (suppressNextTapRef.current) {
        suppressNextTapRef.current = false;
        return;
      }
      const { pageX, pageY } = event.nativeEvent;
      const dispatchTap = (offsetX: number, offsetY: number) => {
        const x = pageX - offsetX;
        const y = pageY - offsetY;
        const action = resolvePagingTapAction({
          x,
          y,
          width: stageSizeRef.current.width || 360,
          height: stageSizeRef.current.height || 640,
          chromeVisible: chromeVisibleRef.current,
          edgeTapsEnabled: edgeTapsEnabledRef.current,
        });
        switch (action) {
          case "dismissChrome":
            onDismissChrome();
            break;
          case "toggleChrome":
            onToggleChrome();
            break;
          case "prev":
            triggerTurn("prev");
            break;
          case "next":
            triggerTurn("next");
            break;
        }
      };

      if (stageRef.current?.measureInWindow) {
        stageRef.current.measureInWindow((wx, wy) => {
          if (Number.isFinite(wx) && Number.isFinite(wy)) {
            stageOffsetRef.current = { x: wx, y: wy };
          }
          dispatchTap(stageOffsetRef.current.x, stageOffsetRef.current.y);
        });
        return;
      }
      dispatchTap(stageOffsetRef.current.x, stageOffsetRef.current.y);
    },
    [onDismissChrome, onToggleChrome, triggerTurn],
  );

  const pageCardPaddingStyle = {
    paddingLeft: horizontalPaddingLeft,
    paddingRight: horizontalPaddingRight,
    paddingTop: topPadding,
    paddingBottom: 10,
  };

  const canGoPrev =
    isReady && ((!isEmptyChapter && pageIndex > 0) || hasPrevChapter);
  const canGoNext =
    isReady &&
    ((!isEmptyChapter && pageIndex < Math.max(1, pageCount) - 1) ||
      hasNextChapter);

  const renderAnimatedTransition = (active: ActiveTransition) => {
    const w = Math.max(stageSize.width, 320);
    const sign = active.direction === "next" ? 1 : -1;

    const outgoingStyle = reduceMotion
      ? {
          opacity: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [1, 0],
          }),
        }
      : {
          transform: [
            { perspective: DUO_ANIMATION_CONFIG.perspective },
            {
              translateX: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [0, -sign * w * DUO_ANIMATION_CONFIG.outgoingShiftRatio],
              }),
            },
            {
              scale: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [1, DUO_ANIMATION_CONFIG.outgoingScaleEnd],
              }),
            },
            {
              rotateY: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [
                  "0deg",
                  `${-sign * DUO_ANIMATION_CONFIG.outgoingRotateDeg}deg`,
                ],
              }),
            },
          ],
          opacity: progress.interpolate({
            inputRange: [0, 0.15, 0.72, 1],
            outputRange: [1, 0.96, 0.14, 0],
          }),
        };

    const incomingStyle = reduceMotion
      ? {
          opacity: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [0, 1],
          }),
        }
      : {
          transform: [
            { perspective: DUO_ANIMATION_CONFIG.perspective },
            {
              translateX: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [sign * w * DUO_ANIMATION_CONFIG.incomingShiftRatio, 0],
              }),
            },
            {
              scale: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [DUO_ANIMATION_CONFIG.incomingScaleStart, 1],
              }),
            },
            {
              rotateY: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [
                  `${sign * DUO_ANIMATION_CONFIG.incomingRotateDeg}deg`,
                  "0deg",
                ],
              }),
            },
          ],
          opacity: progress.interpolate({
            inputRange: [0, 0.14, 0.82, 1],
            outputRange: [0, 0.15, 0.96, 1],
          }),
        };

    const outgoingFrostOpacity = progress.interpolate({
      inputRange: [0, 0.55, 1],
      outputRange: [0, 0.78, 0.92],
    });

    const incomingFrostOpacity = progress.interpolate({
      inputRange: [0, 0.25, 0.85, 1],
      outputRange: [0.75, 0.58, 0.08, 0],
    });

    const shadowOpacity = progress.interpolate({
      inputRange: [0, 0.35, 0.9, 1],
      outputRange: [0, 0.75, 1, 0.65],
    });

    const sheenWidth = w * 0.48;
    const sheenTranslateX = progress.interpolate({
      inputRange: [0, 1],
      outputRange: [sign * w * 0.55, -sign * w * 0.55],
    });
    const sheenOpacity = progress.interpolate({
      inputRange: [0, 0.42, 0.85, 1],
      outputRange: [0, 1, 0.25, 0],
    });

    return (
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        {/* Layer 1: Outgoing page folding into frosted depth */}
        <Animated.View
          style={[
            styles.animatedPageLayer,
            { backgroundColor: palette.bg },
            pageCardPaddingStyle,
            outgoingStyle,
          ]}
        >
          <View style={styles.animatedContentClip}>
            {isEmptyChapter
              ? renderEmptyContent()
              : renderPageContent(active.fromIndex)}
          </View>
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: visuals.frostColor, opacity: outgoingFrostOpacity },
            ]}
          />
          <Animated.View
            style={[StyleSheet.absoluteFill, { opacity: shadowOpacity }]}
          >
            <Svg width="100%" height="100%">
              <Defs>
                <LinearGradient
                  id="duo-hinge-shadow"
                  x1={sign > 0 ? "0%" : "100%"}
                  y1="0%"
                  x2={sign > 0 ? "70%" : "30%"}
                  y2="0%"
                >
                  <Stop
                    offset="0%"
                    stopColor={visuals.shadowColor}
                    stopOpacity={visuals.shadowPeakOpacity}
                  />
                  <Stop
                    offset="100%"
                    stopColor={visuals.shadowColor}
                    stopOpacity={0}
                  />
                </LinearGradient>
              </Defs>
              <Rect width="100%" height="100%" fill="url(#duo-hinge-shadow)" />
            </Svg>
          </Animated.View>
        </Animated.View>

        {/* Layer 2: Incoming page (or chapter card) unfolding into focus */}
        {active.target.kind !== "boundary" ? (
          <Animated.View
            style={[
              styles.animatedPageLayer,
              { backgroundColor: palette.bg },
              pageCardPaddingStyle,
              incomingStyle,
            ]}
          >
            <View style={styles.animatedContentClip}>
              {active.target.kind === "page" ? (
                renderPageContent(active.target.index)
              ) : (
                <View style={styles.chapterPreviewCard}>
                  <View
                    style={[
                      styles.chapterPreviewBadge,
                      {
                        backgroundColor: palette.noteBg,
                        borderColor: palette.border,
                      },
                    ]}
                  >
                    {active.target.direction === "prev" ? (
                      <ChevronLeft size={20} color={TOKENS.colors.brandOrange} />
                    ) : null}
                    <Text
                      style={[
                        styles.chapterPreviewTitle,
                        { color: palette.text },
                      ]}
                    >
                      {active.target.direction === "next"
                        ? `Next ${chapterUnitLabel}`
                        : `Previous ${chapterUnitLabel}`}
                    </Text>
                    {active.target.direction === "next" ? (
                      <ChevronRight size={20} color={TOKENS.colors.brandOrange} />
                    ) : null}
                  </View>
                  <Text
                    style={[
                      styles.chapterPreviewSubtitle,
                      { color: palette.secondary },
                    ]}
                  >
                    {active.interactive ? "Release to continue" : "Opening…"}
                  </Text>
                </View>
              )}
            </View>
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                {
                  backgroundColor: visuals.frostColor,
                  opacity: incomingFrostOpacity,
                },
              ]}
            />
          </Animated.View>
        ) : null}

        {/* Layer 3: Sweeping specular glass sheen & hinge highlight */}
        {!reduceMotion ? (
          <Animated.View
            style={[
              styles.sheenLayer,
              {
                width: sheenWidth,
                left: (w - sheenWidth) / 2,
                opacity: sheenOpacity,
                transform: [{ translateX: sheenTranslateX }],
              },
            ]}
          >
            <Svg width="100%" height="100%">
              <Defs>
                <LinearGradient
                  id="duo-specular-sheen"
                  x1="0%"
                  y1="0%"
                  x2="100%"
                  y2="0%"
                >
                  <Stop offset="0%" stopColor={visuals.sheenColor} stopOpacity={0} />
                  <Stop
                    offset="48%"
                    stopColor={visuals.sheenColor}
                    stopOpacity={visuals.sheenPeakOpacity}
                  />
                  <Stop
                    offset="52%"
                    stopColor={visuals.creaseColor}
                    stopOpacity={visuals.sheenPeakOpacity}
                  />
                  <Stop offset="100%" stopColor={visuals.sheenColor} stopOpacity={0} />
                </LinearGradient>
              </Defs>
              <Rect width="100%" height="100%" fill="url(#duo-specular-sheen)" />
            </Svg>
          </Animated.View>
        ) : null}
      </View>
    );
  };

  return (
    <View style={styles.root}>
      {/* Main paging viewport (fixed flex:1 height regardless of chrome overlay) */}
      <View
        ref={stageRef}
        style={styles.stageViewport}
        onLayout={handleStageLayout}
        {...panResponder.panHandlers}
      >
        {/* Static invisible bounds box to measure exact text width & page height */}
        <View
          style={[StyleSheet.absoluteFill, pageCardPaddingStyle]}
          pointerEvents="none"
        >
          <View style={styles.measureFill} onLayout={handleInnerMeasureLayout} />
        </View>

        {!isReady ? (
          <View style={[styles.loadingCenter, pageCardPaddingStyle]}>
            <ActivityIndicator color={TOKENS.colors.brandOrange} />
          </View>
        ) : transition ? (
          renderAnimatedTransition(transition)
        ) : (
          <View style={[styles.restingPage, pageCardPaddingStyle]}>
            <ScrollView
              key={`page-${chapterKey}-${pageIndex}`}
              style={styles.pageInner}
              contentContainerStyle={styles.pageInnerContent}
              bounces={false}
              alwaysBounceVertical={false}
              showsVerticalScrollIndicator={false}
            >
              <Pressable style={styles.pagePressInner} onPress={handleTap}>
                {isEmptyChapter
                  ? renderEmptyContent()
                  : renderPageContent(pageIndex)}
              </Pressable>
            </ScrollView>
          </View>
        )}

        {measurementLayer}
      </View>

      {/* Always-accessible slim bottom paging dock (opacity-toggled to keep viewport height constant) */}
      <View
        style={[
          styles.dock,
          {
            backgroundColor: palette.bg,
            borderTopColor: palette.border,
            paddingBottom: Math.max(bottomInset, 6),
            opacity: chromeVisible ? 0 : 1,
          },
        ]}
        pointerEvents={chromeVisible ? "none" : "auto"}
        accessibilityElementsHidden={chromeVisible}
        importantForAccessibility={chromeVisible ? "no-hide-descendants" : "auto"}
      >
        <Pressable
          onPress={onToggleChrome}
          hitSlop={6}
          style={styles.dockOptionsBtn}
          accessibilityRole="button"
          accessibilityLabel="Open reader options"
        >
          <ChevronUp size={15} color={palette.secondary} />
          <Text style={[styles.dockOptionsLabel, { color: palette.secondary }]}>
            Options
          </Text>
        </Pressable>

        <View style={styles.dockCenterCluster}>
          <Pressable
            onPress={() => triggerTurn("prev")}
            disabled={!canGoPrev}
            hitSlop={6}
            style={styles.dockNavBtn}
            accessibilityRole="button"
            accessibilityLabel={
              pageIndex > 0
                ? "Previous page"
                : `Previous ${chapterUnitLabel.toLowerCase()}`
            }
            accessibilityState={{ disabled: !canGoPrev }}
          >
            <ChevronLeft
              size={19}
              color={canGoPrev ? palette.text : palette.border}
            />
          </Pressable>

          <Pressable
            onPress={onToggleChrome}
            hitSlop={6}
            style={styles.dockCounterBtn}
            accessibilityRole="button"
            accessibilityLabel={`Page ${pageIndex + 1} of ${Math.max(1, pageCount)}, open reader options`}
          >
            <Text style={[styles.dockCounterText, { color: palette.secondary }]}>
              {pageIndex + 1} / {Math.max(1, pageCount)}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => triggerTurn("next")}
            disabled={!canGoNext}
            hitSlop={6}
            style={styles.dockNavBtn}
            accessibilityRole="button"
            accessibilityLabel={
              pageIndex < Math.max(1, pageCount) - 1
                ? "Next page"
                : `Next ${chapterUnitLabel.toLowerCase()}`
            }
            accessibilityState={{ disabled: !canGoNext }}
          >
            <ChevronRight
              size={19}
              color={canGoNext ? palette.text : palette.border}
            />
          </Pressable>
        </View>

        <Pressable
          onPress={onOpenSettings}
          hitSlop={6}
          style={styles.dockSettingsBtn}
          accessibilityRole="button"
          accessibilityLabel="Reading settings"
        >
          <Text style={[styles.dockAaLabel, { color: palette.text }]}>Aa</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  stageViewport: {
    flex: 1,
    overflow: "hidden",
  },
  measureFill: {
    flex: 1,
  },
  loadingCenter: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  restingPage: {
    flex: 1,
  },
  pageInner: {
    flex: 1,
  },
  pageInnerContent: {
    flexGrow: 1,
  },
  pagePressInner: {
    flexGrow: 1,
    width: "100%",
  },
  animatedPageLayer: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backfaceVisibility: "hidden",
  },
  animatedContentClip: {
    flex: 1,
    overflow: "hidden",
  },
  sheenLayer: {
    position: "absolute",
    top: 0,
    bottom: 0,
  },
  chapterPreviewCard: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  chapterPreviewBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
  },
  chapterPreviewTitle: {
    fontSize: 15,
    fontWeight: "600",
  },
  chapterPreviewSubtitle: {
    fontSize: 12,
  },
  dock: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 4,
    paddingHorizontal: 12,
    minHeight: 42,
  },
  dockOptionsBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minHeight: 38,
    paddingHorizontal: 6,
  },
  dockOptionsLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
  dockCenterCluster: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  dockNavBtn: {
    minWidth: 36,
    minHeight: 38,
    alignItems: "center",
    justifyContent: "center",
  },
  dockCounterBtn: {
    minHeight: 38,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  dockCounterText: {
    fontSize: 12,
    fontWeight: "600",
    minWidth: 46,
    textAlign: "center",
  },
  dockSettingsBtn: {
    minWidth: 40,
    minHeight: 38,
    alignItems: "flex-end",
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  dockAaLabel: {
    fontSize: 15,
    fontWeight: "600",
  },
});
