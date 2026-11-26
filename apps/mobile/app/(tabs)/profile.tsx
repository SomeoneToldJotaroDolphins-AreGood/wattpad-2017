import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Settings } from "lucide-react-native";
import { AppHeader } from "../../src/components/AppHeader";
import { BookCoverCard } from "../../src/components/BookCoverCard";
import {
  countChaptersRead,
  countDownloadedChapters,
  getLibraryWorks,
  getReadingLists,
  type LibraryWorkRecord,
  type ReadingListRecord,
} from "../../src/db/schema";
import { useConfigStore } from "../../src/store/useConfigStore";
import { TOKENS } from "../../src/theme/tokens";
import { computeReadingProgress } from "../../src/utils/format";

export default function ProfileScreen() {
  const router = useRouter();
  const displayName = useConfigStore((s) => s.displayName);
  const [stats, setStats] = useState({ works: 0, chaptersRead: 0, offline: 0 });
  const [lists, setLists] = useState<ReadingListRecord[]>([]);
  const [recent, setRecent] = useState<LibraryWorkRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void (async () => {
        try {
          const [records, readingLists, chaptersRead, offline] = await Promise.all([
            getLibraryWorks(),
            getReadingLists(),
            countChaptersRead(),
            countDownloadedChapters(),
          ]);
          if (cancelled) return;
          setStats({ works: records.length, chaptersRead, offline });
          setLists(readingLists);
          setRecent(records.slice(0, 6));
        } catch {
          // Profile stats are cosmetic; keep last known values.
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();
      return () => {
        cancelled = true;
      };
    }, []),
  );

  const initials = displayName
    .split(/\s+/)
    .map((part) => part.charAt(0))
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <View style={styles.screen}>
      <AppHeader
        title="Profile"
        variant="orange"
        rightSlot={
          <Pressable
            onPress={() => router.push("/settings")}
            hitSlop={8}
            accessibilityLabel="Open settings"
            style={styles.iconBtn}
          >
            <Settings size={20} color={TOKENS.colors.textOnOrange} />
          </Pressable>
        }
      />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.identityRow}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials || "R"}</Text>
          </View>
          <View style={styles.identityBody}>
            <Text style={styles.displayName}>{displayName}</Text>
            <Text style={styles.identitySubtext}>Personal offline reader</Text>
          </View>
        </View>

        <View style={styles.statsBar}>
          <View style={styles.statCell}>
            <Text style={styles.statValue}>{stats.works}</Text>
            <Text style={styles.statLabel}>Works in Library</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statCell}>
            <Text style={styles.statValue}>{stats.chaptersRead}</Text>
            <Text style={styles.statLabel}>Chapters Read</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statCell}>
            <Text style={styles.statValue}>{stats.offline}</Text>
            <Text style={styles.statLabel}>Offline Saved</Text>
          </View>
        </View>

        <View style={styles.sectionBand} />

        <Text style={styles.sectionTitle}>Reading Lists</Text>
        {loading ? (
          <ActivityIndicator color={TOKENS.colors.brandOrange} style={styles.loader} />
        ) : lists.length === 0 ? (
          <Text style={styles.emptyText}>
            No reading lists yet. Add works to lists from the Library tab.
          </Text>
        ) : (
          lists.map((list) => (
            <Pressable
              key={list.id}
              style={({ pressed }) => [styles.listRow, pressed && styles.rowPressed]}
              onPress={() => router.push("/(tabs)/library")}
            >
              <Text style={styles.listName} numberOfLines={1}>
                {list.name}
              </Text>
              <Text style={styles.listCount}>
                {list.workIds.length} work{list.workIds.length === 1 ? "" : "s"}
              </Text>
            </Pressable>
          ))
        )}

        <View style={styles.sectionBand} />

        <Text style={styles.sectionTitle}>Recently Read</Text>
        {recent.length === 0 ? (
          <Text style={styles.emptyText}>
            Nothing read yet. Find a story on Home or Search.
          </Text>
        ) : (
          <View style={styles.recentGrid}>
            {recent.map((record) => {
              const progress = (() => {
                if (!record.progress) return 0;
                const raw = record.progress.percentComplete;
                if (raw > 0) {
                  const normalized = raw > 1 ? raw / 100 : raw;
                  return Math.min(1, Math.max(0, normalized));
                }
                return computeReadingProgress(
                  record.progress.chapterIndex,
                  record.work.stats.parts || record.work.chapters.length,
                );
              })();
              return (
                <BookCoverCard
                  key={record.work.id}
                  work={record.work}
                  localCoverUri={record.localCoverUri}
                  progress={progress}
                  showProgressBar
                  width={104}
                  onPress={() =>
                    router.push({
                      pathname: "/story/[id]",
                      params: { id: record.work.id },
                    })
                  }
                />
              );
            })}
          </View>
        )}
        <View style={styles.bottomPad} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: TOKENS.colors.bgPrimary,
  },
  iconBtn: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  content: {
    paddingBottom: 24,
  },
  identityRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 16,
    gap: 14,
  },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: TOKENS.colors.brandOrange,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    color: TOKENS.colors.textOnOrange,
    fontSize: 20,
    fontWeight: "700",
  },
  identityBody: {
    flex: 1,
    gap: 2,
  },
  displayName: {
    fontSize: 19,
    fontWeight: "600",
    color: TOKENS.colors.textPrimary,
  },
  identitySubtext: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
  },
  statsBar: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    paddingVertical: 12,
  },
  statCell: {
    flex: 1,
    alignItems: "center",
    gap: 2,
  },
  statValue: {
    fontSize: 18,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
  },
  statLabel: {
    fontSize: 10,
    color: TOKENS.colors.textSecondary,
    textAlign: "center",
  },
  statDivider: {
    width: 1,
    backgroundColor: TOKENS.colors.borderHairline,
  },
  sectionBand: {
    height: TOKENS.layout.sectionBandHeight,
    backgroundColor: TOKENS.colors.bgSectionBand,
    marginTop: 12,
  },
  sectionTitle: {
    fontSize: TOKENS.typography.sectionHeader.fontSize,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
  },
  loader: {
    marginVertical: 16,
  },
  emptyText: {
    fontSize: 13,
    lineHeight: 19,
    color: TOKENS.colors.textSecondary,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.bgChip,
  },
  rowPressed: {
    backgroundColor: TOKENS.colors.bgSectionBand,
  },
  listName: {
    flex: 1,
    fontSize: 14,
    fontWeight: "500",
    color: TOKENS.colors.textPrimary,
  },
  listCount: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
    marginLeft: 12,
  },
  recentGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    paddingHorizontal: 12,
    gap: 12,
  },
  bottomPad: {
    height: 16,
  },
});
