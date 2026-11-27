import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { ChevronRight, Eye, Star } from "lucide-react-native";
import { stripHtmlToText, type UnifiedWork } from "@wattpad2017/shared";
import { TOKENS } from "../theme/tokens";
import { formatCompactCount } from "../utils/format";
import { BookCoverCard } from "./BookCoverCard";
import { StatRow } from "./StatRow";

export interface StoryCarouselItem {
  work: UnifiedWork;
  localCoverUri?: string | null;
  /** Reading progress 0..1 */
  progress?: number;
  isDownloaded?: boolean;
  hasUnreadUpdate?: boolean;
  subtitle?: string;
}

export interface StoryCarouselProps {
  title: string;
  subtitle?: string;
  accent?: "default" | "wattpad" | "ao3";
  items: StoryCarouselItem[];
  onPressItem: (item: StoryCarouselItem) => void;
  onLongPressItem?: (item: StoryCarouselItem) => void;
  actionLabel?: string;
  onActionPress?: () => void;
  showProgress?: boolean;
  showDividerBand?: boolean;
  variant?: "rich" | "compact";
}

const COMPACT_CARD_WIDTH = 104;
const RICH_CARD_WIDTH = 300;
const RICH_COVER_WIDTH = 92;

function getCategoryLabel(item: StoryCarouselItem): string {
  if (item.subtitle) return item.subtitle.toUpperCase();
  const primary =
    item.work.tags.fandoms?.[0] ?? item.work.tags.freeform[0];
  if (primary) return primary.toUpperCase();
  return item.work.source === "ao3" ? "ARCHIVE OF OUR OWN" : "WATTPAD";
}

/**
 * Classic 2017 Wattpad horizontal story module (`discover_module_with_carousel.xml`):
 * white surface bordered by #DED8CF hairlines, bold title + chevron + subhead,
 * and rich horizontal cards (cover left, category + stats + 3-line synopsis right).
 */
export function StoryCarousel({
  title,
  subtitle,
  accent = "default",
  items,
  onPressItem,
  onLongPressItem,
  actionLabel,
  onActionPress,
  showProgress = false,
  showDividerBand = true,
  variant = "rich",
}: StoryCarouselProps) {
  if (items.length === 0) return null;

  const accentBarColor =
    accent === "ao3"
      ? TOKENS.colors.ao3Crimson
      : accent === "wattpad"
        ? TOKENS.colors.brandOrange
        : null;
  const actionColor =
    accent === "ao3"
      ? TOKENS.colors.ao3Crimson
      : TOKENS.colors.brandOrangeLink;

  return (
    <View style={styles.wrapper}>
      <View style={styles.section}>
        <View style={styles.headerRow}>
          {onActionPress ? (
            <Pressable
              style={styles.headerTitleCol}
              onPress={onActionPress}
              accessibilityRole="button"
              accessibilityLabel={`${title}, view all`}
            >
              <View style={styles.titleRow}>
                {accentBarColor ? (
                  <View
                    style={[
                      styles.accentBar,
                      { backgroundColor: accentBarColor },
                    ]}
                  />
                ) : null}
                <Text style={styles.title} numberOfLines={1}>
                  {title}
                </Text>
                <ChevronRight size={17} color={TOKENS.colors.textSecondary} />
              </View>
              {subtitle ? (
                <Text style={styles.headerSubhead} numberOfLines={1}>
                  {subtitle}
                </Text>
              ) : null}
            </Pressable>
          ) : (
            <View style={styles.headerTitleCol}>
              <View style={styles.titleRow}>
                {accentBarColor ? (
                  <View
                    style={[
                      styles.accentBar,
                      { backgroundColor: accentBarColor },
                    ]}
                  />
                ) : null}
                <Text
                  style={styles.title}
                  numberOfLines={1}
                  accessibilityRole="header"
                >
                  {title}
                </Text>
              </View>
              {subtitle ? (
                <Text style={styles.headerSubhead} numberOfLines={1}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
          )}

          {actionLabel && onActionPress ? (
            <Pressable
              onPress={onActionPress}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={actionLabel}
            >
              <Text style={[styles.actionText, { color: actionColor }]}>
                {actionLabel}
              </Text>
            </Pressable>
          ) : null}
        </View>

        <FlatList
          data={items}
          keyExtractor={(item) => item.work.id}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.listContent}
          ItemSeparatorComponent={() => (
            <View
              style={
                variant === "rich" ? styles.richSeparator : styles.compactSeparator
              }
            />
          )}
          renderItem={({ item }) => {
            const cardA11yLabel = `${item.work.title} by ${item.work.author.name}${item.subtitle ? `, ${item.subtitle}` : ""}`;
            const cardA11yHint = showProgress
              ? "Opens reader"
              : "Opens story details";

            if (variant === "compact") {
              return (
                <Pressable
                  style={({ pressed }) => [
                    styles.compactCard,
                    pressed && styles.cardPressed,
                  ]}
                  onPress={() => onPressItem(item)}
                  onLongPress={
                    onLongPressItem ? () => onLongPressItem(item) : undefined
                  }
                  accessibilityRole="button"
                  accessibilityLabel={cardA11yLabel}
                  accessibilityHint={cardA11yHint}
                >
                  <BookCoverCard
                    work={item.work}
                    width={COMPACT_CARD_WIDTH}
                    localCoverUri={item.localCoverUri}
                    progress={item.progress}
                    showProgressBar={showProgress}
                    isDownloaded={item.isDownloaded}
                    hasUnreadUpdate={item.hasUnreadUpdate}
                  />
                  <Text style={styles.compactCardTitle} numberOfLines={2}>
                    {item.work.title}
                  </Text>
                  {item.subtitle ? (
                    <Text style={styles.compactCardSub} numberOfLines={1}>
                      {item.subtitle}
                    </Text>
                  ) : (
                    <View style={styles.compactStatRow}>
                      <View style={styles.compactStatItem}>
                        <Eye size={10} color={TOKENS.colors.textSecondary} />
                        <Text style={styles.compactStatText}>
                          {formatCompactCount(item.work.stats.reads)}
                        </Text>
                      </View>
                      <View style={styles.compactStatItem}>
                        <Star size={10} color={TOKENS.colors.textSecondary} />
                        <Text style={styles.compactStatText}>
                          {formatCompactCount(item.work.stats.votes)}
                        </Text>
                      </View>
                    </View>
                  )}
                </Pressable>
              );
            }

            const synopsis = stripHtmlToText(item.work.summary);
            const category = getCategoryLabel(item);
            const categoryDisplay =
              item.work.source === "ao3" && item.work.stats.wordCount
                ? `${category} • ${formatCompactCount(item.work.stats.wordCount)} WORDS`
                : category;

            return (
              <Pressable
                style={({ pressed }) => [
                  styles.richCard,
                  pressed && styles.cardPressed,
                ]}
                onPress={() => onPressItem(item)}
                onLongPress={
                  onLongPressItem ? () => onLongPressItem(item) : undefined
                }
                accessibilityRole="button"
                accessibilityLabel={cardA11yLabel}
                accessibilityHint={cardA11yHint}
              >
                <BookCoverCard
                  work={item.work}
                  width={RICH_COVER_WIDTH}
                  localCoverUri={item.localCoverUri}
                  progress={item.progress}
                  showProgressBar={showProgress}
                  isDownloaded={item.isDownloaded}
                  hasUnreadUpdate={item.hasUnreadUpdate}
                />
                <View style={styles.richBody}>
                  <Text style={styles.richTitle} numberOfLines={2}>
                    {item.work.title}
                  </Text>
                  <Text style={styles.richCategory} numberOfLines={1}>
                    {categoryDisplay}
                  </Text>
                  <StatRow
                    stats={item.work.stats}
                    source={item.work.source}
                    size="compact"
                  />
                  {synopsis ? (
                    <Text style={styles.richSynopsis} numberOfLines={3}>
                      {synopsis}
                    </Text>
                  ) : (
                    <Text style={styles.richAuthorFallback} numberOfLines={1}>
                      by {item.work.author.name}
                    </Text>
                  )}
                </View>
              </Pressable>
            );
          }}
        />
      </View>

      {showDividerBand ? <View style={styles.band} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  section: {
    backgroundColor: TOKENS.colors.bgPrimary,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingTop: 13,
    paddingBottom: 10,
  },
  headerTitleCol: {
    flex: 1,
    marginRight: 8,
    gap: 2,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  accentBar: {
    width: 3,
    height: 16,
    borderRadius: 1,
  },
  cardPressed: {
    opacity: 0.84,
  },
  title: {
    ...TOKENS.typography.sectionHeader,
    color: TOKENS.colors.textPrimary,
    flexShrink: 1,
  },
  headerSubhead: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
  },
  actionText: {
    fontSize: 12,
    fontWeight: "600",
    color: TOKENS.colors.brandOrangeLink,
    letterSpacing: 0.4,
    textTransform: "uppercase",
  },
  listContent: {
    paddingHorizontal: 14,
    paddingBottom: 14,
  },
  richSeparator: {
    width: 16,
  },
  compactSeparator: {
    width: 10,
  },
  richCard: {
    width: RICH_CARD_WIDTH,
    flexDirection: "row",
    alignItems: "flex-start",
  },
  richBody: {
    flex: 1,
    paddingLeft: 12,
    gap: 4,
  },
  richTitle: {
    fontSize: 15,
    fontWeight: "600",
    lineHeight: 19,
    color: TOKENS.colors.textPrimary,
  },
  richCategory: {
    fontSize: 10,
    fontWeight: "600",
    letterSpacing: 0.5,
    color: TOKENS.colors.textSecondary,
  },
  richSynopsis: {
    fontSize: 12,
    lineHeight: 17,
    color: TOKENS.colors.textBodySecondary,
    marginTop: 2,
  },
  richAuthorFallback: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
    marginTop: 2,
  },
  compactCard: {
    width: COMPACT_CARD_WIDTH,
  },
  compactCardTitle: {
    ...TOKENS.typography.cardTitle,
    color: TOKENS.colors.textPrimary,
    marginTop: 5,
  },
  compactCardSub: {
    ...TOKENS.typography.meta,
    color: TOKENS.colors.textSecondary,
    marginTop: 2,
  },
  compactStatRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 3,
  },
  compactStatItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  compactStatText: {
    fontSize: 11,
    color: TOKENS.colors.textSecondary,
  },
  band: {
    height: 8,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
});
