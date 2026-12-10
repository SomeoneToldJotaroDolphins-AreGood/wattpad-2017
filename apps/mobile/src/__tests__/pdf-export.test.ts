import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UnifiedChapter, UnifiedWork } from "@wattpad2017/shared";
import {
  exportWorkToPdfWithDeps,
  type PdfExportDeps,
  type PdfExportProgress,
} from "../export/pdfExportEngine";
import {
  DEFAULT_PDF_EXPORT_OPTIONS,
  PDF_PAGE_DIMENSIONS,
  buildPdfFilename,
  buildStoryPdfHtml,
  detectImageMimeType,
  orderChaptersForExport,
  renderParagraphHtmlForPdf,
  type PdfExportOptions,
} from "../export/pdfHtml";

function makeWork(overrides: Partial<UnifiedWork> = {}): UnifiedWork {
  return {
    id: "ao3:42",
    source: "ao3",
    sourceId: "42",
    title: "Starlight Chronicles",
    author: { name: "Ada Lovelace", id: "ada" },
    coverUrl: null,
    summary: "<p>First paragraph.</p><p>Second paragraph.</p>",
    status: "completed",
    rating: "Teen And Up Audiences",
    language: "English",
    stats: { reads: 1200, votes: 85, parts: 2, wordCount: 2400 },
    tags: {
      fandoms: ["Original Work"],
      relationships: ["A / B"],
      characters: ["Ada", "Babbage"],
      warnings: ["No Archive Warnings Apply"],
      categories: ["Gen"],
      freeform: ["Slow Burn", "Adventure"],
    },
    chapters: [
      { id: "c1", title: "Chapter One", index: 0, wordCount: 1100 },
      { id: "c2", title: "Chapter Two", index: 1, wordCount: 1300 },
    ],
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeChapter(
  id: string,
  index: number,
  overrides: Partial<UnifiedChapter> = {},
): UnifiedChapter {
  return {
    id,
    workId: "ao3:42",
    source: "ao3",
    title: `Chapter ${index + 1}`,
    index,
    paragraphs: [
      { index: 0, html: "<p>Hello <em>world</em>!</p>" },
      { index: 1, html: "<hr />" },
      { index: 2, html: "<blockquote><p>Quoted line.</p></blockquote>" },
    ],
    ...overrides,
  };
}

describe("PDF filename & MIME utilities", () => {
  it("buildPdfFilename sanitizes ASCII, Turkish diacritics, traversal, and length", () => {
    assert.equal(
      buildPdfFilename("Starlight Chronicles"),
      "Starlight-Chronicles.pdf",
    );
    assert.equal(
      buildPdfFilename("Şeker Portakalı — Bölüm 1"),
      "Seker-Portakali-Bolum-1.pdf",
    );
    assert.equal(
      buildPdfFilename("../../etc/passwd?foo=1#bar%20"),
      "etc-passwd-foo-1-bar-20.pdf",
    );
    assert.equal(buildPdfFilename("日本語タイトル", "ao3:99"), "story-ao3-99.pdf");
    assert.equal(buildPdfFilename("   ", ""), "story.pdf");

    const longName = buildPdfFilename("a".repeat(120));
    assert.ok(longName.endsWith(".pdf"));
    assert.ok(longName.length <= 76);
  });

  it("detectImageMimeType detects JPEG, PNG, GIF, WEBP, and rejects unknown bytes", () => {
    assert.equal(
      detectImageMimeType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])),
      "image/jpeg",
    );
    assert.equal(
      detectImageMimeType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d])),
      "image/png",
    );
    assert.equal(
      detectImageMimeType(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])),
      "image/gif",
    );
    assert.equal(
      detectImageMimeType(
        new Uint8Array([
          0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42,
          0x50,
        ]),
      ),
      "image/webp",
    );
    assert.equal(detectImageMimeType(new Uint8Array([0x00, 0x01, 0x02])), null);
    assert.equal(
      detectImageMimeType(new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c])),
      null,
    );
  });
});

describe("orderChaptersForExport", () => {
  it("follows work.chapters stub order, deduplicates, and drops locked empty chapters", () => {
    const work = makeWork({
      chapters: [
        { id: "c2", title: "Second", index: 0 },
        { id: "c1", title: "First", index: 1 },
        { id: "c3", title: "Locked", index: 2, isLocked: true },
      ],
    });
    const cached = [
      makeChapter("c1", 1),
      makeChapter("c3", 2, { isLocked: true, paragraphs: [] }),
      makeChapter("c2", 0),
      makeChapter("c2", 0, { title: "Duplicate C2" }),
      makeChapter("extra", 5),
    ];

    const ordered = orderChaptersForExport(work, cached);
    assert.deepEqual(
      ordered.map((c) => c.id),
      ["c2", "c1", "extra"],
    );
    assert.equal(ordered[0]?.title, "Chapter 1");
  });
});

describe("renderParagraphHtmlForPdf & buildStoryPdfHtml", () => {
  it("formats prose, scene breaks, blockquotes, and rewrites/drops images", () => {
    assert.equal(
      renderParagraphHtmlForPdf("<p>Hello <b>there</b></p>"),
      '<p class="prose">Hello <b>there</b></p>',
    );
    assert.equal(
      renderParagraphHtmlForPdf("<hr />"),
      '<div class="scene-break">* * *</div>',
    );
    assert.equal(
      renderParagraphHtmlForPdf("<blockquote><p>Note</p></blockquote>"),
      "<blockquote><p>Note</p></blockquote>",
    );
    assert.equal(
      renderParagraphHtmlForPdf(
        '<img src="https://img.example.com/a.jpg" alt="pic" />',
        (u) => `https://proxy.example.com/?url=${encodeURIComponent(u)}`,
      ),
      '<figure class="inline-image"><img src="https://proxy.example.com/?url=https%3A%2F%2Fimg.example.com%2Fa.jpg" alt="pic" /></figure>',
    );
    assert.equal(
      renderParagraphHtmlForPdf(
        '<img src="https://img.example.com/a.jpg" />',
        () => null,
      ),
      "",
    );
  });

  it("escapes XSS in metadata and strips dangerous tags from chapter HTML and notes", () => {
    const work = makeWork({
      title: 'Evil <script>alert(1)</script> "Story"',
      author: { name: "<img src=x onerror=alert(2)>", id: "x" },
      tags: {
        fandoms: ["<script>xss</script>"],
        freeform: ['tag"onmouseover=alert(3)'],
      },
      summary: "<p>Safe summary</p><script>bad()</script>",
    });
    const ch = makeChapter("c1", 0, {
      title: "<b>Chapter</b> <script>evil()</script>",
      startNotes:
        '<p>Author note</p><iframe src="https://evil.test"></iframe>',
      endNotes: "<p onclick=\"steal()\">End note</p><style>body{display:none}</style>",
      paragraphs: [
        {
          index: 0,
          html: '<p>Prose<script>alert(9)</script></p><img src="javascript:alert(1)" />',
        },
      ],
    });

    const html = buildStoryPdfHtml({
      work,
      chapters: [ch],
      options: DEFAULT_PDF_EXPORT_OPTIONS,
      exportedAt: new Date("2026-07-15T00:00:00.000Z"),
    });

    assert.ok(!html.includes("<script>"));
    assert.ok(!html.includes("<iframe"));
    assert.ok(!html.includes("javascript:alert"));
    assert.ok(!html.includes("display:none"));
    assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
    assert.ok(html.includes("&lt;img src=x onerror=alert(2)&gt;"));
    assert.ok(html.includes("Author note"));
    assert.ok(html.includes("End note"));
    assert.ok(html.includes("2026-07-15"));
  });

  it("embeds cover data URI or falls back to AO3 editorial jacket, and respects options", () => {
    const work = makeWork();
    const chapters = [
      makeChapter("c1", 0, { startNotes: "<p>Start note</p>" }),
    ];

    const withCover = buildStoryPdfHtml({
      work,
      chapters,
      options: DEFAULT_PDF_EXPORT_OPTIONS,
      coverDataUri: "data:image/png;base64,iVBORw0KGgo=",
    });
    assert.ok(withCover.includes('class="cover-img"'));
    assert.ok(withCover.includes("data:image/png;base64,iVBORw0KGgo="));
    assert.ok(withCover.includes("Table of Contents"));
    assert.ok(withCover.includes("Start note"));

    const withoutCover = buildStoryPdfHtml({
      work,
      chapters,
      options: DEFAULT_PDF_EXPORT_OPTIONS,
      coverDataUri: null,
      skippedChapters: 2,
    });
    assert.ok(withoutCover.includes('class="cover-card"'));
    assert.ok(withoutCover.includes("2 locked or unavailable chapters omitted"));

    const downloadedOnly = buildStoryPdfHtml({
      work,
      chapters,
      options: { ...DEFAULT_PDF_EXPORT_OPTIONS, scope: "downloaded" },
      coverDataUri: null,
      skippedChapters: 2,
    });
    assert.ok(downloadedOnly.includes("2 not downloaded chapters omitted"));

    const minimalOpts: PdfExportOptions = {
      scope: "downloaded",
      pageSize: "book",
      fontStyle: "sans",
      fontSize: "large",
      includeCoverAndMeta: false,
      includeAuthorNotes: false,
    };
    const minimal = buildStoryPdfHtml({
      work,
      chapters,
      options: minimalOpts,
      coverDataUri: "data:image/png;base64,iVBORw0KGgo=",
    });
    assert.ok(!minimal.includes('<section class="cover-page">'));
    assert.ok(!minimal.includes("Start note"));
    assert.ok(minimal.includes("size: 6in 9in;"));
    assert.ok(minimal.includes("font-size: 14pt;"));
    assert.ok(minimal.includes("chapter-first-inline"));
  });
});

describe("exportWorkToPdfWithDeps", () => {
  function createMockDeps(
    overrides: Partial<PdfExportDeps> = {},
  ): PdfExportDeps {
    return {
      fetchWork: async () => makeWork(),
      downloadWork: async (w) => ({
        workId: w.id,
        downloaded: 0,
        skipped: w.chapters.length,
        failed: 0,
        localCoverUri: null,
        aborted: false,
      }),
      getDownloadedChapterIds: async () => ["c1", "c2"],
      getChaptersForWork: async () => [
        makeChapter("c1", 0),
        makeChapter("c2", 1),
      ],
      getWorkById: async () => null,
      loadCoverDataUri: async () => null,
      printHtmlToPdfFile: async () => ({ uri: "file:///cache/tmp-1.pdf" }),
      movePdfToNamedCache: async (_tmp, filename) =>
        `file:///cache/exports/${filename}`,
      ...overrides,
    };
  }

  it("uses cached chapters without calling downloadWork when all chapters exist", async () => {
    let downloadCalled = false;
    let printedDims: { width: number; height: number } | null = null;
    const stages: PdfExportProgress["stage"][] = [];

    const result = await exportWorkToPdfWithDeps(
      makeWork(),
      DEFAULT_PDF_EXPORT_OPTIONS,
      createMockDeps({
        downloadWork: async () => {
          downloadCalled = true;
          throw new Error("should not download");
        },
        printHtmlToPdfFile: async (_html, dims) => {
          printedDims = dims;
          return { uri: "file:///cache/printed.pdf" };
        },
      }),
      { onProgress: (p) => stages.push(p.stage) },
    );

    assert.equal(downloadCalled, false);
    assert.equal(result.aborted, false);
    assert.equal(result.downloadedNewChapters, false);
    assert.equal(result.exportedChapters, 2);
    assert.equal(result.skippedChapters, 0);
    assert.equal(result.filename, "Starlight-Chronicles.pdf");
    assert.equal(
      result.fileUri,
      "file:///cache/exports/Starlight-Chronicles.pdf",
    );
    assert.deepEqual(printedDims, {
      width: PDF_PAGE_DIMENSIONS.a4.width,
      height: PDF_PAGE_DIMENSIONS.a4.height,
    });
    assert.deepEqual(stages, ["building_html", "rendering_pdf"]);
  });

  it("fetches metadata if empty and downloads missing chapters in full-story mode", async () => {
    const workStubOnly = makeWork({ chapters: [] });
    const stages: PdfExportProgress["stage"][] = [];
    let printedHtml = "";

    const result = await exportWorkToPdfWithDeps(
      workStubOnly,
      { ...DEFAULT_PDF_EXPORT_OPTIONS, pageSize: "letter" },
      createMockDeps({
        fetchWork: async () => makeWork(),
        getDownloadedChapterIds: async () => ["c1"],
        downloadWork: async (w, opts) => {
          opts.onProgress?.({
            workId: w.id,
            completed: 2,
            total: 2,
            skipped: 1,
            failed: 0,
            currentChapterTitle: "Chapter Two",
          });
          return {
            workId: w.id,
            downloaded: 1,
            skipped: 1,
            failed: 0,
            localCoverUri: null,
            aborted: false,
          };
        },
        printHtmlToPdfFile: async (html) => {
          printedHtml = html;
          return { uri: "file:///tmp/out.pdf" };
        },
      }),
      { onProgress: (p) => stages.push(p.stage) },
    );

    assert.equal(result.aborted, false);
    assert.equal(result.downloadedNewChapters, true);
    assert.equal(result.exportedChapters, 2);
    assert.ok(printedHtml.includes("size: letter;"));
    assert.deepEqual(stages, [
      "fetching_metadata",
      "downloading",
      "building_html",
      "rendering_pdf",
    ]);
  });

  it("exports only cached chapters when scope is 'downloaded' without downloading", async () => {
    let downloadCalled = false;
    const result = await exportWorkToPdfWithDeps(
      makeWork(),
      { ...DEFAULT_PDF_EXPORT_OPTIONS, scope: "downloaded" },
      createMockDeps({
        getChaptersForWork: async () => [makeChapter("c1", 0)],
        downloadWork: async () => {
          downloadCalled = true;
          throw new Error("should not run");
        },
      }),
    );

    assert.equal(downloadCalled, false);
    assert.equal(result.exportedChapters, 1);
    assert.equal(result.skippedChapters, 1);
  });

  it("handles abort during download without calling printHtmlToPdfFile", async () => {
    const controller = new AbortController();
    let printCalled = false;

    const result = await exportWorkToPdfWithDeps(
      makeWork(),
      DEFAULT_PDF_EXPORT_OPTIONS,
      createMockDeps({
        getDownloadedChapterIds: async () => [],
        downloadWork: async (w) => {
          controller.abort();
          return {
            workId: w.id,
            downloaded: 0,
            skipped: 0,
            failed: 0,
            localCoverUri: null,
            aborted: true,
          };
        },
        printHtmlToPdfFile: async () => {
          printCalled = true;
          return { uri: "file:///tmp/x.pdf" };
        },
      }),
      { signal: controller.signal },
    );

    assert.equal(result.aborted, true);
    assert.equal(printCalled, false);
  });

  it("throws a helpful error when zero readable chapters are available", async () => {
    await assert.rejects(
      () =>
        exportWorkToPdfWithDeps(
          makeWork(),
          { ...DEFAULT_PDF_EXPORT_OPTIONS, scope: "downloaded" },
          createMockDeps({
            getChaptersForWork: async () => [],
          }),
        ),
      /No downloaded chapters found/,
    );

    await assert.rejects(
      () =>
        exportWorkToPdfWithDeps(
          makeWork(),
          DEFAULT_PDF_EXPORT_OPTIONS,
          createMockDeps({
            getChaptersForWork: async () => [],
          }),
        ),
      /No readable chapters/,
    );
  });
});
