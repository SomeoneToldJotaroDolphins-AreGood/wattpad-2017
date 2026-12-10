import { apiClient } from "../api/client";
import { defaultSleep } from "./downloadEngine";
import {
  getLibraryWorks,
  insertUpdateEvent,
  setWorkLastCheckedAt,
  setWorkUnreadFlag,
  upsertWork,
} from "./schema";
import {
  runUpdateCheck,
  stubsToKnownIds,
  type UpdateCheckOptions,
  type UpdateCheckSummary,
  type UpdateCheckTarget,
} from "./updateChecker";

export type { UpdateCheckOptions, UpdateCheckSummary };

let activeCheck: Promise<UpdateCheckSummary> | null = null;

/** Sequential sweep of all ongoing library works; deduplicated globally. */
export function checkLibraryUpdates(
  options: UpdateCheckOptions = {},
): Promise<UpdateCheckSummary> {
  if (activeCheck) return activeCheck;
  activeCheck = runUpdateCheck(
    {
      getTargets: async (): Promise<UpdateCheckTarget[]> => {
        const records = await getLibraryWorks();
        return records.map((record) => ({
          workId: record.work.id,
          source: record.work.source,
          sourceId: record.work.sourceId,
          status: record.work.status,
          knownChapterIds: stubsToKnownIds(record.work.chapters),
          knownChapterCount: record.work.chapters.length || record.work.stats.parts,
        }));
      },
      fetchWork: (target, signal) =>
        apiClient.getWork(target.source, target.sourceId, signal),
      onWorkChecked: async (result) => {
        if (result.latestWork.isLocked && result.latestWork.chapters.length === 0) {
          await setWorkLastCheckedAt(result.workId, Date.now());
          return;
        }
        // Refresh cached metadata; keep library status / unread state intact.
        await upsertWork(result.latestWork);
        if (result.newChapters.length > 0) {
          const now = Date.now();
          for (const chapter of result.newChapters) {
            await insertUpdateEvent({
              id: `${result.workId}:${chapter.id}`,
              workId: result.workId,
              chapterId: chapter.id,
              chapterTitle: chapter.title,
              detectedAt: now,
            });
          }
          await setWorkUnreadFlag(result.workId, true);
        } else {
          await setWorkLastCheckedAt(result.workId, Date.now());
        }
      },
      sleep: defaultSleep,
    },
    options,
  ).finally(() => {
    activeCheck = null;
  });
  return activeCheck;
}
