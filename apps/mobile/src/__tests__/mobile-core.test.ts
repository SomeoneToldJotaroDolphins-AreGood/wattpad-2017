import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UnifiedChapter, UnifiedWork } from "@wattpad2017/shared";
import {
  DirectClient,
  resolveDirectMediaUrl,
  UpstreamError,
} from "../api/directClient";
import {
  createSerialQueue,
  createWorkDownloadCoordinator,
  downloadWorkOfflineWithDeps,
  type DownloadWorkProgress,
} from "../db/downloadEngine";
import { getReaderPalette, TOKENS } from "../theme/tokens";
import {
  computeReadingProgress,
  formatCompactCount,
  formatRelativeTime,
  getAo3CoverPalette,
  normalizeProgressFraction,
  parseDirectWorkInput,
} from "../utils/format";
import { resolveCoverUri, toStoredCoverPath } from "../utils/coverPath";
import {
  readPreferenceWithMigration,
  readSecret,
  writePreference,
  writeSecret,
  type PreferenceDbAdapter,
  type SecureAdapter,
} from "../store/preferencePersistence";
import { handleWattpadProxyRequest } from "../../../../infra/wattpad-proxy/src/index.js";

describe("2017 design tokens & formatting", () => {
  it("matches strict 2017 Wattpad visual geometry and colors", () => {
    assert.equal(TOKENS.colors.brandOrange, "#FF9912");
    assert.equal(TOKENS.colors.brandOrangePressed, "#FF8C00");
    assert.equal(TOKENS.colors.completedTeal, "#00B2B2");
    assert.equal(TOKENS.colors.bgLibraryCanvas, "#F8F7F2");
    assert.equal(TOKENS.colors.borderHairline, "#DED8CF");
    assert.equal(TOKENS.colors.ao3Crimson, "#990000");
    assert.equal(TOKENS.layout.coverAspectRatio, 0.64);
    assert.ok(TOKENS.radius.cover <= 4);
    assert.ok(TOKENS.radius.button <= 4);
    assert.ok(TOKENS.radius.chip <= 4);

    assert.equal(getReaderPalette("night", true).bg, "#000000");
    assert.equal(getReaderPalette("night", false).bg, "#181818");
    assert.equal(getReaderPalette("sepia", false).bg, "#FBF0DA");
  });

  it("hashes AO3 cover palettes deterministically by primary fandom", () => {
    const p1 = getAo3CoverPalette(["The Witcher (TV)"], "ao3:1");
    const p2 = getAo3CoverPalette(["the witcher (tv)"], "ao3:999");
    assert.deepEqual(p1, p2);
    assert.match(p1.background, /^#[0-9A-Fa-f]{6}$/);
  });

  it("formats compact stats and clamps reading progress", () => {
    assert.equal(formatCompactCount(420), "420");
    assert.equal(formatCompactCount(3100), "3.1K");
    assert.equal(formatCompactCount(42000), "42K");
    assert.equal(formatCompactCount(1_250_000), "1.3M");
    assert.equal(computeReadingProgress(0, 10), 0.1);
    assert.equal(computeReadingProgress(9, 10), 1);
    assert.equal(computeReadingProgress(undefined, 10), 0);

    assert.equal(normalizeProgressFraction(0.45, 0, 10), 0.45);
    assert.equal(normalizeProgressFraction(75, 0, 10), 0.75);
    assert.equal(normalizeProgressFraction(0, 1, 10), 0.2);

    assert.equal(
      parseDirectWorkInput("https://www.wattpad.com/story/123456-some-title"),
      "wp:123456",
    );
    assert.equal(
      parseDirectWorkInput("https://archiveofourown.org/works/987654/chapters/1"),
      "ao3:987654",
    );
    assert.equal(parseDirectWorkInput("wp:4242"), "wp:4242");
    assert.equal(parseDirectWorkInput("ao3:999"), "ao3:999");
    assert.equal(parseDirectWorkInput("slow burn fantasy"), null);

    const refNow = Date.UTC(2024, 9, 15, 17, 42, 0); // 2024-10-15T17:42:00Z
    assert.equal(formatRelativeTime("Tue 15 Oct 2024 03:42PM UTC", refNow), "2h ago");
    assert.equal(formatRelativeTime("14 Oct 2024", refNow), "1d ago");
    assert.equal(formatRelativeTime("2024-10-14", refNow), "1d ago");
    assert.equal(formatRelativeTime("", refNow), "");
    assert.equal(formatRelativeTime("not-a-date", refNow), "");
  });
});

describe("DirectClient media URLs & AO3 cookie isolation", () => {
  it("resolves direct media URLs, unwraps legacy proxy URLs, preserves file:// URIs, and rejects unsafe schemes", () => {
    assert.equal(
      resolveDirectMediaUrl("https://img.wattpad.com/cover/123.jpg"),
      "https://img.wattpad.com/cover/123.jpg",
    );
    assert.equal(
      resolveDirectMediaUrl("//img.wattpad.com/cover/999-256-k1.jpg"),
      "https://img.wattpad.com/cover/999-256-k1.jpg",
    );
    assert.equal(
      resolveDirectMediaUrl(
        "/api/media?url=https%3A%2F%2Fimg.wattpad.com%2F1.jpg",
      ),
      "https://img.wattpad.com/1.jpg",
    );
    assert.equal(
      resolveDirectMediaUrl(
        "https://old-relay.vercel.app/api/media?url=https%3A%2F%2Fimg.wattpad.com%2F2.jpg",
      ),
      "https://img.wattpad.com/2.jpg",
    );
    assert.equal(
      resolveDirectMediaUrl("file:///covers/wp_1.img"),
      "file:///covers/wp_1.img",
    );
    assert.equal(resolveDirectMediaUrl("javascript:alert(1)"), null);
    assert.equal(resolveDirectMediaUrl("data:image/png;base64,abc"), null);
    assert.equal(resolveDirectMediaUrl(""), null);

    const client = new DirectClient();
    assert.deepEqual(client.getMediaRequest("file:///covers/a.img"), {
      uri: "file:///covers/a.img",
      headers: {},
    });
    assert.deepEqual(
      client.getMediaRequest("https://img.wattpad.com/cover/1.jpg"),
      {
        uri: "https://img.wattpad.com/cover/1.jpg",
        headers: {},
      },
    );
    assert.equal(client.getMediaRequest("javascript:alert(1)"), null);
  });

  it("sends AO3 cookie only to archiveofourown.org and never to wattpad.com", async () => {
    const seenRequests: Array<{ url: string; cookie: string | null }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      seenRequests.push({ url, cookie: headers.get("cookie") });

      if (url.includes("wattpad.com")) {
        return new Response(
          JSON.stringify({
            id: "123",
            title: "WP Story",
            user: { name: "author", username: "author" },
            parts: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      return new Response(
        `<div id="workskin">
          <div class="preface group">
            <h2 class="title heading">AO3 Story</h2>
            <h3 class="byline heading"><a rel="author" href="/users/ao3_auth">ao3_auth</a></h3>
          </div>
          <dl class="work meta group"><dd class="language">English</dd></dl>
          <dl class="stats"><dd class="chapters">1/1</dd><dd class="kudos">5</dd><dd class="hits">10</dd></dl>
        </div>`,
        { status: 200, headers: { "content-type": "text/html" } },
      );
    };

    const client = new DirectClient({
      getAo3Cookie: () => "_otwarchive_session=abc",
      fetchImpl: mockFetch,
      ao3MinDelayMs: 0,
    });

    await client.getWork("wattpad", "123");
    await client.getWork("ao3", "456");

    assert.ok(seenRequests[0]?.url.includes("wattpad.com"));
    assert.equal(seenRequests[0]?.cookie, null);
    assert.ok(seenRequests[1]?.url.includes("archiveofourown.org"));
    assert.equal(seenRequests[1]?.cookie, "_otwarchive_session=abc; view_adult=true");
  });

  it("aggregates and interleaves dual-source discover and search with partial-failure warnings", async () => {
    const wpSearchPayload = {
      stories: [
        {
          id: "101",
          title: "WP One",
          completed: true,
          user: { name: "w_author", username: "w_author" },
          parts: [{ id: "wp1", title: "Part 1" }],
        },
      ],
      total: 1,
    };
    const ao3SearchHtml = `
      <html><body>
        <ol class="work index group">
          <li class="work blurb group" id="work_202">
            <div class="header module">
              <h4 class="heading">
                <a href="/works/202">AO3 One</a>
                by <a rel="author" href="/users/a_author">a_author</a>
              </h4>
            </div>
            <dl class="stats">
              <dd class="chapters">1/1</dd>
              <dd class="kudos">20</dd>
              <dd class="hits">100</dd>
            </dl>
          </li>
        </ol>
      </body></html>
    `;

    const dualClient = new DirectClient({
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes("wattpad.com")) {
          return new Response(JSON.stringify(wpSearchPayload), { status: 200 });
        }
        return new Response(ao3SearchHtml, { status: 200 });
      },
      ao3MinDelayMs: 0,
    });

    const discovered = await dualClient.discover("all");
    assert.equal(discovered.featured.length, 2);
    assert.ok(discovered.shelves.some((s) => s.source === "wattpad"));
    assert.ok(discovered.shelves.some((s) => s.source === "ao3"));

    const searched = await dualClient.search({ source: "all", q: "test" });
    assert.deepEqual(
      searched.items.map((w) => w.id),
      ["wp:101", "ao3:202"],
    );
    assert.equal(searched.warnings, undefined);

    const partialClient = new DirectClient({
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes("wattpad.com")) {
          return new Response("Down", { status: 502 });
        }
        return new Response(ao3SearchHtml, { status: 200 });
      },
      ao3MinDelayMs: 0,
    });

    const partialSearch = await partialClient.search({ source: "all", q: "test" });
    assert.deepEqual(
      partialSearch.items.map((w) => w.id),
      ["ao3:202"],
    );
    assert.deepEqual(partialSearch.warnings, ["Wattpad search failed."]);

    const relatedClient = new DirectClient({
      fetchImpl: async (input) => {
        const urlStr = String(input);
        if (urlStr.includes("wattpad.com")) {
          const parsed = new URL(urlStr);
          const q = parsed.searchParams.get("query");
          if (q === "#taekook") {
            return new Response(
              JSON.stringify({
                stories: [
                  {
                    id: "101",
                    title: "Kletka | Taekook",
                    tags: ["Taekook", "Political"],
                    user: { name: "w_author", username: "w_author" },
                  },
                  {
                    id: "102",
                    title: "Seoul Coup",
                    tags: ["Taekook", "Historical"],
                    user: { name: "w_author2", username: "w_author2" },
                  },
                ],
              }),
              { status: 200 },
            );
          }
          return new Response(
            JSON.stringify({
              stories: [
                {
                  id: "101",
                  title: "Kletka | Taekook",
                  tags: ["Taekook", "Political"],
                  user: { name: "w_author", username: "w_author" },
                },
              ],
            }),
            { status: 200 },
          );
        }

        if (urlStr.includes("Kletka*")) {
          return new Response(
            `<html><body><ol class="work index group">
              <li class="work blurb group" id="work_203">
                <div class="header module"><h4 class="heading"><a href="/works/203">Related AO3 Fic</a> by <a rel="author" href="/users/a2">a2</a></h4></div>
                <ul class="tags commas"><li class="freeforms"><a class="tag">taekook</a></li><li class="freeforms"><a class="tag">Slow Burn</a></li></ul>
                <dl class="stats"><dd class="chapters">1/1</dd><dd class="kudos">10</dd><dd class="hits">50</dd></dl>
              </li>
            </ol></body></html>`,
            { status: 200 },
          );
        }

        return new Response(
          `<html><body><ol class="work index group">
            <li class="work blurb group" id="work_202">
              <div class="header module"><h4 class="heading"><a href="/works/202">Kletka AO3</a> by <a rel="author" href="/users/a1">a1</a></h4></div>
              <ul class="tags commas"><li class="freeforms"><a class="tag">Taekook</a></li><li class="freeforms"><a class="tag">Angst</a></li></ul>
              <dl class="stats"><dd class="chapters">1/1</dd><dd class="kudos">20</dd><dd class="hits">100</dd></dl>
            </li>
          </ol></body></html>`,
          { status: 200 },
        );
      },
      ao3MinDelayMs: 0,
    });

    const relatedRes = await relatedClient.search({
      source: "all",
      q: "Kletka",
    });
    assert.deepEqual(
      relatedRes.items.map((w) => w.id),
      ["wp:101", "ao3:202"],
    );
    assert.deepEqual(
      relatedRes.relatedItems?.map((w) => w.id),
      ["wp:102", "ao3:203"],
    );
    assert.ok(relatedRes.relatedTags && relatedRes.relatedTags.length > 0);
    const normalizedTagCount = new Set(
      relatedRes.relatedTags.map((t) => t.toLowerCase()),
    ).size;
    assert.equal(normalizedTagCount, relatedRes.relatedTags.length);
  });
});

describe("downloadWorkOfflineWithDeps", () => {
  const sampleAo3Work: UnifiedWork = {
    id: "ao3:42",
    source: "ao3",
    sourceId: "42",
    title: "Sequential Politeness",
    author: { name: "author", id: "author" },
    coverUrl: null,
    summary: "Summary",
    status: "ongoing",
    language: "English",
    stats: { reads: 10, votes: 2, parts: 3 },
    tags: { freeform: [] },
    chapters: [
      { id: "c1", title: "Ch 1", index: 0 },
      { id: "c2", title: "Ch 2", index: 1 },
      { id: "c3", title: "Ch 3", index: 2 },
    ],
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  it("downloads sequentially, skips cached chapters, and enforces AO3 spacing", async () => {
    let inFlight = 0;
    let maxConcurrent = 0;
    const fetchedIds: string[] = [];
    const savedIds: string[] = [];
    const sleepCalls: number[] = [];

    const result = await downloadWorkOfflineWithDeps(
      sampleAo3Work,
      {
        upsertWork: async () => {},
        getDownloadedChapterIds: async () => ["c1"], // c1 already cached
        fetchChapter: async (_src, _wid, chId) => {
          inFlight += 1;
          maxConcurrent = Math.max(maxConcurrent, inFlight);
          fetchedIds.push(chId);
          await Promise.resolve();
          inFlight -= 1;
          const chapter: UnifiedChapter = {
            id: chId,
            workId: sampleAo3Work.id,
            source: "ao3",
            title: chId,
            index: 0,
            paragraphs: [{ index: 0, html: "<p>Hello</p>" }],
          };
          return chapter;
        },
        saveChapter: async (ch) => {
          savedIds.push(ch.id);
        },
        downloadCover: async () => null,
        setWorkLocalCoverUri: async () => {},
        sleep: async (ms) => {
          sleepCalls.push(ms);
        },
      },
      { ao3DelayMs: 1200 },
    );

    assert.equal(maxConcurrent, 1);
    assert.deepEqual(fetchedIds, ["c2", "c3"]);
    assert.deepEqual(savedIds, ["c2", "c3"]);
    assert.deepEqual(sleepCalls, [1200]);
    assert.equal(result.downloaded, 2);
    assert.equal(result.skipped, 1);
    assert.equal(result.failed, 0);
    assert.equal(result.aborted, false);
  });

  it("aborts cleanly mid-download", async () => {
    const controller = new AbortController();
    const fetched: string[] = [];

    const result = await downloadWorkOfflineWithDeps(
      sampleAo3Work,
      {
        upsertWork: async () => {},
        getDownloadedChapterIds: async () => [],
        fetchChapter: async (_src, _wid, chId) => {
          fetched.push(chId);
          controller.abort();
          return {
            id: chId,
            workId: sampleAo3Work.id,
            source: "ao3",
            title: chId,
            index: 0,
            paragraphs: [],
          };
        },
        saveChapter: async () => {},
        downloadCover: async () => null,
        setWorkLocalCoverUri: async () => {},
        sleep: async () => {},
      },
      { signal: controller.signal },
    );

    assert.equal(result.aborted, true);
    assert.deepEqual(fetched, ["c1"]);
  });

  it("handles protocol-relative media URLs cleanly in DirectClient", () => {
    assert.equal(
      resolveDirectMediaUrl("//img.wattpad.com/cover/999-256-k1.jpg"),
      "https://img.wattpad.com/cover/999-256-k1.jpg",
    );
  });

  it("propagates status and Retry-After on rate-limited upstream responses", async () => {
    const clientFromHeader = new DirectClient({
      fetchImpl: async () =>
        new Response("Service unavailable", {
          status: 503,
          headers: { "Retry-After": "9" },
        }),
    });

    await assert.rejects(
      () => clientFromHeader.getWork("wattpad", "1"),
      (err: unknown) =>
        err instanceof UpstreamError &&
        err.status === 503 &&
        err.retryAfterSeconds === 9,
    );
  });

  it("backs off on AO3 429/503 responses and halts remaining chapters if retries are exhausted", async () => {
    const sleepCalls: number[] = [];
    const attemptsByChapter: Record<string, number> = {};

    const result = await downloadWorkOfflineWithDeps(
      sampleAo3Work,
      {
        upsertWork: async () => {},
        getDownloadedChapterIds: async () => [],
        fetchChapter: async (_src, _wId, chId) => {
          attemptsByChapter[chId] = (attemptsByChapter[chId] ?? 0) + 1;
          if (chId === "c1" && attemptsByChapter[chId] === 1) {
            throw new UpstreamError("Rate limited", 429, 3);
          }
          if (chId === "c2") {
            throw new UpstreamError("Service unavailable", 503);
          }
          return {
            id: chId,
            workId: sampleAo3Work.id,
            source: "ao3",
            title: chId,
            index: 0,
            paragraphs: [],
          };
        },
        saveChapter: async () => {},
        downloadCover: async () => null,
        setWorkLocalCoverUri: async () => {},
        sleep: async (ms) => {
          sleepCalls.push(ms);
        },
      },
      { ao3DelayMs: 500, rateLimitBackoffMs: 1000, maxRateLimitRetries: 2 },
    );

    assert.equal(result.downloaded, 1);
    assert.equal(result.failed, 1);
    assert.equal(result.rateLimited, true);
    // c1 failed once (Retry-After 3s = 3000ms), then succeeded;
    // c2 waited 500ms inter-chapter, then retried twice (1000ms, 2000ms) and halted before c3!
    assert.equal(attemptsByChapter["c1"], 2);
    assert.equal(attemptsByChapter["c2"], 3);
    assert.equal(attemptsByChapter["c3"], undefined);
    assert.deepEqual(sleepCalls, [3000, 500, 1000, 2000]);
  });

  it("serializes concurrent tasks in createSerialQueue", async () => {
    const enqueue = createSerialQueue();
    const order: string[] = [];
    let active = 0;
    let maxActive = 0;

    const makeTask = (label: string) =>
      enqueue(async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        order.push(`start:${label}`);
        await Promise.resolve();
        order.push(`end:${label}`);
        active -= 1;
      });

    await Promise.all([makeTask("A"), makeTask("B"), makeTask("C")]);
    assert.equal(maxActive, 1);
    assert.deepEqual(order, [
      "start:A",
      "end:A",
      "start:B",
      "end:B",
      "start:C",
      "end:C",
    ]);
  });

  it("does not save locked chapters and counts them as failed", async () => {
    let savedCount = 0;
    const singleChapterWork: UnifiedWork = {
      ...sampleAo3Work,
      chapters: [{ id: "c1", title: "Ch 1", index: 0 }],
    };

    const result = await downloadWorkOfflineWithDeps(singleChapterWork, {
      upsertWork: async () => {},
      getDownloadedChapterIds: async () => [],
      fetchChapter: async () => ({
        id: "c1",
        workId: singleChapterWork.id,
        source: "ao3",
        title: "Locked AO3 Chapter",
        index: 0,
        paragraphs: [],
        isLocked: true,
      }),
      saveChapter: async () => {
        savedCount += 1;
      },
      downloadCover: async () => null,
      setWorkLocalCoverUri: async () => {},
      sleep: async () => {},
    });

    assert.equal(savedCount, 0);
    assert.equal(result.downloaded, 0);
    assert.equal(result.failed, 1);
  });

  it("fans out progress to concurrent callers and only aborts master when all callers abort", async () => {
    let masterAborted = false;
    let releaseDownload!: () => void;
    const downloadGate = new Promise<void>((resolve) => {
      releaseDownload = resolve;
    });
    let emitProgress!: (prog: DownloadWorkProgress) => void;

    const coordinator = createWorkDownloadCoordinator(async (work, options) => {
      options.signal?.addEventListener("abort", () => {
        masterAborted = true;
      });
      emitProgress = (prog) => options.onProgress?.(prog);
      options.onProgress?.({
        workId: work.id,
        completed: 1,
        total: 3,
        skipped: 0,
        failed: 0,
        currentChapterTitle: "Ch 1",
      });
      await downloadGate;
      return {
        workId: work.id,
        downloaded: 3,
        skipped: 0,
        failed: 0,
        localCoverUri: null,
        aborted: Boolean(options.signal?.aborted),
      };
    });

    const controllerA = new AbortController();
    const controllerB = new AbortController();
    const progressA: number[] = [];
    const progressB: number[] = [];

    const promiseA = coordinator(sampleAo3Work, {
      signal: controllerA.signal,
      onProgress: (p) => progressA.push(p.completed),
    });
    const promiseB = coordinator(sampleAo3Work, {
      signal: controllerB.signal,
      onProgress: (p) => progressB.push(p.completed),
    });

    // Late-attaching caller B gets replayed latest progress (1) and receives subsequent updates (2).
    emitProgress({
      workId: sampleAo3Work.id,
      completed: 2,
      total: 3,
      skipped: 0,
      failed: 0,
      currentChapterTitle: "Ch 2",
    });

    assert.deepEqual(progressA, [1, 2]);
    assert.deepEqual(progressB, [1, 2]);

    // Aborting caller B detaches only B without aborting the master download.
    controllerB.abort();
    const resB = await promiseB;
    assert.equal(resB.aborted, true);
    assert.equal(masterAborted, false);

    // Aborting the final caller A aborts the master download.
    controllerA.abort();
    assert.equal(masterAborted, true);
    releaseDownload();
    const resA = await promiseA;
    assert.equal(resA.aborted, true);
  });
});

describe("Phase 4 dual-source search -> detail -> offline flow (on-device DirectClient)", () => {
  it("searches, opens, adds to library, and downloads both Wattpad and AO3 works directly on-device", async () => {
    const requestedUrls: string[] = [];
    const seenCookies: Array<string | null> = [];

    const rawWpStory = {
      id: "901",
      title: "Midnight in Istanbul",
      user: { name: "bosphorus_pen", username: "bosphorus_pen" },
      cover: "https://img.wattpad.com/cover/901.jpg",
      description: "<p>A 2017 classic.</p>",
      completed: false,
      language: { name: "en" },
      readCount: 12000,
      voteCount: 840,
      tags: ["romance", "istanbul"],
      parts: [
        { id: "wp_ch_1", title: "Part 1" },
        { id: "wp_ch_2", title: "Part 2" },
      ],
      modifyDate: "2026-11-20T10:00:00Z",
    };

    const rawAo3SearchHtml = `
      <html><body>
        <ol class="work index group">
          <li class="work blurb group" id="work_777">
            <div class="header module">
              <h4 class="heading">
                <a href="/works/777">The Amber Case</a>
                by <a rel="author" href="/users/baker_ink">baker_ink</a>
              </h4>
              <h5 class="fandoms heading"><a class="tag">Sherlock (TV)</a></h5>
              <ul class="required-tags">
                <li><span class="rating" title="Teen And Up Audiences">T</span></li>
                <li><span class="complete-yes" title="Complete Work">Complete</span></li>
              </ul>
              <p class="datetime">2026-11-21</p>
            </div>
            <ul class="tags commas">
              <li class="relationships"><a class="tag">Sherlock/John</a></li>
              <li class="characters"><a class="tag">Sherlock Holmes</a></li>
              <li class="freeforms"><a class="tag">Case Fic</a></li>
              <li class="freeforms"><a class="tag">Slow Burn</a></li>
            </ul>
            <blockquote class="userstuff summary"><p>Fog on Baker Street.</p></blockquote>
            <dl class="stats">
              <dd class="language">en</dd>
              <dd class="words">9,800</dd>
              <dd class="chapters">2/2</dd>
              <dd class="kudos">1,900</dd>
              <dd class="hits">25,000</dd>
            </dl>
          </li>
        </ol>
      </body></html>
    `;

    const rawAo3WorkHtml = `
      <div id="workskin">
        <div class="preface group">
          <h2 class="title heading">The Amber Case</h2>
          <h3 class="byline heading"><a rel="author" href="/users/baker_ink">baker_ink</a></h3>
          <div class="summary module"><blockquote class="userstuff"><p>Fog on Baker Street.</p></blockquote></div>
        </div>
        <select id="selected_id">
          <option value="ao3_ch_1" selected="selected">1. Chapter 1</option>
          <option value="ao3_ch_2">2. Chapter 2</option>
        </select>
        <dl class="work meta group">
          <dd class="rating tags"><a class="tag">Teen And Up Audiences</a></dd>
          <dd class="fandom tags"><a class="tag">Sherlock (TV)</a></dd>
          <dd class="language">en</dd>
        </dl>
        <dl class="stats">
          <dd class="words">9,800</dd>
          <dd class="chapters">2/2</dd>
          <dd class="kudos">1,900</dd>
          <dd class="hits">25,000</dd>
        </dl>
        <div id="chapters">
          <div class="chapter">
            <h3 class="title">Chapter Prose</h3>
            <div class="userstuff"><p>Offline chapter prose.</p></div>
          </div>
        </div>
      </div>
    `;

    const client = new DirectClient({
      getAo3Cookie: () => "_otwarchive_session=abc123",
      ao3MinDelayMs: 0,
      fetchImpl: async (input, init) => {
        const urlStr = String(input);
        requestedUrls.push(urlStr);
        const headers = new Headers(init?.headers);
        seenCookies.push(headers.get("cookie"));

        const url = new URL(urlStr);
        if (
          url.hostname === "api.wattpad.com" &&
          (url.pathname === "/v4/stories" || url.pathname === "/v4/search/stories")
        ) {
          return new Response(
            JSON.stringify({ stories: [rawWpStory], total: 1 }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (
          url.hostname === "www.wattpad.com" &&
          url.pathname === "/api/v3/stories/901"
        ) {
          return new Response(JSON.stringify(rawWpStory), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (
          url.hostname === "www.wattpad.com" &&
          url.pathname === "/apiv2/"
        ) {
          const page = url.searchParams.get("page");
          if (page === "0") {
            return new Response("<p>Offline chapter prose.</p>", {
              status: 200,
            });
          }
          return new Response("", { status: 200 });
        }
        if (
          url.hostname === "archiveofourown.org" &&
          url.pathname === "/works/search"
        ) {
          return new Response(rawAo3SearchHtml, { status: 200 });
        }
        if (
          url.hostname === "archiveofourown.org" &&
          url.pathname.startsWith("/works/777")
        ) {
          return new Response(rawAo3WorkHtml, { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    // 1. Search Wattpad & AO3 with AO3 filters + warnings
    const wpSearch = await client.search({
      source: "wattpad",
      q: "istanbul",
      limit: 20,
    });
    const ao3Search = await client.search({
      source: "ao3",
      q: "amber",
      sort: "votes",
      limit: 20,
      ao3: {
        fandom: "Sherlock (TV)",
        rating: "teen",
        warnings: ["no_warnings"],
        completedOnly: true,
      },
    });

    const requestRecords = requestedUrls.map((url, idx) => ({
      url,
      cookie: seenCookies[idx] ?? null,
    }));
    const wpRequests = requestRecords.filter((r) => r.url.includes("wattpad.com"));
    const ao3Requests = requestRecords.filter((r) =>
      r.url.includes("archiveofourown.org"),
    );

    assert.equal(wpSearch.items[0]?.id, "wp:901");
    assert.equal(
      wpSearch.items[0]?.coverUrl,
      "https://img.wattpad.com/cover/901.jpg",
    );
    assert.equal(ao3Search.items[0]?.id, "ao3:777");
    assert.ok(wpRequests[0]?.url.includes("limit=20"));
    assert.ok(
      ao3Requests.some(
        (r) =>
          r.url.includes("work_search%5Barchive_warning_ids%5D%5B%5D=16") &&
          r.url.includes("work_search%5Bcomplete%5D=T"),
      ),
    );
    // Wattpad requests must NOT leak AO3 cookie; AO3 requests MUST forward it
    assert.ok(wpRequests.length > 0);
    assert.ok(ao3Requests.length > 0);
    assert.ok(wpRequests.every((r) => r.cookie === null));
    assert.ok(
      ao3Requests.every((r) => r.cookie === "_otwarchive_session=abc123"),
    );

    // 2. Open details + save to local library + download offline sequentially
    const localWorks = new Map<string, UnifiedWork>();
    const localChapters = new Map<string, UnifiedChapter>();
    const coverFiles = new Map<string, string>();

    for (const stub of [wpSearch.items[0]!, ao3Search.items[0]!]) {
      const fullWork = await client.getWork(stub.source, stub.sourceId);
      const summary = await downloadWorkOfflineWithDeps(
        fullWork,
        {
          upsertWork: async (w) => {
            localWorks.set(w.id, w);
          },
          getDownloadedChapterIds: async (wId) =>
            [...localChapters.values()]
              .filter((c) => c.workId === wId)
              .map((c) => c.id),
          fetchChapter: (src, sId, cId) => client.getChapter(src, sId, cId),
          saveChapter: async (ch) => {
            localChapters.set(`${ch.workId}:${ch.id}`, ch);
          },
          downloadCover: async (wId, coverUrl) =>
            coverUrl ? `file:///doc/covers/${wId}.jpg` : null,
          setWorkLocalCoverUri: async (wId, uri) => {
            if (uri) coverFiles.set(wId, uri);
          },
          sleep: async () => {},
        },
        { ao3DelayMs: 0 },
      );

      assert.equal(summary.downloaded, 2);
      assert.equal(summary.failed, 0);
    }

    assert.equal(localWorks.size, 2);
    assert.equal(localChapters.size, 4);
    assert.equal(coverFiles.get("wp:901"), "file:///doc/covers/wp:901.jpg");
    assert.equal(coverFiles.get("ao3:777"), undefined);

    // Every request targeted the real upstream host directly (no proxy/relay)
    assert.ok(
      requestedUrls.every(
        (u) =>
          u.startsWith("https://api.wattpad.com/") ||
          u.startsWith("https://www.wattpad.com/") ||
          u.startsWith("https://archiveofourown.org/"),
      ),
    );
  });
});

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const srgb = c / 255;
    return srgb <= 0.03928
      ? srgb / 12.92
      : Math.pow((srgb + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe("WCAG 2.1 contrast compliance", () => {
  it("meets AA contrast on primary white and warm paper surfaces", () => {
    const bodyTextTokens = [
      TOKENS.colors.textPrimary,
      TOKENS.colors.textHeading,
      TOKENS.colors.textBodySecondary,
      TOKENS.colors.textSecondary,
      TOKENS.colors.textMuted,
      TOKENS.colors.textSubTabInactive,
      TOKENS.colors.brandOrangeLink,
      TOKENS.colors.tealDark,
      TOKENS.colors.offlineText,
    ];

    for (const fg of bodyTextTokens) {
      assert.ok(
        contrastRatio(fg, TOKENS.colors.bgPrimary) >= 4.5,
        `${fg} failed 4.5:1 on bgPrimary (${contrastRatio(fg, TOKENS.colors.bgPrimary).toFixed(2)})`,
      );
      assert.ok(
        contrastRatio(fg, TOKENS.colors.bgLibraryCanvas) >= 4.5,
        `${fg} failed 4.5:1 on bgLibraryCanvas (${contrastRatio(fg, TOKENS.colors.bgLibraryCanvas).toFixed(2)})`,
      );
    }

    assert.ok(contrastRatio(TOKENS.colors.tealDark, "#E8F8F8") >= 4.5);
    assert.ok(
      contrastRatio(TOKENS.colors.disabledText, TOKENS.colors.disabledBg) >=
        4.5,
    );
    assert.ok(
      contrastRatio(TOKENS.colors.textTabInactive, TOKENS.colors.bgPrimary) >=
        3.0,
    );
    assert.ok(
      contrastRatio(
        TOKENS.colors.readerSepiaSecondary,
        TOKENS.colors.readerSepiaBg,
      ) >= 4.5,
    );
    assert.ok(contrastRatio("#FFFFFF", TOKENS.colors.tealDark) >= 4.5);
    assert.ok(contrastRatio("#FFFFFF", "#5F5A54") >= 4.5);
    assert.ok(
      contrastRatio(
        TOKENS.colors.brandOrangeLink,
        TOKENS.colors.wattpadTintBg,
      ) >= 4.5,
    );
    assert.ok(
      contrastRatio(TOKENS.colors.ao3Crimson, TOKENS.colors.ao3TintBg) >= 4.5,
    );
  });
});

describe("coverPath sandbox-safe cover persistence", () => {
  it("normalizes Android/iOS file URIs under covers/ to relative storage paths", () => {
    assert.equal(
      toStoredCoverPath(
        "file:///data/user/0/com.personal.wattpad2017/files/covers/wp_123.img",
      ),
      "covers/wp_123.img",
    );
    assert.equal(
      toStoredCoverPath(
        "file:///var/mobile/Containers/Data/Application/11111111-1111-1111-1111-111111111111/Documents/covers/wp_123.img",
      ),
      "covers/wp_123.img",
    );
    assert.equal(toStoredCoverPath("covers/wp_123.img"), "covers/wp_123.img");
  });

  it("re-anchors stored covers and rotated iOS container URIs to current documentDirUri", () => {
    const newDocDir =
      "file:///var/mobile/Containers/Data/Application/22222222-2222-2222-2222-222222222222/Documents";
    assert.equal(
      resolveCoverUri("covers/wp_123.img", newDocDir),
      `${newDocDir}/covers/wp_123.img`,
    );
    assert.equal(
      resolveCoverUri(
        "file:///var/mobile/Containers/Data/Application/11111111-1111-1111-1111-111111111111/Documents/covers/wp_123.img",
        `${newDocDir}/`,
      ),
      `${newDocDir}/covers/wp_123.img`,
    );
  });

  it("rejects path traversal and empty/non-file inputs", () => {
    const docDir = "file:///var/mobile/Documents/";
    assert.equal(toStoredCoverPath("covers/../secret.txt"), null);
    assert.equal(toStoredCoverPath("file:///tmp/covers/.."), null);
    assert.equal(toStoredCoverPath("https://img.wattpad.com/1.jpg"), null);
    assert.equal(toStoredCoverPath(""), null);
    assert.equal(resolveCoverUri("covers/../secret.txt", docDir), null);
    assert.equal(resolveCoverUri("file:///tmp/covers/..", docDir), null);
    assert.equal(resolveCoverUri("file:///tmp/../secret.png", docDir), null);
    assert.equal(resolveCoverUri("https://img.wattpad.com/1.jpg", docDir), null);
    assert.equal(resolveCoverUri(null, docDir), null);
  });
});

describe("Wattpad fallback proxy & DirectClient media routing", () => {
  it("routes img.wattpad.com via proxy only when fallback is active, and isolates AO3 & cookies", async () => {
    const seenRequests: Array<{ url: string; cookie: string | null }> = [];
    const fallbackChanges: boolean[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      seenRequests.push({ url, cookie: headers.get("cookie") });

      if (url.startsWith("https://www.wattpad.com/api/v3/stories/")) {
        throw new TypeError(
          "javax.net.ssl.SSLHandshakeException: Trust anchor for certification path not found.",
        );
      }

      if (url.startsWith("https://wp-proxy.example.workers.dev/proxy?url=")) {
        return new Response(
          JSON.stringify({
            id: "123",
            title: "WP Proxied",
            cover: "https://img.wattpad.com/cover/123.jpg",
            user: { name: "author", username: "author" },
            parts: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      return new Response(
        `<div id="workskin">
          <div class="preface group">
            <h2 class="title heading">AO3 Work</h2>
            <h3 class="byline heading"><a rel="author" href="/users/ao3_auth">ao3_auth</a></h3>
          </div>
          <dl class="work meta group"><dd class="language">English</dd></dl>
          <dl class="stats"><dd class="chapters">1/1</dd><dd class="kudos">5</dd><dd class="hits">10</dd></dl>
        </div>`,
        { status: 200, headers: { "content-type": "text/html" } },
      );
    };

    const client = new DirectClient({
      getAo3Cookie: () => "_otwarchive_session=secret_cookie",
      getWattpadProxyUrl: () => "https://wp-proxy.example.workers.dev",
      onWattpadProxyFallbackChange: (active) => fallbackChanges.push(active),
      fetchImpl: mockFetch,
      ao3MinDelayMs: 0,
    });

    // Before fallback activates, Wattpad cover URLs remain direct.
    assert.deepEqual(
      client.getMediaRequest("https://img.wattpad.com/cover/123.jpg"),
      {
        uri: "https://img.wattpad.com/cover/123.jpg",
        headers: {},
      },
    );

    const wpWork = await client.getWork("wattpad", "123");
    assert.equal(wpWork.title, "WP Proxied");
    assert.deepEqual(fallbackChanges, [true]);

    // Once fallback is active, img.wattpad.com routes through the proxy.
    assert.deepEqual(
      client.getMediaRequest("https://img.wattpad.com/cover/123.jpg"),
      {
        uri: "https://wp-proxy.example.workers.dev/proxy?url=https%3A%2F%2Fimg.wattpad.com%2Fcover%2F123.jpg",
        headers: {},
      },
    );

    // Local file:// URIs and non-Wattpad/AO3 URLs are never proxied.
    assert.deepEqual(client.getMediaRequest("file:///covers/wp_123.img"), {
      uri: "file:///covers/wp_123.img",
      headers: {},
    });
    assert.deepEqual(
      client.getMediaRequest("https://archiveofourown.org/images/icon.png"),
      {
        uri: "https://archiveofourown.org/images/icon.png",
        headers: {},
      },
    );

    // AO3 continues going directly to archiveofourown.org with the user cookie,
    // while Wattpad proxy requests never receive the AO3 cookie.
    await client.getWork("ao3", "456");
    const proxyReq = seenRequests.find((r) =>
      r.url.startsWith("https://wp-proxy.example.workers.dev/"),
    );
    const ao3Req = seenRequests.find((r) =>
      r.url.startsWith("https://archiveofourown.org/"),
    );
    assert.ok(proxyReq);
    assert.equal(proxyReq.cookie, null);
    assert.ok(ao3Req);
    assert.equal(ao3Req.cookie, "_otwarchive_session=secret_cookie; view_adult=true");
  });

  it("validates Cloudflare Worker /health, allowlisted Wattpad hosts, redirect safety, and header stripping", async () => {
    const healthRes = await handleWattpadProxyRequest(
      new Request("https://worker.example/health"),
    );
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), {
      ok: true,
      service: "wattpad2017-proxy",
    });

    const forbiddenHostRes = await handleWattpadProxyRequest(
      new Request(
        "https://worker.example/proxy?url=" +
          encodeURIComponent("https://archiveofourown.org/works/1"),
      ),
    );
    assert.equal(forbiddenHostRes.status, 403);

    let seenHeaders: Headers | null = null;
    const validRes = await handleWattpadProxyRequest(
      new Request(
        "https://worker.example/proxy?url=" +
          encodeURIComponent("https://api.wattpad.com/v4/stories?limit=5"),
        {
          headers: {
            Accept: "application/json",
            Cookie: "_otwarchive_session=must_strip",
            Authorization: "Bearer secret",
          },
        },
      ),
      async (_input, init) => {
        seenHeaders = new Headers(init?.headers);
        return new Response(JSON.stringify({ stories: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    );
    assert.equal(validRes.status, 200);
    assert.equal(seenHeaders!.get("cookie"), null);
    assert.equal(seenHeaders!.get("authorization"), null);
    assert.equal(seenHeaders!.get("accept"), "application/json");
    assert.equal(validRes.headers.get("cache-control"), "no-store");

    // Cross-host redirects outside Wattpad allowlist must be blocked with 403.
    const badRedirectRes = await handleWattpadProxyRequest(
      new Request(
        "https://worker.example/proxy?url=" +
          encodeURIComponent("https://www.wattpad.com/api/v3/stories/1"),
      ),
      async () =>
        new Response(null, {
          status: 302,
          headers: { Location: "https://evil.example/steal" },
        }),
    );
    assert.equal(badRedirectRes.status, 403);

    // Upstream network rejections should return 502 with CORS headers instead of throwing.
    const networkErrRes = await handleWattpadProxyRequest(
      new Request(
        "https://worker.example/proxy?url=" +
          encodeURIComponent("https://www.wattpad.com/api/v3/stories/1"),
      ),
      async () => {
        throw new TypeError("fetch failed");
      },
    );
    assert.equal(networkErrRes.status, 502);
    assert.equal(networkErrRes.headers.get("access-control-allow-origin"), "*");

    // Redirect responses cancel their intermediate stream body before following.
    let redirectCanceled = false;
    let hopCount = 0;
    const redirectRes = await handleWattpadProxyRequest(
      new Request(
        "https://worker.example/proxy?url=" +
          encodeURIComponent("https://www.wattpad.com/api/v3/stories/1"),
      ),
      async () => {
        hopCount += 1;
        if (hopCount === 1) {
          return {
            status: 302,
            headers: new Headers({ Location: "https://api.wattpad.com/v4/stories" }),
            body: {
              cancel: async () => {
                redirectCanceled = true;
              },
            },
          } as unknown as Response;
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    );
    assert.equal(redirectRes.status, 200);
    assert.equal(redirectCanceled, true);
  });
});

describe("preferencePersistence (SQLite-first + iOS Keychain fallback)", () => {
  function createMemoryDb(): {
    map: Map<string, string>;
    db: PreferenceDbAdapter;
  } {
    const map = new Map<string, string>();
    return {
      map,
      db: {
        get: async (key) => map.get(key) ?? null,
        set: async (key, value) => {
          map.set(key, value);
        },
        delete: async (key) => {
          map.delete(key);
        },
      },
    };
  }

  function createBrokenKeychain(): SecureAdapter {
    const err = new Error(
      "Could not access Keychain (OSStatus -34018: errSecMissingEntitlement)",
    );
    return {
      isAvailable: async () => true,
      get: async () => {
        throw err;
      },
      set: async () => {
        throw err;
      },
      delete: async () => {
        throw err;
      },
    };
  }

  it("persists non-secret preferences to SQLite even when SecureStore throws", async () => {
    const { map, db } = createMemoryDb();
    const brokenSecure = createBrokenKeychain();

    await writePreference("display_name", "  Ada Lovelace  ", db, brokenSecure);
    assert.equal(map.get("display_name"), "Ada Lovelace");

    const loaded = await readPreferenceWithMigration(
      "display_name",
      db,
      brokenSecure,
    );
    assert.equal(loaded, "Ada Lovelace");
  });

  it("migrates legacy SecureStore values into SQLite on first read", async () => {
    const { map, db } = createMemoryDb();
    const secureMap = new Map<string, string>([
      ["reader_settings_v1", '{"theme":"sepia"}'],
    ]);
    const secure: SecureAdapter = {
      isAvailable: async () => true,
      get: async (k) => secureMap.get(k) ?? null,
      set: async (k, v) => {
        secureMap.set(k, v);
      },
      delete: async (k) => {
        secureMap.delete(k);
      },
    };

    const firstRead = await readPreferenceWithMigration(
      "reader_settings_v1",
      db,
      secure,
    );
    assert.equal(firstRead, '{"theme":"sepia"}');
    assert.equal(map.get("reader_settings_v1"), '{"theme":"sepia"}');

    // Subsequent reads succeed from SQLite even if Keychain later fails.
    const secondRead = await readPreferenceWithMigration(
      "reader_settings_v1",
      db,
      createBrokenKeychain(),
    );
    assert.equal(secondRead, '{"theme":"sepia"}');
  });

  it("deletes cleared preferences from SQLite and best-effort deletes from SecureStore", async () => {
    const { map, db } = createMemoryDb();
    map.set("recent_searches", '["ao3"]');
    const deletedKeys: string[] = [];
    const secure: SecureAdapter = {
      isAvailable: async () => true,
      get: async () => null,
      set: async () => undefined,
      delete: async (k) => {
        deletedKeys.push(k);
      },
    };

    await writePreference("recent_searches", "   ", db, secure);
    assert.equal(map.has("recent_searches"), false);
    assert.deepEqual(deletedKeys, ["recent_searches"]);

    // Also survives when Keychain delete throws.
    map.set("recent_searches", '["wattpad"]');
    await writePreference("recent_searches", "", db, createBrokenKeychain());
    assert.equal(map.has("recent_searches"), false);
  });

  it("writes secrets strictly to SecureStore and throws when Keychain fails", async () => {
    const brokenSecure = createBrokenKeychain();

    await assert.rejects(
      () => writeSecret("ao3_cookie", "_otwarchive_session=abc", brokenSecure),
      /OSStatus -34018/,
    );
    await assert.rejects(
      () =>
        writeSecret("ao3_cookie", "_otwarchive_session=abc", {
          isAvailable: async () => false,
          get: async () => null,
          set: async () => undefined,
          delete: async () => undefined,
        }),
      /Secure storage is unavailable/,
    );
    assert.equal(await readSecret("ao3_cookie", brokenSecure), "");

    const secretMap = new Map<string, string>();
    const workingSecure: SecureAdapter = {
      isAvailable: async () => true,
      get: async (k) => secretMap.get(k) ?? null,
      set: async (k, v) => {
        secretMap.set(k, v);
      },
      delete: async (k) => {
        secretMap.delete(k);
      },
    };
    await writeSecret("ao3_cookie", "  cookie=123  ", workingSecure);
    assert.equal(secretMap.get("ao3_cookie"), "cookie=123");
    assert.equal(await readSecret("ao3_cookie", workingSecure), "cookie=123");

    await writeSecret("ao3_cookie", "", workingSecure);
    assert.equal(secretMap.has("ao3_cookie"), false);
  });
});
