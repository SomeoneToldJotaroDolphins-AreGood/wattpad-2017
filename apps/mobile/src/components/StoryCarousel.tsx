import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Eye, Star } from "lucide-react-native";
import type { UnifiedWork } from "@wattpad2017/shared";
import { TOKENS } from "../theme/tokens";
import { formatCompactCount } from "../utils/format";
import { BookCoverCard } from "./BookCoverCard";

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
  items: StoryCarouselItem[];
  onPressItem: (item: StoryCarouselItem) => void;
  onLongPressItem?: (item: StoryCarouselItem) => void;
  actionLabel?: string;
  onActionPress?: () => void;
  showProgress?: boolean;
  showDividerBand?: boolean;
}

const CARD_WIDTH = 104;

/**
 * Classic 2017 Wattpad horizontal shelf with #F2F2F2 8px section band.
 */
export function StoryCarousel({
  title,
  items,
  onPressItem,
  onLongPressItem,
  actionLabel,
  onActionPress,
  showProgress = false,
  showDividerBand = true,
}: StoryCarouselProps) {
  if (items.length === 0) return null;

  return (
    <View style={styles.section}>
      <View style={styles.headerRow}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        {actionLabel && onActionPress ? (
          <Pressable
            onPress={onActionPress}
            hitSlop={8}
            accessibilityRole="button"
          >
            <Text style={styles.actionText}>{actionLabel}</Text>
          </Pressable>
        ) : null}
      </View>

      <FlatList
        data={items}
        keyExtractor={(item) => item.work.id}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.listContent}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        renderItem={({ item }) => (
          <Pressable
            style={styles.card}
            onPress={() => onPressItem(item)}
            onLongPress={
              onLongPressItem ? () => onLongPressItem(item) : undefined
            }
            accessibilityRole="button"
            accessibilityLabel={item.work.title}
          >
            <BookCoverCard
              work={item.work}
              width={CARD_WIDTH}
              localCoverUri={item.localCoverUri}
              progress={item.progress}
              showProgressBar={showProgress}
              isDownloaded={item.isDownloaded}
              hasUnreadUpdate={item.hasUnreadUpdate}
            />
            <Text style={styles.cardTitle} numberOfLines={2}>
              {item.work.title}
            </Text>
            {item.subtitle ? (
              <Text style={styles.cardSub} numberOfLines={1}>
                {item.subtitle}
              </Text>
            ) : (
              <View style={styles.statRow}>
                <View style={styles.statItem}>
                  <Eye size={10} color={TOKENS.colors.textSecondary} />
                  <Text style={styles.statText}>
                    {formatCompactCount(item.work.stats.reads)}
                  </Text>
                </View>
                <View style={styles.statItem}>
                  <Star size={10} color={TOKENS.colors.textSecondary} />
                  <Text style={styles.statText}>
                    {formatCompactCount(item.work.stats.votes)}
                  </Text>
                </View>
              </View>
            )}
          </Pressable>
        )}
      />

      {showDividerBand ? <View style={styles.band} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    backgroundColor: TOKENS.colors.bgPrimary,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 10,
  },
  title: {
    ...TOKENS.typography.sectionHeader,
    color: TOKENS.colors.textPrimary,
    flex: 1,
    marginRight: 8,
  },
  actionText: {
    fontSize: 12,
    fontWeight: "600",
    color: TOKENS.colors.brandOrange,
    letterSpacing: 0.4,
    textTransform: "uppercase",
  },
  listContent: {
    paddingHorizontal: 14,
    paddingBottom: 14,
  },
  separator: {
    width: 10,
  },
  card: {
    width: CARD_WIDTH,
  },
  cardTitle: {
    ...TOKENS.typography.cardTitle,
    color: TOKENS.colors.textPrimary,
    marginTop: 6,
  },
  cardSub: {
    ...TOKENS.typography.meta,
    color: TOKENS.colors.textSecondary,
    marginTop: 2,
  },
  statRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 3,
  },
  statItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  statText: {
    fontSize: 11,
    color: TOKENS.colors.textSecondary,
  },
  band: {
    height: 8,
    backgroundColor: TOKENS.colors.bgSectionBand,
  },
});
