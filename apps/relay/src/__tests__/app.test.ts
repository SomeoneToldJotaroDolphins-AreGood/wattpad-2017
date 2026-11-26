import { describe, expect, it } from 'vitest';
import { Ao3Adapter } from '../adapters/ao3.js';
import { WattpadAdapter } from '../adapters/wattpad.js';
import { createApp } from '../app.js';
import { PoliteRateLimiter, type FetchLike } from '../utils/rateLimiter.js';

const SECRET = 'super-secret-relay-key';

function createTestApp(overrides?: {
  wpFetch?: FetchLike;
  ao3Fetch?: FetchLike;
  mediaFetch?: FetchLike;
  relaySecret?: string;
}) {
  const defaultWpFetch: FetchLike = async (input) => {
    const url = String(input);
    if (url.includes('/api/v3/stories/123')) {
      return new Response(
        JSON.stringify({
          id: '123',
          title: 'WP Story',
          cover: 'https://img.wattpad.com/cover/123.jpg',
          completed: true,
          user: { name: 'WP Author', username: 'wpauthor' },
          parts: [{ id: 'p1', title: 'Part 1' }],
        }),
        { status: 200 },
      );
    }
    if (url.includes('storytext')) {
      if (url.includes('page=0')) {
        return new Response('<p data-p-id="p-1">Hello Wattpad</p>', { status: 200 });
      }
      return new Response('', { status: 200 });
    }
    if (url.includes('/v4/stories')) {
      return new Response(
        JSON.stringify({
          stories: [
            {
              id: '123',
              title: 'WP Story',
              cover: 'https://img.wattpad.com/cover/123.jpg',
              completed: true,
              user: { name: 'WP Author', username: 'wpauthor' },
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url.includes('/comments')) {
      return new Response(
        JSON.stringify({
          comments: [
            { id: 'c1', body: 'Nice line!', user: { name: 'Fan', username: 'fan1' } },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response('Not Found', { status: 404 });
  };

  const defaultAo3Fetch: FetchLike = async (input) => {
    const url = String(input);
    if (url.includes('show_comments=true')) {
      return new Response(
        `<ol class="thread"><li class="comment" id="comment_7"><h4 class="heading byline"><a href="/users/u1">u1</a></h4><blockquote class="userstuff"><p>Great fic!</p></blockquote></li></ol>`,
        { status: 200 },
      );
    }
    if (url.includes('/works/search')) {
      return new Response(
        `<ol class="work index group"><li class="work blurb" id="work_456"><h4 class="heading"><a href="/works/456">AO3 Fic</a> by <a rel="author" href="/users/a">a</a></h4><dl class="stats"><dd class="chapters">1/1</dd><dd class="kudos">10</dd><dd class="hits">100</dd></dl></li></ol>`,
        { status: 200 },
      );
    }
    if (url.includes('/works/456')) {
      return new Response(
        `<div id="workskin"><h2 class="title heading">AO3 Fic</h2><h3 class="byline heading"><a rel="author" href="/users/a">a</a></h3><div id="chapters"><div class="userstuff"><p>Hello AO3</p></div></div></div>`,
        { status: 200 },
      );
    }
    return new Response('Not Found', { status: 404 });
  };

  const defaultMediaFetch: FetchLike = async () =>
    new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
      status: 200,
      headers: { 'Content-Type': 'image/png', 'Content-Length': '4' },
    });

  return createApp({
    relaySecret: overrides?.relaySecret ?? SECRET,
    wattpad: new WattpadAdapter({ fetchFn: overrides?.wpFetch ?? defaultWpFetch }),
    ao3: new Ao3Adapter({
      rateLimiter: new PoliteRateLimiter({
        minDelayMs: 0,
        baseBackoffMs: 1,
        maxRetries: 1,
        fetchFn: overrides?.ao3Fetch ?? defaultAo3Fetch,
        sleepFn: async () => undefined,
      }),
    }),
    mediaFetchFn: overrides?.mediaFetch ?? defaultMediaFetch,
  });
}

describe('Relay auth lock (X-Relay-Secret -> 404)', () => {
  it('returns 404 on missing, invalid, or unconfigured secret across all routes', async () => {
    const app = createTestApp();

    const noHeader = await app.request('http://relay.local/api/health');
    expect(noHeader.status).toBe(404);

    const wrongHeader = await app.request('http://relay.local/api/discover?source=all', {
      headers: { 'X-Relay-Secret': 'wrong-key' },
    });
    expect(wrongHeader.status).toBe(404);

    const mediaNoHeader = await app.request(
      'http://relay.local/api/media?url=https%3A%2F%2Fimg.wattpad.com%2Fa.png',
    );
    expect(mediaNoHeader.status).toBe(404);

    const emptySecretApp = createTestApp({ relaySecret: '' });
    const unconfigured = await emptySecretApp.request('http://relay.local/api/health', {
      headers: { 'X-Relay-Secret': SECRET },
    });
    expect(unconfigured.status).toBe(404);
  });
});

describe('Relay API routes integration', () => {
  it('serves health, discover, search, works, chapters, and comments with rewritten media URLs', async () => {
    let wpSawCookie = false;
    let ao3SawCookie = '';

    const app = createTestApp({
      wpFetch: async (input, init) => {
        if (new Headers(init?.headers).get('cookie')) wpSawCookie = true;
        const url = String(input);
        if (url.includes('/api/v3/stories/123')) {
          return new Response(
            JSON.stringify({
              id: '123',
              title: 'WP Story',
              cover: 'https://img.wattpad.com/cover/123.jpg',
              user: { name: 'WP Author', username: 'wpauthor' },
              parts: [{ id: 'p1', title: 'Part 1' }],
            }),
            { status: 200 },
          );
        }
        if (url.includes('storytext')) {
          return new Response(url.includes('page=0') ? '<p data-p-id="p-1">Hello WP</p>' : '', {
            status: 200,
          });
        }
        if (url.includes('/comments')) {
          return new Response(
            JSON.stringify({
              comments: [{ id: 'c1', body: 'Nice!', user: { name: 'Fan', username: 'fan' } }],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            stories: [
              { id: '123', title: 'WP Story', cover: 'https://img.wattpad.com/cover/123.jpg', user: { name: 'WP Author' } },
            ],
          }),
          { status: 200 },
        );
      },
      ao3Fetch: async (input, init) => {
        ao3SawCookie = new Headers(init?.headers).get('cookie') ?? '';
        const url = String(input);
        if (url.includes('/works/search')) {
          return new Response(
            `<ol class="work index group"><li class="work blurb" id="work_456"><h4 class="heading"><a href="/works/456">AO3 Fic</a> by <a rel="author" href="/users/a">a</a></h4><dl class="stats"><dd class="chapters">1/1</dd><dd class="kudos">10</dd><dd class="hits">100</dd></dl></li></ol>`,
            { status: 200 },
          );
        }
        if (url.includes('show_comments=true')) {
          return new Response(
            `<ol class="thread"><li class="comment" id="comment_7"><h4 class="heading byline"><a href="/users/u1">u1</a></h4><blockquote class="userstuff"><p>Great fic!</p></blockquote></li></ol>`,
            { status: 200 },
          );
        }
        return new Response(
          `<div id="workskin"><h2 class="title heading">AO3 Fic</h2><h3 class="byline heading"><a rel="author" href="/users/a">a</a></h3><div id="chapters"><div class="userstuff"><p>Hello AO3</p></div></div></div>`,
          { status: 200 },
        );
      },
    });

    const auth = { 'X-Relay-Secret': SECRET };

    const healthRes = await app.request('https://my-relay.vercel.app/api/health', { headers: auth });
    expect(healthRes.status).toBe(200);
    expect((await healthRes.json()) as { ok: boolean }).toMatchObject({ ok: true });

    const wpWorkRes = await app.request('https://my-relay.vercel.app/api/works/wattpad/123', {
      headers: { ...auth, 'X-Upstream-Cookie': '_otwarchive_session=private' },
    });
    expect(wpWorkRes.status).toBe(200);
    const wpWork = (await wpWorkRes.json()) as { coverUrl: string };
    expect(wpWork.coverUrl).toBe(
      'https://my-relay.vercel.app/api/media?url=https%3A%2F%2Fimg.wattpad.com%2Fcover%2F123.jpg',
    );
    expect(wpSawCookie).toBe(false);

    const ao3WorkRes = await app.request('https://my-relay.vercel.app/api/works/ao3/456', {
      headers: { ...auth, 'X-Upstream-Cookie': '_otwarchive_session=private' },
    });
    expect(ao3WorkRes.status).toBe(200);
    expect(ao3SawCookie).toBe('_otwarchive_session=private');

    const searchRes = await app.request(
      'https://my-relay.vercel.app/api/search?source=all&q=test',
      { headers: auth },
    );
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as { items: Array<{ id: string }> };
    expect(searchJson.items.map((item) => item.id)).toEqual(['wp:123', 'ao3:456']);

    const chapterRes = await app.request(
      'https://my-relay.vercel.app/api/chapters/wattpad/123/p1',
      { headers: auth },
    );
    expect(chapterRes.status).toBe(200);

    const commentsRes = await app.request(
      'https://my-relay.vercel.app/api/comments/wattpad/123/p1?paragraphId=p-1',
      { headers: auth },
    );
    expect(commentsRes.status).toBe(200);
    const commentsJson = (await commentsRes.json()) as { comments: Array<{ id: string }> };
    expect(commentsJson.comments).toHaveLength(1);
  });

  it('keeps Wattpad discover working with warning when AO3 is rate-limited', async () => {
    const app = createTestApp({
      ao3Fetch: async () => new Response('Rate limited', { status: 429 }),
    });

    const res = await app.request('https://my-relay.vercel.app/api/discover?source=all', {
      headers: { 'X-Relay-Secret': SECRET },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { shelves: unknown[]; warnings?: string[] };
    expect(body.shelves.length).toBeGreaterThan(0);
    expect(body.warnings).toContain('AO3 discover is temporarily unavailable.');
  });
  it('returns 200 with warnings when Wattpad discover is empty and AO3 fails', async () => {
    const app = createTestApp({
      wpFetch: async () =>
        new Response(JSON.stringify({ stories: [] }), { status: 200 }),
      ao3Fetch: async () => new Response('Upstream error', { status: 500 }),
    });

    const res = await app.request('https://my-relay.vercel.app/api/discover?source=all', {
      headers: { 'X-Relay-Secret': SECRET },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { shelves: unknown[]; warnings?: string[] };
    expect(body.warnings).toContain('AO3 discover is temporarily unavailable.');
  });

  it('ignores invalid X-Forwarded-Host headers when rewriting media URLs', async () => {
    const app = createTestApp();
    const res = await app.request('https://my-relay.vercel.app/api/works/wattpad/123', {
      headers: {
        'X-Relay-Secret': SECRET,
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-Host': 'evil.example/path?x=1',
      },
    });
    expect(res.status).toBe(200);
    const work = (await res.json()) as { coverUrl: string };
    expect(work.coverUrl.startsWith('https://my-relay.vercel.app/api/media?url=')).toBe(true);
  });
});

describe('Media proxy (/api/media)', () => {
  it('streams allowlisted image bytes with private 7-day cache header and Vary', async () => {
    const app = createTestApp();
    const res = await app.request(
      'https://my-relay.vercel.app/api/media?url=https%3A%2F%2Fimg.wattpad.com%2Fcover%2F1.png',
      { headers: { 'X-Relay-Secret': SECRET } },
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('private, max-age=604800');
    expect(res.headers.get('vary')).toBe('X-Relay-Secret');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(
      new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    );
  });

  it('returns 413 on oversized chunked stream without Content-Length and 502 on too many redirects', async () => {
    const oversizedChunkedApp = createTestApp({
      mediaFetch: async () => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(6 * 1024 * 1024));
            controller.enqueue(new Uint8Array(5 * 1024 * 1024));
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      },
    });

    const oversizedRes = await oversizedChunkedApp.request(
      'https://my-relay.vercel.app/api/media?url=https%3A%2F%2Fimg.wattpad.com%2Fcover%2Fbig.png',
      { headers: { 'X-Relay-Secret': SECRET } },
    );
    expect(oversizedRes.status).toBe(413);

    const loopRedirectApp = createTestApp({
      mediaFetch: async () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'https://img.wattpad.com/cover/loop.png' },
        }),
    });

    const redirectRes = await loopRedirectApp.request(
      'https://my-relay.vercel.app/api/media?url=https%3A%2F%2Fimg.wattpad.com%2Fcover%2Floop.png',
      { headers: { 'X-Relay-Secret': SECRET } },
    );
    expect(redirectRes.status).toBe(502);
  });

  it('rejects disallowed hosts, AO3 non-media paths, unsafe redirects, and non-image responses', async () => {
    const app = createTestApp();
    const auth = { 'X-Relay-Secret': SECRET };

    const evilHost = await app.request(
      'https://my-relay.vercel.app/api/media?url=https%3A%2F%2Fevil.example.com%2Fx.png',
      { headers: auth },
    );
    expect(evilHost.status).toBe(403);

    const ao3HtmlPath = await app.request(
      'https://my-relay.vercel.app/api/media?url=https%3A%2F%2Farchiveofourown.org%2Fworks%2F123',
      { headers: auth },
    );
    expect(ao3HtmlPath.status).toBe(403);

    const redirectApp = createTestApp({
      mediaFetch: async () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'https://169.254.169.254/latest/meta-data/' },
        }),
    });
    const blockedRedirect = await redirectApp.request(
      'https://my-relay.vercel.app/api/media?url=https%3A%2F%2Fimg.wattpad.com%2Fa.png',
      { headers: auth },
    );
    expect(blockedRedirect.status).toBe(403);

    const htmlResponseApp = createTestApp({
      mediaFetch: async () =>
        new Response('<html>not an image</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
    });
    const nonImage = await htmlResponseApp.request(
      'https://my-relay.vercel.app/api/media?url=https%3A%2F%2Fimg.wattpad.com%2Fa.png',
      { headers: auth },
    );
    expect(nonImage.status).toBe(415);

    const svgResponseApp = createTestApp({
      mediaFetch: async () =>
        new Response('<svg onload="alert(1)"></svg>', {
          status: 200,
          headers: { 'Content-Type': 'image/svg+xml' },
        }),
    });
    const svgRes = await svgResponseApp.request(
      'https://my-relay.vercel.app/api/media?url=https%3A%2F%2Fimg.wattpad.com%2Fa.svg',
      { headers: auth },
    );
    expect(svgRes.status).toBe(415);
  });
});
