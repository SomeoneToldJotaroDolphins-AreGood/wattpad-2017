import { Directory, File, Paths } from "expo-file-system";
import type { UnifiedWork, WorkId } from "@wattpad2017/shared";
import { apiClient } from "../api/client";
import { toStoredCoverPath } from "../utils/coverPath";
import {
  createSerialQueue,
  defaultSleep,
  downloadWorkOfflineWithDeps,
  type DownloadDeps,
  type DownloadWorkOptions,
  type DownloadWorkProgress,
  type DownloadWorkResult,
} from "./downloadEngine";
import {
  getDownloadedChapterIds,
  saveChapter,
  setWorkLocalCoverUri,
  upsertWork,
} from "./schema";

export type {
  DownloadWorkOptions,
  DownloadWorkProgress,
  DownloadWorkResult,
};

async function downloadCoverToDisk(
  workId: WorkId,
  coverUrl: string | null,
  signal?: AbortSignal,
): Promise<string | null> {
  if (!coverUrl) return null;
  const media = apiClient.getMediaRequest(coverUrl);
  if (!media) return null;
  if (media.uri.startsWith("file://")) return media.uri;

  const coversDir = new Directory(Paths.document, "covers");
  if (!coversDir.exists) {
    coversDir.create({ intermediates: true, idempotent: true });
  }

  const safeName = `${workId.replace(/[^a-zA-Z0-9_-]/g, "_")}.img`;
  const targetFile = new File(coversDir, safeName);

  try {
    const downloaded = await File.downloadFileAsync(media.uri, targetFile, {
      headers: media.headers,
      idempotent: true,
      signal,
    });
    return toStoredCoverPath(downloaded.uri) ?? downloaded.uri;
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
      throw err;
    }
    return null;
  }
}

const defaultDeps: DownloadDeps = {
  upsertWork: (work) => upsertWork(work),
  getDownloadedChapterIds,
  fetchChapter: (source, workSourceId, chapterId, signal) =>
    apiClient.getChapter(source, workSourceId, chapterId, signal),
  saveChapter,
  downloadCover: downloadCoverToDisk,
  setWorkLocalCoverUri,
  sleep: defaultSleep,
};

const enqueueAo3Download = createSerialQueue();
const activeWorkDownloads = new Map<WorkId, Promise<DownloadWorkResult>>();

export function downloadWorkOffline(
  work: UnifiedWork,
  options?: DownloadWorkOptions,
): Promise<DownloadWorkResult> {
  const existing = activeWorkDownloads.get(work.id);
  if (existing) {
    return existing;
  }

  const run = () => downloadWorkOfflineWithDeps(work, defaultDeps, options);
  const promise = (
    work.source === "ao3" ? enqueueAo3Download(run) : run()
  ).finally(() => {
    activeWorkDownloads.delete(work.id);
  });

  activeWorkDownloads.set(work.id, promise);
  return promise;
}
