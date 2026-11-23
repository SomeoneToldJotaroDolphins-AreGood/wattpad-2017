import type { UnifiedChapter, UnifiedWork } from "@wattpad2017/shared";
import {
  addWorkToReadingList,
  createReadingList,
  getDatabase,
  getLibraryWorks,
  saveChapter,
  upsertReadingProgress,
  upsertWork,
  type LibraryStatus,
} from "./schema";

interface SeedEntry {
  work: UnifiedWork;
  libraryStatus: LibraryStatus;
  hasUnreadUpdate: boolean;
  readChapterIndex?: number;
  downloadedCount: number;
  lastReadOffsetMs: number;
}

/**
 * Pure local fixture works (zero external network URLs) for verifying
 * the 2017 3-column grid, list view, AO3 deterministic covers, progress bars,
 * and offline checkmarks in Airplane Mode.
 */
export const MOCK_LIBRARY_SEED: readonly SeedEntry[] = [
  {
    work: {
      id: "wp:100101",
      source: "wattpad",
      sourceId: "100101",
      title: "The Lantern Keeper's Promise",
      author: { name: "elenavoss", id: "elenavoss" },
      coverUrl: null,
      summary:
        "Every winter solstice the harbour lanterns go dark, and only one apprentice knows why the sea remembers every name.",
      status: "ongoing",
      rating: "Teen",
      language: "English",
      stats: { reads: 184200, votes: 14200, parts: 18 },
      tags: { freeform: ["fantasy", "mystery", "slowburn", "lanterns"] },
      chapters: Array.from({ length: 18 }, (_, i) => ({
        id: `wp_ch_100101_${i + 1}`,
        title: `Part ${i + 1}: The Salt Wind`,
        index: i,
      })),
      updatedAt: "2026-11-20T18:30:00.000Z",
    },
    libraryStatus: "current",
    hasUnreadUpdate: true,
    readChapterIndex: 10,
    downloadedCount: 18,
    lastReadOffsetMs: 2 * 3600 * 1000,
  },
  {
    work: {
      id: "ao3:543210",
      source: "ao3",
      sourceId: "543210",
      title: "A Study in Ember and Ash",
      author: { name: "nightwatch_ink", id: "nightwatch_ink" },
      coverUrl: null,
      summary:
        "Post-canon road trip across the northern provinces with too few horses, too many secrets, and one stubborn mapmaker.",
      status: "completed",
      rating: "Teen And Up Audiences",
      language: "English",
      stats: {
        reads: 62400,
        votes: 5890,
        parts: 12,
        expectedParts: 12,
        wordCount: 74200,
      },
      tags: {
        fandoms: ["The Witcher (TV)"],
        relationships: ["Geralt/Jaskier"],
        characters: ["Geralt of Rivia", "Jaskier"],
        freeform: ["Post-Canon", "Road Trip", "Mutual Pining", "Banter"],
      },
      chapters: Array.from({ length: 12 }, (_, i) => ({
        id: `ao3_ch_543210_${i + 1}`,
        title: `Chapter ${i + 1}`,
        index: i,
      })),
      updatedAt: "2026-10-14T10:00:00.000Z",
    },
    libraryStatus: "current",
    hasUnreadUpdate: false,
    readChapterIndex: 4,
    downloadedCount: 12,
    lastReadOffsetMs: 5 * 3600 * 1000,
  },
  {
    work: {
      id: "ao3:789012",
      source: "ao3",
      sourceId: "789012",
      title: "Paper Planes Over Istanbul",
      author: { name: "bosphorus_tea", id: "bosphorus_tea" },
      coverUrl: null,
      summary:
        "Two rival architecture students keep leaving anonymous sketches in the same Karaköy coffeehouse notebook.",
      status: "ongoing",
      rating: "General Audiences",
      language: "English",
      stats: {
        reads: 29100,
        votes: 3150,
        parts: 9,
        expectedParts: 14,
        wordCount: 38500,
      },
      tags: {
        fandoms: ["Original Work"],
        freeform: ["Coffee Shop AU", "Rivals to Lovers", "Autumn"],
      },
      chapters: Array.from({ length: 9 }, (_, i) => ({
        id: `ao3_ch_789012_${i + 1}`,
        title: `Sketch ${i + 1}`,
        index: i,
      })),
      updatedAt: "2026-11-22T09:15:00.000Z",
    },
    libraryStatus: "current",
    hasUnreadUpdate: true,
    readChapterIndex: 7,
    downloadedCount: 0,
    lastReadOffsetMs: 18 * 3600 * 1000,
  },
  {
    work: {
      id: "wp:204888",
      source: "wattpad",
      sourceId: "204888",
      title: "Midnight on Platform 9",
      author: { name: "papertrains", id: "papertrains" },
      coverUrl: null,
      summary:
        "The 11:58 sleeper train stops at a station that does not appear on any timetable.",
      status: "completed",
      rating: "General",
      language: "English",
      stats: { reads: 910400, votes: 68400, parts: 24 },
      tags: { freeform: ["thriller", "trains", "completed"] },
      chapters: Array.from({ length: 24 }, (_, i) => ({
        id: `wp_ch_204888_${i + 1}`,
        title: `Stop ${i + 1}`,
        index: i,
      })),
      updatedAt: "2025-12-02T12:00:00.000Z",
    },
    libraryStatus: "current",
    hasUnreadUpdate: false,
    readChapterIndex: 23,
    downloadedCount: 24,
    lastReadOffsetMs: 3 * 86400 * 1000,
  },
  {
    work: {
      id: "ao3:334455",
      source: "ao3",
      sourceId: "334455",
      title: "Clockwork Orchard",
      author: { name: "brass_almanac", id: "brass_almanac" },
      coverUrl: null,
      summary:
        "In a greenhouse built inside a dead starship, the botanist discovers the trees are keeping time.",
      status: "completed",
      rating: "General Audiences",
      language: "English",
      stats: {
        reads: 18750,
        votes: 2410,
        parts: 6,
        expectedParts: 6,
        wordCount: 29800,
      },
      tags: {
        fandoms: ["Star Trek: Deep Space Nine"],
        freeform: ["Sci-Fi", "Quiet Wonder", "Found Family"],
      },
      chapters: Array.from({ length: 6 }, (_, i) => ({
        id: `ao3_ch_334455_${i + 1}`,
        title: `Season ${i + 1}`,
        index: i,
      })),
      updatedAt: "2026-08-19T14:20:00.000Z",
    },
    libraryStatus: "current",
    hasUnreadUpdate: false,
    readChapterIndex: 1,
    downloadedCount: 6,
    lastReadOffsetMs: 6 * 86400 * 1000,
  },
  {
    work: {
      id: "ao3:998877",
      source: "ao3",
      sourceId: "998877",
      title: "Letters Never Mailed to Rivendell",
      author: { name: "silver_quills", id: "silver_quills" },
      coverUrl: null,
      summary:
        "Epistolary novella following a wandering archivist across the Misty Mountains.",
      status: "completed",
      rating: "General Audiences",
      language: "English",
      stats: {
        reads: 44100,
        votes: 6120,
        parts: 8,
        expectedParts: 8,
        wordCount: 41200,
      },
      tags: {
        fandoms: ["Tolkien J. R. R. - Works & Related Fandoms"],
        freeform: ["Epistolary", "Adventure", "Completed"],
      },
      chapters: Array.from({ length: 8 }, (_, i) => ({
        id: `ao3_ch_998877_${i + 1}`,
        title: `Letter ${i + 1}`,
        index: i,
      })),
      updatedAt: "2026-05-01T08:00:00.000Z",
    },
    libraryStatus: "archive",
    hasUnreadUpdate: false,
    readChapterIndex: 7,
    downloadedCount: 8,
    lastReadOffsetMs: 25 * 86400 * 1000,
  },
];

let seedInFlight: Promise<boolean> | null = null;

/**
 * Seeds local SQLite with mixed Wattpad/AO3 demo stories only if the library is empty.
 */
export function seedDemoLibraryIfEmpty(): Promise<boolean> {
  if (seedInFlight) return seedInFlight;

  seedInFlight = (async () => {
    const existing = await getLibraryWorks();
    if (existing.length > 0) return false;

    const db = await getDatabase();
    const now = Date.now();

    await db.withTransactionAsync(async () => {
      const list = await createReadingList("Autumn Comfort Reads");

      for (const entry of MOCK_LIBRARY_SEED) {
        const lastReadAt = now - entry.lastReadOffsetMs;
        await upsertWork(entry.work, {
          libraryStatus: entry.libraryStatus,
          hasUnreadUpdate: entry.hasUnreadUpdate,
          lastReadAt,
        });

        if (entry.readChapterIndex !== undefined) {
          const stub = entry.work.chapters[entry.readChapterIndex];
          if (stub) {
            const pct = Math.min(
              1,
              (entry.readChapterIndex + 1) /
                Math.max(1, entry.work.chapters.length),
            );
            await upsertReadingProgress(
              {
                workId: entry.work.id,
                chapterId: stub.id,
                chapterIndex: entry.readChapterIndex,
                scrollOffset: 0,
                pageIndex: 0,
                percentComplete: pct,
                voted: entry.readChapterIndex > 4,
                updatedAt: lastReadAt,
              },
              {
                preserveUnreadFlag: entry.hasUnreadUpdate,
                inTransaction: true,
              },
            );
          }
        }

        for (
          let i = 0;
          i < Math.min(entry.downloadedCount, entry.work.chapters.length);
          i += 1
        ) {
          const stub = entry.work.chapters[i];
          if (!stub) continue;
          const chapter: UnifiedChapter = {
            id: stub.id,
            workId: entry.work.id,
            source: entry.work.source,
            title: stub.title,
            index: stub.index,
            startNotes:
              entry.work.source === "ao3" && i === 0
                ? "<p>Thank you for reading! Settle in with a warm mug of tea.</p>"
                : undefined,
            paragraphs: [
              {
                index: 0,
                paragraphId:
                  entry.work.source === "wattpad" ? `p_${stub.id}_0` : undefined,
                html: "<p>The wind along the quay smelled of wet stone and cedar smoke as the first bell sounded across the dark water.</p>",
                commentCount: entry.work.source === "wattpad" ? 12 : undefined,
              },
              {
                index: 1,
                paragraphId:
                  entry.work.source === "wattpad" ? `p_${stub.id}_1` : undefined,
                html: "<p>Neither of them spoke until the harbour lights flickered back to life one by one.</p>",
              },
            ],
            prevChapterId: i > 0 ? entry.work.chapters[i - 1]?.id : undefined,
            nextChapterId:
              i + 1 < entry.work.chapters.length
                ? entry.work.chapters[i + 1]?.id
                : undefined,
          };
          await saveChapter(chapter);
        }

        if (entry.libraryStatus === "current" && entry.work.source === "ao3") {
          await addWorkToReadingList(list.id, entry.work.id);
        }
      }
    });

    return true;
  })().finally(() => {
    seedInFlight = null;
  });

  return seedInFlight;
}
