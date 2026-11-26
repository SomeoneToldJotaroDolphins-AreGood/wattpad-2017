import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseParagraphHtml, richNodesToText } from "../utils/richText";
import {
  buildPages,
  clampPageIndex,
  pageIndexOfParagraph,
} from "../utils/paging";
import { computeReadingProgress } from "../utils/format";
import { parseReaderSettings } from "../store/readerSettings";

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
        brightness: 0,
        readingMode: "paging",
      }),
    );
    assert.equal(parsed?.theme, "night");
    assert.equal(parsed?.oledNight, true);
    assert.equal(parsed?.fontFamily, "mono");
    assert.equal(parsed?.fontSize, 26);
    assert.equal(parsed?.brightness, 0.1);
    assert.equal(parsed?.readingMode, "paging");
  });

  it("falls back to defaults for invalid enums and corrupt JSON", () => {
    assert.equal(parseReaderSettings("not json"), null);
    assert.equal(parseReaderSettings('"string"'), null);
    const parsed = parseReaderSettings(
      JSON.stringify({ theme: "neon", fontFamily: 42, fontSize: "big" }),
    );
    assert.equal(parsed?.theme, "light");
    assert.equal(parsed?.fontFamily, "georgia");
    assert.equal(parsed?.fontSize, 17);
    assert.equal(parsed?.oledNight, false);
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
