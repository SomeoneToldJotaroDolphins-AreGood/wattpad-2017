/**
 * Pure validation + merge planning for library JSON backups.
 * No Expo imports so it can be unit-tested under Node.
 */
import {
  parseWorkId,
  type ChapterStub,
  type UnifiedChapter,
  type UnifiedWork,
  type WorkId,
} from "@wattpad2017/shared";
import type {
  LibraryStatus,
  ReadingListRecord,
  ReadingProgressRecord,
} from "../db/schema";

export const BACKUP_VERSION = 1;

export interface BackupWorkEntry {
  work: UnifiedWork;
  libraryStatus: LibraryStatus;
  addedAt: number;
  lastReadAt: number | null;
  progress: ReadingProgressRecord | null;
  chapters: UnifiedChapter[];
}

export interface LibraryBackup {
  version: number;
  exportedAt: number;
  works: BackupWorkEntry[];
  readingLists: ReadingListRecord[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWorkId(value: unknown): value is WorkId {
  return typeof value === "string" && parseWorkId(value) !== null;
}

function parseWork(raw: unknown): UnifiedWork | null {
  if (!isRecord(raw)) return null;
  if (!isWorkId(raw.id)) return null;
  const parsedId = parseWorkId(raw.id);
  if (!parsedId || (raw.source !== "wattpad" && raw.source !== "ao3")) return null;
  if (parsedId.source !== raw.source) return null;
  if (typeof raw.sourceId !== "string" || typeof raw.title !== "string") return null;
  if (!isRecord(raw.author) || typeof raw.author.name !== "string") return null;
  if (!isRecord(raw.stats) || !isRecord(raw.tags)) return null;
  if (!Array.isArray(raw.chapters)) return null;
  const chapters: ChapterStub[] = [];
  for (const stub of raw.chapters) {
    if (!isRecord(stub) || typeof stub.id !== "string" || typeof stub.title !== "string") {
      return null;
    }
    chapters.push({
      id: stub.id,
      title: stub.title,
      index: typeof stub.index === "number" ? stub.index : chapters.length,
      wordCount: typeof stub.wordCount === "number" ? stub.wordCount : undefined,
      publishedAt: typeof stub.publishedAt === "string" ? stub.publishedAt : undefined,
      isLocked: stub.isLocked === true ? true : undefined,
      commentCount: typeof stub.commentCount === "number" ? stub.commentCount : undefined,
    });
  }
  const status =
    raw.status === "ongoing" || raw.status === "completed" ? raw.status : "unknown";
  return {
    id: raw.id,
    source: raw.source,
    sourceId: raw.sourceId,
    title: raw.title,
    author: {
      name: raw.author.name,
      id: typeof raw.author.id === "string" ? raw.author.id : "",
      avatarUrl: typeof raw.author.avatarUrl === "string" ? raw.author.avatarUrl : undefined,
    },
    coverUrl: typeof raw.coverUrl === "string" ? raw.coverUrl : null,
    summary: typeof raw.summary === "string" ? raw.summary : "",
    status,
    rating: typeof raw.rating === "string" ? raw.rating : undefined,
    language: typeof raw.language === "string" ? raw.language : "English",
    stats: {
      reads: typeof raw.stats.reads === "number" ? raw.stats.reads : 0,
      votes: typeof raw.stats.votes === "number" ? raw.stats.votes : 0,
      parts: typeof raw.stats.parts === "number" ? raw.stats.parts : chapters.length,
      expectedParts:
        typeof raw.stats.expectedParts === "number" ? raw.stats.expectedParts : undefined,
      wordCount: typeof raw.stats.wordCount === "number" ? raw.stats.wordCount : undefined,
    },
    tags: {
      fandoms: Array.isArray(raw.tags.fandoms)
        ? raw.tags.fandoms.filter((t): t is string => typeof t === "string")
        : undefined,
      relationships: Array.isArray(raw.tags.relationships)
        ? raw.tags.relationships.filter((t): t is string => typeof t === "string")
        : undefined,
      characters: Array.isArray(raw.tags.characters)
        ? raw.tags.characters.filter((t): t is string => typeof t === "string")
        : undefined,
      warnings: Array.isArray(raw.tags.warnings)
        ? raw.tags.warnings.filter((t): t is string => typeof t === "string")
        : undefined,
      categories: Array.isArray(raw.tags.categories)
        ? raw.tags.categories.filter((t): t is string => typeof t === "string")
        : undefined,
      freeform: Array.isArray(raw.tags.freeform)
        ? raw.tags.freeform.filter((t): t is string => typeof t === "string")
        : [],
    },
    chapters,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date(0).toISOString(),
    isLocked: raw.isLocked === true ? true : undefined,
  };
}

function parseProgress(raw: unknown, workId: WorkId): ReadingProgressRecord | null {
  if (!isRecord(raw) || typeof raw.chapterId !== "string") return null;
  const clamp01 = (v: unknown): number =>
    typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
  return {
    workId,
    chapterId: raw.chapterId,
    chapterIndex: typeof raw.chapterIndex === "number" ? Math.max(0, raw.chapterIndex) : 0,
    scrollOffset: typeof raw.scrollOffset === "number" ? Math.max(0, raw.scrollOffset) : 0,
    pageIndex: typeof raw.pageIndex === "number" ? Math.max(0, raw.pageIndex) : 0,
    percentComplete: clamp01(raw.percentComplete),
    voted: raw.voted === true,
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : Date.now(),
  };
}

function parseChapter(raw: unknown, workId: WorkId): UnifiedChapter | null {
  if (!isRecord(raw) || typeof raw.id !== "string") return null;
  if (raw.workId !== workId) return null;
  if (raw.source !== "wattpad" && raw.source !== "ao3") return null;
  if (!Array.isArray(raw.paragraphs)) return null;
  const paragraphs = raw.paragraphs.filter(
    (p): p is Record<string, unknown> =>
      isRecord(p) && typeof p.html === "string",
  );
  return {
    id: raw.id,
    workId,
    source: raw.source,
    title: typeof raw.title === "string" ? raw.title : "Untitled",
    index: typeof raw.index === "number" ? raw.index : 0,
    startNotes: typeof raw.startNotes === "string" ? raw.startNotes : undefined,
    endNotes: typeof raw.endNotes === "string" ? raw.endNotes : undefined,
    paragraphs: paragraphs.map((p, i) => ({
      index: typeof p.index === "number" ? p.index : i,
      paragraphId: typeof p.paragraphId === "string" ? p.paragraphId : undefined,
      html: p.html as string,
      commentCount: typeof p.commentCount === "number" ? p.commentCount : undefined,
    })),
    prevChapterId: typeof raw.prevChapterId === "string" ? raw.prevChapterId : undefined,
    nextChapterId: typeof raw.nextChapterId === "string" ? raw.nextChapterId : undefined,
    isLocked: raw.isLocked === true ? true : undefined,
  };
}

/** Parses a backup JSON string; returns null on anything structurally invalid. */
export function parseLibraryBackup(raw: string): LibraryBackup | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.version !== BACKUP_VERSION) return null;
  if (!Array.isArray(parsed.works)) return null;

  const works: BackupWorkEntry[] = [];
  const seen = new Set<string>();
  for (const entry of parsed.works) {
    if (!isRecord(entry)) continue;
    const work = parseWork(entry.work);
    if (!work || seen.has(work.id)) continue;
    seen.add(work.id);
    const chapters: UnifiedChapter[] = [];
    if (Array.isArray(entry.chapters)) {
      for (const rawChapter of entry.chapters) {
        const chapter = parseChapter(rawChapter, work.id);
        if (chapter) chapters.push(chapter);
      }
    }
    works.push({
      work,
      libraryStatus: entry.libraryStatus === "archive" ? "archive" : "current",
      addedAt: typeof entry.addedAt === "number" ? entry.addedAt : Date.now(),
      lastReadAt: typeof entry.lastReadAt === "number" ? entry.lastReadAt : null,
      progress: parseProgress(entry.progress, work.id),
      chapters,
    });
  }

  const readingLists: ReadingListRecord[] = [];
  if (Array.isArray(parsed.readingLists)) {
    for (const rawList of parsed.readingLists) {
      if (!isRecord(rawList) || typeof rawList.id !== "string" || typeof rawList.name !== "string") {
        continue;
      }
      readingLists.push({
        id: rawList.id,
        name: rawList.name,
        createdAt: typeof rawList.createdAt === "number" ? rawList.createdAt : Date.now(),
        workIds: Array.isArray(rawList.workIds)
          ? rawList.workIds.filter(isWorkId)
          : [],
      });
    }
  }

  return {
    version: BACKUP_VERSION,
    exportedAt: typeof parsed.exportedAt === "number" ? parsed.exportedAt : Date.now(),
    works,
    readingLists,
  };
}
