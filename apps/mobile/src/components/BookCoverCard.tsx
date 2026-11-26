import { useEffect, useState } from "react";
import {
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { Check } from "lucide-react-native";
import type { UnifiedWork } from "@wattpad2017/shared";
import { apiClient } from "../api/client";
import { useConfigStore } from "../store/useConfigStore";
import { TOKENS } from "../theme/tokens";
import { getAo3CoverPalette } from "../utils/format";

export interface BookCoverCardProps {
  work: UnifiedWork;
  localCoverUri?: string | null;
  /** Reading progress 0..1. When > 0 (or showProgressBar), renders the #00B2B2 bar. */
  progress?: number;
  showProgressBar?: boolean;
  /** 2017 default places the teal progress bar directly below the cover. */
  progressPlacement?: "below" | "overlay";
  isDownloaded?: boolean;
  hasUnreadUpdate?: boolean;
  /** Compact mode trims generated cover font sizes for small 40x62 / 56x88 list thumbnails. */
  compact?: boolean;
  width?: number;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  onLongPress?: () => void;
}

const SERIF_FONT = Platform.select({
  ios: "Georgia",
  android: "serif",
  default: "serif",
});

/**
 * Deterministic editorial book cover for AO3 works (coverUrl === null)
 * and offline fallback for Wattpad works lacking a cached cover image.
 */
function GeneratedCoverCard({
  work,
  compact,
  decorative = false,
}: {
  work: UnifiedWork;
  compact: boolean;
  decorative?: boolean;
}) {
  const isAo3 = work.source === "ao3";
  const palette = isAo3
    ? getAo3CoverPalette(work.tags.fandoms, work.id)
    : {
        background: "#D94B16",
        accent: TOKENS.colors.brandOrange,
        text: "#FFFFFF",
        subtext: "rgba(255,255,255,0.86)",
        rule: "rgba(255,255,255,0.34)",
      };

  const primaryFandom = work.tags.fandoms?.[0];

  return (
    <View
      style={[
        styles.generatedRoot,
        { backgroundColor: palette.background },
      ]}
      accessibilityElementsHidden={decorative}
      importantForAccessibility={decorative ? "no-hide-descendants" : "auto"}
    >
      <View
        style={[
          styles.generatedTopBar,
          { backgroundColor: palette.accent },
        ]}
      />

      <View
        style={[
          styles.generatedBody,
          compact ? styles.generatedBodyCompact : undefined,
        ]}
      >
        {!compact && primaryFandom ? (
          <Text
            numberOfLines={1}
            style={[styles.generatedFandom, { color: palette.subtext }]}
          >
            {primaryFandom.toUpperCase()}
          </Text>
        ) : null}

        <Text
          numberOfLines={compact ? 3 : 4}
          style={[
            styles.generatedTitle,
            compact ? styles.generatedTitleCompact : undefined,
            { color: palette.text, fontFamily: SERIF_FONT },
          ]}
        >
          {work.title}
        </Text>

        <View style={[styles.generatedRule, { backgroundColor: palette.rule }]} />

        <Text
          numberOfLines={1}
          style={[
            styles.generatedAuthor,
            compact ? styles.generatedAuthorCompact : undefined,
            { color: palette.subtext },
          ]}
        >
          {work.author.name}
        </Text>
      </View>
    </View>
  );
}

/**
 * 2017 Wattpad 2:3 book cover card (aspectRatio 0.64, 2px radius).
 * Supports local cached covers, direct sanitized Wattpad covers,
 * deterministic AO3 GeneratedCoverCard, flush 3px #FF500A progress bar,
 * offline checkmark badge, and unread chapter dot.
 */
export function BookCoverCard({
  work,
  localCoverUri,
  progress = 0,
  showProgressBar = false,
  progressPlacement = "below",
  isDownloaded = false,
  hasUnreadUpdate = false,
  compact = false,
  width,
  style,
  onPress,
  onLongPress,
}: BookCoverCardProps) {
  const configVersion = useConfigStore((s) => s.configVersion);
  const [localError, setLocalError] = useState(false);
  const [remoteError, setRemoteError] = useState(false);

  useEffect(() => {
    setLocalError(false);
    setRemoteError(false);
  }, [localCoverUri, work.coverUrl, configVersion]);

  const activeImage = (() => {
    if (localCoverUri && !localError) {
      return {
        kind: "local" as const,
        source: { uri: localCoverUri },
      };
    }
    if (work.coverUrl && !remoteError) {
      const req = apiClient.getMediaRequest(work.coverUrl);
      if (req) {
        return {
          kind: "remote" as const,
          source: {
            uri: req.uri,
            headers: req.headers,
          },
        };
      }
    }
    return null;
  })();

  const clampedProgress = Math.max(0, Math.min(1, progress));
  const shouldRenderBar = showProgressBar || clampedProgress > 0;
  const renderOverlayBar = shouldRenderBar && progressPlacement === "overlay";
  const renderBelowBar = shouldRenderBar && progressPlacement === "below";
  const isDecorative = !onPress && !onLongPress;

  const content = (
    <View style={[width !== undefined ? { width } : styles.fullWidth, style]}>
      <View style={styles.frame}>
        {activeImage ? (
          <Image
            source={activeImage.source}
            style={styles.coverImage}
            resizeMode="cover"
            onError={() => {
              if (activeImage.kind === "local") {
                setLocalError(true);
              } else {
                setRemoteError(true);
              }
            }}
          />
        ) : (
          <GeneratedCoverCard
            work={work}
            compact={compact}
            decorative={isDecorative}
          />
        )}

        {/* Subtle AO3 corner badge (16px tall, #990000) */}
        {work.source === "ao3" ? (
          <View
            style={[styles.ao3Pill, compact && styles.ao3PillCompact]}
            accessibilityElementsHidden={isDecorative}
            importantForAccessibility={
              isDecorative ? "no-hide-descendants" : "auto"
            }
          >
            <Text style={[styles.ao3PillText, compact && styles.ao3PillTextCompact]}>
              AO3
            </Text>
          </View>
        ) : null}

        {/* Top-left 8px red notification dot when Updates detects unread chapters */}
        {hasUnreadUpdate ? (
          <View style={styles.unreadDot} importantForAccessibility="no" />
        ) : null}

        {/* Crisp 16px circular offline checkmark */}
        {isDownloaded ? (
          <View
            style={[
              styles.offlineBadge,
              renderOverlayBar ? styles.offlineBadgeWithBar : undefined,
            ]}
            accessibilityLabel="Downloaded offline"
          >
            <Check size={10} color="#FFFFFF" strokeWidth={3} />
          </View>
        ) : null}

        {renderOverlayBar ? (
          <View style={styles.progressTrackOverlay}>
            <View
              style={[
                styles.progressFill,
                { width: `${Math.round(clampedProgress * 100)}%` },
              ]}
            />
          </View>
        ) : null}
      </View>

      {/* Authentic 2017 below-cover #00B2B2 teal reading progress bar */}
      {renderBelowBar ? (
        <View style={styles.progressTrackBelow}>
          <View
            style={[
              styles.progressFill,
              { width: `${Math.round(clampedProgress * 100)}%` },
            ]}
          />
        </View>
      ) : null}
    </View>
  );

  if (onPress || onLongPress) {
    const a11yLabel = `${work.title} by ${work.author.name}${isDownloaded ? ", downloaded offline" : ""}${hasUnreadUpdate ? ", has unread update" : ""}`;
    return (
      <Pressable
        onPress={onPress}
        onLongPress={onLongPress}
        accessibilityRole="button"
        accessibilityLabel={a11yLabel}
      >
        {content}
      </Pressable>
    );
  }

  return content;
}

const styles = StyleSheet.create({
  fullWidth: {
    width: "100%",
  },
  frame: {
    width: "100%",
    aspectRatio: TOKENS.layout.coverAspectRatio,
    borderRadius: TOKENS.radius.cover,
    overflow: "hidden",
    backgroundColor: TOKENS.colors.bgSectionBand,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderCover,
    position: "relative",
  },
  coverImage: {
    width: "100%",
    height: "100%",
  },
  generatedRoot: {
    flex: 1,
    width: "100%",
    height: "100%",
  },
  generatedTopBar: {
    height: 4,
    width: "100%",
  },
  generatedBody: {
    flex: 1,
    paddingHorizontal: 8,
    paddingTop: 18,
    paddingBottom: 10,
    justifyContent: "space-between",
  },
  generatedBodyCompact: {
    paddingHorizontal: 4,
    paddingTop: 12,
    paddingBottom: 6,
  },
  generatedFandom: {
    fontSize: 8,
    fontWeight: "600",
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  generatedTitle: {
    fontSize: 12,
    fontWeight: "700",
    lineHeight: 15,
  },
  generatedTitleCompact: {
    fontSize: 9,
    lineHeight: 11,
  },
  generatedRule: {
    height: 1,
    width: "42%",
    marginVertical: 4,
  },
  generatedAuthor: {
    fontSize: 10,
    fontWeight: "500",
  },
  generatedAuthorCompact: {
    fontSize: 8,
  },
  ao3Pill: {
    position: "absolute",
    top: 4,
    right: 4,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 2,
    backgroundColor: TOKENS.colors.ao3Crimson,
    alignItems: "center",
    justifyContent: "center",
  },
  ao3PillCompact: {
    top: 2,
    right: 2,
    height: 13,
    paddingHorizontal: 3,
  },
  ao3PillText: {
    color: "#FFFFFF",
    fontSize: 9,
    fontWeight: "700",
    letterSpacing: 0.4,
  },
  ao3PillTextCompact: {
    fontSize: 7,
  },
  unreadDot: {
    position: "absolute",
    top: 5,
    left: 5,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: TOKENS.colors.notificationRed,
    borderWidth: 1,
    borderColor: "#FFFFFF",
  },
  offlineBadge: {
    position: "absolute",
    right: 4,
    bottom: 4,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: TOKENS.colors.offlineBadgeBg,
    borderWidth: 1,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  offlineBadgeWithBar: {
    bottom: 6,
  },
  progressTrackOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: TOKENS.layout.progressBarHeight,
    backgroundColor: "rgba(0, 0, 0, 0.22)",
  },
  progressTrackBelow: {
    width: "100%",
    height: 3.5,
    marginTop: 4,
    backgroundColor: TOKENS.colors.progressTrack,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    backgroundColor: TOKENS.colors.completedTeal,
  },
});
