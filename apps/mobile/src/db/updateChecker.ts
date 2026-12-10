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
 * When `knownChapterIds` is empty (e.g. a work saved from a search blurb),
 * only chapters appended beyond `knownChapterCount` are treated as new,
 * and an unpopulated baseline (`knownChapterCount === 0`) emits none.
 */
export function detectNewChapters(
  target: UpdateCheckTarget,
  latestWork: UnifiedWork,
): DetectedChapter[] {
  if (target.knownChapterIds.length === 0) {
    if (target.knownChapterCount <= 0) {
      return [];
    }
    return latestWork.chapters
      .slice(target.knownChapterCount)
      .map((stub) => ({ id: stub.id, title: stub.title, index: stub.index }));
  }
  if (
    target.knownChapterIds.length === 1 &&
    target.knownChapterIds[0] === "single" &&
    latestWork.chapters.length > 0 &&
    latestWork.chapters[0]?.id !== "single"
  ) {
    return latestWork.chapters
      .slice(1)
      .map((stub) => ({ id: stub.id, title: stub.title, index: stub.index }));
  }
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
  rateLimitBackoffMs?: number;
  maxRateLimitRetries?: number;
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
  rateLimited?: boolean;
}

interface HttpStatusError {
  status?: number;
  retryAfterSeconds?: number;
}

function getRateLimitInfo(error: unknown): {
  isRateLimited: boolean;
  retryAfterSeconds?: number;
} {
  if (!error || typeof error !== "object") {
    return { isRateLimited: false };
  }
  const err = error as HttpStatusError;
  if (err.status === 429 || err.status === 503) {
    return {
      isRateLimited: true,
      retryAfterSeconds:
        typeof err.retryAfterSeconds === "number" &&
        Number.isFinite(err.retryAfterSeconds) &&
        err.retryAfterSeconds > 0
          ? err.retryAfterSeconds
          : undefined,
    };
  }
  return { isRateLimited: false };
}

/**
 * Checks every target strictly one at a time (AO3 gets extra spacing and
 * exponential backoff on 429/503; exhausted AO3 rate limits skip remaining AO3
 * works while still letting Wattpad works finish).
 */
export async function runUpdateCheck(
  deps: UpdateCheckDeps,
  options: UpdateCheckOptions = {},
): Promise<UpdateCheckSummary> {
  const ao3Delay = options.ao3DelayMs ?? 1500;
  const wattpadDelay = options.wattpadDelayMs ?? 250;
  const rateLimitBackoffMs = options.rateLimitBackoffMs ?? 2000;
  const maxRateLimitRetries = options.maxRateLimitRetries ?? 2;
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

  let ao3RateLimitTripped = false;
  let fetchedAnyNetwork = false;
  let lastFetchedSource: UnifiedWork["source"] | null = null;

  for (let i = 0; i < targets.length; i++) {
    if (options.signal?.aborted) {
      summary.aborted = true;
      break;
    }
    const target = targets[i];
    if (!target) continue;

    if (ao3RateLimitTripped && target.source === "ao3") {
      summary.failed += 1;
      options.onProgress?.(summary.checked + summary.failed, summary.total, "");
      continue;
    }

    if (fetchedAnyNetwork) {
      const delay =
        lastFetchedSource === "ao3" || target.source === "ao3"
          ? ao3Delay
          : wattpadDelay;
      try {
        await deps.sleep(delay, options.signal);
      } catch {
        summary.aborted = true;
        break;
      }
      if (options.signal?.aborted) {
        summary.aborted = true;
        break;
      }
    }

    let attempt = 0;
    let succeeded = false;
    let latest: UnifiedWork | null = null;

    while (attempt <= maxRateLimitRetries) {
      try {
        fetchedAnyNetwork = true;
        lastFetchedSource = target.source;
        latest = await deps.fetchWork(target, options.signal);
        succeeded = true;
        break;
      } catch (err) {
        if (options.signal?.aborted) {
          summary.aborted = true;
          break;
        }
        const rl = getRateLimitInfo(err);
        if (
          target.source === "ao3" &&
          rl.isRateLimited &&
          attempt < maxRateLimitRetries
        ) {
          const expDelay = rateLimitBackoffMs * Math.pow(2, attempt);
          const waitMs = rl.retryAfterSeconds
            ? Math.max(rl.retryAfterSeconds * 1000, expDelay)
            : expDelay;
          attempt += 1;
          try {
            await deps.sleep(waitMs, options.signal);
          } catch {
            summary.aborted = true;
            break;
          }
          if (options.signal?.aborted) {
            summary.aborted = true;
            break;
          }
          continue;
        }
        if (rl.isRateLimited && target.source === "ao3") {
          ao3RateLimitTripped = true;
          summary.rateLimited = true;
        }
        break;
      }
    }

    if (summary.aborted) break;

    if (succeeded && latest) {
      try {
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
        options.onProgress?.(
          summary.checked + summary.failed,
          summary.total,
          latest.title,
        );
      } catch {
        summary.failed += 1;
        options.onProgress?.(summary.checked + summary.failed, summary.total, "");
      }
    } else {
      summary.failed += 1;
      options.onProgress?.(summary.checked + summary.failed, summary.total, "");
    }
  }
  return summary;
}

/** Maps a library record's chapter stubs to the checker target shape. */
export function stubsToKnownIds(stubs: readonly ChapterStub[]): string[] {
  return stubs.map((s) => s.id);
}
