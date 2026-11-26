import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Settings } from "lucide-react-native";
import { AppHeader } from "../../src/components/AppHeader";
import { BookCoverCard } from "../../src/components/BookCoverCard";
import {
  TopSubTabBar,
  type SubTabItem,
} from "../../src/components/TopSubTabBar";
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

type ProfileSubTab = "lists" | "recent";

const PROFILE_TABS: readonly SubTabItem<ProfileSubTab>[] = [
  { key: "lists", label: "Reading Lists" },
  { key: "recent", label: "Recently Read" },
];

export default function ProfileScreen() {
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();
  const displayName = useConfigStore((s) => s.displayName);
  const [activeTab, setActiveTab] = useState<ProfileSubTab>("lists");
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
          setRecent(records.slice(0, 9));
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

  const cardWidth = Math.floor((windowWidth - 48) / 3);

  return (
    <View style={styles.screen}>
      <AppHeader
        title="Profile"
        showBrandMark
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

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
      >
        {/* Classic 2017 full-width dark warm banner with centered avatar + 3-col stats */}
        <View style={styles.banner}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials || "R"}</Text>
          </View>
          <Text style={styles.displayName}>{displayName}</Text>
          <Text style={styles.identitySubtext}>Personal offline reader</Text>

          <View style={styles.statsRow}>
            <View style={styles.statCell}>
              <Text style={styles.statValue}>{stats.works}</Text>
              <Text style={styles.statLabel}>Works</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={styles.statValue}>{stats.chaptersRead}</Text>
              <Text style={styles.statLabel}>Chapters Read</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={styles.statValue}>{stats.offline}</Text>
              <Text style={styles.statLabel}>Offline</Text>
            </View>
          </View>
        </View>

        <TopSubTabBar
          tabs={PROFILE_TABS}
          activeKey={activeTab}
          onChange={setActiveTab}
        />

        {activeTab === "lists" ? (
          loading ? (
            <ActivityIndicator
              color={TOKENS.colors.brandOrange}
              style={styles.loader}
            />
          ) : lists.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyText}>
                No reading lists yet. Add works to lists from the Library tab.
              </Text>
            </View>
          ) : (
            <View style={styles.listsBox}>
              {lists.map((list) => (
                <Pressable
                  key={list.id}
                  style={({ pressed }) => [
                    styles.listRow,
                    pressed && styles.rowPressed,
                  ]}
                  onPress={() => router.push("/(tabs)/library")}
                >
                  <Text style={styles.listName} numberOfLines={1}>
                    {list.name}
                  </Text>
                  <Text style={styles.listCount}>
                    {list.workIds.length} work{list.workIds.length === 1 ? "" : "s"}
                  </Text>
                </Pressable>
              ))}
            </View>
          )
        ) : recent.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>
              Nothing read yet. Find a story on Home or Search.
            </Text>
          </View>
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
                <View key={record.work.id} style={{ width: cardWidth }}>
                  <BookCoverCard
                    work={record.work}
                    localCoverUri={record.localCoverUri}
                    progress={progress}
                    showProgressBar
                    isDownloaded={record.downloadedChapters > 0}
                    width={cardWidth}
                    onPress={() =>
                      router.push({
                        pathname: "/story/[id]",
                        params: { id: record.work.id },
                      })
                    }
                  />
                  <Text style={styles.recentTitle} numberOfLines={2}>
                    {record.work.title}
                  </Text>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  iconBtn: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingBottom: 24,
  },
  banner: {
    backgroundColor: "#5C5650",
    paddingHorizontal: 16,
    paddingTop: 22,
    paddingBottom: 18,
    alignItems: "center",
  },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 2.5,
    borderColor: "#FFFFFF",
    backgroundColor: TOKENS.colors.brandOrange,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 10,
  },
  avatarText: {
    color: TOKENS.colors.textOnOrange,
    fontSize: 24,
    fontWeight: "700",
  },
  displayName: {
    fontSize: 19,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  identitySubtext: {
    fontSize: 12,
    color: "rgba(255,255,255,0.78)",
    marginTop: 2,
  },
  statsRow: {
    flexDirection: "row",
    width: "100%",
    marginTop: 18,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.18)",
  },
  statCell: {
    flex: 1,
    alignItems: "center",
    gap: 2,
  },
  statValue: {
    fontSize: 17,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  statLabel: {
    fontSize: 11,
    color: "rgba(255,255,255,0.8)",
    textAlign: "center",
  },
  loader: {
    marginVertical: 24,
  },
  emptyCard: {
    backgroundColor: TOKENS.colors.bgPrimary,
    margin: 12,
    padding: 18,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    borderRadius: TOKENS.radius.card,
  },
  emptyText: {
    fontSize: 13,
    lineHeight: 19,
    color: TOKENS.colors.textSecondary,
    textAlign: "center",
  },
  listsBox: {
    backgroundColor: TOKENS.colors.bgPrimary,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  rowPressed: {
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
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
    padding: 12,
    gap: 12,
  },
  recentTitle: {
    ...TOKENS.typography.cardTitle,
    color: TOKENS.colors.textPrimary,
    marginTop: 5,
  },
});
