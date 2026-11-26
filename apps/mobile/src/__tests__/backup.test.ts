import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKUP_VERSION, parseLibraryBackup } from "../db/backup";
import { formatBytes } from "../utils/format";

function makeWork(overrides: Record<string, unknown> = {}) {
  return {
    id: "wp:123",
    source: "wattpad",
    sourceId: "123",
    title: "A Story",
    author: { name: "Author", id: "a1" },
    coverUrl: null,
    summary: "Summary",
    status: "ongoing",
    language: "English",
    stats: { reads: 10, votes: 2, parts: 1 },
    tags: { freeform: ["romance"] },
    chapters: [{ id: "c1", title: "Part 1", index: 0 }],
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeBackup(overrides: Record<string, unknown> = {}) {
  return {
    version: BACKUP_VERSION,
    exportedAt: 1700000000000,
    works: [
      {
        work: makeWork(),
        libraryStatus: "current",
        addedAt: 1700000000000,
        lastReadAt: null,
        progress: null,
        chapters: [],
      },
    ],
    readingLists: [],
    ...overrides,
  };
}

describe("library backup validation", () => {
  it("round-trips a valid backup", () => {
    const parsed = parseLibraryBackup(JSON.stringify(makeBackup()));
    assert.ok(parsed);
    assert.equal(parsed.version, BACKUP_VERSION);
    assert.equal(parsed.works.length, 1);
    assert.equal(parsed.works[0]?.work.id, "wp:123");
    assert.equal(parsed.works[0]?.work.title, "A Story");
  });

  it("rejects corrupt JSON and wrong versions", () => {
    assert.equal(parseLibraryBackup("{not json"), null);
    assert.equal(parseLibraryBackup("[]"), null);
    assert.equal(
      parseLibraryBackup(JSON.stringify(makeBackup({ version: 99 }))),
      null,
    );
    assert.equal(
      parseLibraryBackup(JSON.stringify({ version: BACKUP_VERSION })),
      null,
    );
  });

  it("drops works with invalid ids or sources", () => {
    const backup = makeBackup({
      works: [
        { work: makeWork({ id: "bogus:1" }), chapters: [] },
        { work: makeWork({ id: "wp:" }), chapters: [] },
        { work: makeWork({ id: "ao3:9", source: "wattpad" }), chapters: [] },
        { work: makeWork({ id: "wp:1", source: "wattpad", sourceId: "1" }), chapters: [] },
        { work: makeWork({ id: "ao3:9", source: "ao3", sourceId: "9" }), chapters: [] },
      ],
    });
    const parsed = parseLibraryBackup(JSON.stringify(backup));
    assert.ok(parsed);
    assert.deepEqual(
      parsed.works.map((w) => w.work.id),
      ["wp:1", "ao3:9"],
    );
    assert.equal(parsed.works[0]?.work.source, "wattpad");
    assert.equal(parsed.works[1]?.work.source, "ao3");
  });

  it("drops chapters whose workId does not match the parent work", () => {
    const backup = makeBackup();
    const entry = backup.works[0] as Record<string, unknown>;
    entry.chapters = [
      {
        id: "c1",
        workId: "wp:123",
        source: "wattpad",
        title: "Part 1",
        index: 0,
        paragraphs: [{ index: 0, html: "<p>Hi</p>" }],
      },
      {
        id: "c2",
        workId: "wp:999",
        source: "wattpad",
        title: "Foreign",
        index: 1,
        paragraphs: [{ index: 0, html: "<p>No</p>" }],
      },
    ];
    const parsed = parseLibraryBackup(JSON.stringify(backup));
    assert.ok(parsed);
    assert.deepEqual(
      parsed.works[0]?.chapters.map((c) => c.id),
      ["c1"],
    );
  });

  it("filters paragraphs without string html", () => {
    const backup = makeBackup();
    const entry = backup.works[0] as Record<string, unknown>;
    entry.chapters = [
      {
        id: "c1",
        workId: "wp:123",
        source: "wattpad",
        title: "Part 1",
        index: 0,
        paragraphs: [
          { index: 0, html: "<p>ok</p>" },
          { index: 1, html: 42 },
          null,
        ],
      },
    ];
    const parsed = parseLibraryBackup(JSON.stringify(backup));
    assert.equal(parsed?.works[0]?.chapters[0]?.paragraphs.length, 1);
  });

  it("clamps progress into valid ranges", () => {
    const backup = makeBackup();
    const entry = backup.works[0] as Record<string, unknown>;
    entry.progress = {
      chapterId: "c1",
      chapterIndex: -5,
      scrollOffset: -100,
      pageIndex: -1,
      percentComplete: 4.2,
      voted: true,
      updatedAt: 1700000000000,
    };
    const parsed = parseLibraryBackup(JSON.stringify(backup));
    const progress = parsed?.works[0]?.progress;
    assert.ok(progress);
    assert.equal(progress.percentComplete, 1);
    assert.equal(progress.chapterIndex, 0);
    assert.equal(progress.scrollOffset, 0);
    assert.equal(progress.pageIndex, 0);
    assert.equal(progress.workId, "wp:123");
  });

  it("dedupes repeated work ids and filters list members", () => {
    const backup = makeBackup({
      works: [
        { work: makeWork(), chapters: [] },
        { work: makeWork({ title: "Duplicate" }), chapters: [] },
      ],
      readingLists: [
        {
          id: "l1",
          name: "Faves",
          createdAt: 1,
          workIds: ["wp:123", "nope", 7],
        },
        { id: "l2" },
      ],
    });
    const parsed = parseLibraryBackup(JSON.stringify(backup));
    assert.ok(parsed);
    assert.equal(parsed.works.length, 1);
    assert.equal(parsed.works[0]?.work.title, "A Story");
    assert.equal(parsed.readingLists.length, 1);
    assert.deepEqual(parsed.readingLists[0]?.workIds, ["wp:123"]);
  });

  it("accepts an empty library", () => {
    const parsed = parseLibraryBackup(
      JSON.stringify(makeBackup({ works: [], readingLists: [] })),
    );
    assert.ok(parsed);
    assert.equal(parsed.works.length, 0);
  });
});

describe("formatBytes", () => {
  it("formats across unit boundaries", () => {
    assert.equal(formatBytes(0), "0 B");
    assert.equal(formatBytes(512), "512 B");
    assert.equal(formatBytes(1024), "1.0 KB");
    assert.equal(formatBytes(1536), "1.5 KB");
    assert.equal(formatBytes(1048576), "1.0 MB");
    assert.equal(formatBytes(1073741824), "1.0 GB");
  });
});
