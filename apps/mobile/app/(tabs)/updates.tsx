import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { RefreshCw } from "lucide-react-native";
import type { WorkId } from "@wattpad2017/shared";
import { AppHeader } from "../../src/components/AppHeader";
import { BookCoverCard } from "../../src/components/BookCoverCard";
import {
  TopSubTabBar,
  type SubTabItem,
} from "../../src/components/TopSubTabBar";
import {
  countUnreadUpdates,
  getLibraryWorks,
  getUpdateEvents,
  markWorkUpdateEventsSeen,
  type LibraryWorkRecord,
  type UpdateEventRecord,
} from "../../src/db/schema";
import {
  checkLibraryUpdates,
  type UpdateCheckSummary,
} from "../../src/db/updateManager";
import { useConfigStore } from "../../src/store/useConfigStore";
import { TOKENS } from "../../src/theme/tokens";
import { formatRelativeTime } from "../../src/utils/format";

type UpdatesSubTab = "updates" | "activity";

const UPDATES_TABS: readonly SubTabItem<UpdatesSubTab>[] = [
  { key: "updates", label: "Updates" },
  { key: "activity", label: "Activity" },
];

interface EventRow {
  event: UpdateEventRecord;
  record: LibraryWorkRecord | null;
}

export default function UpdatesScreen() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<UpdatesSubTab>("updates");
  const [events, setEvents] = useState<EventRow[]>([]);
  const [ongoingCount, setOngoingCount] = useState(0);
  const [checking, setChecking] = useState(false);
  const [progress, setProgress] = useState<{ checked: number; total: number } | null>(null);
  const [summary, setSummary] = useState<UpdateCheckSummary | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const abortRef = useRef<AbortController | null>(null);
  const setUnreadUpdatesCount = useConfigStore((s) => s.setUnreadUpdatesCount);

  const refreshBadge = useCallback(async () => {
    try {
      setUnreadUpdatesCount(await countUnreadUpdates());
    } catch {
      // Badge is cosmetic.
    }
  }, [setUnreadUpdatesCount]);

  const load = useCallback(async () => {
    try {
      const [rawEvents, records] = await Promise.all([
        getUpdateEvents(100),
        getLibraryWorks(),
      ]);
      const byId = new Map<WorkId, LibraryWorkRecord>();
      for (const record of records) byId.set(record.work.id, record);
      setEvents(
        rawEvents.map((event) => ({
          event,
          record: byId.get(event.workId) ?? null,
        })),
      );
      setOngoingCount(records.filter((r) => r.work.status !== "completed").length);
    } catch {
      setEvents([]);
    } finally {
      setLoading(false);
    }
    await refreshBadge();
  }, [refreshBadge]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const runCheck = useCallback(async () => {
    if (checking) return;
    setChecking(true);
    setCheckError(null);
    setSummary(null);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const result = await checkLibraryUpdates({
        signal: controller.signal,
        onProgress: (checked, total) => setProgress({ checked, total }),
      });
      setSummary(result);
      await load();
    } catch (err) {
      if (!controller.signal.aborted) {
        setCheckError(err instanceof Error ? err.message : "Update check failed.");
      }
    } finally {
      setChecking(false);
      setProgress(null);
      abortRef.current = null;
    }
  }, [checking, load]);

  const openEvent = useCallback(
    async (row: EventRow) => {
      try {
        await markWorkUpdateEventsSeen(row.event.workId);
        await load();
      } catch {
        // Seen-state is cosmetic.
      }
      if (row.record) {
        router.push({
          pathname: "/story/[id]",
          params: { id: row.record.work.id },
        });
      }
    },
    [router, load],
  );

  const renderEvent = ({ item }: { item: EventRow }) => {
    const { event, record } = item;
    return (
      <Pressable
        style={({ pressed }) => [styles.eventRow, pressed && styles.eventRowPressed]}
        accessibilityRole="button"
        accessibilityLabel={`${record?.work.title ?? event.workId}, New Chapter: ${event.chapterTitle}${!event.seen ? ", unread" : ""}`}
        onPress={() => void openEvent(item)}
      >
        {record ? (
          <BookCoverCard
            work={record.work}
            localCoverUri={record.localCoverUri}
            width={40}
            compact
          />
        ) : (
          <View style={styles.eventCoverFallback} />
        )}
        <View style={styles.eventBody}>
          <Text style={styles.eventTitle} numberOfLines={1}>
            {record?.work.title ?? event.workId}
          </Text>
          <Text style={styles.eventSubtext} numberOfLines={1}>
            New Chapter: {event.chapterTitle}
          </Text>
          <Text style={styles.eventTime}>
            {formatRelativeTime(event.detectedAt)}
          </Text>
        </View>
        {!event.seen ? <View style={styles.unseenDot} /> : null}
      </Pressable>
    );
  };

  return (
    <View style={styles.screen}>
      <AppHeader
        title="Updates"
        showBrandMark
        variant="orange"
        rightSlot={
          <Pressable
            onPress={() => void runCheck()}
            hitSlop={8}
            disabled={checking}
            accessibilityRole="button"
            accessibilityLabel="Check for new chapters"
            style={styles.headerButton}
          >
            {checking ? (
              <ActivityIndicator size="small" color={TOKENS.colors.textOnOrange} />
            ) : (
              <RefreshCw size={20} color={TOKENS.colors.textOnOrange} />
            )}
          </Pressable>
        }
      />
      <TopSubTabBar
        tabs={UPDATES_TABS}
        activeKey={activeTab}
        onChange={setActiveTab}
      />

      {activeTab === "updates" ? (
        <>
          <View style={styles.checkBar}>
            <Pressable
              style={({ pressed }) => [
                styles.checkButton,
                pressed && { backgroundColor: TOKENS.colors.brandOrangePressed },
                checking && styles.checkButtonDisabled,
              ]}
              accessibilityRole="button"
              onPress={() => {
                if (checking) {
                  abortRef.current?.abort();
                } else {
                  void runCheck();
                }
              }}
            >
              <Text style={styles.checkButtonLabel}>
                {checking && progress
                  ? `STOP CHECKING (${progress.checked}/${progress.total})…`
                  : checking
                    ? "STOP CHECKING…"
                    : `CHECK FOR UPDATES (${ongoingCount})`}
              </Text>
            </Pressable>
            {summary ? (
              <Text style={styles.summaryText}>
                {summary.aborted
                  ? "Check stopped."
                  : summary.newChapterCount > 0
                    ? `${summary.newChapterCount} new chapter${summary.newChapterCount === 1 ? "" : "s"} in ${summary.worksWithUpdates} work${summary.worksWithUpdates === 1 ? "" : "s"}.`
                    : "No new chapters."}
                {summary.failed > 0 ? ` ${summary.failed} failed.` : ""}
                {summary.rateLimited ? " AO3 rate limit reached." : ""}
              </Text>
            ) : null}
            {checkError ? <Text style={styles.errorText}>{checkError}</Text> : null}
          </View>
          <FlatList
            data={events}
            keyExtractor={(row) => row.event.id}
            renderItem={renderEvent}
            ItemSeparatorComponent={() => <View style={styles.hairline} />}
            refreshControl={
              <RefreshControl
                refreshing={checking}
                onRefresh={() => void runCheck()}
                tintColor={TOKENS.colors.brandOrange}
                colors={[TOKENS.colors.brandOrange]}
              />
            }
            ListEmptyComponent={
              loading ? (
                <View style={styles.centerBox}>
                  <ActivityIndicator color={TOKENS.colors.brandOrange} />
                </View>
              ) : (
                <View style={styles.centerBox}>
                  <Text style={styles.emptyHeading}>No updates yet</Text>
                  <Text style={styles.emptySubtext}>
                    Pull to refresh or tap Check for Updates. Ongoing works in
                    your library are checked one at a time.
                  </Text>
                </View>
              )
            }
            contentContainerStyle={events.length === 0 ? styles.emptyContent : undefined}
          />
        </>
      ) : (
        <View style={styles.centerBox}>
          <Text style={styles.emptyHeading}>Activity</Text>
          <Text style={styles.emptySubtext}>
            Your votes and reading milestones will appear here. For now, your
            library progress lives on the Home and Library tabs.
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  headerButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  checkBar: {
    backgroundColor: TOKENS.colors.bgPrimary,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
    gap: 6,
  },
  checkButton: {
    minHeight: 44,
    borderRadius: TOKENS.radius.button,
    backgroundColor: TOKENS.colors.brandOrange,
    alignItems: "center",
    justifyContent: "center",
  },
  checkButtonDisabled: {
    opacity: 0.7,
  },
  checkButtonLabel: {
    color: TOKENS.colors.textOnOrange,
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: 0.6,
  },
  summaryText: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
  },
  errorText: {
    fontSize: 12,
    color: TOKENS.colors.ao3Crimson,
  },
  eventRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: TOKENS.colors.bgPrimary,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 12,
  },
  eventRowPressed: {
    backgroundColor: TOKENS.colors.bgSectionBand,
  },
  eventCoverFallback: {
    width: 40,
    height: 62,
    borderRadius: TOKENS.radius.cover,
    backgroundColor: TOKENS.colors.bgChip,
  },
  eventBody: {
    flex: 1,
    gap: 2,
  },
  eventTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
  },
  eventSubtext: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
  },
  eventTime: {
    fontSize: 11,
    color: TOKENS.colors.textMuted,
  },
  unseenDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: TOKENS.colors.notificationRed,
  },
  hairline: {
    height: 1,
    backgroundColor: TOKENS.colors.borderHairline,
  },
  centerBox: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    paddingVertical: 40,
    gap: 8,
  },
  emptyContent: {
    flexGrow: 1,
    justifyContent: "center",
  },
  emptyHeading: {
    fontSize: 16,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
  },
  emptySubtext: {
    fontSize: 13,
    lineHeight: 19,
    color: TOKENS.colors.textSecondary,
    textAlign: "center",
  },
});
