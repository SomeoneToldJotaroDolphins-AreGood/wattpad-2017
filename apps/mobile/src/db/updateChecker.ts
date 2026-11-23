/**
 * Sequential, polite new-chapter checker for library works.
 * Pure logic lives here so it can be unit-tested without Expo/SQLite.
 */
import type {
  ChapterStub,
  UnifiedWork,
  WorkId,
} from "@wattpad2017/shared";

export interface UpdateCheckTarget {
  workId: WorkId;
  source: UnifiedWork["source"];
  sourceId: string;
  status: UnifiedWork["status"];
  knownChapterIds: readonly string[];
  knownChapterCount: number;
}

export interface DetectedChapter {
  id: string;
  title: string;
  index: number;
}

export interface WorkUpdateResult {
  workId: WorkId;
  newChapters: DetectedChapter[];
  latestWork: UnifiedWork;
}

/** Works worth checking: ongoing/unknown status only; completed fics never change. */
export function shouldCheckWork(status: UnifiedWork["status"]): boolean {
  return status !== "completed";
}

/**
 * Diffs a freshly fetched work against locally known chapter ids.
 * Only chapters appended beyond the known count are "new" (avoids
 * re-flagging when upstream reorders or renames parts).
 */
export function detectNewChapters(
  target: UpdateCheckTarget,
  latestWork: UnifiedWork,
): DetectedChapter[] {
  const known = new Set(target.knownChapterIds);
  const fresh: DetectedChapter[] = [];
  for (const stub of latestWork.chapters) {
    if (!known.has(stub.id)) {
      fresh.push({ id: stub.id, title: stub.title, index: stub.index });
    }
  }
  return fresh;
}

export interface UpdateCheckDeps {
  getTargets: () => Promise<UpdateCheckTarget[]>;
  fetchWork: (
    target: UpdateCheckTarget,
    signal?: AbortSignal,
  ) => Promise<UnifiedWork>;
  onWorkChecked: (result: WorkUpdateResult) => Promise<void>;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface UpdateCheckOptions {
  ao3DelayMs?: number;
  wattpadDelayMs?: number;
  signal?: AbortSignal;
  onProgress?: (checked: number, total: number, currentTitle: string) => void;
}

export interface UpdateCheckSummary {
  checked: number;
  total: number;
  worksWithUpdates: number;
  newChapterCount: number;
  failed: number;
  aborted: boolean;
}

/**
 * Checks every target strictly one at a time (AO3 gets extra spacing).
 * A single upstream failure never aborts the whole sweep.
 */
export async function runUpdateCheck(
  deps: UpdateCheckDeps,
  options: UpdateCheckOptions = {},
): Promise<UpdateCheckSummary> {
  const ao3Delay = options.ao3DelayMs ?? 1500;
  const wattpadDelay = options.wattpadDelayMs ?? 250;
  const targets = (await deps.getTargets()).filter((t) =>
    shouldCheckWork(t.status),
  );
  const summary: UpdateCheckSummary = {
    checked: 0,
    total: targets.length,
    worksWithUpdates: 0,
    newChapterCount: 0,
    failed: 0,
    aborted: false,
  };

  for (let i = 0; i < targets.length; i++) {
    if (options.signal?.aborted) {
      summary.aborted = true;
      break;
    }
    const target = targets[i];
    if (!target) continue;
    if (i > 0) {
      const prev = targets[i - 1];
      const delay =
        prev?.source === "ao3" || target.source === "ao3"
          ? ao3Delay
          : wattpadDelay;
      await deps.sleep(delay, options.signal);
      if (options.signal?.aborted) {
        summary.aborted = true;
        break;
      }
    }
    try {
      const latest = await deps.fetchWork(target, options.signal);
      const newChapters = detectNewChapters(target, latest);
      await deps.onWorkChecked({
        workId: target.workId,
        newChapters,
        latestWork: latest,
      });
      summary.checked += 1;
      if (newChapters.length > 0) {
        summary.worksWithUpdates += 1;
        summary.newChapterCount += newChapters.length;
      }
      options.onProgress?.(summary.checked, summary.total, latest.title);
    } catch (err) {
      if (options.signal?.aborted) {
        summary.aborted = true;
        break;
      }
      summary.failed += 1;
      options.onProgress?.(summary.checked, summary.total, "");
      void err;
    }
  }
  return summary;
}

/** Maps a library record's chapter stubs to the checker target shape. */
export function stubsToKnownIds(stubs: readonly ChapterStub[]): string[] {
  return stubs.map((s) => s.id);
}
