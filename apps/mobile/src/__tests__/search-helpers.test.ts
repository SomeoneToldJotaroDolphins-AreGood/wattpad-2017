import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UnifiedWork } from "@wattpad2017/shared";
import {
  buildAo3FallbackQuery,
  buildWattpadTagSlug,
  cleanPunctuatedQuery,
  extractRelatedTags,
  isDirectQueryMatch,
  mergeAndRankSearchWorks,
  normalizeSearchText,
  scoreWorkRelevance,
  tokenizeSearchQuery,
} from "../utils/searchHelpers";

function makeWork(
  id: string,
  title: string,
  overrides: Partial<UnifiedWork> = {},
): UnifiedWork {
  const isAo3 = id.startsWith("ao3:");
  return {
    id: id as UnifiedWork["id"],
    source: isAo3 ? "ao3" : "wattpad",
    sourceId: id.split(":")[1] ?? id,
    title,
    author: { name: "author", id: "author" },
    coverUrl: null,
    summary: "",
    status: "completed",
    language: "English",
    stats: { reads: 100, votes: 10, parts: 5 },
    tags: { freeform: [] },
    chapters: [],
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("searchHelpers", () => {
  it("normalizes Turkish characters, diacritics, and punctuation consistently", () => {
    assert.equal(normalizeSearchText("İstanbul'da Aşk — Bölüm 1"), "istanbul da ask bolum 1");
    assert.equal(normalizeSearchText("Kletka | Taekook"), "kletka taekook");
    assert.deepEqual(tokenizeSearchQuery("Kletka | Taekook (kletka)"), [
      "kletka",
      "taekook",
    ]);
    assert.equal(cleanPunctuatedQuery("Kletka | Taekook — [AU]"), "Kletka Taekook AU");
    assert.equal(buildWattpadTagSlug("Kletka"), "kletka");
    assert.equal(buildWattpadTagSlug("Kletka | Taekook"), "kletkataekook");
    assert.equal(buildWattpadTagSlug("#Türkçe Aşk!"), "türkçeaşk");
  });

  it("builds polite AO3 fallback queries and skips explicit Lucene operators", () => {
    assert.equal(buildAo3FallbackQuery("Kletka"), "Kletka*");
    assert.equal(buildAo3FallbackQuery("Kletka | Taekook"), "Kletka Taekook");
    assert.equal(buildAo3FallbackQuery("kletka taekook"), "kletka OR taekook");
    assert.equal(buildAo3FallbackQuery("hi"), null);
    assert.equal(buildAo3FallbackQuery("kletka*"), null);
    assert.equal(buildAo3FallbackQuery('"Kletka Taekook"'), null);
    assert.equal(buildAo3FallbackQuery("kletka -angst"), null);
    assert.equal(buildAo3FallbackQuery("kletka OR taekook"), null);
    assert.equal(buildAo3FallbackQuery("title:kletka"), null);
  });

  it("matches and ranks stylized titles like 'Kletka | Taekook' when searching 'Kletka'", () => {
    const kletkaTaekook = makeWork("wp:10", "Kletka | Taekook", {
      author: { name: "saturnfamesi", id: "saturnfamesi" },
      stats: { reads: 540_000, votes: 42_000, parts: 30 },
      tags: { freeform: ["taekook", "vkook", "bts", "fanfiction"] },
    });
    const zeroReadExact = makeWork("wp:11", "Kletka", {
      stats: { reads: 0, votes: 0, parts: 1 },
    });
    const summaryOnly = makeWork("wp:12", "Winter Leningrad", {
      summary: "Inspired by Kletka and old Soviet journalism.",
      stats: { reads: 25_000, votes: 800, parts: 12 },
    });
    const unrelated = makeWork("wp:13", "Random Taekook Coffee Shop AU", {
      stats: { reads: 900_000, votes: 80_000, parts: 20 },
      tags: { freeform: ["taekook", "fluff"] },
    });

    assert.equal(isDirectQueryMatch(kletkaTaekook, "Kletka"), true);
    assert.equal(isDirectQueryMatch(summaryOnly, "Kletka"), true);
    assert.equal(isDirectQueryMatch(unrelated, "Kletka"), false);

    assert.ok(
      scoreWorkRelevance(kletkaTaekook, "Kletka") >
        scoreWorkRelevance(summaryOnly, "Kletka"),
    );
    assert.ok(
      scoreWorkRelevance(kletkaTaekook, "Kletka") >
        scoreWorkRelevance(zeroReadExact, "Kletka"),
    );
  });

  it("extracts frequency-ranked related tags while excluding query/tag and noise", () => {
    const works = [
      makeWork("wp:1", "Kletka | Taekook", {
        tags: {
          relationships: ["Jeon Jungkook/Kim Taehyung"],
          freeform: ["taekook", "fanfiction", "political", "bts"],
        },
      }),
      makeWork("wp:2", "Another Story", {
        tags: {
          fandoms: ["BTS"],
          freeform: ["Taekook", "slow burn", "wattpad", "political"],
        },
      }),
      makeWork("wp:3", "Third Story", {
        tags: {
          freeform: ["kletka", "taekook", "angst", "stories"],
        },
      }),
    ];

    const tags = extractRelatedTags(works, "Kletka", undefined, 5);
    assert.equal(tags[0], "Taekook");
    assert.ok(tags.includes("political"));
    assert.ok(tags.includes("BTS") || tags.includes("bts"));
    assert.ok(!tags.some((t) => normalizeSearchText(t) === "kletka"));
    assert.ok(!tags.some((t) => normalizeSearchText(t) === "fanfiction"));
    assert.ok(!tags.some((t) => normalizeSearchText(t) === "wattpad"));
    assert.ok(!tags.some((t) => normalizeSearchText(t) === "stories"));
  });

  it("merges primary and expanded works, promotes direct matches, and keeps related items disjoint", () => {
    const primaryStub = makeWork("wp:1", "Kletka", {
      stats: { reads: 0, votes: 0, parts: 1 },
    });
    const promotedHit = makeWork("wp:2", "Kletka | Taekook", {
      stats: { reads: 500_000, votes: 40_000, parts: 29 },
      tags: { freeform: ["taekook", "bts"] },
    });
    const relatedHit = makeWork("wp:3", "Taekook Underground", {
      stats: { reads: 120_000, votes: 9_000, parts: 18 },
      tags: { freeform: ["taekook"] },
    });

    const mergedRel = mergeAndRankSearchWorks({
      primary: [primaryStub],
      expanded: [primaryStub, promotedHit, relatedHit],
      rawQuery: "Kletka",
      sort: "relevance",
    });

    assert.deepEqual(
      mergedRel.items.map((w) => w.id),
      ["wp:2", "wp:1"],
    );
    assert.deepEqual(
      mergedRel.relatedItems.map((w) => w.id),
      ["wp:3"],
    );

    const mergedVotes = mergeAndRankSearchWorks({
      primary: [primaryStub],
      expanded: [promotedHit, relatedHit],
      rawQuery: "Kletka",
      sort: "votes",
    });
    assert.deepEqual(
      mergedVotes.items.map((w) => w.id),
      ["wp:2", "wp:1"],
    );
  });
});
