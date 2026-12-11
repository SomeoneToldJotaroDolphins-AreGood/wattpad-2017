import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UnifiedWork, WorkId } from "@wattpad2017/shared";
import { UpstreamError } from "../api/errors";
import {
  buildTasteProfile,
  normalizeRelationshipKey,
  planRecommendationQueries,
  rankRecommendations,
  type LibrarySignalRecord,
} from "../recommendations/engine";
import {
  MAX_DISMISSED_WORKS,
  MAX_RECENT_VIEWS,
  parseDismissedSignals,
  parseViewedSignals,
  removeDismissedSignal,
  upsertDismissedSignal,
  upsertViewedSignal,
  workToDismissedSignal,
  workToViewedSignal,
} from "../recommendations/feedback";
import {
  fetchRecommendationCandidates,
  type SearchClientLike,
} from "../recommendations/fetcher";

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const DAY_MS = 86_400_000;

function makeWork(overrides: Partial<UnifiedWork> & { id: WorkId }): UnifiedWork {
  const isAo3 = overrides.id.startsWith("ao3:");
  const source = overrides.source ?? (isAo3 ? "ao3" : "wattpad");
  const sourceId = overrides.sourceId ?? overrides.id.split(":")[1] ?? "1";
  return {
    source,
    sourceId,
    title: "Untitled Fic",
    author: { name: "Author One", id: "author_one" },
    coverUrl: null,
    summary: "A quiet adventure in an autumn town.",
    status: "completed",
    rating: isAo3 ? "Teen And Up Audiences" : "General",
    language: "English",
    stats: {
      reads: 10000,
      votes: 900,
      parts: 10,
      expectedParts: 10,
      wordCount: 25000,
    },
    tags: {
      freeform: [],
    },
    chapters: [],
    updatedAt: new Date(NOW - 5 * DAY_MS).toISOString(),
    ...overrides,
  };
}

function makeLibRecord(
  work: UnifiedWork,
  overrides?: Partial<Omit<LibrarySignalRecord, "work">>,
): LibrarySignalRecord {
  return {
    work,
    libraryStatus: "current",
    addedAt: NOW - 2 * DAY_MS,
    lastReadAt: NOW - DAY_MS,
    downloadedChapters: 5,
    progress: {
      chapterIndex: 7,
      percentComplete: 0.8,
      voted: true,
      updatedAt: NOW - DAY_MS,
    },
    ...overrides,
  };
}

describe("Recommendation engine: buildTasteProfile", () => {
  it("weights engagement, votes, reading lists, downloads, recency, and archive status", () => {
    const highEngagement = makeLibRecord(
      makeWork({
        id: "ao3:101",
        title: "Lanterns of Kaer Morhen",
        tags: {
          fandoms: ["The Witcher (TV)"],
          relationships: ["Geralt/Jaskier"],
          freeform: ["Slow Burn", "Found Family"],
        },
      }),
      {
        libraryStatus: "current",
        downloadedChapters: 10,
        lastReadAt: NOW - DAY_MS,
        progress: {
          chapterIndex: 9,
          percentComplete: 0.95,
          voted: true,
          updatedAt: NOW - DAY_MS,
        },
      },
    );

    const lowArchived = makeLibRecord(
      makeWork({
        id: "ao3:102",
        title: "Old Dropped Fic",
        tags: {
          fandoms: ["Other Fandom"],
          relationships: ["Alice/Bob"],
          freeform: ["Crack"],
        },
      }),
      {
        libraryStatus: "archive",
        downloadedChapters: 0,
        addedAt: NOW - 120 * DAY_MS,
        lastReadAt: NOW - 120 * DAY_MS,
        progress: {
          chapterIndex: 0,
          percentComplete: 0.1,
          voted: false,
          updatedAt: NOW - 120 * DAY_MS,
        },
      },
    );

    const profile = buildTasteProfile({
      libraryWorks: [highEngagement, lowArchived],
      readingListWorkIds: new Set<WorkId>(["ao3:101"]),
      nowMs: NOW,
    });

    assert.equal(profile.signalStrength, "rich");
    assert.ok(profile.excludedWorkIds.has("ao3:101"));
    assert.ok(profile.excludedWorkIds.has("ao3:102"));

    const witcherW = profile.fandoms.get("the witcher tv")?.weight ?? 0;
    const otherW = profile.fandoms.get("other fandom")?.weight ?? 0;
    assert.ok(witcherW > otherW * 5);
  });

  it("normalizes romantic ships order-insensitively while keeping platonic '&' distinct", () => {
    assert.equal(
      normalizeRelationshipKey("Jaskier/Geralt"),
      normalizeRelationshipKey("Geralt/Jaskier"),
    );
    assert.notEqual(
      normalizeRelationshipKey("Geralt/Jaskier"),
      normalizeRelationshipKey("Geralt & Jaskier"),
    );
  });

  it("filters noise tags while retaining meaningful tropes", () => {
    const rec = makeLibRecord(
      makeWork({
        id: "wp:201",
        tags: {
          freeform: [
            "fanfiction",
            "wattpad",
            "story",
            "Slow Burn",
            "Found Family",
            "completed",
          ],
        },
      }),
    );

    const profile = buildTasteProfile({
      libraryWorks: [rec],
      nowMs: NOW,
    });

    assert.equal(profile.tags.has("fanfiction"), false);
    assert.equal(profile.tags.has("wattpad"), false);
    assert.equal(profile.tags.has("story"), false);
    assert.equal(profile.tags.has("completed"), false);
    assert.ok(profile.tags.has("slow burn"));
    assert.ok(profile.tags.has("found family"));
  });

  it("handles cold-start profiles with pinned fandoms only", () => {
    const profile = buildTasteProfile({
      libraryWorks: [],
      pinnedFandoms: ["Percy Jackson and the Olympians"],
      nowMs: NOW,
    });

    assert.equal(profile.signalStrength, "none");
    assert.equal(profile.libraryCount, 0);
    assert.ok(profile.fandoms.has("percy jackson and the olympians"));
    assert.equal(profile.topTasteChips[0]?.kind, "fandom");
  });

  it("ingests recent views and searches while ignoring direct URLs and work IDs", () => {
    const viewed = workToViewedSignal(
      makeWork({
        id: "ao3:301",
        tags: {
          fandoms: ["Star Wars"],
          freeform: ["Time Travel"],
        },
      }),
      NOW - 2 * DAY_MS,
    );

    const profile = buildTasteProfile({
      libraryWorks: [],
      recentViews: [viewed],
      recentSearches: [
        "wp:123456",
        "https://archiveofourown.org/works/999",
        "Enemies to Lovers",
      ],
      nowMs: NOW,
    });

    assert.equal(profile.signalStrength, "light");
    assert.deepEqual(profile.recentSearches, ["Enemies to Lovers"]);
    assert.ok(profile.tags.has("enemies to lovers"));
    assert.ok(profile.fandoms.has("star wars"));
    assert.ok(profile.tags.has("time travel"));
  });

  it("adds dismissed works to excludedWorkIds and builds negative weights", () => {
    const dismissed = workToDismissedSignal(
      makeWork({
        id: "ao3:404",
        author: { name: "Skip Author", id: "skip_author" },
        tags: {
          fandoms: ["Disliked Fandom"],
          relationships: ["A/B"],
          freeform: ["Major Character Death"],
        },
      }),
      NOW - DAY_MS,
    );

    const profile = buildTasteProfile({
      libraryWorks: [],
      dismissedWorks: [dismissed],
      nowMs: NOW,
    });

    assert.ok(profile.excludedWorkIds.has("ao3:404"));
    assert.ok((profile.negativeFandoms.get("disliked fandom") ?? 0) > 0);
    assert.ok((profile.negativeRelationships.get("a/b") ?? 0) > 0);
    assert.ok((profile.negativeTags.get("major character death") ?? 0) > 0);
    assert.ok((profile.negativeAuthors.get("ao3:skip author") ?? 0) > 0);
  });
});

describe("Recommendation engine: planRecommendationQueries", () => {
  it("respects sourceFilter and caps seeds politely (<=2 AO3, <=2 Wattpad)", () => {
    const profile = buildTasteProfile({
      libraryWorks: [
        makeLibRecord(
          makeWork({
            id: "ao3:11",
            tags: {
              fandoms: ["The Witcher (TV)", "Dragon Age"],
              relationships: ["Geralt/Jaskier"],
              freeform: ["Slow Burn", "Found Family"],
            },
          }),
        ),
        makeLibRecord(
          makeWork({
            id: "wp:22",
            tags: { freeform: ["fantasy", "romance", "adventure"] },
          }),
        ),
      ],
      nowMs: NOW,
    });

    const allSeeds = planRecommendationQueries(profile, "all", 0);
    const ao3Seeds = allSeeds.filter((s) => s.source === "ao3");
    const wpSeeds = allSeeds.filter((s) => s.source === "wattpad");
    assert.ok(ao3Seeds.length > 0 && ao3Seeds.length <= 2);
    assert.ok(wpSeeds.length > 0 && wpSeeds.length <= 2);

    const onlyWp = planRecommendationQueries(profile, "wattpad", 0);
    assert.ok(onlyWp.length > 0 && onlyWp.every((s) => s.source === "wattpad"));

    const onlyAo3 = planRecommendationQueries(profile, "ao3", 0);
    assert.ok(onlyAo3.length > 0 && onlyAo3.every((s) => s.source === "ao3"));
  });

  it("rotates queries on refreshSeed and handles cold start", () => {
    const emptyProfile = buildTasteProfile({
      libraryWorks: [],
      pinnedFandoms: [],
      nowMs: NOW,
    });

    const seed0 = planRecommendationQueries(emptyProfile, "all", 0);
    const seed1 = planRecommendationQueries(emptyProfile, "all", 1);

    assert.ok(seed0.length >= 2);
    assert.ok(seed1.length >= 2);
    assert.notDeepEqual(seed0, seed1);
  });
});

describe("Recommendation engine: rankRecommendations", () => {
  it("excludes library, dismissed, locked, and wrong-source works", () => {
    const libWork = makeWork({ id: "ao3:1", title: "In Library" });
    const dismissedWork = makeWork({ id: "ao3:2", title: "Dismissed" });
    const lockedWork = makeWork({
      id: "ao3:3",
      title: "Locked",
      isLocked: true,
    });
    const wpWork = makeWork({ id: "wp:4", title: "Wattpad Story" });
    const validAo3 = makeWork({ id: "ao3:5", title: "Valid AO3" });

    const profile = buildTasteProfile({
      libraryWorks: [makeLibRecord(libWork)],
      dismissedWorks: [workToDismissedSignal(dismissedWork, NOW)],
      nowMs: NOW,
    });

    const ranked = rankRecommendations({
      candidates: [libWork, dismissedWork, lockedWork, wpWork, validAo3],
      profile,
      sourceFilter: "ao3",
      nowMs: NOW,
    });

    assert.deepEqual(
      ranked.map((r) => r.work.id),
      ["ao3:5"],
    );
  });

  it("ranks personalized fandom+ship+trope match above unrelated mega-popular fic and generates 'Because you read' reason", () => {
    const libraryWork = makeWork({
      id: "ao3:10",
      title: "Embers of Winter",
      author: { name: "Orig Author", id: "orig_author" },
      tags: {
        fandoms: ["The Witcher (TV)"],
        relationships: ["Geralt/Jaskier"],
        freeform: ["Slow Burn", "Found Family"],
      },
    });

    const tailoredCandidate = makeWork({
      id: "ao3:20",
      title: "Roads to Oxenfurt",
      author: { name: "New Author", id: "new_author" },
      stats: { reads: 4000, votes: 350, parts: 8, expectedParts: 8, wordCount: 24000 },
      tags: {
        fandoms: ["The Witcher (TV)"],
        relationships: ["Jaskier/Geralt"],
        freeform: ["Slow Burn", "Found Family"],
      },
    });

    const unrelatedPopular = makeWork({
      id: "ao3:21",
      title: "Mega Popular Unrelated",
      author: { name: "Big Author", id: "big_author" },
      stats: { reads: 900000, votes: 95000, parts: 40, expectedParts: 40, wordCount: 25000 },
      tags: {
        fandoms: ["Unrelated Fandom"],
        relationships: ["X/Y"],
        freeform: ["Angst"],
      },
    });

    const profile = buildTasteProfile({
      libraryWorks: [makeLibRecord(libraryWork)],
      nowMs: NOW,
    });

    const ranked = rankRecommendations({
      candidates: [unrelatedPopular, tailoredCandidate],
      profile,
      sourceFilter: "ao3",
      nowMs: NOW,
    });

    assert.equal(ranked[0]?.work.id, "ao3:20");
    assert.match(ranked[0]?.reason ?? "", /Because you read "Embers of Winter"/);
    assert.ok(ranked[0]!.matchedTags.length > 0);
  });

  it("boosts same-author works with 'More by' reason and penalizes language mismatch & dismissed tags", () => {
    const lib = makeWork({
      id: "ao3:30",
      title: "Favorite Fic",
      language: "English",
      author: { name: "Elena Voss", id: "elena_voss" },
      tags: {
        fandoms: ["Original Work"],
        freeform: ["Cozy Mystery"],
      },
    });

    const sameAuthor = makeWork({
      id: "ao3:31",
      title: "Another Cozy Tale",
      language: "English",
      author: { name: "Elena Voss", id: "elena_voss" },
      tags: { freeform: ["Cozy Mystery"] },
    });

    const wrongLangDismissedTag = makeWork({
      id: "ao3:32",
      title: "Wrong Lang Dismissed",
      language: "Spanish",
      author: { name: "Other", id: "other" },
      tags: { freeform: ["Grimdark"] },
    });

    const rightLangNeutral = makeWork({
      id: "ao3:33",
      title: "English Neutral",
      language: "English",
      author: { name: "Someone", id: "someone" },
      tags: { freeform: ["Slice of Life"] },
    });

    const dismissed = workToDismissedSignal(
      makeWork({
        id: "ao3:99",
        tags: { freeform: ["Grimdark"] },
      }),
      NOW,
    );

    const profile = buildTasteProfile({
      libraryWorks: [
        makeLibRecord(lib),
        makeLibRecord(makeWork({ id: "ao3:34", language: "English" })),
      ],
      dismissedWorks: [dismissed],
      nowMs: NOW,
    });

    const ranked = rankRecommendations({
      candidates: [wrongLangDismissedTag, rightLangNeutral, sameAuthor],
      profile,
      sourceFilter: "ao3",
      nowMs: NOW,
    });

    assert.equal(ranked[0]?.work.id, "ao3:31");
    assert.equal(ranked[0]?.reason, "More by Elena Voss");
    assert.equal(ranked[1]?.work.id, "ao3:33");
    assert.equal(ranked[2]?.work.id, "ao3:32");
  });

  it("enforces author cap of 2 works and source diversity in 'all' mode", () => {
    const profile = buildTasteProfile({
      libraryWorks: [
        makeLibRecord(
          makeWork({
            id: "ao3:1",
            tags: { fandoms: ["Same Fandom"], freeform: ["Fluff"] },
          }),
        ),
      ],
      nowMs: NOW,
    });

    const candidates: UnifiedWork[] = [
      makeWork({
        id: "ao3:101",
        author: { name: "Prolific", id: "prolific" },
        tags: { fandoms: ["Same Fandom"], freeform: ["Fluff"] },
      }),
      makeWork({
        id: "ao3:102",
        author: { name: "Prolific", id: "prolific" },
        tags: { fandoms: ["Same Fandom"], freeform: ["Fluff"] },
      }),
      makeWork({
        id: "ao3:103",
        author: { name: "Prolific", id: "prolific" },
        tags: { fandoms: ["Same Fandom"], freeform: ["Fluff"] },
      }),
      makeWork({
        id: "wp:201",
        author: { name: "WP Author", id: "wp_author" },
        tags: { freeform: ["Fluff"] },
      }),
    ];

    const ranked = rankRecommendations({
      candidates,
      profile,
      sourceFilter: "all",
      nowMs: NOW,
    });

    const prolificCount = ranked.filter(
      (r) => r.work.author.id === "prolific",
    ).length;
    assert.equal(prolificCount, 2);
    assert.ok(ranked.some((r) => r.work.id === "wp:201"));
    // After 2 consecutive AO3 picks, the Wattpad work is promoted before another AO3 pick would be
    assert.equal(ranked[2]?.work.source, "wattpad");
  });

  it("re-orders close ties deterministically when refreshSeed changes", () => {
    const profile = buildTasteProfile({ libraryWorks: [], nowMs: NOW });
    const candidates = Array.from({ length: 8 }, (_, idx) =>
      makeWork({
        id: `wp:${500 + idx}`,
        title: `Story ${idx}`,
        author: { name: `Author ${idx}`, id: `a_${idx}` },
        stats: { reads: 5000, votes: 400, parts: 5 },
      }),
    );

    const r0 = rankRecommendations({
      candidates,
      profile,
      sourceFilter: "wattpad",
      refreshSeed: 0,
      nowMs: NOW,
    }).map((r) => r.work.id);

    const r1 = rankRecommendations({
      candidates,
      profile,
      sourceFilter: "wattpad",
      refreshSeed: 1,
      nowMs: NOW,
    }).map((r) => r.work.id);

    const r1Repeat = rankRecommendations({
      candidates,
      profile,
      sourceFilter: "wattpad",
      refreshSeed: 1,
      nowMs: NOW,
    }).map((r) => r.work.id);

    assert.deepEqual(r1, r1Repeat);
    assert.notDeepEqual(r0, r1);
  });
});

describe("Recommendation feedback helpers", () => {
  it("parses valid signals, ignores corrupt JSON/entries, caps length, and supports undo", () => {
    assert.deepEqual(parseViewedSignals("not json"), []);
    assert.deepEqual(parseDismissedSignals("{}"), []);

    const mixedRaw = JSON.stringify([
      { bad: true },
      workToViewedSignal(makeWork({ id: "wp:1", title: "One" }), NOW),
      workToViewedSignal(makeWork({ id: "wp:1", title: "Dup" }), NOW - 10),
    ]);
    const parsedViews = parseViewedSignals(mixedRaw);
    assert.equal(parsedViews.length, 1);
    assert.equal(parsedViews[0]?.title, "One");

    let views = parsedViews;
    for (let i = 2; i <= MAX_RECENT_VIEWS + 5; i++) {
      views = upsertViewedSignal(
        views,
        workToViewedSignal(makeWork({ id: `wp:${i}` }), NOW + i),
      );
    }
    assert.equal(views.length, MAX_RECENT_VIEWS);
    assert.equal(views[0]?.id, `wp:${MAX_RECENT_VIEWS + 5}`);

    let dismissed = parseDismissedSignals(null);
    for (let i = 1; i <= MAX_DISMISSED_WORKS + 3; i++) {
      dismissed = upsertDismissedSignal(
        dismissed,
        workToDismissedSignal(makeWork({ id: `ao3:${i}` }), NOW + i),
      );
    }
    assert.equal(dismissed.length, MAX_DISMISSED_WORKS);

    const undone = removeDismissedSignal(
      dismissed,
      `ao3:${MAX_DISMISSED_WORKS + 3}`,
    );
    assert.equal(undone.length, MAX_DISMISSED_WORKS - 1);
  });
});

describe("Recommendation polite fetcher", () => {
  it("runs AO3 seeds strictly sequentially with includeRelated=false and stops gracefully on 429", async () => {
    let activeAo3 = 0;
    let maxConcurrentAo3 = 0;
    let ao3Calls = 0;
    const includeRelatedFlags: Array<boolean | undefined> = [];

    const mockClient: SearchClientLike = {
      async search(params) {
        includeRelatedFlags.push(params.includeRelated);
        if (params.source === "ao3") {
          ao3Calls += 1;
          activeAo3 += 1;
          maxConcurrentAo3 = Math.max(maxConcurrentAo3, activeAo3);
          await new Promise((r) => setTimeout(r, 10));
          activeAo3 -= 1;

          if (ao3Calls === 1) {
            throw new UpstreamError("Rate limited", 429, 30);
          }
          return {
            items: [makeWork({ id: "ao3:901" })],
            page: 1,
            hasMore: false,
          };
        }

        return {
          items: [
            makeWork({ id: "wp:801" }),
            makeWork({ id: "wp:801" }), // duplicate across or within seed
          ],
          page: 1,
          hasMore: false,
        };
      },
    };

    const res = await fetchRecommendationCandidates(mockClient, [
      {
        id: "ao3-0",
        source: "ao3",
        sort: "votes",
        page: 1,
        limit: 20,
        reasonLabel: "Test",
      },
      {
        id: "ao3-1",
        source: "ao3",
        sort: "bookmarks",
        page: 1,
        limit: 20,
        reasonLabel: "Test 2",
      },
      {
        id: "wp-0",
        source: "wattpad",
        tag: "fantasy",
        sort: "hot",
        page: 1,
        limit: 20,
        reasonLabel: "fantasy",
      },
    ]);

    assert.equal(maxConcurrentAo3, 1);
    // Stopped before calling second AO3 seed after 429
    assert.equal(ao3Calls, 1);
    assert.ok(includeRelatedFlags.every((flag) => flag === false));
    assert.deepEqual(
      res.items.map((w) => w.id),
      ["wp:801"],
    );
    assert.ok(res.warnings.some((w) => /rate-limited/i.test(w)));
  });

  it("propagates AbortError cleanly", async () => {
    const controller = new AbortController();
    controller.abort();

    const mockClient: SearchClientLike = {
      async search() {
        throw new Error("Should not be called");
      },
    };

    await assert.rejects(
      () =>
        fetchRecommendationCandidates(
          mockClient,
          [
            {
              id: "wp-0",
              source: "wattpad",
              tag: "fantasy",
              sort: "hot",
              page: 1,
              limit: 20,
              reasonLabel: "fantasy",
            },
          ],
          controller.signal,
        ),
      (err: unknown) => err instanceof Error && err.name === "AbortError",
    );
  });
});
