/**
 * Pure PDF export orchestration engine.
 * Zero Expo/React Native imports so it can be unit-tested under Node.
 */
import type {
  Source,
  UnifiedChapter,
  UnifiedWork,
  WorkId,
} from "@wattpad2017/shared";
import type {
  DownloadWorkOptions,
  DownloadWorkResult,
} from "../db/downloadEngine";
import type { LibraryWorkRecord } from "../db/schema";
import {
  PDF_PAGE_DIMENSIONS,
  buildPdfFilename,
  buildStoryPdfHtml,
  orderChaptersForExport,
  type PdfExportOptions,
} from "./pdfHtml";

export type PdfExportProgress =
  | { stage: "fetching_metadata" }
  | {
      stage: "downloading";
      completed: number;
      total: number;
      currentChapterTitle: string;
    }
  | { stage: "building_html"; chapterCount: number }
  | { stage: "rendering_pdf"; chapterCount: number };

export interface PdfExportResult {
  fileUri: string;
  filename: string;
  exportedChapters: number;
  skippedChapters: number;
  aborted: boolean;
  downloadedNewChapters: boolean;
}

export interface PdfExportDeps {
  fetchWork: (
    source: Source,
    sourceId: string,
    signal?: AbortSignal,
  ) => Promise<UnifiedWork>;
  downloadWork: (
    work: UnifiedWork,
    options: DownloadWorkOptions,
  ) => Promise<DownloadWorkResult>;
  getDownloadedChapterIds: (workId: WorkId) => Promise<string[]>;
  getChaptersForWork: (workId: WorkId) => Promise<UnifiedChapter[]>;
  getWorkById: (workId: WorkId) => Promise<LibraryWorkRecord | null>;
  loadCoverDataUri: (
    localCoverUri: string | null,
    remoteCoverUrl: string | null,
    signal?: AbortSignal,
  ) => Promise<string | null>;
  printHtmlToPdfFile: (
    html: string,
    dimensions: { width: number; height: number },
  ) => Promise<{ uri: string }>;
  movePdfToNamedCache: (tempUri: string, filename: string) => Promise<string>;
  resolveMediaUrl?: (rawUrl: string) => string | null;
}

export interface PdfExportRunOptions {
  signal?: AbortSignal;
  onProgress?: (progress: PdfExportProgress) => void;
  exportedAt?: Date;
}

function abortedResult(downloadedNewChapters: boolean): PdfExportResult {
  return {
    fileUri: "",
    filename: "",
    exportedChapters: 0,
    skippedChapters: 0,
    aborted: true,
    downloadedNewChapters,
  };
}

/**
 * Orchestrates metadata lookup, missing-chapter download (when `scope === "all"`),
 * HTML generation, PDF rendering, and named cache placement.
 */
export async function exportWorkToPdfWithDeps(
  work: UnifiedWork,
  options: PdfExportOptions,
  deps: PdfExportDeps,
  runOptions: PdfExportRunOptions = {},
): Promise<PdfExportResult> {
  const { signal, onProgress, exportedAt } = runOptions;
  let downloadedNewChapters = false;

  if (signal?.aborted) {
    return abortedResult(false);
  }

  let resolvedWork = work;
  if (resolvedWork.chapters.length === 0 && options.scope === "all") {
    onProgress?.({ stage: "fetching_metadata" });
    try {
      resolvedWork = await deps.fetchWork(
        resolvedWork.source,
        resolvedWork.sourceId,
        signal,
      );
    } catch (err) {
      if (signal?.aborted) {
        return abortedResult(false);
      }
      throw err;
    }
  }

  if (signal?.aborted) {
    return abortedResult(false);
  }

  if (options.scope === "all") {
    const unlockedStubs = resolvedWork.chapters.filter((ch) => !ch.isLocked);
    if (unlockedStubs.length > 0) {
      const cachedIds = new Set(
        await deps.getDownloadedChapterIds(resolvedWork.id),
      );
      if (signal?.aborted) {
        return abortedResult(false);
      }
      const needsDownload = unlockedStubs.some((ch) => !cachedIds.has(ch.id));
      if (needsDownload) {
        const dlResult = await deps.downloadWork(resolvedWork, {
          signal,
          onProgress: (p) => {
            onProgress?.({
              stage: "downloading",
              completed: p.completed,
              total: p.total,
              currentChapterTitle: p.currentChapterTitle,
            });
          },
        });
        downloadedNewChapters = dlResult.downloaded > 0;
        if (dlResult.aborted || signal?.aborted) {
          return abortedResult(downloadedNewChapters);
        }
      }
    }
  }

  const cachedChapters = await deps.getChaptersForWork(resolvedWork.id);
  if (signal?.aborted) {
    return abortedResult(downloadedNewChapters);
  }

  const orderedChapters = orderChaptersForExport(resolvedWork, cachedChapters);
  if (orderedChapters.length === 0) {
    if (options.scope === "downloaded") {
      throw new Error(
        "No downloaded chapters found. Switch to Full Story or download chapters first.",
      );
    }
    throw new Error("No readable chapters are available to export.");
  }

  const skippedChapters = Math.max(
    0,
    resolvedWork.chapters.length - orderedChapters.length,
  );

  onProgress?.({
    stage: "building_html",
    chapterCount: orderedChapters.length,
  });

  let coverDataUri: string | null = null;
  if (options.includeCoverAndMeta) {
    try {
      const localRecord = await deps.getWorkById(resolvedWork.id);
      if (signal?.aborted) {
        return abortedResult(downloadedNewChapters);
      }
      coverDataUri = await deps.loadCoverDataUri(
        localRecord?.localCoverUri ?? null,
        resolvedWork.coverUrl,
        signal,
      );
    } catch {
      if (signal?.aborted) {
        return abortedResult(downloadedNewChapters);
      }
      coverDataUri = null;
    }
  }

  if (signal?.aborted) {
    return abortedResult(downloadedNewChapters);
  }

  const html = buildStoryPdfHtml({
    work: resolvedWork,
    chapters: orderedChapters,
    options,
    coverDataUri,
    exportedAt,
    skippedChapters,
    resolveMediaUrl: deps.resolveMediaUrl,
  });

  if (signal?.aborted) {
    return abortedResult(downloadedNewChapters);
  }

  onProgress?.({
    stage: "rendering_pdf",
    chapterCount: orderedChapters.length,
  });

  const dims = PDF_PAGE_DIMENSIONS[options.pageSize];
  const printed = await deps.printHtmlToPdfFile(html, {
    width: dims.width,
    height: dims.height,
  });

  if (signal?.aborted) {
    return abortedResult(downloadedNewChapters);
  }

  const filename = buildPdfFilename(resolvedWork.title, resolvedWork.sourceId);
  const fileUri = await deps.movePdfToNamedCache(printed.uri, filename);

  return {
    fileUri,
    filename,
    exportedChapters: orderedChapters.length,
    skippedChapters,
    aborted: false,
    downloadedNewChapters,
  };
}
