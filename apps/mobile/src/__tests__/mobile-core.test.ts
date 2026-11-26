import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UnifiedChapter, UnifiedWork } from "@wattpad2017/shared";
import {
  normalizeRelayBaseUrl,
  RelayClient,
  RelayError,
  resolveRelayMediaUrl,
} from "../api/relayClient";
import {
  createSerialQueue,
  downloadWorkOfflineWithDeps,
} from "../db/downloadEngine";
import { getReaderPalette, TOKENS } from "../theme/tokens";
import {
  computeReadingProgress,
  formatCompactCount,
  getAo3CoverPalette,
} from "../utils/format";

describe("2017 design tokens & formatting", () => {
  it("matches strict 2017 Wattpad visual geometry and colors", () => {
    assert.equal(TOKENS.colors.brandOrange, "#FF500A");
    assert.equal(TOKENS.colors.completedTeal, "#00B2B2");
    assert.equal(TOKENS.colors.ao3Crimson, "#990000");
    assert.equal(TOKENS.layout.coverAspectRatio, 0.64);
    assert.ok(TOKENS.radius.cover <= 4);
    assert.ok(TOKENS.radius.button <= 4);
    assert.ok(TOKENS.radius.chip <= 4);

    assert.equal(getReaderPalette("night", true).bg, "#000000");
    assert.equal(getReaderPalette("night", false).bg, "#181818");
    assert.equal(getReaderPalette("sepia", false).bg, "#F4ECD8");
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
  });
});

describe("RelayClient network isolation & headers", () => {
  it("blocks direct upstream hosts as relay base URLs", () => {
    assert.throws(
      () => normalizeRelayBaseUrl("https://www.wattpad.com"),
      /Direct upstream URLs are blocked/,
    );
    assert.throws(
      () => normalizeRelayBaseUrl("https://archiveofourown.org"),
      /Direct upstream URLs are blocked/,
    );
    assert.equal(
      normalizeRelayBaseUrl("https://my-relay.vercel.app/"),
      "https://my-relay.vercel.app",
    );
  });

  it("rewrites media URLs through /api/media and preserves file:// URIs", () => {
    assert.equal(
      resolveRelayMediaUrl(
        "https://img.wattpad.com/cover/123.jpg",
        "https://my-relay.vercel.app",
      ),
      "https://my-relay.vercel.app/api/media?url=https%3A%2F%2Fimg.wattpad.com%2Fcover%2F123.jpg",
    );
    assert.equal(
      resolveRelayMediaUrl(
        "/api/media?url=abc",
        "https://my-relay.vercel.app",
      ),
      "https://my-relay.vercel.app/api/media?url=abc",
    );
    assert.equal(
      resolveRelayMediaUrl("file:///covers/wp_1.img", "https://my-relay.vercel.app"),
      "file:///covers/wp_1.img",
    );
  });

  it("forwards X-Upstream-Cookie only for AO3 requests and never Wattpad", async () => {
    const seenHeaders: Record<string, string>[] = [];
    const mockFetch: typeof fetch = async (_url, init) => {
      seenHeaders.push((init?.headers as Record<string, string>) ?? {});
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const client = new RelayClient({
      getConfig: () => ({
        baseUrl: "https://my-relay.vercel.app",
        secret: "top-secret",
        ao3Cookie: "_otwarchive_session=abc",
      }),
      fetchImpl: mockFetch,
    });

    await client.getWork("wattpad", "123");
    await client.getWork("ao3", "456");

    assert.equal(seenHeaders[0]?.["X-Relay-Secret"], "top-secret");
    assert.equal(seenHeaders[0]?.["X-Upstream-Cookie"], undefined);
    assert.equal(seenHeaders[1]?.["X-Relay-Secret"], "top-secret");
    assert.equal(
      seenHeaders[1]?.["X-Upstream-Cookie"],
      "_otwarchive_session=abc",
    );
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

  it("handles protocol-relative media URLs and never throws in getMediaRequest on invalid baseUrl", () => {
    assert.equal(
      resolveRelayMediaUrl(
        "//img.wattpad.com/cover/999-256-k1.jpg",
        "https://relay.example.com",
      ),
      "https://relay.example.com/api/media?url=https%3A%2F%2Fimg.wattpad.com%2Fcover%2F999-256-k1.jpg",
    );

    const brokenClient = new RelayClient({
      getConfig: () => ({
        baseUrl: "https://www.wattpad.com",
        secret: "s3cr3t",
      }),
    });
    assert.equal(
      brokenClient.getMediaRequest("https://img.wattpad.com/cover/1.jpg"),
      null,
    );
  });

  it("allows file:// covers when relay config is empty and rewrites old relay media URLs cleanly", () => {
    const unconfiguredClient = new RelayClient({
      getConfig: () => ({ baseUrl: "", secret: "" }),
    });
    assert.deepEqual(unconfiguredClient.getMediaRequest("file:///covers/a.img"), {
      uri: "file:///covers/a.img",
      headers: {},
    });

    assert.equal(
      resolveRelayMediaUrl(
        "https://old-relay.vercel.app/api/media?url=https%3A%2F%2Fimg.wattpad.com%2F1.jpg",
        "https://new-relay.vercel.app",
      ),
      "https://new-relay.vercel.app/api/media?url=https%3A%2F%2Fimg.wattpad.com%2F1.jpg",
    );
  });

  it("parses retryAfterSec JSON and Retry-After headers on 429/503 responses", async () => {
    const clientFromJson = new RelayClient({
      getConfig: () => ({ baseUrl: "https://relay.example.com", secret: "key" }),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ error: "Rate limited", retryAfterSec: 12 }),
          { status: 429, headers: { "Content-Type": "application/json" } },
        ),
    });

    await assert.rejects(
      () => clientFromJson.getWork("ao3", "1"),
      (err: unknown) =>
        err instanceof RelayError &&
        err.status === 429 &&
        err.retryAfterSeconds === 12,
    );

    const clientFromHeader = new RelayClient({
      getConfig: () => ({ baseUrl: "https://relay.example.com", secret: "key" }),
      fetchImpl: async () =>
        new Response("Service unavailable", {
          status: 503,
          headers: { "Retry-After": "9" },
        }),
    });

    await assert.rejects(
      () => clientFromHeader.getWork("ao3", "1"),
      (err: unknown) =>
        err instanceof RelayError &&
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
            throw new RelayError(429, "Rate limited", 3);
          }
          if (chId === "c2") {
            throw new RelayError(503, "Service unavailable");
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
});

describe("Phase 4 dual-source search -> detail -> offline flow", () => {
  it("searches, opens, adds to library, and downloads both Wattpad and AO3 works strictly via relay", async () => {
    const requestedUrls: string[] = [];
    const seenHeaders: Record<string, string | null>[] = [];

    const wpWork: UnifiedWork = {
      id: "wp:901",
      source: "wattpad",
      sourceId: "901",
      title: "Midnight in Istanbul",
      author: { name: "bosphorus_pen", id: "bosphorus_pen" },
      coverUrl: "https://relay.example.com/api/media?url=https%3A%2F%2Fimg.wattpad.com%2Fcover%2F901.jpg",
      summary: "<p>A 2017 classic.</p>",
      status: "ongoing",
      language: "en",
      stats: { reads: 12000, votes: 840, parts: 2 },
      tags: { freeform: ["romance", "istanbul"] },
      chapters: [
        { id: "wp_ch_1", index: 0, title: "Part 1" },
        { id: "wp_ch_2", index: 1, title: "Part 2" },
      ],
      updatedAt: "2026-11-20T10:00:00Z",
    };

    const ao3Work: UnifiedWork = {
      id: "ao3:777",
      source: "ao3",
      sourceId: "777",
      title: "The Amber Case",
      author: { name: "baker_ink", id: "baker_ink" },
      coverUrl: null,
      summary: "<p>Fog on Baker Street.</p>",
      status: "completed",
      rating: "Teen And Up Audiences",
      language: "en",
      stats: { reads: 25000, votes: 1900, parts: 2, expectedParts: 2, wordCount: 9800 },
      tags: {
        fandoms: ["Sherlock (TV)"],
        relationships: ["Sherlock/John"],
        characters: ["Sherlock Holmes"],
        freeform: ["Case Fic", "Slow Burn"],
      },
      chapters: [
        { id: "ao3_ch_1", index: 0, title: "Chapter 1" },
        { id: "ao3_ch_2", index: 1, title: "Chapter 2" },
      ],
      updatedAt: "2026-11-21T10:00:00Z",
    };

    const client = new RelayClient({
      getConfig: () => ({
        baseUrl: "https://relay.example.com",
        secret: "top-secret-key",
        ao3Cookie: "_otwarchive_session=abc123",
      }),
      fetchImpl: async (input, init) => {
        const urlStr = String(input);
        requestedUrls.push(urlStr);
        const headers = new Headers(init?.headers);
        seenHeaders.push({
          secret: headers.get("x-relay-secret"),
          cookie: headers.get("x-upstream-cookie"),
        });

        const url = new URL(urlStr);
        if (url.pathname === "/api/search") {
          const src = url.searchParams.get("source");
          const items = src === "wattpad" ? [wpWork] : [ao3Work];
          return new Response(JSON.stringify({ items, page: 1, hasMore: false }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url.pathname === "/api/works/wattpad/901") {
          return new Response(JSON.stringify(wpWork), { status: 200 });
        }
        if (url.pathname === "/api/works/ao3/777") {
          return new Response(JSON.stringify(ao3Work), { status: 200 });
        }
        if (url.pathname.startsWith("/api/chapters/")) {
          const [, , , src, workId, chId] = url.pathname.split("/");
          const chapter: UnifiedChapter = {
            id: chId ?? "unknown",
            workId: src === "wattpad" ? `wp:${workId}` : `ao3:${workId}`,
            source: src === "wattpad" ? "wattpad" : "ao3",
            title: `Title ${chId}`,
            index: 0,
            paragraphs: [{ index: 0, html: "Offline chapter prose." }],
          };
          return new Response(JSON.stringify(chapter), { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    // 1. Search Wattpad & AO3 with AO3 filters + warnings
    const wpSearch = await client.search({ source: "wattpad", q: "istanbul", limit: 20 });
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

    assert.equal(wpSearch.items[0]?.id, "wp:901");
    assert.equal(ao3Search.items[0]?.id, "ao3:777");
    assert.ok(requestedUrls[0]?.includes("limit=20"));
    assert.ok(requestedUrls[1]?.includes("warnings=no_warnings"));
    assert.ok(requestedUrls[1]?.includes("completedOnly=true"));
    // Wattpad requests must NOT leak AO3 cookie; AO3 requests MUST forward it
    assert.equal(seenHeaders[0]?.cookie, null);
    assert.equal(seenHeaders[1]?.cookie, "_otwarchive_session=abc123");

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
            localChapters.set(ch.id, ch);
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

    // Every single network request stayed strictly on the relay host with X-Relay-Secret
    for (const u of requestedUrls) {
      assert.ok(u.startsWith("https://relay.example.com/api/"));
    }
    for (const h of seenHeaders) {
      assert.equal(h.secret, "top-secret-key");
    }
  });
});
