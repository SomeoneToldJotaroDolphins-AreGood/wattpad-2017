import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseParagraphHtml, richNodesToText } from "../utils/richText";
import {
  buildPages,
  buildPagingLayoutSignature,
  clampPageIndex,
  createParagraphMeasureBuffer,
  isMeasurementComplete,
  pageIndexOfParagraph,
  recordMeasuredHeight,
} from "../utils/paging";
import { computeReadingProgress } from "../utils/format";
import { parseReaderSettings } from "../store/readerSettings";
import {
  buildBookmarkExcerpt,
  computeHorizontalSwipeDirection,
  countChapterWords,
  estimateReadingMinutesLeft,
  findParagraphMatches,
  formatReadingTimeLeft,
  splitTextWithHighlights,
} from "../utils/readerHelpers";
import {
  DUO_ANIMATION_CONFIG,
  computeDragProgress,
  getDuoThemeVisuals,
  resolvePagingTapAction,
  shouldCapturePagingDrag,
  shouldCommitPagingDrag,
} from "../utils/pagingInteraction";

describe("Reader rich-text parser (sanitized HTML only)", () => {
  it("parses nested inline formatting", () => {
    const nodes = parseParagraphHtml(
      "<p>Hello <strong>bold <em>and italic</em></strong> plain</p>",
    );
    assert.equal(nodes.length, 1);
    const node = nodes[0];
    assert.equal(node?.kind, "text");
    if (node?.kind !== "text") return;
    assert.deepEqual(
      node.inlines.map((i) => [i.text, i.bold, i.italic]),
      [
        ["Hello ", false, false],
        ["bold ", true, false],
        ["and italic", true, true],
        [" plain", false, false],
      ],
    );
  });

  it("handles br, hr, images and blockquotes", () => {
    const nodes = parseParagraphHtml(
      'line one<br />line two<hr /><img src="https://relay.example/api/media?url=x" /><blockquote>quoted</blockquote>',
    );
    assert.equal(nodes[0]?.kind, "text");
    assert.equal(richNodesToText([nodes[0]!]), "line one\nline two");
    assert.equal(nodes[1]?.kind, "rule");
    assert.deepEqual(nodes[2], {
      kind: "image",
      url: "https://relay.example/api/media?url=x",
    });
    const quote = nodes[3];
    assert.equal(quote?.kind, "text");
    if (quote?.kind === "text") {
      assert.equal(quote.quoted, true);
      assert.equal(richNodesToText([quote]), "quoted");
    }
  });

  it("decodes entities and tolerates stray closing tags", () => {
    const nodes = parseParagraphHtml("a &amp; b &quot;c&quot;</em></strong>");
    assert.equal(richNodesToText(nodes), 'a & b "c"');
    const inline = nodes[0]?.kind === "text" ? nodes[0].inlines[0] : undefined;
    assert.equal(inline?.bold, false);
    assert.equal(inline?.italic, false);
  });

  it("returns no nodes for empty input", () => {
    assert.deepEqual(parseParagraphHtml(""), []);
    assert.deepEqual(parseParagraphHtml("<p></p>"), []);
  });

  it("splits multi-paragraph blockquotes into separate quoted text nodes", () => {
    const nodes = parseParagraphHtml(
      "<blockquote><p>First</p><p>Second</p></blockquote>",
    );
    assert.equal(nodes.length, 2);
    assert.equal(nodes[0]?.kind, "text");
    assert.equal(nodes[1]?.kind, "text");
    if (nodes[0]?.kind === "text" && nodes[1]?.kind === "text") {
      assert.equal(nodes[0].quoted, true);
      assert.equal(nodes[1].quoted, true);
      assert.equal(richNodesToText([nodes[0]]), "First");
      assert.equal(richNodesToText([nodes[1]]), "Second");
    }
  });

  it("ignores self-closing formatting tags without leaking styles", () => {
    const nodes = parseParagraphHtml("<strong /><em /><u /><blockquote />plain");
    assert.equal(nodes.length, 1);
    const node = nodes[0];
    assert.equal(node?.kind, "text");
    if (node?.kind !== "text") return;
    assert.equal(node.quoted, false);
    assert.deepEqual(node.inlines, [
      { text: "plain", bold: false, italic: false, underline: false },
    ]);
  });
});

describe("Reader paging math", () => {
  it("groups paragraph heights into pages with gaps", () => {
    // pageHeight 100, gap 10: [40,40] fits (40+10+40=90), third starts new page.
    const pages = buildPages([40, 40, 40, 30], 100, 10);
    assert.deepEqual(pages, [
      { startIndex: 0, endIndex: 1 },
      { startIndex: 2, endIndex: 3 },
    ]);
  });

  it("gives an oversized paragraph its own page", () => {
    const pages = buildPages([10, 500, 10], 100, 10);
    assert.deepEqual(pages, [
      { startIndex: 0, endIndex: 0 },
      { startIndex: 1, endIndex: 1 },
      { startIndex: 2, endIndex: 2 },
    ]);
  });

  it("handles empty and invalid inputs", () => {
    assert.deepEqual(buildPages([], 100), []);
    assert.deepEqual(buildPages([10], 0), []);
    assert.deepEqual(buildPages([0, 0], 100), [
      { startIndex: 0, endIndex: 1 },
    ]);
  });

  it("maps paragraph index to page index", () => {
    const pages = buildPages([40, 40, 40, 30], 100, 10);
    assert.equal(pageIndexOfParagraph(pages, 0), 0);
    assert.equal(pageIndexOfParagraph(pages, 1), 0);
    assert.equal(pageIndexOfParagraph(pages, 2), 1);
    assert.equal(pageIndexOfParagraph(pages, 99), 0);
    assert.equal(pageIndexOfParagraph([], 3), 0);
  });

  it("reserves header/footer budgets without duplicating paragraphs", () => {
    // First page only fits 60px (header), last page only 60px (footer).
    const pages = buildPages([40, 40, 40, 40], 100, 10, 60, 60);
    // Every paragraph appears exactly once, in order.
    const covered: number[] = [];
    for (const page of pages) {
      for (let i = page.startIndex; i <= page.endIndex; i++) covered.push(i);
    }
    assert.deepEqual(covered, [0, 1, 2, 3]);
    // First page respects its smaller budget: 40 + 10 + 40 = 90 > 60.
    assert.equal(pages[0]?.endIndex, 0);
    // Final page respects the footer budget.
    const last = pages[pages.length - 1];
    assert.ok(last);
    let used = 0;
    for (let i = last.startIndex; i <= last.endIndex; i++) {
      used += 40 + (i > last.startIndex ? 10 : 0);
    }
    assert.ok(used <= 60);
  });

  it("clamps page indices to valid ranges", () => {
    assert.equal(clampPageIndex(5, 3), 2);
    assert.equal(clampPageIndex(-1, 3), 0);
    assert.equal(clampPageIndex(7, 0), 0);
    assert.equal(clampPageIndex(1, 3), 1);
  });

  it("builds layout signatures only when ready and invalidates on formatting changes", () => {
    const base = {
      chapterId: "ch-1",
      paragraphCount: 4,
      contentWidth: 320.124,
      fontSize: 17,
      fontFamily: "georgia",
      lineSpacing: "normal",
      textAlign: "left",
      paragraphIndent: false,
      showInlineComments: true,
    };
    assert.equal(buildPagingLayoutSignature({ ...base, chapterId: "" }), "");
    assert.equal(buildPagingLayoutSignature({ ...base, paragraphCount: 0 }), "");
    assert.equal(buildPagingLayoutSignature({ ...base, contentWidth: 0 }), "");

    const sig = buildPagingLayoutSignature(base);
    assert.ok(sig.length > 0);
    // Rounds sub-pixel width noise consistently.
    assert.equal(
      buildPagingLayoutSignature({ ...base, contentWidth: 320.121 }),
      sig,
    );

    const changed = [
      buildPagingLayoutSignature({ ...base, chapterId: "ch-2" }),
      buildPagingLayoutSignature({ ...base, paragraphCount: 5 }),
      buildPagingLayoutSignature({ ...base, contentWidth: 310 }),
      buildPagingLayoutSignature({ ...base, fontSize: 18 }),
      buildPagingLayoutSignature({ ...base, fontFamily: "mono" }),
      buildPagingLayoutSignature({ ...base, lineSpacing: "relaxed" }),
      buildPagingLayoutSignature({ ...base, textAlign: "justify" }),
      buildPagingLayoutSignature({ ...base, paragraphIndent: true }),
      buildPagingLayoutSignature({ ...base, showInlineComments: false }),
    ];
    for (const nextSig of changed) {
      assert.notEqual(nextSig, sig);
    }
  });

  it("completes measurement buffer out-of-order, accepts 0-height paragraphs, and resets on signature change", () => {
    const sig1 = "ch-1|3|320|17|georgia|normal|left|0|1";
    const buffer = createParagraphMeasureBuffer(sig1, 3);

    // Out-of-bounds and partial updates stay incomplete.
    assert.equal(recordMeasuredHeight(buffer, -1, 20), false);
    assert.equal(recordMeasuredHeight(buffer, 3, 20), false);
    assert.equal(recordMeasuredHeight(buffer, 2, 45), false);
    // Legitimate 0-height paragraph (empty HTML / failed image) counts as measured.
    assert.equal(recordMeasuredHeight(buffer, 0, 0), false);
    // Duplicate identical report does not trigger completion before all paragraphs report.
    assert.equal(recordMeasuredHeight(buffer, 0, 0), false);
    // Final paragraph completes measurement.
    assert.equal(recordMeasuredHeight(buffer, 1, 32), true);

    const committed = {
      signature: sig1,
      heights: buffer.heights.map((h) => h ?? 0),
    };
    assert.deepEqual(committed.heights, [0, 32, 45]);
    assert.equal(isMeasurementComplete(committed, sig1, 3), true);

    // Duplicate height after completion does not emit another commit.
    assert.equal(recordMeasuredHeight(buffer, 1, 32), false);
    // Subsequent height adjustment after completion returns true to update pages.
    assert.equal(recordMeasuredHeight(buffer, 1, 40), true);

    // Switching formatting invalidates the previous signature immediately until re-measured.
    const sig2 = "ch-1|3|320|19|georgia|normal|left|0|1";
    assert.equal(isMeasurementComplete(committed, sig2, 3), false);

    const nextBuffer = createParagraphMeasureBuffer(sig2, 3);
    assert.equal(recordMeasuredHeight(nextBuffer, 0, 10), false);
    assert.equal(recordMeasuredHeight(nextBuffer, 1, 36), false);
    assert.equal(recordMeasuredHeight(nextBuffer, 2, 50), true);
    assert.equal(
      isMeasurementComplete(
        { signature: sig2, heights: nextBuffer.heights.map((h) => h ?? 0) },
        sig2,
        3,
      ),
      true,
    );
  });
});

describe("Reader settings persistence validation", () => {
  it("round-trips valid settings and clamps out-of-range values", () => {
    const parsed = parseReaderSettings(
      JSON.stringify({
        theme: "night",
        oledNight: true,
        fontFamily: "mono",
        fontSize: 99,
        lineSpacing: "relaxed",
        textAlign: "justify",
        margins: "wide",
        paragraphSpacing: "compact",
        paragraphIndent: true,
        useSystemBrightness: false,
        brightness: 0,
        readingMode: "paging",
        pagingEdgeTaps: true,
        showInlineComments: false,
        autoExpandNotes: true,
        autoScrollSpeed: 9,
      }),
    );
    assert.equal(parsed?.theme, "night");
    assert.equal(parsed?.oledNight, true);
    assert.equal(parsed?.fontFamily, "mono");
    assert.equal(parsed?.fontSize, 26);
    assert.equal(parsed?.textAlign, "justify");
    assert.equal(parsed?.margins, "wide");
    assert.equal(parsed?.paragraphSpacing, "compact");
    assert.equal(parsed?.paragraphIndent, true);
    assert.equal(parsed?.useSystemBrightness, false);
    assert.equal(parsed?.brightness, 0.1);
    assert.equal(parsed?.readingMode, "paging");
    assert.equal(parsed?.pagingEdgeTaps, true);
    assert.equal(parsed?.showInlineComments, false);
    assert.equal(parsed?.autoExpandNotes, true);
    assert.equal(parsed?.autoScrollSpeed, 3);
  });

  it("falls back to defaults for invalid enums, omitted keys, and corrupt JSON", () => {
    assert.equal(parseReaderSettings("not json"), null);
    assert.equal(parseReaderSettings('"string"'), null);
    const parsed = parseReaderSettings(
      JSON.stringify({ theme: "neon", fontFamily: 42, fontSize: "big" }),
    );
    assert.equal(parsed?.theme, "light");
    assert.equal(parsed?.fontFamily, "georgia");
    assert.equal(parsed?.fontSize, 17);
    assert.equal(parsed?.oledNight, false);
    assert.equal(parsed?.textAlign, "left");
    assert.equal(parsed?.margins, "normal");
    assert.equal(parsed?.paragraphSpacing, "normal");
    assert.equal(parsed?.paragraphIndent, false);
    assert.equal(parsed?.useSystemBrightness, true);
    assert.equal(parsed?.pagingEdgeTaps, false);
    assert.equal(parsed?.showInlineComments, true);
    assert.equal(parsed?.autoExpandNotes, false);
    assert.equal(parsed?.autoScrollSpeed, 1);
  });
});

describe("Reader helpers (word count, search, excerpts, swipes)", () => {
  it("counts words and estimates remaining reading time", () => {
    const paragraphs = [
      { index: 0, html: "<p>One <strong>two</strong> three</p>" },
      { index: 1, html: "<p>Four five &amp; six</p>" },
    ];
    assert.equal(countChapterWords(paragraphs), 7);
    assert.equal(estimateReadingMinutesLeft(2300, 0), 10);
    assert.equal(estimateReadingMinutesLeft(2300, 0.5), 5);
    assert.equal(estimateReadingMinutesLeft(2300, 0.995), 0);
    assert.equal(formatReadingTimeLeft(0), "Done");
    assert.equal(formatReadingTimeLeft(7), "7 min left");
    assert.equal(formatReadingTimeLeft(60), "1h left");
    assert.equal(formatReadingTimeLeft(75), "1h 15m left");
  });

  it("finds case-insensitive matches across paragraphs and splits highlight segments", () => {
    const paragraphs = [
      { index: 0, html: "<p>Light and light again.</p>" },
      { index: 1, html: "<p>No match here.</p>" },
      { index: 2, html: "<p><strong>LIGHT</strong> shines</p>" },
    ];
    assert.deepEqual(findParagraphMatches(paragraphs, "light"), [
      { paragraphIndex: 0, start: 0, end: 5 },
      { paragraphIndex: 0, start: 10, end: 15 },
      { paragraphIndex: 2, start: 0, end: 5 },
    ]);
    assert.deepEqual(findParagraphMatches(paragraphs, "   "), []);
    assert.deepEqual(splitTextWithHighlights("Light and light", "LIGHT"), [
      { text: "Light", highlighted: true },
      { text: " and ", highlighted: false },
      { text: "light", highlighted: true },
    ]);

    // Unicode case-folding (Turkish İ expands under toLowerCase) must not shift highlight offsets.
    const turkishInput = "İstanbul hello world";
    const turkishSegments = splitTextWithHighlights(turkishInput, "HELLO");
    assert.deepEqual(turkishSegments, [
      { text: "İstanbul ", highlighted: false },
      { text: "hello", highlighted: true },
      { text: " world", highlighted: false },
    ]);
    assert.equal(
      turkishSegments.map((s) => s.text).join(""),
      turkishInput,
    );
    assert.deepEqual(
      findParagraphMatches([{ index: 0, html: `<p>${turkishInput}</p>` }], "HELLO"),
      [{ paragraphIndex: 0, start: 9, end: 14 }],
    );
  });

  it("builds bookmark excerpts and detects horizontal swipes", () => {
    assert.equal(
      buildBookmarkExcerpt(undefined, "Chapter 1"),
      "Chapter 1",
    );
    assert.equal(
      buildBookmarkExcerpt({ index: 0, html: "<p>  Hello   world  </p>" }, "Ch 1"),
      "Hello world",
    );
    assert.equal(
      buildBookmarkExcerpt({ index: 0, html: "<p>abcdefghij</p>" }, "Ch 1", 6),
      "abcde…",
    );
    assert.equal(computeHorizontalSwipeDirection(-60, 10), "next");
    assert.equal(computeHorizontalSwipeDirection(60, 10), "prev");
    assert.equal(computeHorizontalSwipeDirection(-30, 5), null);
    assert.equal(computeHorizontalSwipeDirection(-60, 50), null);
  });
});

describe("Reading progress stays clamped across chapters", () => {
  it("within-chapter fraction never exceeds chapter bounds", () => {
    const totalParts = 12;
    for (let chapterIndex = 0; chapterIndex < totalParts; chapterIndex++) {
      for (const within of [0, 0.25, 0.5, 0.99, 1]) {
        const percent = Math.max(
          0,
          Math.min(
            1,
            computeReadingProgress(chapterIndex, totalParts) -
              (1 - within) / totalParts,
          ),
        );
        const lower = computeReadingProgress(chapterIndex - 1, totalParts);
        const upper = computeReadingProgress(chapterIndex, totalParts);
        assert.ok(percent >= Math.max(0, lower) - 1e-9);
        assert.ok(percent <= upper + 1e-9);
        assert.ok(percent >= 0 && percent <= 1);
      }
    }
  });
});

describe("Paging interaction & Duo animation helpers", () => {
  it("resolves tap zones cleanly across chrome state and edge-tap modes", () => {
    // When chrome is visible, tapping anywhere dismisses chrome instead of flipping pages.
    for (const x of [10, 200, 390]) {
      for (const y of [20, 400, 780]) {
        assert.equal(
          resolvePagingTapAction({
            x,
            y,
            width: 400,
            height: 800,
            chromeVisible: true,
            edgeTapsEnabled: true,
          }),
          "dismissChrome",
        );
      }
    }

    // With edge taps disabled (default), tapping anywhere opens options.
    assert.equal(
      resolvePagingTapAction({
        x: 10,
        y: 400,
        width: 400,
        height: 800,
        chromeVisible: false,
        edgeTapsEnabled: false,
      }),
      "toggleChrome",
    );
    assert.equal(
      resolvePagingTapAction({
        x: 390,
        y: 400,
        width: 400,
        height: 800,
        chromeVisible: false,
        edgeTapsEnabled: false,
      }),
      "toggleChrome",
    );

    // With edge taps enabled, top 18% band and center 64% open options; outer 18% left/right turn pages.
    assert.equal(
      resolvePagingTapAction({
        x: 10,
        y: 100,
        width: 400,
        height: 800,
        chromeVisible: false,
        edgeTapsEnabled: true,
      }),
      "toggleChrome",
    );
    assert.equal(
      resolvePagingTapAction({
        x: 40,
        y: 400,
        width: 400,
        height: 800,
        chromeVisible: false,
        edgeTapsEnabled: true,
      }),
      "prev",
    );
    assert.equal(
      resolvePagingTapAction({
        x: 360,
        y: 400,
        width: 400,
        height: 800,
        chromeVisible: false,
        edgeTapsEnabled: true,
      }),
      "next",
    );
    assert.equal(
      resolvePagingTapAction({
        x: 200,
        y: 400,
        width: 400,
        height: 800,
        chromeVisible: false,
        edgeTapsEnabled: true,
      }),
      "toggleChrome",
    );
  });

  it("captures horizontal drags and ignores jitter or vertical scrolls", () => {
    assert.equal(shouldCapturePagingDrag(6, 0), false);
    assert.equal(shouldCapturePagingDrag(24, 30), false);
    assert.equal(shouldCapturePagingDrag(-28, 8), true);
    assert.equal(shouldCapturePagingDrag(28, 8), true);
  });

  it("computes normalized drag progress and bounded boundary rubber-band", () => {
    assert.equal(computeDragProgress(0, 400, true), 0);
    assert.equal(computeDragProgress(-400, 400, true), 1);
    const mid = computeDragProgress(-110, 400, true);
    assert.ok(mid > 0.4 && mid < 0.6);

    const lowBoundary = computeDragProgress(40, 400, false);
    const highBoundary = computeDragProgress(400, 400, false);
    assert.ok(lowBoundary > 0 && lowBoundary < highBoundary);
    assert.ok(highBoundary < DUO_ANIMATION_CONFIG.rubberBandMax);
  });

  it("commits drag on threshold or aligned flick and cancels otherwise", () => {
    assert.equal(shouldCommitPagingDrag(0.3, 0, "next", true), true);
    assert.equal(shouldCommitPagingDrag(0.12, -0.6, "next", true), true);
    assert.equal(shouldCommitPagingDrag(0.12, 0.6, "prev", true), true);
    assert.equal(shouldCommitPagingDrag(0.12, 0.6, "next", true), false);
    assert.equal(shouldCommitPagingDrag(0.05, -1.0, "next", true), false);
    assert.equal(shouldCommitPagingDrag(0.9, -1.0, "next", false), false);
  });

  it("provides Duo theme visuals across light, sepia, night, and OLED night", () => {
    const light = getDuoThemeVisuals("light", false);
    const sepia = getDuoThemeVisuals("sepia", false);
    const night = getDuoThemeVisuals("night", false);
    const oled = getDuoThemeVisuals("night", true);

    for (const v of [light, sepia, night, oled]) {
      assert.ok(v.frostColor.length > 0);
      assert.ok(v.sheenColor.length > 0);
      assert.ok(v.shadowColor.length > 0);
      assert.ok(v.creaseColor.length > 0);
      assert.ok(v.sheenPeakOpacity > 0 && v.sheenPeakOpacity <= 1);
      assert.ok(v.shadowPeakOpacity > 0 && v.shadowPeakOpacity <= 1);
    }
    assert.notEqual(night.frostColor, oled.frostColor);
  });
});
