import * as SQLite from "expo-sqlite";
import { Paths } from "expo-file-system";
import type {
  ChapterStub,
  Source,
  UnifiedChapter,
  UnifiedParagraph,
  UnifiedStats,
  UnifiedTags,
  UnifiedWork,
  WorkId,
  WorkStatus,
} from "@wattpad2017/shared";
import { resolveCoverUri, toStoredCoverPath } from "../utils/coverPath";
import {
  BACKUP_VERSION,
  type BackupWorkEntry,
  type LibraryBackup,
} from "./backup";

export type LibraryStatus = "current" | "archive";

export interface LibraryWorkRecord {
  work: UnifiedWork;
  localCoverUri: string | null;
  libraryStatus: LibraryStatus;
  hasUnreadUpdate: boolean;
  addedAt: number;
  lastCheckedAt: number | null;
  lastReadAt: number | null;
  downloadedChapters: number;
  progress: ReadingProgressRecord | null;
}

export interface ReadingProgressRecord {
  workId: WorkId;
  chapterId: string;
  chapterIndex: number;
  scrollOffset: number;
  pageIndex: number;
  percentComplete: number;
  voted: boolean;
  updatedAt: number;
}

export interface ReadingListRecord {
  id: string;
  name: string;
  createdAt: number;
  workIds: WorkId[];
}

export interface UpdateEventRecord {
  id: string;
  workId: WorkId;
  chapterId: string;
  chapterTitle: string;
  detectedAt: number;
  seen: boolean;
}

export interface BookmarkRecord {
  id: string;
  workId: WorkId;
  chapterId: string;
  chapterTitle: string;
  chapterIndex: number;
  paragraphIndex: number;
  scrollOffset: number;
  excerpt: string;
  createdAt: number;
}

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS works (
  id TEXT PRIMARY KEY NOT NULL,
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  title TEXT NOT NULL,
  author_name TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_avatar_url TEXT,
  cover_url TEXT,
  local_cover_uri TEXT,
  summary TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'unknown',
  rating TEXT,
  language TEXT NOT NULL DEFAULT 'English',
  stats_json TEXT NOT NULL,
  tags_json TEXT NOT NULL,
  chapters_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  library_status TEXT NOT NULL DEFAULT 'current',
  has_unread_update INTEGER NOT NULL DEFAULT 0,
  added_at INTEGER NOT NULL,
  last_checked_at INTEGER,
  last_read_at INTEGER
);

CREATE TABLE IF NOT EXISTS chapters (
  id TEXT NOT NULL,
  work_id TEXT NOT NULL,
  source TEXT NOT NULL,
  title TEXT NOT NULL,
  chapter_index INTEGER NOT NULL,
  start_notes TEXT,
  end_notes TEXT,
  paragraphs_json TEXT NOT NULL,
  prev_chapter_id TEXT,
  next_chapter_id TEXT,
  locked INTEGER NOT NULL DEFAULT 0,
  downloaded_at INTEGER NOT NULL,
  PRIMARY KEY (work_id, id),
  FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_chapters_work_id ON chapters(work_id);

CREATE TABLE IF NOT EXISTS reading_progress (
  work_id TEXT PRIMARY KEY NOT NULL,
  chapter_id TEXT NOT NULL,
  chapter_index INTEGER NOT NULL,
  scroll_offset REAL NOT NULL DEFAULT 0,
  page_index INTEGER NOT NULL DEFAULT 0,
  percent_complete REAL NOT NULL DEFAULT 0,
  voted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS reading_lists (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reading_list_items (
  list_id TEXT NOT NULL,
  work_id TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (list_id, work_id),
  FOREIGN KEY (list_id) REFERENCES reading_lists(id) ON DELETE CASCADE,
  FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS update_events (
  id TEXT PRIMARY KEY NOT NULL,
  work_id TEXT NOT NULL,
  chapter_id TEXT NOT NULL,
  chapter_title TEXT NOT NULL,
  detected_at INTEGER NOT NULL,
  seen INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_update_events_detected ON update_events(detected_at DESC);

CREATE TABLE IF NOT EXISTS bookmarks (
  id TEXT PRIMARY KEY NOT NULL,
  work_id TEXT NOT NULL,
  chapter_id TEXT NOT NULL,
  chapter_title TEXT NOT NULL,
  chapter_index INTEGER NOT NULL,
  paragraph_index INTEGER NOT NULL DEFAULT 0,
  scroll_offset REAL NOT NULL DEFAULT 0,
  excerpt TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bookmarks_work_id ON bookmarks(work_id, created_at DESC);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`;

interface WorkJoinedRow {
  id: string;
  source: string;
  source_id: string;
  title: string;
  author_name: string;
  author_id: string;
  author_avatar_url: string | null;
  cover_url: string | null;
  local_cover_uri: string | null;
  summary: string;
  status: string;
  rating: string | null;
  language: string;
  stats_json: string;
  tags_json: string;
  chapters_json: string;
  updated_at: string;
  library_status: string;
  has_unread_update: number;
  added_at: number;
  last_checked_at: number | null;
  last_read_at: number | null;
  downloaded_chapters: number;
  progress_chapter_id: string | null;
  progress_chapter_index: number | null;
  progress_scroll_offset: number | null;
  progress_page_index: number | null;
  progress_percent_complete: number | null;
  progress_voted: number | null;
  progress_updated_at: number | null;
}

interface ChapterRow {
  id: string;
  work_id: string;
  source: string;
  title: string;
  chapter_index: number;
  start_notes: string | null;
  end_notes: string | null;
  paragraphs_json: string;
  prev_chapter_id: string | null;
  next_chapter_id: string | null;
  locked: number;
  downloaded_at: number;
}

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export async function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync("wattpad2017.db");
      await db.execAsync("PRAGMA journal_mode = WAL;");
      await db.execAsync("PRAGMA foreign_keys = ON;");
      await db.execAsync(SCHEMA_SQL);

      // Migrate legacy single-column PK chapters(id) to composite PRIMARY KEY (work_id, id)
      // so AO3 single-chapter works (id = "single") never collide across works.
      const tableMeta = await db.getFirstAsync<{ sql: string | null }>(
        `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'chapters'`,
      );
      if (tableMeta?.sql && !/PRIMARY\s+KEY\s*\(\s*work_id\s*,\s*id\s*\)/i.test(tableMeta.sql)) {
        await db.withTransactionAsync(async () => {
          await db.execAsync(`
            CREATE TABLE chapters_new (
              id TEXT NOT NULL,
              work_id TEXT NOT NULL,
              source TEXT NOT NULL,
              title TEXT NOT NULL,
              chapter_index INTEGER NOT NULL,
              start_notes TEXT,
              end_notes TEXT,
              paragraphs_json TEXT NOT NULL,
              prev_chapter_id TEXT,
              next_chapter_id TEXT,
              locked INTEGER NOT NULL DEFAULT 0,
              downloaded_at INTEGER NOT NULL,
              PRIMARY KEY (work_id, id),
              FOREIGN KEY (work_id) REFERENCES works(id) ON DELETE CASCADE
            );
            INSERT OR IGNORE INTO chapters_new
              SELECT id, work_id, source, title, chapter_index, start_notes, end_notes,
                     paragraphs_json, prev_chapter_id, next_chapter_id, locked, downloaded_at
              FROM chapters;
            DROP TABLE chapters;
            ALTER TABLE chapters_new RENAME TO chapters;
            CREATE INDEX IF NOT EXISTS idx_chapters_work_id ON chapters(work_id);
          `);
        });
      }

      return db;
    })().catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapWorkRow(row: WorkJoinedRow): LibraryWorkRecord {
  const work: UnifiedWork = {
    id: row.id as WorkId,
    source: (row.source === "ao3" ? "ao3" : "wattpad") as Source,
    sourceId: row.source_id,
    title: row.title,
    author: {
      name: row.author_name,
      id: row.author_id,
      avatarUrl: row.author_avatar_url ?? undefined,
    },
    coverUrl: row.cover_url,
    summary: row.summary,
    status: row.status as WorkStatus,
    rating: row.rating ?? undefined,
    language: row.language,
    stats: safeParseJson<UnifiedStats>(row.stats_json, {
      reads: 0,
      votes: 0,
      parts: 0,
    }),
    tags: safeParseJson<UnifiedTags>(row.tags_json, { freeform: [] }),
    chapters: safeParseJson<ChapterStub[]>(row.chapters_json, []),
    updatedAt: row.updated_at,
  };

  const progress: ReadingProgressRecord | null =
    row.progress_chapter_id !== null
      ? {
          workId: row.id as WorkId,
          chapterId: row.progress_chapter_id,
          chapterIndex: row.progress_chapter_index ?? 0,
          scrollOffset: row.progress_scroll_offset ?? 0,
          pageIndex: row.progress_page_index ?? 0,
          percentComplete: row.progress_percent_complete ?? 0,
          voted: Boolean(row.progress_voted),
          updatedAt: row.progress_updated_at ?? 0,
        }
      : null;

  return {
    work,
    localCoverUri: resolveCoverUri(row.local_cover_uri, Paths.document.uri),
    libraryStatus: row.library_status === "archive" ? "archive" : "current",
    hasUnreadUpdate: Boolean(row.has_unread_update),
    addedAt: row.added_at,
    lastCheckedAt: row.last_checked_at,
    lastReadAt: row.last_read_at,
    downloadedChapters: row.downloaded_chapters ?? 0,
    progress,
  };
}

const WORK_SELECT_SQL = `
  SELECT
    w.*,
    (SELECT COUNT(*) FROM chapters c WHERE c.work_id = w.id AND c.locked = 0 AND c.paragraphs_json != '[]') AS downloaded_chapters,
    rp.chapter_id AS progress_chapter_id,
    rp.chapter_index AS progress_chapter_index,
    rp.scroll_offset AS progress_scroll_offset,
    rp.page_index AS progress_page_index,
    rp.percent_complete AS progress_percent_complete,
    rp.voted AS progress_voted,
    rp.updated_at AS progress_updated_at
  FROM works w
  LEFT JOIN reading_progress rp ON rp.work_id = w.id
`;

export async function upsertWork(
  work: UnifiedWork,
  options?: {
    libraryStatus?: LibraryStatus;
    localCoverUri?: string | null;
    hasUnreadUpdate?: boolean;
    lastReadAt?: number | null;
  },
): Promise<void> {
  const db = await getDatabase();
  const now = Date.now();
  await db.runAsync(
    `INSERT INTO works (
      id, source, source_id, title, author_name, author_id, author_avatar_url,
      cover_url, local_cover_uri, summary, status, rating, language,
      stats_json, tags_json, chapters_json, updated_at,
      library_status, has_unread_update, added_at, last_read_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      author_name = excluded.author_name,
      author_id = excluded.author_id,
      author_avatar_url = excluded.author_avatar_url,
      cover_url = excluded.cover_url,
      local_cover_uri = COALESCE(excluded.local_cover_uri, works.local_cover_uri),
      summary = excluded.summary,
      status = excluded.status,
      rating = excluded.rating,
      language = excluded.language,
      stats_json = excluded.stats_json,
      tags_json = excluded.tags_json,
      chapters_json = CASE
        WHEN excluded.chapters_json = '[]' AND works.chapters_json != '[]'
        THEN works.chapters_json
        ELSE excluded.chapters_json
      END,
      updated_at = excluded.updated_at,
      library_status = COALESCE(?, works.library_status),
      has_unread_update = COALESCE(?, works.has_unread_update),
      last_read_at = COALESCE(?, works.last_read_at)`,
    [
      work.id,
      work.source,
      work.sourceId,
      work.title,
      work.author.name,
      work.author.id,
      work.author.avatarUrl ?? null,
      work.coverUrl,
      toStoredCoverPath(options?.localCoverUri) ?? null,
      work.summary,
      work.status,
      work.rating ?? null,
      work.language,
      JSON.stringify(work.stats),
      JSON.stringify(work.tags),
      JSON.stringify(work.chapters),
      work.updatedAt,
      options?.libraryStatus ?? "current",
      options?.hasUnreadUpdate ? 1 : 0,
      now,
      options?.lastReadAt ?? null,
      options?.libraryStatus ?? null,
      options?.hasUnreadUpdate === undefined
        ? null
        : options.hasUnreadUpdate
          ? 1
          : 0,
      options?.lastReadAt ?? null,
    ],
  );
}

export async function getLibraryWorks(
  status?: LibraryStatus,
): Promise<LibraryWorkRecord[]> {
  const db = await getDatabase();
  const rows = status
    ? await db.getAllAsync<WorkJoinedRow>(
        `${WORK_SELECT_SQL} WHERE w.library_status = ? ORDER BY COALESCE(w.last_read_at, w.added_at) DESC`,
        [status],
      )
    : await db.getAllAsync<WorkJoinedRow>(
        `${WORK_SELECT_SQL} ORDER BY COALESCE(w.last_read_at, w.added_at) DESC`,
      );
  return rows.map(mapWorkRow);
}

export async function getWorkById(
  workId: WorkId,
): Promise<LibraryWorkRecord | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<WorkJoinedRow>(
    `${WORK_SELECT_SQL} WHERE w.id = ?`,
    [workId],
  );
  return row ? mapWorkRow(row) : null;
}

export async function updateWorkLibraryStatus(
  workId: WorkId,
  status: LibraryStatus,
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`UPDATE works SET library_status = ? WHERE id = ?`, [
    status,
    workId,
  ]);
}

export async function setWorkLocalCoverUri(
  workId: WorkId,
  localCoverUri: string | null,
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`UPDATE works SET local_cover_uri = ? WHERE id = ?`, [
    toStoredCoverPath(localCoverUri) ?? null,
    workId,
  ]);
}

export async function clearAllLocalCoverUris(): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`UPDATE works SET local_cover_uri = NULL`);
}

export async function setWorkUnreadFlag(
  workId: WorkId,
  hasUnread: boolean,
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE works SET has_unread_update = ?, last_checked_at = ? WHERE id = ?`,
    [hasUnread ? 1 : 0, Date.now(), workId],
  );
}

export async function removeWorkFromLibrary(workId: WorkId): Promise<void> {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    await db.runAsync(`DELETE FROM bookmarks WHERE work_id = ?`, [workId]);
    await db.runAsync(`DELETE FROM works WHERE id = ?`, [workId]);
  });
}

export async function saveChapter(chapter: UnifiedChapter): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO chapters (
      id, work_id, source, title, chapter_index,
      start_notes, end_notes, paragraphs_json,
      prev_chapter_id, next_chapter_id, locked, downloaded_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(work_id, id) DO UPDATE SET
      title = excluded.title,
      chapter_index = excluded.chapter_index,
      start_notes = excluded.start_notes,
      end_notes = excluded.end_notes,
      paragraphs_json = excluded.paragraphs_json,
      prev_chapter_id = excluded.prev_chapter_id,
      next_chapter_id = excluded.next_chapter_id,
      locked = excluded.locked,
      downloaded_at = excluded.downloaded_at`,
    [
      chapter.id,
      chapter.workId,
      chapter.source,
      chapter.title,
      chapter.index,
      chapter.startNotes ?? null,
      chapter.endNotes ?? null,
      JSON.stringify(chapter.paragraphs),
      chapter.prevChapterId ?? null,
      chapter.nextChapterId ?? null,
      chapter.isLocked ? 1 : 0,
      Date.now(),
    ],
  );
}

function mapChapterRow(row: ChapterRow): UnifiedChapter {
  return {
    id: row.id,
    workId: row.work_id as WorkId,
    source: (row.source === "ao3" ? "ao3" : "wattpad") as Source,
    title: row.title,
    index: row.chapter_index,
    startNotes: row.start_notes ?? undefined,
    endNotes: row.end_notes ?? undefined,
    paragraphs: safeParseJson<UnifiedParagraph[]>(row.paragraphs_json, []),
    prevChapterId: row.prev_chapter_id ?? undefined,
    nextChapterId: row.next_chapter_id ?? undefined,
    isLocked: Boolean(row.locked),
  };
}

export async function getChapter(
  chapterId: string,
  workId?: WorkId,
): Promise<UnifiedChapter | null> {
  const db = await getDatabase();
  const row = workId
    ? await db.getFirstAsync<ChapterRow>(
        `SELECT * FROM chapters WHERE work_id = ? AND id = ?`,
        [workId, chapterId],
      )
    : await db.getFirstAsync<ChapterRow>(
        `SELECT * FROM chapters WHERE id = ?`,
        [chapterId],
      );
  return row ? mapChapterRow(row) : null;
}

export async function getChaptersForWork(
  workId: WorkId,
): Promise<UnifiedChapter[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<ChapterRow>(
    `SELECT * FROM chapters WHERE work_id = ? ORDER BY chapter_index ASC`,
    [workId],
  );
  return rows.map(mapChapterRow);
}

export async function getDownloadedChapterIds(
  workId: WorkId,
): Promise<string[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{ id: string }>(
    `SELECT id FROM chapters WHERE work_id = ? AND locked = 0 AND paragraphs_json != '[]'`,
    [workId],
  );
  return rows.map((r) => r.id);
}

export async function upsertReadingProgress(
  progress: ReadingProgressRecord,
  options?: { preserveUnreadFlag?: boolean; inTransaction?: boolean },
): Promise<void> {
  const db = await getDatabase();
  const now = progress.updatedAt || Date.now();
  const run = async () => {
    await db.runAsync(
      `INSERT INTO reading_progress (
        work_id, chapter_id, chapter_index, scroll_offset,
        page_index, percent_complete, voted, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(work_id) DO UPDATE SET
        chapter_id = excluded.chapter_id,
        chapter_index = excluded.chapter_index,
        scroll_offset = excluded.scroll_offset,
        page_index = excluded.page_index,
        percent_complete = excluded.percent_complete,
        voted = excluded.voted,
        updated_at = excluded.updated_at`,
      [
        progress.workId,
        progress.chapterId,
        progress.chapterIndex,
        progress.scrollOffset,
        progress.pageIndex,
        progress.percentComplete,
        progress.voted ? 1 : 0,
        now,
      ],
    );
    if (options?.preserveUnreadFlag) {
      await db.runAsync(`UPDATE works SET last_read_at = ? WHERE id = ?`, [
        now,
        progress.workId,
      ]);
    } else {
      await db.runAsync(
        `UPDATE works SET last_read_at = ?, has_unread_update = 0 WHERE id = ?`,
        [now, progress.workId],
      );
      await db.runAsync(
        `UPDATE update_events SET seen = 1 WHERE work_id = ? AND seen = 0`,
        [progress.workId],
      );
    }
  };

  if (options?.inTransaction) {
    await run();
  } else {
    await db.withTransactionAsync(run);
  }
}

export async function getReadingProgress(
  workId: WorkId,
): Promise<ReadingProgressRecord | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{
    work_id: string;
    chapter_id: string;
    chapter_index: number;
    scroll_offset: number;
    page_index: number;
    percent_complete: number;
    voted: number;
    updated_at: number;
  }>(`SELECT * FROM reading_progress WHERE work_id = ?`, [workId]);
  if (!row) return null;
  return {
    workId: row.work_id as WorkId,
    chapterId: row.chapter_id,
    chapterIndex: row.chapter_index,
    scrollOffset: row.scroll_offset,
    pageIndex: row.page_index,
    percentComplete: row.percent_complete,
    voted: Boolean(row.voted),
    updatedAt: row.updated_at,
  };
}

export async function getReadingLists(): Promise<ReadingListRecord[]> {
  const db = await getDatabase();
  const lists = await db.getAllAsync<{
    id: string;
    name: string;
    created_at: number;
  }>(`SELECT * FROM reading_lists ORDER BY created_at DESC`);
  const items = await db.getAllAsync<{ list_id: string; work_id: string }>(
    `SELECT list_id, work_id FROM reading_list_items ORDER BY added_at DESC`,
  );

  const map = new Map<string, WorkId[]>();
  for (const item of items) {
    const existing = map.get(item.list_id) ?? [];
    existing.push(item.work_id as WorkId);
    map.set(item.list_id, existing);
  }

  return lists.map((list) => ({
    id: list.id,
    name: list.name,
    createdAt: list.created_at,
    workIds: map.get(list.id) ?? [],
  }));
}

export async function createReadingList(name: string): Promise<ReadingListRecord> {
  const db = await getDatabase();
  const id = `list_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const createdAt = Date.now();
  await db.runAsync(
    `INSERT INTO reading_lists (id, name, created_at) VALUES (?, ?, ?)`,
    [id, name.trim(), createdAt],
  );
  return { id, name: name.trim(), createdAt, workIds: [] };
}

export async function addWorkToReadingList(
  listId: string,
  workId: WorkId,
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT OR IGNORE INTO reading_list_items (list_id, work_id, added_at) VALUES (?, ?, ?)`,
    [listId, workId, Date.now()],
  );
}

export async function removeWorkFromReadingList(
  listId: string,
  workId: WorkId,
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `DELETE FROM reading_list_items WHERE list_id = ? AND work_id = ?`,
    [listId, workId],
  );
}

export async function deleteReadingList(listId: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`DELETE FROM reading_lists WHERE id = ?`, [listId]);
}

/** Stamps the last successful update check for a library work. */
export async function setWorkLastCheckedAt(workId: WorkId, at: number): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    "UPDATE works SET last_checked_at = ? WHERE id = ?",
    [at, workId],
  );
}

export async function countUnreadUpdates(): Promise<number> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) AS count FROM works WHERE has_unread_update = 1`,
  );
  return row?.count ?? 0;
}

export async function insertUpdateEvent(
  event: Omit<UpdateEventRecord, "seen">,
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT OR IGNORE INTO update_events (id, work_id, chapter_id, chapter_title, detected_at, seen)
     VALUES (?, ?, ?, ?, ?, 0)`,
    [
      event.id,
      event.workId,
      event.chapterId,
      event.chapterTitle,
      event.detectedAt,
    ],
  );
}

export async function getUpdateEvents(limit = 100): Promise<UpdateEventRecord[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{
    id: string;
    work_id: string;
    chapter_id: string;
    chapter_title: string;
    detected_at: number;
    seen: number;
  }>(
    `SELECT * FROM update_events ORDER BY detected_at DESC LIMIT ?`,
    [limit],
  );
  return rows.map((row) => ({
    id: row.id,
    workId: row.work_id as WorkId,
    chapterId: row.chapter_id,
    chapterTitle: row.chapter_title,
    detectedAt: row.detected_at,
    seen: Boolean(row.seen),
  }));
}

export async function markAllUpdateEventsSeen(): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`UPDATE update_events SET seen = 1 WHERE seen = 0`);
}

export async function markWorkUpdateEventsSeen(workId: WorkId): Promise<void> {
  const db = await getDatabase();
  await db.withTransactionAsync(async () => {
    await db.runAsync(`UPDATE update_events SET seen = 1 WHERE work_id = ?`, [
      workId,
    ]);
    await db.runAsync(`UPDATE works SET has_unread_update = 0 WHERE id = ?`, [
      workId,
    ]);
  });
}

export async function countChaptersRead(): Promise<number> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ count: number }>(
    `SELECT COALESCE(SUM(chapter_index + 1), 0) AS count FROM reading_progress`,
  );
  return row?.count ?? 0;
}

export async function countDownloadedChapters(): Promise<number> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) AS count FROM chapters WHERE locked = 0 AND paragraphs_json != '[]'`,
  );
  return row?.count ?? 0;
}

export async function getBookmarksForWork(
  workId: WorkId,
): Promise<BookmarkRecord[]> {
  const db = await getDatabase();
  const rows = await db.getAllAsync<{
    id: string;
    work_id: string;
    chapter_id: string;
    chapter_title: string;
    chapter_index: number;
    paragraph_index: number;
    scroll_offset: number;
    excerpt: string;
    created_at: number;
  }>(
    `SELECT * FROM bookmarks WHERE work_id = ? ORDER BY created_at DESC`,
    [workId],
  );
  return rows.map((row) => ({
    id: row.id,
    workId: row.work_id as WorkId,
    chapterId: row.chapter_id,
    chapterTitle: row.chapter_title,
    chapterIndex: row.chapter_index,
    paragraphIndex: row.paragraph_index,
    scrollOffset: row.scroll_offset,
    excerpt: row.excerpt,
    createdAt: row.created_at,
  }));
}

export async function addBookmark(
  input: Omit<BookmarkRecord, "id" | "createdAt">,
): Promise<BookmarkRecord> {
  const db = await getDatabase();
  const id = `bm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const createdAt = Date.now();
  await db.runAsync(
    `INSERT INTO bookmarks (
      id, work_id, chapter_id, chapter_title, chapter_index,
      paragraph_index, scroll_offset, excerpt, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.workId,
      input.chapterId,
      input.chapterTitle,
      input.chapterIndex,
      input.paragraphIndex,
      input.scrollOffset,
      input.excerpt,
      createdAt,
    ],
  );
  return { ...input, id, createdAt };
}

export async function deleteBookmark(id: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`DELETE FROM bookmarks WHERE id = ?`, [id]);
}

// ---------------------------------------------------------------------------
// JSON backup export / import
// ---------------------------------------------------------------------------

export async function exportLibraryBackup(): Promise<LibraryBackup> {
  const records = await getLibraryWorks();
  const works: BackupWorkEntry[] = [];
  for (const record of records) {
    const chapters = await getChaptersForWork(record.work.id);
    works.push({
      work: record.work,
      libraryStatus: record.libraryStatus,
      addedAt: record.addedAt,
      lastReadAt: record.lastReadAt,
      progress: record.progress,
      chapters,
    });
  }
  return {
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    works,
    readingLists: await getReadingLists(),
  };
}

/** Merges a validated backup into the local library (never deletes existing data). */
export async function importLibraryBackup(backup: LibraryBackup): Promise<{
  works: number;
  chapters: number;
  lists: number;
}> {
  const db = await getDatabase();
  let chapterCount = 0;
  await db.withTransactionAsync(async () => {
    for (const entry of backup.works) {
      await upsertWork(entry.work, {
        libraryStatus: entry.libraryStatus,
        lastReadAt: entry.lastReadAt,
      });
      for (const chapter of entry.chapters) {
        await saveChapter(chapter);
        chapterCount += 1;
      }
      if (entry.progress) {
        await upsertReadingProgress(entry.progress, {
          preserveUnreadFlag: true,
          inTransaction: true,
        });
      }
    }
    for (const list of backup.readingLists) {
      await db.runAsync(
        `INSERT INTO reading_lists (id, name, created_at) VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name`,
        [list.id, list.name, list.createdAt],
      );
      for (const workId of list.workIds) {
        await db.runAsync(
          "INSERT OR IGNORE INTO reading_list_items (list_id, work_id, added_at) VALUES (?, ?, ?)",
          [list.id, workId, Date.now()],
        );
      }
    }
  });
  return {
    works: backup.works.length,
    chapters: chapterCount,
    lists: backup.readingLists.length,
  };
}

export async function getAppSetting(key: string): Promise<string | null> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM app_settings WHERE key = ?",
    [key],
  );
  return row ? row.value : null;
}

export async function setAppSetting(key: string, value: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value],
  );
}

export async function deleteAppSetting(key: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync("DELETE FROM app_settings WHERE key = ?", [key]);
}
