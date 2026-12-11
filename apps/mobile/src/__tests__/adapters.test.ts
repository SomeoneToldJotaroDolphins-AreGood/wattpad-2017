import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Ao3Adapter } from "../api/ao3";
import { UpstreamError } from "../api/errors";
import { PoliteRateLimiter, type FetchLike } from "../api/rateLimiter";
import { WattpadAdapter } from "../api/wattpad";

const AO3_WORK_HTML = `
<!DOCTYPE html>
<html>
<body>
  <div id="workskin">
    <div class="wrapper">
      <dl class="work meta group">
        <dd class="rating tags"><a class="tag">Teen And Up Audiences</a></dd>
        <dd class="warning tags"><a class="tag">No Archive Warnings Apply</a></dd>
        <dd class="fandom tags"><a class="tag">Sherlock (TV)</a></dd>
        <dd class="relationship tags"><a class="tag">Sherlock Holmes/John Watson</a></dd>
        <dd class="character tags"><a class="tag">Sherlock Holmes</a><a class="tag">John Watson</a></dd>
        <dd class="freeform tags"><a class="tag">Slow Burn</a><a class="tag">Case Fic</a></dd>
        <dd class="language">English</dd>
        <dl class="stats">
          <dt class="published">Published:</dt><dd class="published">2025-01-10</dd>
          <dt class="status">Updated:</dt><dd class="status">2025-06-15</dd>
          <dt class="words">Words:</dt><dd class="words">45,200</dd>
          <dt class="chapters">Chapters:</dt><dd class="chapters">5/12</dd>
          <dt class="kudos">Kudos:</dt><dd class="kudos">1,420</dd>
          <dt class="hits">Hits:</dt><dd class="hits">28,900</dd>
        </dl>
      </dl>
    </div>
    <select id="selected_id">
      <option value="111" selected="selected">1. Fog on Baker Street</option>
      <option value="222">2. The Clockmaker</option>
    </select>
    <div class="preface group">
      <h2 class="title heading">A Study in Amber</h2>
      <h3 class="byline heading"><a rel="author" href="/users/detective_ink/pseuds/detective_ink">detective_ink</a></h3>
      <div class="summary module">
        <blockquote class="userstuff"><p>A locked room in November.</p></blockquote>
      </div>
      <div class="notes module">
        <h3 class="heading">Notes:</h3>
        <blockquote class="userstuff"><p>Thanks for reading!</p></blockquote>
      </div>
    </div>
    <div id="chapters">
      <div class="chapter" id="chapter-1">
        <div class="chapter preface group">
          <h3 class="title">Chapter 1: Fog on Baker Street</h3>
          <div class="notes module">
            <blockquote class="userstuff"><p>Chapter 1 author start note.</p></blockquote>
          </div>
        </div>
        <div class="userstuff module" role="article">
          <h3 class="landmark heading" id="work">Chapter Text</h3>
          <p>The fog rolled in off the Thames.</p>
          <p>He struck a match and squinted at the <em>brass</em> lock.</p>
        </div>
        <div class="chapter preface group">
          <div class="end notes module">
            <blockquote class="userstuff"><p>See you next chapter!</p></blockquote>
          </div>
        </div>
      </div>
    </div>
    <ul class="actions">
      <li class="chapter next"><a href="/works/555/chapters/222#workskin">Next Chapter</a></li>
    </ul>
  </div>
</body>
</html>
`;

const AO3_SEARCH_HTML = `
<html>
<body>
  <ol class="work index group">
    <li class="work blurb group" id="work_777">
      <div class="header module">
        <h4 class="heading">
          <a href="/works/777">Starlight Harbor</a>
          by <a rel="author" href="/users/star_writer/pseuds/star_writer">star_writer</a>
        </h4>
        <h5 class="fandoms heading"><a class="tag">Original Work</a></h5>
        <ul class="required-tags">
          <li><span class="rating-general-audience rating" title="General Audiences">G</span></li>
          <li><span class="complete-yes iswip" title="Complete Work">Complete</span></li>
        </ul>
        <p class="datetime">12 Nov 2025</p>
      </div>
      <ul class="tags commas">
        <li class="freeforms"><a class="tag">Found Family</a></li>
      </ul>
      <blockquote class="userstuff summary"><p>Ships passing at dusk.</p></blockquote>
      <dl class="stats">
        <dd class="language">English</dd>
        <dd class="words">12,345</dd>
        <dd class="chapters">4/4</dd>
        <dd class="kudos">890</dd>
        <dd class="hits">9,400</dd>
      </dl>
    </li>
  </ol>
  <ol class="pagination actions">
    <li class="next"><a href="/works/search?page=2">Next</a></li>
  </ol>
</body>
</html>
`;

describe("PoliteRateLimiter (AO3 serialization & 429/503 backoff)", () => {
  it("serializes concurrent tasks and backs off exponentially on 429/503", async () => {
    const sleepCalls: number[] = [];
    let active = 0;
    let maxConcurrent = 0;
    let attempts = 0;

    const mockFetch: FetchLike = async () => {
      active++;
      maxConcurrent = Math.max(maxConcurrent, active);
      attempts++;
      await Promise.resolve();
      active--;

      if (attempts === 1) {
        return new Response("Too Many Requests", { status: 429 });
      }
      if (attempts === 2) {
        return new Response("Service Unavailable", {
          status: 503,
          headers: { "Retry-After": "4" },
        });
      }
      return new Response("ok", { status: 200 });
    };

    const limiter = new PoliteRateLimiter({
      minDelayMs: 50,
      baseBackoffMs: 1000,
      maxBackoffMs: 10000,
      maxRetries: 3,
      fetchFn: mockFetch,
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
      },
      nowFn: () => 1000,
    });

    const [res1, res2] = await Promise.all([
      limiter.fetchWithBackoff("https://archiveofourown.org/works/1"),
      limiter.fetchWithBackoff("https://archiveofourown.org/works/2"),
    ]);

    assert.equal(maxConcurrent, 1);
    assert.equal(res1.status, 200);
    assert.equal(res2.status, 200);
    assert.ok(sleepCalls.includes(1000));
    assert.ok(sleepCalls.includes(4000));
  });

  it("throws UpstreamError with retryAfterSeconds when retries are exhausted", async () => {
    const limiter = new PoliteRateLimiter({
      minDelayMs: 0,
      baseBackoffMs: 10,
      maxRetries: 2,
      fetchFn: async () =>
        new Response("Rate limited", {
          status: 429,
          headers: { "Retry-After": "30" },
        }),
      sleepFn: async () => undefined,
    });

    await assert.rejects(
      () => limiter.fetchWithBackoff("https://archiveofourown.org/works/1"),
      (err: unknown) =>
        err instanceof UpstreamError &&
        err.status === 429 &&
        err.retryAfterSeconds === 30,
    );
  });

  it("cancels queued tasks cleanly when AbortSignal aborts", async () => {
    const controller = new AbortController();
    const limiter = new PoliteRateLimiter({
      minDelayMs: 50,
      fetchFn: async () => new Response("ok", { status: 200 }),
      sleepFn: async (ms, signal) => {
        if (signal?.aborted) {
          const err = new Error("Aborted");
          err.name = "AbortError";
          throw err;
        }
        await Promise.resolve();
        void ms;
      },
    });

    controller.abort();
    await assert.rejects(
      () =>
        limiter.fetchWithBackoff("https://archiveofourown.org/works/1", {
          signal: controller.signal,
        }),
      (err: unknown) => err instanceof Error && err.name === "AbortError",
    );
  });
});

describe("WattpadAdapter", () => {
  it("normalizes story metadata with direct cover/avatar URLs and flags paid parts", async () => {
    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          id: "123456",
          title: "The Glass Clock",
          description: "<p>A clockwork <i>mystery</i>.</p>",
          cover: "https://img.wattpad.com/cover/123456-256-k1.jpg",
          completed: true,
          readCount: 42100,
          voteCount: 3150,
          language: { name: "English" },
          mature: false,
          tags: ["mystery", "steampunk"],
          modifyDate: "2025-11-01T10:00:00Z",
          user: {
            name: "Jane Writer",
            username: "janewriter",
            avatar: "https://a.wattpad.com/useravatar/janewriter.128.jpg",
          },
          parts: [
            {
              id: "9001",
              title: "Chapter 1: Gears",
              wordCount: 1850,
              commentCount: 22,
            },
            { id: "9002", title: "Bonus Epilogue", wordCount: 900, isPaywalled: true },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );

    const adapter = new WattpadAdapter({ fetchFn: mockFetch });
    const work = await adapter.getWork("123456");

    assert.equal(work.id, "wp:123456");
    assert.equal(work.source, "wattpad");
    assert.equal(work.status, "completed");
    assert.equal(work.summary, "A clockwork mystery.");
    assert.equal(
      work.coverUrl,
      "https://img.wattpad.com/cover/123456-256-k1.jpg",
    );
    assert.equal(
      work.author.avatarUrl,
      "https://a.wattpad.com/useravatar/janewriter.128.jpg",
    );
    assert.equal(work.chapters.length, 2);
    assert.equal(work.chapters[0]?.isLocked, undefined);
    assert.equal(work.chapters[1]?.isLocked, true);
    assert.deepEqual(work.stats, {
      reads: 42100,
      votes: 3150,
      parts: 2,
      wordCount: 2750,
    });
  });

  it("paginates apiv2 storytext until empty, preserves direct inline images, and flags locked chapters", async () => {
    const requestedUrls: string[] = [];
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url.includes("/api/v3/stories/123")) {
        return new Response(
          JSON.stringify({
            id: "123",
            title: "Clockwork",
            parts: [
              { id: "p1", title: "Part One" },
              { id: "p2", title: "Paid Part", isPaywalled: true },
            ],
          }),
          { status: 200 },
        );
      }

      if (url.includes("id=p1&page=0")) {
        return new Response(
          '<p data-p-id="a1">First page line.</p><p data-p-id="a2"><img src="https://img.wattpad.com/story_parts/map.jpg" /></p>',
          { status: 200 },
        );
      }
      if (url.includes("id=p1&page=1")) {
        return new Response('<p data-p-id="a3">Second page line.</p>', {
          status: 200,
        });
      }
      if (url.includes("id=p1&page=2")) {
        return new Response("", { status: 200 });
      }

      return new Response("", { status: 404 });
    };

    const adapter = new WattpadAdapter({ fetchFn: mockFetch });
    const chapter = await adapter.getChapter("123", "p1");

    assert.equal(chapter.title, "Part One");
    assert.equal(chapter.nextChapterId, "p2");
    assert.equal(chapter.paragraphs.length, 3);
    assert.deepEqual(chapter.paragraphs[0], {
      index: 0,
      paragraphId: "a1",
      html: "First page line.",
    });
    assert.equal(
      chapter.paragraphs[1]?.html,
      '<img src="https://img.wattpad.com/story_parts/map.jpg" />',
    );
    assert.equal(chapter.paragraphs[2]?.html, "Second page line.");
    assert.equal(
      requestedUrls.some((u) => u.includes("page=2")),
      true,
    );

    const locked = await adapter.getChapter("123", "p2");
    assert.equal(locked.isLocked, true);
    assert.deepEqual(locked.paragraphs, []);
    assert.equal(locked.prevChapterId, "p1");
  });

  it("strips sponsored/promoted stories from search results", async () => {
    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          stories: [
            {
              id: "1",
              title: "Real Story",
              completed: false,
              tags: ["fantasy"],
              user: { name: "A" },
            },
            {
              id: "2",
              title: "Buy Coins",
              sponsored: true,
              tags: ["promo"],
              user: { name: "Ad" },
            },
            {
              id: "3",
              title: "[Sponsored] Deal",
              promoted: true,
              user: { name: "Brand" },
            },
          ],
          nextUrl: "https://api.wattpad.com/v4/stories?offset=20",
          total: 3,
        }),
        { status: 200 },
      );

    const adapter = new WattpadAdapter({ fetchFn: mockFetch });
    const result = await adapter.search({ source: "wattpad", q: "fantasy" });

    assert.equal(result.items.length, 1);
    assert.equal(result.items[0]?.id, "wp:1");
    assert.equal(result.hasMore, true);
  });

  it("degrades gracefully when comments endpoint fails", async () => {
    const mockFetch: FetchLike = async () =>
      new Response("Forbidden", { status: 403 });
    const adapter = new WattpadAdapter({ fetchFn: mockFetch });
    const comments = await adapter.getComments("123", "p1", "a1");
    assert.deepEqual(comments, []);
  });

  it("leaves prev/next undefined for unmatched chapterId and supports 1-indexed storytext pagination", async () => {
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes("/api/v3/stories/123")) {
        return new Response(
          JSON.stringify({
            id: "123",
            title: "Clockwork",
            parts: [
              { id: "p1", title: "Part One" },
              { id: "p2", title: "Part Two" },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("id=p999")) {
        if (url.includes("page=0") || url.includes("page=1")) {
          return new Response("<p>Page one.</p>", { status: 200 });
        }
        if (url.includes("page=2")) {
          return new Response("<p>Page two.</p>", { status: 200 });
        }
        return new Response("", { status: 200 });
      }
      return new Response("", { status: 404 });
    };

    const adapter = new WattpadAdapter({ fetchFn: mockFetch });
    const chapter = await adapter.getChapter("123", "p999");

    assert.equal(chapter.index, 0);
    assert.equal(chapter.prevChapterId, undefined);
    assert.equal(chapter.nextChapterId, undefined);
    assert.deepEqual(
      chapter.paragraphs.map((p) => p.html),
      ["Page one.", "Page two."],
    );
  });

  it("omits filter=hot for keyword relevance, strips # from tags, applies Wattpad filters, and deduplicates discover shelves", async () => {
    const requestedUrls: string[] = [];
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url.includes("filter=new")) {
        return new Response(
          JSON.stringify({
            stories: [
              { id: "1", title: "Hot Story", user: { name: "a" } },
              {
                id: "2",
                title: "Fresh Story",
                completed: true,
                user: { name: "b" },
              },
            ],
            total: 2,
          }),
          { status: 200 },
        );
      }

      return new Response(
        JSON.stringify({
          stories: [
            {
              id: "1",
              title: "Hot Story",
              completed: true,
              mature: false,
              isPaywalled: false,
              user: { name: "a" },
            },
            {
              id: "99",
              title: "Paid Story",
              isPaywalled: true,
              mature: false,
              user: { name: "p" },
            },
            {
              id: "100",
              title: "Mature Story",
              isPaywalled: false,
              mature: true,
              user: { name: "m" },
            },
          ],
          total: 3,
        }),
        { status: 200 },
      );
    };

    const adapter = new WattpadAdapter({ fetchFn: mockFetch });

    const relResult = await adapter.search({
      source: "wattpad",
      q: "starlight",
      tag: "#fantasy",
      sort: "relevance",
      wattpad: {
        completedOnly: true,
        freeOnly: true,
        mature: "exclude",
        language: "en",
      },
    });

    const relUrl = requestedUrls[0] ?? "";
    assert.ok(relUrl.startsWith("https://api.wattpad.com/v4/search/stories?"));
    assert.ok(!relUrl.includes("filter=hot"));
    assert.ok(relUrl.includes("filter=complete"));
    assert.ok(relUrl.includes("tag=fantasy"));
    assert.ok(relUrl.includes("completed=1"));
    assert.ok(relUrl.includes("free=1"));
    assert.ok(relUrl.includes("mature=false"));
    assert.ok(relUrl.includes("language=1"));
    assert.deepEqual(
      relResult.items.map((w) => w.id),
      ["wp:1"],
    );

    const discoverStart = requestedUrls.length;
    const discover = await adapter.discover();
    const discoverUrls = requestedUrls.slice(discoverStart);
    assert.ok(discoverUrls.length > 0);
    for (const u of discoverUrls) {
      assert.ok(u.startsWith("https://api.wattpad.com/v4/stories?"));
      assert.ok(u.includes("mature=1"));
    }
    const hotShelf = discover.shelves.find((s) => s.id === "wp-hot");
    const newShelf = discover.shelves.find((s) => s.id === "wp-new");
    assert.ok(hotShelf);
    assert.ok(newShelf);
    assert.deepEqual(
      newShelf.items.map((w) => w.id),
      ["wp:2"],
    );
  });

  it("keyword search uses multi-language /v4/search/stories with mature=true and resolves language ids", async () => {
    const requestedUrls: string[] = [];
    const mockFetch: FetchLike = async (input) => {
      requestedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          stories: [
            {
              id: "5",
              title: "Kayıp Yıldız",
              mature: true,
              language: { id: 23 },
              user: { name: "yazar" },
            },
          ],
          nexturl: "https://api.wattpad.com/v4/search/stories?offset=20",
        }),
        { status: 200 },
      );
    };

    const adapter = new WattpadAdapter({ fetchFn: mockFetch });
    const result = await adapter.search({ source: "wattpad", q: "yıldız" });

    const url = requestedUrls[0] ?? "";
    assert.ok(url.startsWith("https://api.wattpad.com/v4/search/stories?"));
    assert.ok(url.includes("mature=true"));
    assert.ok(!url.includes("language="));
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0]?.language, "Türkçe");
    assert.equal(result.items[0]?.rating, "Mature");
    assert.equal(result.hasMore, true);
  });

  it("maps Wattpad language filters to correct ids (Turkish is 23)", async () => {
    const requestedUrls: string[] = [];
    const mockFetch: FetchLike = async (input) => {
      requestedUrls.push(String(input));
      return new Response(JSON.stringify({ stories: [] }), { status: 200 });
    };
    const adapter = new WattpadAdapter({ fetchFn: mockFetch });

    const cases: Array<[string, string]> = [
      ["tr", "23"],
      ["Turkish", "23"],
      ["Türkçe", "23"],
      ["id", "20"],
      ["ru", "7"],
      ["ar", "16"],
      ["uk", "46"],
    ];
    for (const [lang, expected] of cases) {
      requestedUrls.length = 0;
      await adapter.search({
        source: "wattpad",
        q: "x",
        wattpad: { language: lang },
      });
      const url = new URL(requestedUrls[0] ?? "");
      assert.equal(url.searchParams.get("language"), expected, lang);
    }
  });

  it("mature 'only' requests mature stories and filters out non-mature ones", async () => {
    const requestedUrls: string[] = [];
    const mockFetch: FetchLike = async (input) => {
      requestedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          stories: [
            { id: "1", title: "Safe", mature: false, user: { name: "a" } },
            { id: "2", title: "Spicy", mature: true, user: { name: "b" } },
          ],
        }),
        { status: 200 },
      );
    };
    const adapter = new WattpadAdapter({ fetchFn: mockFetch });

    const keyword = await adapter.search({
      source: "wattpad",
      q: "love",
      wattpad: { mature: "only" },
    });
    assert.ok((requestedUrls[0] ?? "").includes("mature=true"));
    assert.deepEqual(keyword.items.map((w) => w.id), ["wp:2"]);

    const browseStart = requestedUrls.length;
    const browse = await adapter.search({
      source: "wattpad",
      sort: "hot",
      wattpad: { mature: "only" },
    });
    assert.ok((requestedUrls[browseStart] ?? "").startsWith("https://api.wattpad.com/v4/stories?"));
    assert.ok((requestedUrls[browseStart] ?? "").includes("mature=1"));
    assert.deepEqual(browse.items.map((w) => w.id), ["wp:2"]);
  });

  it("falls back to /v4/search/stories for empty tag-only browse without a language", async () => {
    const requestedUrls: string[] = [];
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.startsWith("https://api.wattpad.com/v4/stories?")) {
        return new Response(JSON.stringify({ stories: [] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          stories: [{ id: "9", title: "Aşk", user: { name: "c" } }],
        }),
        { status: 200 },
      );
    };
    const adapter = new WattpadAdapter({ fetchFn: mockFetch });
    const result = await adapter.search({ source: "wattpad", tag: "aşk" });

    assert.equal(requestedUrls.length, 2);
    const fallback = new URL(requestedUrls[1] ?? "");
    assert.equal(fallback.pathname, "/v4/search/stories");
    assert.equal(fallback.searchParams.get("query"), "#aşk");
    assert.equal(fallback.searchParams.get("mature"), "true");
    assert.deepEqual(result.items.map((w) => w.id), ["wp:9"]);
  });

  it("falls back to proxy on Android TLS CertPathValidatorException and sticks for session", async () => {
    let proxyBase = "https://wp-proxy.example.workers.dev/";
    const requestedUrls: string[] = [];
    const fallbackEvents: boolean[] = [];

    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url.startsWith("https://wp-proxy.example.workers.dev/proxy?url=")) {
        return new Response(
          JSON.stringify({
            id: "123",
            title: "Proxied Story",
            user: { name: "author" },
            parts: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      throw new TypeError(
        "javax.net.ssl.SSLHandshakeException: java.security.cert.CertPathValidatorException: Trust anchor for certification path not found.",
      );
    };

    const adapter = new WattpadAdapter({
      fetchFn: mockFetch,
      getProxyBaseUrl: () => proxyBase,
      onProxyFallbackChange: (active) => fallbackEvents.push(active),
      directTimeoutMs: 0,
    });

    const first = await adapter.getWork("123");
    assert.equal(first.title, "Proxied Story");
    assert.equal(adapter.isProxyFallbackActive(), true);
    assert.deepEqual(fallbackEvents, [true]);
    assert.equal(requestedUrls.length, 2);
    assert.ok(requestedUrls[0]?.startsWith("https://www.wattpad.com/"));
    assert.ok(
      requestedUrls[1]?.startsWith(
        "https://wp-proxy.example.workers.dev/proxy?url=",
      ),
    );

    // Subsequent call goes straight to proxy without hitting blocked direct host again.
    const second = await adapter.getWork("456");
    assert.equal(second.title, "Proxied Story");
    assert.equal(requestedUrls.length, 3);
    assert.deepEqual(fallbackEvents, [true]);

    // Changing proxy URL resets sticky fallback until needed again.
    proxyBase = "https://wp-proxy-2.example.workers.dev";
    assert.equal(adapter.isProxyFallbackActive(), false);
    assert.deepEqual(fallbackEvents, [true, false]);
  });

  it("falls back to proxy when direct Wattpad response is an HTML block page", async () => {
    const requestedUrls: string[] = [];
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url.startsWith("https://wp-proxy.example.workers.dev/proxy?url=")) {
        return new Response(
          JSON.stringify({
            stories: [{ id: "7", title: "Unblocked", user: { name: "a" } }],
            total: 1,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response("<html><body>Blocked by ISP</body></html>", {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    };

    const adapter = new WattpadAdapter({
      fetchFn: mockFetch,
      getProxyBaseUrl: () => "https://wp-proxy.example.workers.dev",
      directTimeoutMs: 0,
    });

    const result = await adapter.search({ source: "wattpad", q: "magic" });
    assert.equal(result.items[0]?.title, "Unblocked");
    assert.equal(adapter.isProxyFallbackActive(), true);
    assert.ok(requestedUrls[0]?.startsWith("https://api.wattpad.com/"));
    assert.ok(
      requestedUrls[1]?.startsWith(
        "https://wp-proxy.example.workers.dev/proxy?url=",
      ),
    );
    // Subsequent expansion/related calls use sticky proxy directly without hitting direct host again.
    assert.ok(
      requestedUrls
        .slice(1)
        .every((u) =>
          u.startsWith("https://wp-proxy.example.workers.dev/proxy?url="),
        ),
    );
  });

  it("formats TLS errors cleanly without raw stack traces when no proxy is configured", async () => {
    const adapter = new WattpadAdapter({
      fetchFn: async () => {
        throw new Error(
          "javax.net.ssl.SSLHandshakeException: java.security.cert.CertPathValidatorException: Trust anchor for certification path not found.",
        );
      },
      directTimeoutMs: 0,
    });

    await assert.rejects(
      () => adapter.getWork("123"),
      (err: unknown) =>
        err instanceof UpstreamError &&
        err.status === 502 &&
        err.message.includes("Settings") &&
        !err.message.includes("CertPathValidatorException"),
    );
  });

  it("does not fall back to proxy on normal HTTP errors or caller aborts", async () => {
    const requestedUrls: string[] = [];
    const adapter404 = new WattpadAdapter({
      fetchFn: async (input) => {
        requestedUrls.push(String(input));
        return new Response("Not Found", { status: 404 });
      },
      getProxyBaseUrl: () => "https://wp-proxy.example.workers.dev",
      directTimeoutMs: 0,
    });

    await assert.rejects(
      () => adapter404.getWork("999"),
      (err: unknown) => err instanceof UpstreamError && err.status === 404,
    );
    assert.equal(requestedUrls.length, 1);
    assert.equal(adapter404.isProxyFallbackActive(), false);

    const controller = new AbortController();
    controller.abort();
    const abortUrls: string[] = [];
    const adapterAbort = new WattpadAdapter({
      fetchFn: async (input) => {
        abortUrls.push(String(input));
        const err = new Error("Request aborted");
        err.name = "AbortError";
        throw err;
      },
      getProxyBaseUrl: () => "https://wp-proxy.example.workers.dev",
      directTimeoutMs: 0,
    });

    await assert.rejects(
      () => adapterAbort.getWork("999", controller.signal),
      (err: unknown) => err instanceof Error && err.name === "AbortError",
    );
    assert.equal(abortUrls.length, 1);
    assert.equal(adapterAbort.isProxyFallbackActive(), false);
  });

  it("falls back to proxy in getComments when direct Wattpad response is an HTML block page", async () => {
    const requestedUrls: string[] = [];
    const adapter = new WattpadAdapter({
      fetchFn: async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.startsWith("https://wp-proxy.example.workers.dev/proxy?url=")) {
          return new Response(
            JSON.stringify({
              comments: [
                {
                  id: "c1",
                  body: "<p>Great chapter!</p>",
                  user: { name: "Reader", username: "reader1" },
                  createdAt: "2026-01-01T00:00:00Z",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("<html><body>Blocked by ISP</body></html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      },
      getProxyBaseUrl: () => "https://wp-proxy.example.workers.dev",
      directTimeoutMs: 0,
    });

    const comments = await adapter.getComments("123", "456", "p1");
    assert.equal(comments.length, 1);
    assert.equal(comments[0]?.body, "Great chapter!");
    assert.equal(adapter.isProxyFallbackActive(), true);
    assert.equal(requestedUrls.length, 2);
  });

  it("falls back to proxy in getChapter when direct storytext returns an HTML block page", async () => {
    const requestedUrls: string[] = [];
    const adapter = new WattpadAdapter({
      fetchFn: async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.startsWith("https://wp-proxy.example.workers.dev/proxy?url=")) {
          if (url.includes(encodeURIComponent("/api/v3/stories/123"))) {
            return new Response(
              JSON.stringify({
                id: "123",
                title: "Blocked Story",
                user: { name: "author" },
                parts: [{ id: "p1", title: "Part One" }],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (url.includes("page%3D0")) {
            return new Response('<p data-p-id="p1-1">Unblocked chapter text.</p>', {
              status: 200,
              headers: { "Content-Type": "text/html" },
            });
          }
          return new Response("", { status: 200 });
        }
        if (url.includes("/api/v3/stories/123")) {
          return new Response(
            JSON.stringify({
              id: "123",
              title: "Blocked Story",
              user: { name: "author" },
              parts: [{ id: "p1", title: "Part One" }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("<!DOCTYPE html><html><body>Blocked by ISP</body></html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      },
      getProxyBaseUrl: () => "https://wp-proxy.example.workers.dev",
      directTimeoutMs: 0,
    });

    const chapter = await adapter.getChapter("123", "p1");
    assert.equal(adapter.isProxyFallbackActive(), true);
    assert.deepEqual(
      chapter.paragraphs.map((p) => p.html),
      ["Unblocked chapter text."],
    );
    assert.ok(
      requestedUrls.some((u) =>
        u.startsWith("https://wp-proxy.example.workers.dev/proxy?url="),
      ),
    );
  });

  it("expands page-1 Wattpad keyword search to surface 'Kletka | Taekook', extracts related tags/stories, respects filters, and skips expansions on page > 1", async () => {
    const requestedUrls: string[] = [];
    const mockFetch: FetchLike = async (input) => {
      const urlStr = String(input);
      requestedUrls.push(urlStr);
      const url = new URL(urlStr);
      const q = url.searchParams.get("query");
      const filter = url.searchParams.get("filter");

      if (q === "Kletka" && filter === "hot") {
        return new Response(
          JSON.stringify({
            stories: [
              {
                id: "9001",
                title: "Kletka | Taekook",
                readCount: 540000,
                voteCount: 42000,
                mature: false,
                isPaywalled: false,
                completed: true,
                language: { id: 23, name: "Türkçe" },
                tags: ["taekook", "bts", "political"],
                user: { name: "saturnfamesi", username: "saturnfamesi" },
              },
            ],
          }),
          { status: 200 },
        );
      }

      if (q === "#kletka") {
        return new Response(
          JSON.stringify({
            stories: [
              {
                id: "9002",
                title: "Prison Letters",
                description: "A Kletka inspired story.",
                readCount: 12000,
                voteCount: 900,
                mature: false,
                isPaywalled: false,
                completed: true,
                language: { id: 23, name: "Türkçe" },
                tags: ["taekook", "angst"],
                user: { name: "writer2" },
              },
            ],
          }),
          { status: 200 },
        );
      }

      if (q === "#taekook") {
        return new Response(
          JSON.stringify({
            stories: [
              {
                id: "9003",
                title: "Seoul 1980",
                readCount: 95000,
                voteCount: 7200,
                mature: false,
                isPaywalled: false,
                completed: true,
                language: { id: 23, name: "Türkçe" },
                tags: ["taekook", "historical"],
                user: { name: "writer3" },
              },
              {
                id: "9004",
                title: "Paid Mature Filtered",
                readCount: 50000,
                mature: true,
                isPaywalled: true,
                completed: false,
                tags: ["taekook"],
                user: { name: "writer4" },
              },
            ],
          }),
          { status: 200 },
        );
      }

      // Primary relevance call misses "Kletka | Taekook" and returns a 0-read stub
      return new Response(
        JSON.stringify({
          stories: [
            {
              id: "9000",
              title: "Kletka",
              readCount: 0,
              voteCount: 0,
              mature: false,
              isPaywalled: false,
              completed: true,
              language: { id: 23, name: "Türkçe" },
              tags: ["taekook"],
              user: { name: "stub" },
            },
          ],
          nextUrl: "https://api.wattpad.com/v4/search/stories?offset=20",
        }),
        { status: 200 },
      );
    };

    const adapter = new WattpadAdapter({ fetchFn: mockFetch });
    const page1 = await adapter.search({
      source: "wattpad",
      q: "Kletka",
      page: 1,
      wattpad: {
        freeOnly: true,
        mature: "exclude",
        language: "tr",
      },
    });

    assert.equal(page1.items[0]?.id, "wp:9001");
    assert.equal(page1.items[0]?.title, "Kletka | Taekook");
    assert.ok(page1.items.some((w) => w.id === "wp:9002"));
    assert.ok(page1.relatedTags?.some((t) => t.toLowerCase() === "taekook"));
    assert.deepEqual(
      page1.relatedItems?.map((w) => w.id),
      ["wp:9003"],
    );
    // Every expansion & related request must preserve active Wattpad filters
    for (const u of requestedUrls) {
      const parsed = new URL(u);
      assert.equal(parsed.searchParams.get("free"), "1");
      assert.equal(parsed.searchParams.get("mature"), "false");
      assert.equal(parsed.searchParams.get("language"), "23");
    }

    const beforePage2 = requestedUrls.length;
    const page2 = await adapter.search({
      source: "wattpad",
      q: "Kletka",
      page: 2,
    });
    assert.equal(requestedUrls.length - beforePage2, 1);
    assert.equal(page2.relatedItems, undefined);
  });
});

describe("Ao3Adapter (cheerio/slim)", () => {
  it("parses work metadata, chapter notes, prose, nav links, and forwards optional cookie with credentials omitted", async () => {
    let seenCookie: string | null = null;
    let seenCredentials: RequestCredentials | undefined;
    const limiter = new PoliteRateLimiter({
      minDelayMs: 0,
      fetchFn: async (_url, init) => {
        const headers = new Headers(init?.headers);
        seenCookie = headers.get("cookie");
        seenCredentials = init?.credentials;
        return new Response(AO3_WORK_HTML, { status: 200 });
      },
      sleepFn: async () => undefined,
    });

    const adapter = new Ao3Adapter({ rateLimiter: limiter });
    const work = await adapter.getWork("555", "_otwarchive_session=secret123");

    assert.equal(seenCookie, "_otwarchive_session=secret123; view_adult=true");
    assert.equal(seenCredentials, "omit");
    assert.equal(work.id, "ao3:555");
    assert.equal(work.coverUrl, null);
    assert.equal(work.title, "A Study in Amber");
    assert.deepEqual(work.author, {
      name: "detective_ink",
      id: "detective_ink",
    });
    assert.equal(work.status, "ongoing");
    assert.deepEqual(work.stats, {
      reads: 28900,
      votes: 1420,
      parts: 5,
      expectedParts: 12,
      wordCount: 45200,
    });
    assert.deepEqual(work.tags.fandoms, ["Sherlock (TV)"]);
    assert.deepEqual(work.tags.freeform, ["Slow Burn", "Case Fic"]);
    assert.equal(work.chapters.length, 2);

    const chapter = await adapter.getChapter("555", "111");
    assert.equal(chapter.title, "Chapter 1: Fog on Baker Street");
    assert.ok(chapter.startNotes?.includes("Thanks for reading!"));
    assert.ok(chapter.startNotes?.includes("Chapter 1 author start note."));
    assert.ok(chapter.endNotes?.includes("See you next chapter!"));
    assert.equal(chapter.paragraphs.length, 2);
    assert.equal(
      chapter.paragraphs[0]?.html,
      "The fog rolled in off the Thames.",
    );
    assert.equal(
      chapter.paragraphs[1]?.html,
      "He struck a match and squinted at the <em>brass</em> lock.",
    );
    assert.equal(chapter.nextChapterId, "222");
  });

  it("parses search blurbs and constructs AO3 filter URLs", async () => {
    let requestedUrl = "";
    const limiter = new PoliteRateLimiter({
      minDelayMs: 0,
      fetchFn: async (url) => {
        requestedUrl = String(url);
        return new Response(AO3_SEARCH_HTML, { status: 200 });
      },
      sleepFn: async () => undefined,
    });

    const adapter = new Ao3Adapter({ rateLimiter: limiter });
    const result = await adapter.search({
      source: "ao3",
      q: "harbor",
      sort: "votes",
      ao3: {
        fandom: "Original Work",
        includeTags: ["Found Family"],
        excludeTags: ["Major Character Death"],
        rating: "general",
        warnings: ["no_warnings", "major_character_death"],
        completedOnly: true,
      },
    });

    assert.ok(requestedUrl.includes("work_search%5Bquery%5D=harbor"));
    assert.ok(requestedUrl.includes("work_search%5Bcomplete%5D=T"));
    assert.ok(requestedUrl.includes("work_search%5Brating_ids%5D=10"));
    assert.ok(
      requestedUrl.includes("work_search%5Barchive_warning_ids%5D%5B%5D=16"),
    );
    assert.ok(
      requestedUrl.includes("work_search%5Barchive_warning_ids%5D%5B%5D=18"),
    );
    assert.ok(requestedUrl.includes("work_search%5Bsort_column%5D=kudos_count"));
    assert.equal(result.hasMore, true);
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0]?.id, "ao3:777");
    assert.equal(result.items[0]?.status, "completed");
    assert.equal(result.items[0]?.coverUrl, null);
  });

  it("handles locked AO3 works and missing/default comment avatars gracefully", async () => {
    const limiter = new PoliteRateLimiter({
      minDelayMs: 0,
      fetchFn: async (url) => {
        if (String(url).includes("show_comments=true")) {
          return new Response(
            `<html><body><ol class="thread">
              <li class="comment" id="comment_42">
                <h4 class="heading byline"><a href="/users/reader1">reader1</a></h4>
                <div class="icon"><img src="/images/skins/iconsets/default/icon_user.png" /></div>
                <blockquote class="userstuff"><p>Loved this chapter!</p></blockquote>
                <span class="posted datetime">2025-11-20</span>
              </li>
            </ol></body></html>`,
            { status: 200 },
          );
        }
        return new Response(
          `<html><body>
            <div class="flash error">This work is only available to registered users of the Archive.</div>
            <form id="new_user_session"></form>
          </body></html>`,
          { status: 200 },
        );
      },
      sleepFn: async () => undefined,
    });

    const adapter = new Ao3Adapter({ rateLimiter: limiter });
    const lockedWork = await adapter.getWork("999");
    assert.equal(lockedWork.isLocked, true);
    assert.deepEqual(lockedWork.chapters, []);

    const comments = await adapter.getComments("555", "111");
    assert.equal(comments.length, 1);
    assert.equal(comments[0]?.author.avatarUrl, undefined);
    assert.equal(comments[0]?.body, "Loved this chapter!");
  });

  it("escapes AO3 tag punctuation in tag browse URLs and uses other_tag_names for sorted tag search", async () => {
    const urls: string[] = [];
    const limiter = new PoliteRateLimiter({
      minDelayMs: 0,
      fetchFn: async (url) => {
        urls.push(String(url));
        return new Response(AO3_SEARCH_HTML, { status: 200 });
      },
      sleepFn: async () => undefined,
    });

    const adapter = new Ao3Adapter({ rateLimiter: limiter });
    await adapter.search({ source: "ao3", tag: "Dr. Watson/Sherlock & Co." });
    await adapter.search({
      source: "ao3",
      tag: "Sherlock/John",
      sort: "votes",
    });

    assert.ok(
      urls[0]?.includes(
        "/tags/Dr*d*%20Watson*s*Sherlock%20*a*%20Co*d*/works?page=1",
      ),
    );
    assert.ok(
      urls[1]?.includes("work_search%5Bother_tag_names%5D=Sherlock%2FJohn"),
    );
    assert.ok(urls[1]?.includes("work_search%5Bsort_column%5D=kudos_count"));
  });

  it("ignores empty option values in select#selected_id, avoids premature work endnotes, and joins multi-authors", async () => {
    const html = `
      <div id="workskin">
        <select id="selected_id">
          <option value="">Choose Chapter</option>
          <option value="111" selected="selected">1. Start</option>
          <option value="222">2. Middle</option>
        </select>
        <div class="preface group">
          <h2 class="title heading">Collab Work</h2>
          <h3 class="byline heading">
            <a rel="author" href="/users/alice">alice</a>,
            <a rel="author" href="/users/bob">bob</a>
          </h3>
        </div>
        <div id="chapters">
          <div class="chapter">
            <div class="userstuff"><p>Opening prose.</p></div>
            <div class="end notes module"><blockquote class="userstuff"><p>Ch1 end note.</p></blockquote></div>
          </div>
        </div>
        <div class="afterword">
          <div class="end notes module"><blockquote class="userstuff"><p>Work finale note.</p></blockquote></div>
        </div>
      </div>
    `;
    const limiter = new PoliteRateLimiter({
      minDelayMs: 0,
      fetchFn: async () => new Response(html, { status: 200 }),
      sleepFn: async () => undefined,
    });
    const adapter = new Ao3Adapter({ rateLimiter: limiter });
    const work = await adapter.getWork("888");
    assert.deepEqual(work.author, { name: "alice, bob", id: "alice" });
    assert.equal(work.chapters.length, 2);
    assert.equal(work.chapters[0]?.index, 0);
    assert.equal(work.chapters[1]?.index, 1);

    const chapter = await adapter.getChapter("888", "111");
    assert.equal(chapter.index, 0);
    assert.equal(chapter.nextChapterId, "222");
    assert.ok(chapter.endNotes?.includes("Ch1 end note."));
    assert.ok(!chapter.endNotes?.includes("Work finale note."));
  });

  it("serializes extended AO3 filters, parses total & categories, and falls back from 404 tag browse", async () => {
    const requestedUrls: string[] = [];
    const richSearchHtml = `
      <html><body>
        <h3 class="heading">1 - 20 of 1,234 Works in Found Family</h3>
        <ol class="work index group">
          <li class="work blurb group" id="work_888">
            <div class="header module">
              <h4 class="heading">
                <a href="/works/888">Amber &amp; Iron</a>
                by <a rel="author" href="/users/smith">smith</a>
              </h4>
              <h5 class="fandoms heading"><a class="tag">Sherlock (TV)</a></h5>
              <ul class="required-tags">
                <li><span class="rating" title="Teen And Up Audiences">T</span></li>
                <li><span class="category" title="M/M, Gen">M/M, Gen</span></li>
                <li><span class="complete-yes" title="Complete Work">Complete</span></li>
              </ul>
            </div>
            <dl class="stats">
              <dd class="words">25,000</dd>
              <dd class="chapters">1/1</dd>
              <dd class="kudos">500</dd>
              <dd class="hits">4,200</dd>
            </dl>
          </li>
        </ol>
      </body></html>
    `;

    const limiter = new PoliteRateLimiter({
      minDelayMs: 0,
      fetchFn: async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.includes("/tags/NonexistentTag/works")) {
          return new Response("Not Found", { status: 404 });
        }
        return new Response(richSearchHtml, { status: 200 });
      },
      sleepFn: async () => undefined,
    });

    const adapter = new Ao3Adapter({ rateLimiter: limiter });
    const filtered = await adapter.search({
      source: "ao3",
      q: "amber",
      sort: "bookmarks",
      ao3: {
        relationships: ["Sherlock Holmes/John Watson"],
        characters: ["Sherlock Holmes"],
        categories: ["m_m", "gen"],
        singleChapter: true,
        crossover: "exclude",
        minWords: 5000,
        maxWords: 50000,
        language: "en",
      },
    });

    const searchUrl = requestedUrls[0] ?? "";
    assert.ok(searchUrl.includes("work_search%5Brelationship_names%5D=Sherlock"));
    assert.ok(searchUrl.includes("work_search%5Bcharacter_names%5D=Sherlock"));
    assert.ok(searchUrl.includes("work_search%5Bcategory_ids%5D%5B%5D=23"));
    assert.ok(searchUrl.includes("work_search%5Bcategory_ids%5D%5B%5D=21"));
    assert.ok(searchUrl.includes("work_search%5Bsingle_chapter%5D=1"));
    assert.ok(searchUrl.includes("work_search%5Bcrossover%5D=F"));
    assert.ok(searchUrl.includes("work_search%5Bword_count%5D=5000-50000"));
    assert.ok(searchUrl.includes("work_search%5Blanguage_id%5D=en"));
    assert.ok(searchUrl.includes("work_search%5Bsort_column%5D=bookmarks_count"));
    assert.equal(filtered.total, 1234);
    assert.deepEqual(filtered.items[0]?.tags.categories, ["M/M", "Gen"]);

    const fallbackStart = requestedUrls.length;
    const fallback = await adapter.search({
      source: "ao3",
      tag: "NonexistentTag",
    });
    assert.ok(requestedUrls[fallbackStart]?.includes("/tags/NonexistentTag/works"));
    assert.ok(
      requestedUrls[fallbackStart + 1]?.includes(
        "/works/search?commit=Search&page=1&work_search%5Bquery%5D=NonexistentTag",
      ),
    );
    assert.equal(fallback.items.length, 1);
  });

  it("sends view_adult=true cookie on work/chapter/comment fetches and follows same-origin adult interstitials", async () => {
    const requestedUrls: string[] = [];
    const seenCookies: Array<string | null> = [];
    const adultInterstitialHtml = `
      <html><body>
        <div id="main">
          <h2 class="landmark heading">Adult Content Warning</h2>
          <p class="caution notice">This work could have adult content.</p>
          <ul class="actions">
            <li><a href="/works/555/chapters/111?view_adult=true">Yes, Continue</a></li>
            <li><a href="https://evil.example/steal?view_adult=true">External</a></li>
          </ul>
          <ol class="work index group">
            <li class="work blurb group" id="work_555">
              <div class="header module"><h4 class="heading"><a href="/works/555">Ignored Blurb</a></h4></div>
            </li>
          </ol>
        </div>
      </body></html>
    `;
    const workWithCommentsHtml = `
      ${AO3_WORK_HTML}
      <ol class="thread">
        <li class="comment" id="comment_99">
          <h4 class="heading byline"><a href="/users/reader99">reader99</a></h4>
          <blockquote class="userstuff"><p>Great adult chapter!</p></blockquote>
          <span class="posted datetime">2025-11-20</span>
        </li>
      </ol>
    `;

    let callCount = 0;
    const limiter = new PoliteRateLimiter({
      minDelayMs: 0,
      fetchFn: async (input, init) => {
        callCount += 1;
        const url = String(input);
        requestedUrls.push(url);
        seenCookies.push(new Headers(init?.headers).get("cookie"));
        // Odd calls simulate AO3 returning the adult interstitial (e.g. post-redirect);
        // even calls are the followed proceed URL returning the full page.
        if (callCount % 2 === 1) {
          return new Response(adultInterstitialHtml, { status: 200 });
        }
        return new Response(workWithCommentsHtml, { status: 200 });
      },
      sleepFn: async () => undefined,
    });

    const adapter = new Ao3Adapter({ rateLimiter: limiter });
    const work = await adapter.getWork("555");
    assert.equal(work.title, "A Study in Amber");
    assert.equal(work.chapters.length, 2);

    const chapter = await adapter.getChapter("555", "111");
    assert.equal(chapter.title, "Chapter 1: Fog on Baker Street");
    assert.equal(chapter.paragraphs.length, 2);

    const comments = await adapter.getComments("555", "111");
    assert.equal(comments.length, 1);
    assert.equal(comments[0]?.body, "Great adult chapter!");

    assert.ok(seenCookies.every((c) => c === "view_adult=true"));
    assert.ok(
      requestedUrls.includes(
        "https://archiveofourown.org/works/555/chapters/111?view_adult=true&show_comments=true",
      ),
    );

    // Cross-origin proceed links must never be followed.
    const externalLimiter = new PoliteRateLimiter({
      minDelayMs: 0,
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes("evil.example")) {
          throw new Error("Should not request cross-origin URL");
        }
        return new Response(
          `<html><body><div id="main"><p class="caution notice">Adult content</p><ul class="actions"><li><a href="https://evil.example/works/555?view_adult=true">Yes, Continue</a></li></ul></div></body></html>`,
          { status: 200 },
        );
      },
      sleepFn: async () => undefined,
    });
    const externalAdapter = new Ao3Adapter({ rateLimiter: externalLimiter });
    await assert.rejects(
      () => externalAdapter.getWork("555"),
      (err: unknown) => err instanceof UpstreamError,
    );
  });

  it("detects real AO3 restricted login pages, ignores header #small_login on normal works, and handles unrevealed/error pages", async () => {
    const restrictedLoginHtml = `
      <html><body>
        <div id="main">
          <h3 class="heading">Sorry!</h3>
          <p>This work is only available to registered users of the Archive. If you already have an Archive of Our Own account, log in now.</p>
          <div id="loginform">
            <form class="new_user" id="new_user" action="/users/login" method="post"></form>
          </div>
        </div>
      </body></html>
    `;
    const normalWithSmallLoginHtml = `
      <html><body>
        <div id="header">
          <div id="small_login">
            <form id="new_user_session_small" class="new_user" action="/users/login" method="post"></form>
          </div>
        </div>
        ${AO3_WORK_HTML}
      </body></html>
    `;
    const unrevealedHtml = `
      <html><body>
        <div id="main">
          <p class="notice">This work is part of an ongoing challenge and will be revealed soon!</p>
        </div>
      </body></html>
    `;
    const hiddenErrorHtml = `
      <html><body>
        <div class="flash error">Sorry, you don't have permission to access the page you were trying to reach.</div>
      </body></html>
    `;

    let mode: "restricted" | "normal" | "unrevealed" | "error" = "restricted";
    const limiter = new PoliteRateLimiter({
      minDelayMs: 0,
      fetchFn: async () => {
        if (mode === "restricted") return new Response(restrictedLoginHtml, { status: 200 });
        if (mode === "normal") return new Response(normalWithSmallLoginHtml, { status: 200 });
        if (mode === "unrevealed") return new Response(unrevealedHtml, { status: 200 });
        return new Response(hiddenErrorHtml, { status: 200 });
      },
      sleepFn: async () => undefined,
    });
    const adapter = new Ao3Adapter({ rateLimiter: limiter });

    const lockedWork = await adapter.getWork("100");
    assert.equal(lockedWork.isLocked, true);
    const lockedChapter = await adapter.getChapter("100", "200");
    assert.equal(lockedChapter.isLocked, true);

    mode = "normal";
    const normalWork = await adapter.getWork("555");
    assert.equal(normalWork.isLocked, undefined);
    assert.equal(normalWork.title, "A Study in Amber");

    mode = "unrevealed";
    const mysteryWork = await adapter.getWork("300");
    assert.equal(mysteryWork.isLocked, true);
    assert.equal(mysteryWork.title, "Mystery Work (Unrevealed)");
    const mysteryChapter = await adapter.getChapter("300", "single");
    assert.equal(mysteryChapter.isLocked, true);
    assert.equal(mysteryChapter.title, "Mystery Work (Unrevealed)");

    mode = "error";
    await assert.rejects(
      () => adapter.getWork("400"),
      (err: unknown) =>
        err instanceof UpstreamError &&
        err.status === 403 &&
        err.message.includes("don't have permission"),
    );
  });

  it("extracts chapters from AO3 entire-work layout when view_full_works is enabled", async () => {
    const fullWorkHtml = `
      <div id="workskin">
        <div class="preface group">
          <h2 class="title heading">
            Full Work
          </h2>
          <h3 class="byline heading"><a rel="author" href="/users/writer">writer</a></h3>
        </div>
        <dl class="work meta group"><dd class="language">English</dd></dl>
        <dl class="stats"><dd class="chapters">2/2</dd><dd class="words">1,000</dd></dl>
        <div id="chapters">
          <div class="chapter" id="chapter-1">
            <h3 class="title"><a href="/works/900/chapters/1001">Chapter 1</a>: Dawn</h3>
            <div class="userstuff"><p>First.</p></div>
          </div>
          <div class="chapter" id="chapter-2">
            <h3 class="title"><a href="/works/900/chapters/1002">Chapter 2</a>: Dusk</h3>
            <div class="userstuff"><p>Second.</p></div>
          </div>
        </div>
      </div>
    `;
    const limiter = new PoliteRateLimiter({
      minDelayMs: 0,
      fetchFn: async () => new Response(fullWorkHtml, { status: 200 }),
      sleepFn: async () => undefined,
    });
    const adapter = new Ao3Adapter({ rateLimiter: limiter });
    const work = await adapter.getWork("900");
    assert.equal(work.title, "Full Work");
    assert.deepEqual(work.chapters, [
      { id: "1001", title: "Chapter 1: Dawn", index: 0 },
      { id: "1002", title: "Chapter 2: Dusk", index: 1 },
    ]);
  });

  it("extracts the requested chapter from an AO3 entire-work DOM without select#selected_id", async () => {
    const fullWorkHtml = `
      <div id="workskin">
        <div class="preface group">
          <h2 class="title heading">Full Work</h2>
          <h3 class="byline heading"><a rel="author" href="/users/writer">writer</a></h3>
          <div class="notes module"><blockquote class="userstuff"><p>Work start note.</p></blockquote></div>
        </div>
        <dl class="work meta group"><dd class="language">English</dd></dl>
        <dl class="stats"><dd class="chapters">2/2</dd><dd class="words">1,000</dd></dl>
        <div id="chapters">
          <div class="chapter" id="chapter-1">
            <h3 class="title"><a href="/works/900/chapters/1001">Chapter 1</a>: Dawn</h3>
            <div class="notes module"><blockquote class="userstuff"><p>Ch1 note.</p></blockquote></div>
            <div class="userstuff"><p>First chapter prose.</p></div>
            <div class="end notes module"><blockquote class="userstuff"><p>Ch1 end.</p></blockquote></div>
          </div>
          <div class="chapter" id="chapter-2">
            <h3 class="title"><a href="/works/900/chapters/1002">Chapter 2</a>: Dusk</h3>
            <div class="notes module"><blockquote class="userstuff"><p>Ch2 note.</p></blockquote></div>
            <div class="userstuff"><p>Second chapter prose.</p></div>
            <div class="end notes module"><blockquote class="userstuff"><p>Ch2 end.</p></blockquote></div>
          </div>
        </div>
      </div>
    `;
    const limiter = new PoliteRateLimiter({
      minDelayMs: 0,
      fetchFn: async () => new Response(fullWorkHtml, { status: 200 }),
      sleepFn: async () => undefined,
    });
    const adapter = new Ao3Adapter({ rateLimiter: limiter });
    const ch2 = await adapter.getChapter("900", "1002");
    assert.equal(ch2.title, "Chapter 2: Dusk");
    assert.equal(ch2.index, 1);
    assert.equal(ch2.prevChapterId, "1001");
    assert.equal(ch2.nextChapterId, undefined);
    assert.equal(ch2.startNotes, "<p>Ch2 note.</p>");
    assert.equal(ch2.endNotes, "<p>Ch2 end.</p>");
    assert.deepEqual(
      ch2.paragraphs.map((p) => p.html),
      ["Second chapter prose."],
    );
  });

  it("falls back politely once on sparse AO3 keyword search and skips fallback when >= 5 works return", async () => {
    const requestedUrls: string[] = [];
    const buildSearchHtml = (items: Array<{ id: string; title: string; tag: string }>) => `
      <html><body>
        <ol class="work index group">
          ${items
            .map(
              (item) => `
            <li class="work blurb group" id="work_${item.id}">
              <div class="header module">
                <h4 class="heading">
                  <a href="/works/${item.id}">${item.title}</a>
                  by <a rel="author" href="/users/writer">writer</a>
                </h4>
                <h5 class="fandoms heading"><a class="tag">BTS</a></h5>
              </div>
              <ul class="tags commas">
                <li class="freeforms"><a class="tag">${item.tag}</a></li>
              </ul>
              <dl class="stats">
                <dd class="chapters">1/1</dd>
                <dd class="kudos">100</dd>
                <dd class="hits">1,000</dd>
              </dl>
            </li>`,
            )
            .join("")}
        </ol>
      </body></html>
    `;

    let sparseMode = true;
    const limiter = new PoliteRateLimiter({
      minDelayMs: 0,
      fetchFn: async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        if (!sparseMode) {
          return new Response(
            buildSearchHtml([
              { id: "1", title: "Kletka 1", tag: "Taekook" },
              { id: "2", title: "Kletka 2", tag: "Taekook" },
              { id: "3", title: "Kletka 3", tag: "Angst" },
              { id: "4", title: "Kletka 4", tag: "Historical" },
              { id: "5", title: "Kletka 5", tag: "Political" },
            ]),
            { status: 200 },
          );
        }
        if (url.includes("Kletka*")) {
          return new Response(
            buildSearchHtml([
              { id: "201", title: "Kletka | Taekook", tag: "Taekook" },
              { id: "202", title: "Leningrad Winter", tag: "Historical" },
            ]),
            { status: 200 },
          );
        }
        return new Response(buildSearchHtml([]), { status: 200 });
      },
      sleepFn: async () => undefined,
    });

    const adapter = new Ao3Adapter({ rateLimiter: limiter });
    const sparseRes = await adapter.search({ source: "ao3", q: "Kletka" });

    assert.equal(requestedUrls.length, 2);
    assert.ok(requestedUrls[1]?.includes("work_search%5Bquery%5D=Kletka*"));
    assert.deepEqual(
      sparseRes.items.map((w) => w.id),
      ["ao3:201"],
    );
    assert.deepEqual(
      sparseRes.relatedItems?.map((w) => w.id),
      ["ao3:202"],
    );
    assert.ok(sparseRes.relatedTags?.includes("Taekook"));

    sparseMode = false;
    const beforeDense = requestedUrls.length;
    const denseRes = await adapter.search({ source: "ao3", q: "Kletka" });
    assert.equal(requestedUrls.length - beforeDense, 1);
    assert.equal(denseRes.items.length, 5);
    assert.equal(denseRes.relatedItems, undefined);
    assert.ok(denseRes.relatedTags?.includes("Taekook"));
  });
});
