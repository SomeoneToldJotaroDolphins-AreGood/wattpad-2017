import { describe, expect, it } from 'vitest';
import { WattpadAdapter } from '../adapters/wattpad.js';
import type { FetchLike } from '../utils/rateLimiter.js';

const PROXY_BASE = 'https://relay.example.com/api/media';

describe('WattpadAdapter', () => {
  it('normalizes story metadata, rewrites cover/avatar URLs, and flags paid parts without crashing', async () => {
    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          id: '123456',
          title: 'The Glass Clock',
          description: '<p>A clockwork <i>mystery</i>.</p>',
          cover: 'https://img.wattpad.com/cover/123456-256-k1.jpg',
          completed: true,
          readCount: 42100,
          voteCount: 3150,
          language: { name: 'English' },
          mature: false,
          tags: ['mystery', 'steampunk'],
          modifyDate: '2025-11-01T10:00:00Z',
          user: {
            name: 'Jane Writer',
            username: 'janewriter',
            avatar: 'https://a.wattpad.com/useravatar/janewriter.128.jpg',
          },
          parts: [
            { id: '9001', title: 'Chapter 1: Gears', wordCount: 1850, commentCount: 22 },
            { id: '9002', title: 'Bonus Epilogue', wordCount: 900, isPaywalled: true },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const adapter = new WattpadAdapter({ fetchFn: mockFetch });
    const work = await adapter.getWork('123456', PROXY_BASE);

    expect(work.id).toBe('wp:123456');
    expect(work.source).toBe('wattpad');
    expect(work.status).toBe('completed');
    expect(work.summary).toBe('A clockwork mystery.');
    expect(work.coverUrl).toBe(
      `${PROXY_BASE}?url=${encodeURIComponent('https://img.wattpad.com/cover/123456-256-k1.jpg')}`,
    );
    expect(work.author.avatarUrl).toBe(
      `${PROXY_BASE}?url=${encodeURIComponent('https://a.wattpad.com/useravatar/janewriter.128.jpg')}`,
    );
    expect(work.chapters).toHaveLength(2);
    expect(work.chapters[0]?.isLocked).toBeUndefined();
    expect(work.chapters[1]?.isLocked).toBe(true);
    expect(work.stats).toEqual({
      reads: 42100,
      votes: 3150,
      parts: 2,
      wordCount: 2750,
    });
  });

  it('paginates apiv2 storytext until empty, rewrites inline images, and cleanly flags locked chapters', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url.includes('/api/v3/stories/123')) {
        return new Response(
          JSON.stringify({
            id: '123',
            title: 'Clockwork',
            parts: [
              { id: 'p1', title: 'Part One' },
              { id: 'p2', title: 'Paid Part', isPaywalled: true },
            ],
          }),
          { status: 200 },
        );
      }

      if (url.includes('id=p1&page=0')) {
        return new Response(
          '<p data-p-id="a1">First page line.</p><p data-p-id="a2"><img src="https://img.wattpad.com/story_parts/map.jpg" /></p>',
          { status: 200 },
        );
      }
      if (url.includes('id=p1&page=1')) {
        return new Response('<p data-p-id="a3">Second page line.</p>', { status: 200 });
      }
      if (url.includes('id=p1&page=2')) {
        return new Response('', { status: 200 });
      }

      return new Response('', { status: 404 });
    };

    const adapter = new WattpadAdapter({ fetchFn: mockFetch });
    const chapter = await adapter.getChapter('123', 'p1', PROXY_BASE);

    expect(chapter.title).toBe('Part One');
    expect(chapter.nextChapterId).toBe('p2');
    expect(chapter.paragraphs).toHaveLength(3);
    expect(chapter.paragraphs[0]).toEqual({
      index: 0,
      paragraphId: 'a1',
      html: 'First page line.',
    });
    expect(chapter.paragraphs[1]?.html).toBe(
      `<img src="${PROXY_BASE}?url=${encodeURIComponent('https://img.wattpad.com/story_parts/map.jpg')}" />`,
    );
    expect(chapter.paragraphs[2]?.html).toBe('Second page line.');
    expect(requestedUrls.some((u) => u.includes('page=2'))).toBe(true);

    // Locked paid chapter returns cleanly with empty paragraphs and no storytext calls.
    const locked = await adapter.getChapter('123', 'p2', PROXY_BASE);
    expect(locked.isLocked).toBe(true);
    expect(locked.paragraphs).toEqual([]);
    expect(locked.prevChapterId).toBe('p1');
  });

  it('strips sponsored/promoted stories from search results', async () => {
    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          stories: [
            { id: '1', title: 'Real Story', completed: false, tags: ['fantasy'], user: { name: 'A' } },
            { id: '2', title: 'Buy Coins', sponsored: true, tags: ['promo'], user: { name: 'Ad' } },
            { id: '3', title: '[Sponsored] Deal', promoted: true, user: { name: 'Brand' } },
          ],
          nextUrl: 'https://api.wattpad.com/v4/stories?offset=20',
          total: 3,
        }),
        { status: 200 },
      );

    const adapter = new WattpadAdapter({ fetchFn: mockFetch });
    const result = await adapter.search({ source: 'wattpad', q: 'fantasy' }, PROXY_BASE);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.id).toBe('wp:1');
    expect(result.hasMore).toBe(true);
  });

  it('degrades gracefully when comments endpoint fails', async () => {
    const mockFetch: FetchLike = async () => new Response('Forbidden', { status: 403 });
    const adapter = new WattpadAdapter({ fetchFn: mockFetch });
    const comments = await adapter.getComments('123', 'p1', PROXY_BASE, 'a1');
    expect(comments).toEqual([]);
  });

  it('leaves prev/next undefined for unmatched chapterId and supports 1-indexed storytext pagination', async () => {
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes('/api/v3/stories/123')) {
        return new Response(
          JSON.stringify({
            id: '123',
            title: 'Clockwork',
            parts: [
              { id: 'p1', title: 'Part One' },
              { id: 'p2', title: 'Part Two' },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('id=p999')) {
        if (url.includes('page=0') || url.includes('page=1')) {
          return new Response('<p>Page one.</p>', { status: 200 });
        }
        if (url.includes('page=2')) {
          return new Response('<p>Page two.</p>', { status: 200 });
        }
        return new Response('', { status: 200 });
      }
      return new Response('', { status: 404 });
    };

    const adapter = new WattpadAdapter({ fetchFn: mockFetch });
    const chapter = await adapter.getChapter('123', 'p999', PROXY_BASE);

    expect(chapter.index).toBe(0);
    expect(chapter.prevChapterId).toBeUndefined();
    expect(chapter.nextChapterId).toBeUndefined();
    expect(chapter.paragraphs.map((p) => p.html)).toEqual(['Page one.', 'Page two.']);
  });
});
