import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { RefreshCw, Sparkles, X } from "lucide-react-native";
import {
  stripHtmlToText,
  type UnifiedWork,
  type WorkId,
} from "@wattpad2017/shared";
import type { RecommendedWork, TasteChip } from "../recommendations/engine";
import { TOKENS } from "../theme/tokens";
import { formatCompactCount } from "../utils/format";
import { normalizeSearchText } from "../utils/searchHelpers";
import { BookCoverCard } from "./BookCoverCard";
import { StatRow } from "./StatRow";

export interface ForYouSectionProps {
  items: readonly RecommendedWork[];
  tasteChips: readonly TasteChip[];
  signalStrength: "none" | "light" | "rich";
  libraryCount: number;
  isLoading: boolean;
  isRefreshing: boolean;
  warnings?: readonly string[];
  errorMessage?: string | null;
  lastDismissed?: { workId: WorkId; title: string } | null;
  onPressWork: (work: UnifiedWork) => void;
  onDismissWork: (work: UnifiedWork) => void;
  onUndoDismiss: (workId: WorkId) => void;
  onRefresh: () => void;
  onPressTasteChip: (chip: TasteChip) => void;
  onOpenBrowse?: () => void;
}

const DEFAULT_VISIBLE_COUNT = 4;

function getPreviewTags(
  work: UnifiedWork,
  matchedTags: readonly string[],
): string[] {
  const combined = [
    ...(work.tags.relationships ?? []),
    ...work.tags.freeform,
  ];
  const matchedSet = new Set(matchedTags.map((t) => normalizeSearchText(t)));
  const prioritized = [
    ...combined.filter((t) => matchedSet.has(normalizeSearchText(t))),
    ...combined.filter((t) => !matchedSet.has(normalizeSearchText(t))),
  ];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const tag of prioritized) {
    const norm = normalizeSearchText(tag);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(tag);
    if (out.length >= 3) break;
  }
  return out;
}

export function ForYouSection({
  items,
  tasteChips,
  signalStrength,
  libraryCount,
  isLoading,
  isRefreshing,
  warnings,
  errorMessage,
  lastDismissed,
  onPressWork,
  onDismissWork,
  onUndoDismiss,
  onRefresh,
  onPressTasteChip,
  onOpenBrowse,
}: ForYouSectionProps) {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (items.length <= DEFAULT_VISIBLE_COUNT && expanded) {
      setExpanded(false);
    }
  }, [items.length, expanded]);

  const subtitle =
    signalStrength === "rich"
      ? `Tailored from ${libraryCount} stories in your library`
      : signalStrength === "light"
        ? "Tailored from your recent reading & searches"
        : "Seeded from your pinned fandoms & top picks";

  const visibleItems = expanded
    ? items
    : items.slice(0, DEFAULT_VISIBLE_COUNT);
  const hiddenCount = Math.max(0, items.length - DEFAULT_VISIBLE_COUNT);

  return (
    <View style={styles.container}>
      {/* Classic 2017 flat zone banner with teal accent */}
      <View style={styles.banner}>
        <View style={styles.bannerLeft}>
          <View style={styles.iconBadge}>
            <Sparkles size={16} color="#FFFFFF" />
          </View>
          <View style={styles.titleCol}>
            <Text style={styles.bannerTitle} accessibilityRole="header">
              For You
            </Text>
            <Text style={styles.bannerSubtitle} numberOfLines={1}>
              {subtitle}
            </Text>
          </View>
        </View>
        <Pressable
          style={({ pressed }) => [
            styles.refreshBtn,
            isRefreshing && styles.refreshBtnDisabled,
            pressed && !isRefreshing && styles.pressed,
          ]}
          onPress={onRefresh}
          disabled={isRefreshing}
          accessibilityRole="button"
          accessibilityLabel="Refresh For You recommendations"
          accessibilityState={{ disabled: isRefreshing }}
        >
          <RefreshCw size={13} color={TOKENS.colors.tealDark} />
          <Text style={styles.refreshBtnText}>REFRESH</Text>
        </Pressable>
      </View>

      {/* Cold-start hint bar when user has no reading/search history yet */}
      {signalStrength === "none" && onOpenBrowse ? (
        <View style={styles.coldStartBar}>
          <Text style={styles.coldStartText} numberOfLines={2}>
            Read or save stories to sharpen your picks
          </Text>
          <Pressable
            style={({ pressed }) => [
              styles.pinFandomsBtn,
              pressed && styles.pressed,
            ]}
            onPress={onOpenBrowse}
            accessibilityRole="button"
            accessibilityLabel="Pin fandoms in Browse"
          >
            <Text style={styles.pinFandomsBtnText}>PIN FANDOMS</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Taste profile chips */}
      {tasteChips.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipStripContent}
          style={styles.chipStrip}
        >
          {tasteChips.map((chip) => (
            <Pressable
              key={`${chip.kind}:${chip.label}`}
              style={({ pressed }) => [
                styles.tasteChip,
                pressed && styles.pressed,
              ]}
              onPress={() => onPressTasteChip(chip)}
              accessibilityRole="button"
              accessibilityLabel={`Explore ${chip.label}`}
            >
              <Text style={styles.tasteChipText} numberOfLines={1}>
                {chip.label}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

      {/* Undo dismiss bar */}
      {lastDismissed ? (
        <View style={styles.undoBar}>
          <Text style={styles.undoText} numberOfLines={1}>
            Hidden &ldquo;{lastDismissed.title}&rdquo;
          </Text>
          <Pressable
            onPress={() => onUndoDismiss(lastDismissed.workId)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Undo hiding ${lastDismissed.title}`}
            style={styles.undoBtn}
          >
            <Text style={styles.undoBtnText}>UNDO</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Optional subtle warnings */}
      {warnings && warnings.length > 0 ? (
        <View style={styles.warningBar}>
          <Text style={styles.warningText}>{warnings.join(" • ")}</Text>
        </View>
      ) : null}

      {/* Main body states */}
      {isLoading && items.length === 0 ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator color={TOKENS.colors.completedTeal} />
          <Text style={styles.loadingText}>Finding fics for you…</Text>
        </View>
      ) : items.length === 0 && errorMessage ? (
        <View style={styles.emptyBox}>
          <Text style={styles.errorText}>{errorMessage}</Text>
          <Pressable
            style={({ pressed }) => [
              styles.retryBtn,
              pressed && styles.pressed,
            ]}
            onPress={onRefresh}
            accessibilityRole="button"
          >
            <Text style={styles.retryBtnText}>RETRY</Text>
          </Pressable>
        </View>
      ) : items.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>
            No new picks right now — try refreshing or switching source.
          </Text>
          <Pressable
            style={({ pressed }) => [
              styles.retryBtn,
              pressed && styles.pressed,
            ]}
            onPress={onRefresh}
            accessibilityRole="button"
          >
            <Text style={styles.retryBtnText}>REFRESH</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.listSurface}>
          {isRefreshing ? (
            <View style={styles.refreshingBar}>
              <ActivityIndicator
                size="small"
                color={TOKENS.colors.completedTeal}
              />
              <Text style={styles.refreshingText}>Updating your picks…</Text>
            </View>
          ) : null}

          {visibleItems.map((rec, idx) => (
            <View key={rec.work.id}>
              {idx > 0 ? <View style={styles.hairline} /> : null}
              <ForYouCard
                item={rec}
                onPress={() => onPressWork(rec.work)}
                onDismiss={() => onDismissWork(rec.work)}
              />
            </View>
          ))}

          {hiddenCount > 0 || expanded ? (
            <Pressable
              style={({ pressed }) => [
                styles.showMoreBtn,
                pressed && styles.pressed,
              ]}
              onPress={() => setExpanded((prev) => !prev)}
              accessibilityRole="button"
              accessibilityLabel={
                expanded
                  ? "Show fewer recommendations"
                  : `Show ${hiddenCount} more recommendations`
              }
            >
              <Text style={styles.showMoreText}>
                {expanded
                  ? "SHOW FEWER"
                  : `SHOW MORE PICKS (${hiddenCount})`}
              </Text>
            </Pressable>
          ) : null}
        </View>
      )}

      <View style={styles.zoneDividerBand} />
    </View>
  );
}

function ForYouCard({
  item,
  onPress,
  onDismiss,
}: {
  item: RecommendedWork;
  onPress: () => void;
  onDismiss: () => void;
}) {
  const { work, reason, matchedTags } = item;
  const isAo3 = work.source === "ao3";
  const preview = stripHtmlToText(work.summary);
  const previewTags = getPreviewTags(work, matchedTags);
  const matchedNormSet = new Set(
    matchedTags.map((t) => normalizeSearchText(t)),
  );
  const primaryFandom = work.tags.fandoms?.[0];

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        pressed && styles.cardPressed,
      ]}
      accessibilityRole="button"
      accessibilityLabel={`${work.title} by ${work.author.name}. ${reason}`}
    >
      <BookCoverCard work={work} width={68} compact />
      <View style={styles.cardBody}>
        <View style={styles.cardMetaTop}>
          <View style={styles.cardMetaBadges}>
            <View
              style={[
                styles.sourceBadge,
                isAo3 ? styles.sourceBadgeAo3 : styles.sourceBadgeWp,
              ]}
            >
              <Text style={styles.sourceBadgeText}>
                {isAo3 ? "AO3" : "WATTPAD"}
              </Text>
            </View>
            {isAo3 && primaryFandom ? (
              <Text style={styles.fandomLabel} numberOfLines={1}>
                {primaryFandom}
              </Text>
            ) : null}
            {work.status === "completed" ? (
              <View style={styles.completeBadge}>
                <Text style={styles.completeBadgeText}>Complete</Text>
              </View>
            ) : null}
          </View>
          <Pressable
            onPress={(e) => {
              e.stopPropagation();
              onDismiss();
            }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Not interested in ${work.title}`}
            style={styles.dismissBtn}
          >
            <X size={15} color={TOKENS.colors.textSecondary} />
          </Pressable>
        </View>

        <View style={styles.reasonPill}>
          <Sparkles size={11} color={TOKENS.colors.tealDark} />
          <Text style={styles.reasonText} numberOfLines={1}>
            {reason}
          </Text>
        </View>

        <Text style={styles.cardTitle} numberOfLines={2}>
          {work.title}
        </Text>
        <Text style={styles.cardAuthor} numberOfLines={1}>
          by {work.author.name}
          {isAo3 && work.stats.wordCount
            ? `  •  ${formatCompactCount(work.stats.wordCount)} words`
            : ""}
        </Text>

        <View style={styles.statWrap}>
          <StatRow stats={work.stats} source={work.source} size="compact" />
        </View>

        {preview ? (
          <Text style={styles.cardSynopsis} numberOfLines={2}>
            {preview}
          </Text>
        ) : null}

        {previewTags.length > 0 ? (
          <View style={styles.tagRow}>
            {previewTags.map((tag, idx) => {
              const isMatch = matchedNormSet.has(normalizeSearchText(tag));
              return (
                <View
                  key={`${work.id}:rec-t:${idx}`}
                  style={[
                    styles.tagChip,
                    isMatch && styles.tagChipMatched,
                  ]}
                >
                  <Text
                    style={[
                      styles.tagChipText,
                      isMatch && styles.tagChipTextMatched,
                    ]}
                    numberOfLines={1}
                  >
                    {tag}
                  </Text>
                </View>
              );
            })}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  pressed: {
    opacity: 0.78,
  },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: "#E8F8F8",
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderTopColor: TOKENS.colors.borderHairline,
    borderBottomColor: "#B8E3E3",
    borderLeftWidth: 4,
    borderLeftColor: TOKENS.colors.completedTeal,
  },
  bannerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flex: 1,
    marginRight: 8,
  },
  iconBadge: {
    width: 28,
    height: 28,
    borderRadius: TOKENS.radius.button,
    backgroundColor: TOKENS.colors.tealDark,
    alignItems: "center",
    justifyContent: "center",
  },
  titleCol: {
    flex: 1,
    gap: 1,
  },
  bannerTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: TOKENS.colors.tealDark,
  },
  bannerSubtitle: {
    fontSize: 11,
    color: TOKENS.colors.textSecondary,
  },
  refreshBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    borderColor: "#B8E3E3",
    backgroundColor: "#FFFFFF",
    minHeight: 32,
  },
  refreshBtnDisabled: {
    opacity: 0.55,
  },
  refreshBtnText: {
    fontSize: 11,
    fontWeight: "700",
    color: TOKENS.colors.tealDark,
    letterSpacing: 0.4,
  },
  coldStartBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  coldStartText: {
    flex: 1,
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
  },
  pinFandomsBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    borderColor: TOKENS.colors.completedTeal,
    backgroundColor: "#FFFFFF",
  },
  pinFandomsBtnText: {
    fontSize: 11,
    fontWeight: "700",
    color: TOKENS.colors.tealDark,
    letterSpacing: 0.4,
  },
  chipStrip: {
    backgroundColor: TOKENS.colors.bgPrimary,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  chipStripContent: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 8,
  },
  tasteChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: TOKENS.radius.chip,
    borderWidth: 1,
    borderColor: "#B8E3E3",
    backgroundColor: "#F2FBFB",
  },
  tasteChipText: {
    fontSize: 11,
    fontWeight: "600",
    color: TOKENS.colors.tealDark,
    maxWidth: 180,
  },
  undoBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  undoText: {
    flex: 1,
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
    marginRight: 10,
  },
  undoBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    borderColor: TOKENS.colors.completedTeal,
    backgroundColor: "#FFFFFF",
  },
  undoBtnText: {
    fontSize: 11,
    fontWeight: "700",
    color: TOKENS.colors.tealDark,
    letterSpacing: 0.4,
  },
  warningBar: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    backgroundColor: "#FFF8E1",
    borderBottomWidth: 1,
    borderBottomColor: "#F0E0A8",
  },
  warningText: {
    fontSize: 11,
    color: TOKENS.colors.textHeading,
  },
  loadingBox: {
    backgroundColor: TOKENS.colors.bgPrimary,
    paddingVertical: 24,
    alignItems: "center",
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  loadingText: {
    fontSize: 13,
    color: TOKENS.colors.textSecondary,
  },
  emptyBox: {
    backgroundColor: TOKENS.colors.bgPrimary,
    paddingHorizontal: 16,
    paddingVertical: 18,
    alignItems: "center",
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  emptyText: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
    textAlign: "center",
  },
  errorText: {
    fontSize: 12,
    color: TOKENS.colors.ao3Crimson,
    textAlign: "center",
  },
  retryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    borderColor: TOKENS.colors.completedTeal,
    backgroundColor: "#E8F8F8",
  },
  retryBtnText: {
    fontSize: 11,
    fontWeight: "700",
    color: TOKENS.colors.tealDark,
    letterSpacing: 0.4,
  },
  listSurface: {
    backgroundColor: TOKENS.colors.bgPrimary,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  refreshingBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 7,
    backgroundColor: "#F2FBFB",
    borderBottomWidth: 1,
    borderBottomColor: "#D6EEEE",
  },
  refreshingText: {
    fontSize: 11,
    fontWeight: "600",
    color: TOKENS.colors.tealDark,
  },
  hairline: {
    height: 1,
    backgroundColor: TOKENS.colors.borderHairline,
  },
  card: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    backgroundColor: TOKENS.colors.bgPrimary,
  },
  cardPressed: {
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  cardBody: {
    flex: 1,
    gap: 3,
  },
  cardMetaTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    marginBottom: 1,
  },
  cardMetaBadges: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
  },
  sourceBadge: {
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 2,
  },
  sourceBadgeWp: {
    backgroundColor: TOKENS.colors.brandOrangeLink,
  },
  sourceBadgeAo3: {
    backgroundColor: TOKENS.colors.ao3Crimson,
  },
  sourceBadgeText: {
    fontSize: 9,
    fontWeight: "700",
    color: "#FFFFFF",
    letterSpacing: 0.4,
  },
  fandomLabel: {
    flex: 1,
    fontSize: 11,
    fontWeight: "600",
    color: TOKENS.colors.ao3Crimson,
  },
  completeBadge: {
    backgroundColor: "#E8F8F8",
    borderWidth: 1,
    borderColor: TOKENS.colors.completedTeal,
    borderRadius: 2,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  completeBadgeText: {
    fontSize: 9,
    fontWeight: "700",
    color: TOKENS.colors.tealDark,
    textTransform: "uppercase",
  },
  dismissBtn: {
    padding: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  reasonPill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: TOKENS.radius.chip,
    backgroundColor: "#E8F8F8",
    marginVertical: 1,
  },
  reasonText: {
    fontSize: 11,
    fontWeight: "600",
    color: TOKENS.colors.tealDark,
    flexShrink: 1,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
    lineHeight: 20,
  },
  cardAuthor: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
  },
  statWrap: {
    marginTop: 2,
    marginBottom: 2,
  },
  cardSynopsis: {
    fontSize: 12,
    lineHeight: 17,
    color: TOKENS.colors.textBodySecondary,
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
    paddingHorizontal: 7,
    paddingVertical: 3,
    maxWidth: 165,
  },
  tagChipMatched: {
    backgroundColor: "#E8F8F8",
    borderWidth: 1,
    borderColor: "#B8E3E3",
  },
  tagChipText: {
    fontSize: 10,
    color: TOKENS.colors.textSecondary,
  },
  tagChipTextMatched: {
    color: TOKENS.colors.tealDark,
    fontWeight: "600",
  },
  showMoreBtn: {
    borderTopWidth: 1,
    borderTopColor: TOKENS.colors.borderHairline,
    paddingVertical: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: TOKENS.colors.bgPrimary,
  },
  showMoreText: {
    fontSize: 12,
    fontWeight: "700",
    color: TOKENS.colors.tealDark,
    letterSpacing: 0.4,
  },
  zoneDividerBand: {
    height: 12,
    backgroundColor: TOKENS.colors.bgSectionBand,
  },
});
