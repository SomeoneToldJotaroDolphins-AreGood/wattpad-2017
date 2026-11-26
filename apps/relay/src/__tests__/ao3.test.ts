import { describe, expect, it } from 'vitest';
import { Ao3Adapter } from '../adapters/ao3.js';
import {
  PoliteRateLimiter,
  UpstreamRateLimitError,
  type FetchLike,
} from '../utils/rateLimiter.js';

const PROXY_BASE = 'https://relay.example.com/api/media';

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

describe('PoliteRateLimiter (AO3 serialization & 429/503 backoff)', () => {
  it('serializes concurrent tasks and backs off exponentially on 429/503', async () => {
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
        return new Response('Too Many Requests', { status: 429 });
      }
      if (attempts === 2) {
        return new Response('Service Unavailable', {
          status: 503,
          headers: { 'Retry-After': '4' },
        });
      }
      return new Response('ok', { status: 200 });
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
      limiter.fetchWithBackoff('https://archiveofourown.org/works/1'),
      limiter.fetchWithBackoff('https://archiveofourown.org/works/2'),
    ]);

    expect(maxConcurrent).toBe(1);
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    // 1st retry: 1000ms (exp), 2nd retry: max(4000ms Retry-After, 2000ms exp) = 4000ms, plus minDelay spacing
    expect(sleepCalls).toContain(1000);
    expect(sleepCalls).toContain(4000);
  });

  it('throws UpstreamRateLimitError when retries are exhausted', async () => {
    const limiter = new PoliteRateLimiter({
      minDelayMs: 0,
      baseBackoffMs: 10,
      maxRetries: 2,
      fetchFn: async () => new Response('Rate limited', { status: 429, headers: { 'Retry-After': '30' } }),
      sleepFn: async () => undefined,
    });

    await expect(
      limiter.fetchWithBackoff('https://archiveofourown.org/works/1'),
    ).rejects.toBeInstanceOf(UpstreamRateLimitError);
  });
});

describe('Ao3Adapter', () => {
  it('parses work metadata, chapter notes, prose, nav links, and forwards optional cookie', async () => {
    let seenCookie: string | null = null;
    const limiter = new PoliteRateLimiter({
      minDelayMs: 0,
      fetchFn: async (_url, init) => {
        const headers = new Headers(init?.headers);
        seenCookie = headers.get('cookie');
        return new Response(AO3_WORK_HTML, { status: 200 });
      },
      sleepFn: async () => undefined,
    });

    const adapter = new Ao3Adapter({ rateLimiter: limiter });
    const work = await adapter.getWork('555', PROXY_BASE, '_otwarchive_session=secret123');

    expect(seenCookie).toBe('_otwarchive_session=secret123');
    expect(work.id).toBe('ao3:555');
    expect(work.coverUrl).toBeNull();
    expect(work.title).toBe('A Study in Amber');
    expect(work.author).toEqual({ name: 'detective_ink', id: 'detective_ink' });
    expect(work.status).toBe('ongoing');
    expect(work.stats).toEqual({
      reads: 28900,
      votes: 1420,
      parts: 5,
      expectedParts: 12,
      wordCount: 45200,
    });
    expect(work.tags.fandoms).toEqual(['Sherlock (TV)']);
    expect(work.tags.freeform).toEqual(['Slow Burn', 'Case Fic']);
    expect(work.chapters).toHaveLength(2);

    const chapter = await adapter.getChapter('555', '111', PROXY_BASE);
    expect(chapter.title).toBe('Chapter 1: Fog on Baker Street');
    expect(chapter.startNotes).toContain('Thanks for reading!');
    expect(chapter.startNotes).toContain('Chapter 1 author start note.');
    expect(chapter.endNotes).toContain('See you next chapter!');
    expect(chapter.paragraphs).toHaveLength(2);
    expect(chapter.paragraphs[0]?.html).toBe('The fog rolled in off the Thames.');
    expect(chapter.paragraphs[1]?.html).toBe(
      'He struck a match and squinted at the <em>brass</em> lock.',
    );
    expect(chapter.nextChapterId).toBe('222');
  });

  it('parses search blurbs and constructs AO3 filter URLs', async () => {
    let requestedUrl = '';
    const limiter = new PoliteRateLimiter({
      minDelayMs: 0,
      fetchFn: async (url) => {
        requestedUrl = String(url);
        return new Response(AO3_SEARCH_HTML, { status: 200 });
      },
      sleepFn: async () => undefined,
    });

    const adapter = new Ao3Adapter({ rateLimiter: limiter });
    const result = await adapter.search(
      {
        source: 'ao3',
        q: 'harbor',
        sort: 'votes',
        ao3: {
          fandom: 'Original Work',
          includeTags: ['Found Family'],
          excludeTags: ['Major Character Death'],
          rating: 'general',
          warnings: ['no_warnings', 'major_character_death'],
          completedOnly: true,
        },
      },
      PROXY_BASE,
    );

    expect(requestedUrl).toContain('work_search%5Bquery%5D=harbor');
    expect(requestedUrl).toContain('work_search%5Bcomplete%5D=T');
    expect(requestedUrl).toContain('work_search%5Brating_ids%5D=10');
    expect(requestedUrl).toContain('work_search%5Barchive_warning_ids%5D%5B%5D=16');
    expect(requestedUrl).toContain('work_search%5Barchive_warning_ids%5D%5B%5D=18');
    expect(requestedUrl).toContain('work_search%5Bsort_column%5D=kudos_count');
    expect(result.hasMore).toBe(true);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.id).toBe('ao3:777');
    expect(result.items[0]?.status).toBe('completed');
    expect(result.items[0]?.coverUrl).toBeNull();
  });

  it('handles locked AO3 works and missing comment avatars gracefully', async () => {
    const limiter = new PoliteRateLimiter({
      minDelayMs: 0,
      fetchFn: async (url) => {
        if (String(url).includes('show_comments=true')) {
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
    const lockedWork = await adapter.getWork('999', PROXY_BASE);
    expect(lockedWork.isLocked).toBe(true);
    expect(lockedWork.chapters).toEqual([]);

    const comments = await adapter.getComments('555', '111', PROXY_BASE);
    expect(comments).toHaveLength(1);
    expect(comments[0]?.author.avatarUrl).toBeUndefined();
    expect(comments[0]?.body).toBe('Loved this chapter!');
  });

  it('escapes AO3 tag punctuation in tag browse URLs and uses other_tag_names for sorted tag search', async () => {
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
    await adapter.search(
      { source: 'ao3', tag: 'Dr. Watson/Sherlock & Co.' },
      PROXY_BASE,
    );
    await adapter.search(
      { source: 'ao3', tag: 'Sherlock/John', sort: 'votes' },
      PROXY_BASE,
    );

    expect(urls[0]).toContain(
      '/tags/Dr*d*%20Watson*s*Sherlock%20*a*%20Co*d*/works?page=1',
    );
    expect(urls[1]).toContain('work_search%5Bother_tag_names%5D=Sherlock%2FJohn');
    expect(urls[1]).toContain('work_search%5Bsort_column%5D=kudos_count');
  });

  it('ignores empty option values in select#selected_id, avoids premature work endnotes, and joins multi-authors', async () => {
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
    const work = await adapter.getWork('888', PROXY_BASE);
    expect(work.author).toEqual({ name: 'alice, bob', id: 'alice' });

    const chapter = await adapter.getChapter('888', '111', PROXY_BASE);
    expect(chapter.index).toBe(0);
    expect(chapter.nextChapterId).toBe('222');
    expect(chapter.endNotes).toContain('Ch1 end note.');
    expect(chapter.endNotes).not.toContain('Work finale note.');
  });
});
