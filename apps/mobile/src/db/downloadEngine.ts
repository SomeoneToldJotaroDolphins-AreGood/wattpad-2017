import type {
  Source,
  UnifiedChapter,
  UnifiedWork,
  WorkId,
} from "@wattpad2017/shared";

export interface DownloadWorkProgress {
  workId: WorkId;
  completed: number;
  total: number;
  skipped: number;
  failed: number;
  currentChapterTitle: string;
}

export interface DownloadWorkOptions {
  force?: boolean;
  /** Polite delay between sequential AO3 chapter requests (default 1500ms). */
  ao3DelayMs?: number;
  /** Light spacing between sequential Wattpad chapter requests (default 150ms). */
  wattpadDelayMs?: number;
  /** Base exponential backoff delay on 429/503 responses (default 2000ms). */
  rateLimitBackoffMs?: number;
  /** Max retries per chapter on 429/503 responses (default 3). */
  maxRateLimitRetries?: number;
  signal?: AbortSignal;
  onProgress?: (progress: DownloadWorkProgress) => void;
}

export interface DownloadWorkResult {
  workId: WorkId;
  downloaded: number;
  skipped: number;
  failed: number;
  localCoverUri: string | null;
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
 * Creates an in-memory strictly sequential FIFO queue (concurrency = 1).
 * Used to guarantee AO3 downloads never overlap even if triggered concurrently.
 */
export function createSerialQueue() {
  let tail: Promise<unknown> = Promise.resolve();

  return function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = tail.then(task, task);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}

export interface DownloadDeps {
  upsertWork: (work: UnifiedWork) => Promise<void>;
  getDownloadedChapterIds: (workId: WorkId) => Promise<string[]>;
  fetchChapter: (
    source: Source,
    workSourceId: string,
    chapterId: string,
    signal?: AbortSignal,
  ) => Promise<UnifiedChapter>;
  saveChapter: (chapter: UnifiedChapter) => Promise<void>;
  downloadCover: (
    workId: WorkId,
    coverUrl: string | null,
    signal?: AbortSignal,
  ) => Promise<string | null>;
  setWorkLocalCoverUri: (
    workId: WorkId,
    uri: string | null,
  ) => Promise<void>;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new Error("Download aborted"));
  }
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Download aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Strictly sequential offline downloader.
 * - Never sends parallel bursts (critical for AO3 politeness).
 * - Skips chapters already cached in SQLite unless `force: true`.
 * - Caches the proxied cover image via the injected cover downloader when available.
 */
export async function downloadWorkOfflineWithDeps(
  work: UnifiedWork,
  deps: DownloadDeps,
  options: DownloadWorkOptions = {},
): Promise<DownloadWorkResult> {
  const {
    force = false,
    ao3DelayMs = 1500,
    wattpadDelayMs = 150,
    rateLimitBackoffMs = 2000,
    maxRateLimitRetries = 3,
    signal,
    onProgress,
  } = options;

  await deps.upsertWork(work);

  let localCoverUri: string | null = null;
  if (work.coverUrl && !signal?.aborted) {
    try {
      localCoverUri = await deps.downloadCover(work.id, work.coverUrl, signal);
    } catch {
      if (signal?.aborted) {
        return {
          workId: work.id,
          downloaded: 0,
          skipped: 0,
          failed: 0,
          localCoverUri: null,
          aborted: true,
        };
      }
      localCoverUri = null;
    }
    if (localCoverUri) {
      await deps.setWorkLocalCoverUri(work.id, localCoverUri);
    }
  }

  const alreadyCached = new Set(
    force ? [] : await deps.getDownloadedChapterIds(work.id),
  );
  const total = work.chapters.length;
  const delayMs = work.source === "ao3" ? ao3DelayMs : wattpadDelayMs;

  let downloaded = 0;
  let skipped = 0;
  let failed = 0;
  let fetchedAnyNetwork = false;
  let rateLimited = false;

  for (const stub of work.chapters) {
    if (signal?.aborted) {
      return {
        workId: work.id,
        downloaded,
        skipped,
        failed,
        localCoverUri,
        aborted: true,
      };
    }

    if (alreadyCached.has(stub.id)) {
      skipped += 1;
      onProgress?.({
        workId: work.id,
        completed: downloaded + skipped,
        total,
        skipped,
        failed,
        currentChapterTitle: stub.title,
      });
      continue;
    }

    if (fetchedAnyNetwork && delayMs > 0) {
      try {
        await deps.sleep(delayMs, signal);
      } catch {
        return {
          workId: work.id,
          downloaded,
          skipped,
          failed,
          localCoverUri,
          aborted: true,
        };
      }
    }

    onProgress?.({
      workId: work.id,
      completed: downloaded + skipped,
      total,
      skipped,
      failed,
      currentChapterTitle: stub.title,
    });

    let attempt = 0;
    let saved = false;
    let exhaustedRateLimit = false;

    while (attempt <= maxRateLimitRetries) {
      try {
        fetchedAnyNetwork = true;
        const chapter = await deps.fetchChapter(
          work.source,
          work.sourceId,
          stub.id,
          signal,
        );
        if (chapter.isLocked) {
          break;
        }
        await deps.saveChapter(chapter);
        downloaded += 1;
        saved = true;
        break;
      } catch (err) {
        if (signal?.aborted) {
          return {
            workId: work.id,
            downloaded,
            skipped,
            failed,
            localCoverUri,
            aborted: true,
          };
        }

        const rl = getRateLimitInfo(err);
        if (rl.isRateLimited && attempt < maxRateLimitRetries) {
          const expDelay = rateLimitBackoffMs * Math.pow(2, attempt);
          const waitMs = rl.retryAfterSeconds
            ? Math.max(rl.retryAfterSeconds * 1000, expDelay)
            : expDelay;
          attempt += 1;
          try {
            await deps.sleep(waitMs, signal);
          } catch {
            return {
              workId: work.id,
              downloaded,
              skipped,
              failed,
              localCoverUri,
              aborted: true,
            };
          }
          continue;
        }

        if (rl.isRateLimited) {
          exhaustedRateLimit = true;
          rateLimited = true;
        }
        break;
      }
    }

    if (!saved) {
      failed += 1;
    }

    onProgress?.({
      workId: work.id,
      completed: downloaded + skipped,
      total,
      skipped,
      failed,
      currentChapterTitle: stub.title,
    });

    // Respect AO3 politeness: if still rate-limited after exponential retries,
    // stop instead of sending further requests for remaining chapters.
    if (exhaustedRateLimit && work.source === "ao3") {
      break;
    }
  }

  return {
    workId: work.id,
    downloaded,
    skipped,
    failed,
    localCoverUri,
    aborted: false,
    rateLimited: rateLimited || undefined,
  };
}

/**
 * Deduplicates concurrent downloads per WorkId while fanning out progress to all
 * attached callers and only aborting the underlying work when every caller aborts.
 */
export function createWorkDownloadCoordinator(
  runDownload: (
    work: UnifiedWork,
    options: DownloadWorkOptions,
  ) => Promise<DownloadWorkResult>,
) {
  interface ActiveJob {
    masterController: AbortController;
    latestProgress: DownloadWorkProgress | null;
    waiters: Set<{
      onProgress?: (progress: DownloadWorkProgress) => void;
    }>;
    sharedPromise: Promise<DownloadWorkResult>;
  }

  const activeJobs = new Map<WorkId, ActiveJob>();

  return function downloadWork(
    work: UnifiedWork,
    options: DownloadWorkOptions = {},
  ): Promise<DownloadWorkResult> {
    const { signal, onProgress, ...restOptions } = options;
    if (signal?.aborted) {
      return Promise.resolve({
        workId: work.id,
        downloaded: 0,
        skipped: 0,
        failed: 0,
        localCoverUri: null,
        aborted: true,
      });
    }

    let job = activeJobs.get(work.id);
    if (!job) {
      const masterController = new AbortController();
      const waiters = new Set<{
        onProgress?: (progress: DownloadWorkProgress) => void;
      }>();

      const createdJob: ActiveJob = {
        masterController,
        latestProgress: null,
        waiters,
        sharedPromise: Promise.resolve({} as DownloadWorkResult),
      };

      createdJob.sharedPromise = runDownload(work, {
        ...restOptions,
        signal: masterController.signal,
        onProgress: (prog) => {
          createdJob.latestProgress = prog;
          for (const waiter of waiters) {
            waiter.onProgress?.(prog);
          }
        },
      }).finally(() => {
        activeJobs.delete(work.id);
      });

      activeJobs.set(work.id, createdJob);
      job = createdJob;
    }

    const activeJob = job;
    const waiter = { onProgress };
    activeJob.waiters.add(waiter);
    if (activeJob.latestProgress) {
      onProgress?.(activeJob.latestProgress);
    }

    return new Promise<DownloadWorkResult>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        signal?.removeEventListener("abort", onAbort);
        activeJob.waiters.delete(waiter);
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        if (activeJob.waiters.size === 0) {
          activeJob.masterController.abort();
        }
        resolve({
          workId: work.id,
          downloaded: 0,
          skipped: 0,
          failed: 0,
          localCoverUri: null,
          aborted: true,
        });
      };

      signal?.addEventListener("abort", onAbort, { once: true });

      activeJob.sharedPromise.then(
        (res) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(res);
        },
        (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        },
      );
    });
  };
}
