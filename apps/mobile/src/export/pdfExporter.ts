import { Directory, File, Paths } from "expo-file-system";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import type { UnifiedWork } from "@wattpad2017/shared";
import { apiClient } from "../api/client";
import { downloadWorkOffline } from "../db/downloadManager";
import {
  getChaptersForWork,
  getDownloadedChapterIds,
  getWorkById,
} from "../db/schema";
import {
  exportWorkToPdfWithDeps,
  type PdfExportDeps,
  type PdfExportProgress,
  type PdfExportResult,
  type PdfExportRunOptions,
} from "./pdfExportEngine";
import { detectImageMimeType, type PdfExportOptions } from "./pdfHtml";

export type { PdfExportProgress, PdfExportResult, PdfExportRunOptions };

const MAX_COVER_BYTES = 5 * 1024 * 1024;

function ensureExportsDirectory(): Directory {
  const dir = new Directory(Paths.cache, "exports");
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

async function readFileAsImageDataUri(file: File): Promise<string | null> {
  if (!file.exists || file.size <= 0 || file.size > MAX_COVER_BYTES) {
    return null;
  }
  const bytes = await file.bytes();
  const mime = detectImageMimeType(bytes);
  if (!mime) return null;
  const b64 = await file.base64();
  if (!b64) return null;
  return `data:${mime};base64,${b64}`;
}

async function loadCoverDataUri(
  localCoverUri: string | null,
  remoteCoverUrl: string | null,
  signal?: AbortSignal,
): Promise<string | null> {
  if (localCoverUri && localCoverUri.startsWith("file://")) {
    try {
      const localFile = new File(localCoverUri);
      const dataUri = await readFileAsImageDataUri(localFile);
      if (dataUri) return dataUri;
    } catch {
      // Fall through to remote fetch if cached local cover is unreadable.
    }
  }

  if (!remoteCoverUrl || signal?.aborted) {
    return null;
  }

  const media = apiClient.getMediaRequest(remoteCoverUrl);
  if (!media || media.uri.startsWith("file://")) {
    return null;
  }

  const exportsDir = ensureExportsDirectory();
  const tempFile = new File(
    exportsDir,
    `cover-tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.img`,
  );

  try {
    const downloaded = await File.downloadFileAsync(media.uri, tempFile, {
      headers: media.headers,
      idempotent: true,
      signal,
    });
    return await readFileAsImageDataUri(downloaded);
  } catch {
    return null;
  } finally {
    try {
      if (tempFile.exists) {
        tempFile.delete();
      }
    } catch {
      // Best-effort temp cleanup.
    }
  }
}

async function movePdfToNamedCache(
  tempUri: string,
  filename: string,
): Promise<string> {
  const exportsDir = ensureExportsDirectory();
  const target = new File(exportsDir, filename);
  if (target.exists) {
    target.delete();
  }

  const source = new File(tempUri);
  try {
    await source.move(target, { overwrite: true });
    return target.uri;
  } catch {
    await source.copy(target, { overwrite: true });
    try {
      if (source.exists) source.delete();
    } catch {
      // Best-effort cleanup of temp print file.
    }
    return target.uri;
  }
}

function resolveMediaUrlForPdf(rawUrl: string): string | null {
  const req = apiClient.getMediaRequest(rawUrl);
  return req?.uri ?? null;
}

const nativeDeps: PdfExportDeps = {
  fetchWork: (source, sourceId, signal) =>
    apiClient.getWork(source, sourceId, signal),
  downloadWork: (work, options) => downloadWorkOffline(work, options),
  getDownloadedChapterIds,
  getChaptersForWork,
  getWorkById,
  loadCoverDataUri,
  printHtmlToPdfFile: (html, dimensions) =>
    Print.printToFileAsync({
      html,
      width: dimensions.width,
      height: dimensions.height,
    }),
  movePdfToNamedCache,
  resolveMediaUrl: resolveMediaUrlForPdf,
};

/**
 * Generates a PDF file for `work` in the app's cache/exports directory,
 * downloading any missing chapters first when `options.scope === "all"`.
 */
export function generateWorkPdf(
  work: UnifiedWork,
  options: PdfExportOptions,
  runOptions?: PdfExportRunOptions,
): Promise<PdfExportResult> {
  return exportWorkToPdfWithDeps(work, options, nativeDeps, runOptions);
}

/**
 * Opens the native system share/save sheet for a generated PDF file.
 * Returns `false` if native sharing is unavailable on this platform.
 */
export async function sharePdfFile(
  fileUri: string,
  dialogTitle: string,
): Promise<boolean> {
  if (!(await Sharing.isAvailableAsync())) {
    return false;
  }
  await Sharing.shareAsync(fileUri, {
    mimeType: "application/pdf",
    dialogTitle,
    UTI: "com.adobe.pdf",
  });
  return true;
}
