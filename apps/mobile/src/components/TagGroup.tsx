import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { UnifiedTags } from "@wattpad2017/shared";
import { TOKENS } from "../theme/tokens";

export type TagGroupKind =
  | "fandom"
  | "warning"
  | "relationship"
  | "character"
  | "freeform";

export interface TagGroupProps {
  tags: UnifiedTags;
  maxCollapsed?: number;
  onTagPress?: (tag: string, kind: TagGroupKind) => void;
}

interface FlatTagItem {
  label: string;
  kind: TagGroupKind;
}

interface TagBucket {
  kind: TagGroupKind;
  heading: string;
  items: string[];
}

/**
 * Flat #EEEEEE 2017 tag pills with grouped AO3 sections and collapsible
 * "Show all tags (N)" toggle so tag-heavy works remain tidy.
 */
export function TagGroup({
  tags,
  maxCollapsed = 8,
  onTagPress,
}: TagGroupProps) {
  const [expanded, setExpanded] = useState(false);

  const buckets = useMemo<TagBucket[]>(() => {
    const result: TagBucket[] = [];
    if (tags.fandoms?.length) {
      result.push({ kind: "fandom", heading: "Fandoms", items: tags.fandoms });
    }
    if (tags.warnings?.length) {
      result.push({
        kind: "warning",
        heading: "Archive Warnings",
        items: tags.warnings,
      });
    }
    if (tags.relationships?.length) {
      result.push({
        kind: "relationship",
        heading: "Relationships",
        items: tags.relationships,
      });
    }
    if (tags.characters?.length) {
      result.push({
        kind: "character",
        heading: "Characters",
        items: tags.characters,
      });
    }
    if (tags.freeform.length) {
      result.push({
        kind: "freeform",
        heading: "Tags",
        items: tags.freeform,
      });
    }
    return result;
  }, [tags]);

  const flatItems = useMemo<FlatTagItem[]>(() => {
    const out: FlatTagItem[] = [];
    for (const bucket of buckets) {
      for (const label of bucket.items) {
        out.push({ label, kind: bucket.kind });
      }
    }
    return out;
  }, [buckets]);

  if (flatItems.length === 0) return null;

  const hasOverflow = flatItems.length > maxCollapsed;
  const showGrouped = expanded || (!hasOverflow && buckets.length > 1);

  return (
    <View style={styles.container}>
      {showGrouped ? (
        <View style={styles.groupedWrap}>
          {buckets.map((bucket) => (
            <View key={bucket.kind} style={styles.bucket}>
              {buckets.length > 1 ? (
                <Text style={styles.bucketHeading}>{bucket.heading}</Text>
              ) : null}
              <View style={styles.chipWrap}>
                {bucket.items.map((item, idx) => (
                  <TagChip
                    key={`${bucket.kind}:${item}:${idx}`}
                    label={item}
                    kind={bucket.kind}
                    onPress={onTagPress}
                  />
                ))}
              </View>
            </View>
          ))}
        </View>
      ) : (
        <View style={styles.chipWrap}>
          {flatItems.slice(0, maxCollapsed).map((item, idx) => (
            <TagChip
              key={`${item.kind}:${item.label}:${idx}`}
              label={item.label}
              kind={item.kind}
              onPress={onTagPress}
            />
          ))}
        </View>
      )}

      {hasOverflow ? (
        <Pressable
          style={styles.toggleBtn}
          onPress={() => setExpanded((prev) => !prev)}
          hitSlop={6}
          accessibilityRole="button"
        >
          <Text style={styles.toggleText}>
            {expanded ? "Show fewer tags" : `Show all tags (${flatItems.length})`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function TagChip({
  label,
  kind,
  onPress,
}: {
  label: string;
  kind: TagGroupKind;
  onPress?: (tag: string, kind: TagGroupKind) => void;
}) {
  const isFandom = kind === "fandom";
  const isWarning = kind === "warning";

  const content = (
    <Text
      style={[
        styles.chipText,
        isFandom && styles.chipTextFandom,
        isWarning && styles.chipTextWarning,
      ]}
      numberOfLines={1}
    >
      {label}
    </Text>
  );

  const chipStyle = [
    styles.chip,
    isFandom && styles.chipFandom,
    isWarning && styles.chipWarning,
  ];

  if (!onPress) {
    return <View style={chipStyle}>{content}</View>;
  }

  return (
    <Pressable
      style={({ pressed }) => [chipStyle, pressed && styles.chipPressed]}
      onPress={() => onPress(label, kind)}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={`Search tag ${label}`}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 8,
  },
  groupedWrap: {
    gap: 10,
  },
  bucket: {
    gap: 5,
  },
  bucketHeading: {
    fontSize: 11,
    fontWeight: "600",
    color: TOKENS.colors.textSecondary,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  chip: {
    backgroundColor: TOKENS.colors.bgChip,
    borderRadius: TOKENS.radius.button,
    minHeight: 34,
    paddingHorizontal: 10,
    paddingVertical: 6,
    justifyContent: "center",
    maxWidth: "100%",
  },
  chipFandom: {
    backgroundColor: "#F5EAE8",
    borderLeftWidth: 2,
    borderLeftColor: TOKENS.colors.ao3Crimson,
  },
  chipWarning: {
    backgroundColor: "#FFF7E8",
  },
  chipPressed: {
    opacity: 0.72,
  },
  chipText: {
    fontSize: 12,
    color: TOKENS.colors.textPrimary,
  },
  chipTextFandom: {
    fontWeight: "600",
    color: TOKENS.colors.textPrimary,
  },
  chipTextWarning: {
    color: "#8A4E00",
    fontWeight: "500",
  },
  toggleBtn: {
    alignSelf: "flex-start",
    minHeight: 36,
    justifyContent: "center",
    paddingVertical: 4,
  },
  toggleText: {
    fontSize: 12,
    fontWeight: "600",
    color: TOKENS.colors.brandOrangeLink,
  },
});
