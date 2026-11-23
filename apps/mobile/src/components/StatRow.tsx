import { StyleSheet, Text, View } from "react-native";
import { Eye, List, Star } from "lucide-react-native";
import type { Source, UnifiedStats } from "@wattpad2017/shared";
import { TOKENS } from "../theme/tokens";
import { formatCompactCount } from "../utils/format";

export interface StatRowProps {
  stats: UnifiedStats;
  source?: Source;
  size?: "compact" | "detail";
}

/**
 * Classic 2017 inline stat strip: 👁 Reads/Hits • ★ Votes/Kudos • ☰ Parts.
 */
export function StatRow({ stats, source, size = "compact" }: StatRowProps) {
  const iconSize = size === "detail" ? 14 : 11;
  const textStyle = size === "detail" ? styles.detailText : styles.compactText;
  const iconColor = TOKENS.colors.textSecondary;

  const partsText =
    source === "ao3" && stats.expectedParts
      ? `${stats.parts}/${stats.expectedParts}`
      : String(stats.parts);

  if (size === "detail") {
    return (
      <View style={styles.detailRow}>
        <View style={styles.detailCol}>
          <View style={styles.inline}>
            <Eye size={iconSize} color={iconColor} />
            <Text style={styles.detailValue}>
              {formatCompactCount(stats.reads)}
            </Text>
          </View>
          <Text style={styles.detailLabel}>
            {source === "ao3" ? "Hits" : "Reads"}
          </Text>
        </View>

        <View style={styles.divider} />

        <View style={styles.detailCol}>
          <View style={styles.inline}>
            <Star size={iconSize} color={iconColor} />
            <Text style={styles.detailValue}>
              {formatCompactCount(stats.votes)}
            </Text>
          </View>
          <Text style={styles.detailLabel}>
            {source === "ao3" ? "Kudos" : "Votes"}
          </Text>
        </View>

        <View style={styles.divider} />

        <View style={styles.detailCol}>
          <View style={styles.inline}>
            <List size={iconSize} color={iconColor} />
            <Text style={styles.detailValue}>{partsText}</Text>
          </View>
          <Text style={styles.detailLabel}>
            {source === "ao3" ? "Chapters" : "Parts"}
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.compactRow}>
      <View style={styles.inline}>
        <Eye size={iconSize} color={iconColor} />
        <Text style={textStyle}>{formatCompactCount(stats.reads)}</Text>
      </View>
      <Text style={styles.dot}>•</Text>
      <View style={styles.inline}>
        <Star size={iconSize} color={iconColor} />
        <Text style={textStyle}>{formatCompactCount(stats.votes)}</Text>
      </View>
      <Text style={styles.dot}>•</Text>
      <View style={styles.inline}>
        <List size={iconSize} color={iconColor} />
        <Text style={textStyle}>{partsText}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  compactRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  inline: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  compactText: {
    ...TOKENS.typography.meta,
    color: TOKENS.colors.textSecondary,
  },
  dot: {
    fontSize: 10,
    color: TOKENS.colors.textMuted,
  },
  detailRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    paddingVertical: 12,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    backgroundColor: TOKENS.colors.bgPrimary,
  },
  detailCol: {
    flex: 1,
    alignItems: "center",
    gap: 2,
  },
  detailValue: {
    fontSize: 14,
    fontWeight: "600",
    color: TOKENS.colors.textPrimary,
  },
  detailLabel: {
    fontSize: 11,
    color: TOKENS.colors.textSecondary,
  },
  divider: {
    width: 1,
    height: 24,
    backgroundColor: TOKENS.colors.borderHairline,
  },
  detailText: {
    fontSize: 13,
    color: TOKENS.colors.textSecondary,
  },
});
