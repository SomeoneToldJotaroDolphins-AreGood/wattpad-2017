import { Hono } from 'hono';
import type {
  Ao3Filters,
  Ao3Rating,
  SearchQuery,
  SearchResult,
  SearchSort,
  SourceFilter,
  UnifiedWork,
} from '@wattpad2017/shared';
import type { Ao3Adapter } from '../adapters/ao3.js';
import type { WattpadAdapter } from '../adapters/wattpad.js';
import { getAo3Cookie, getMediaProxyBase, handleUpstreamError } from '../utils/http.js';

export interface SearchRouteDeps {
  wattpad: WattpadAdapter;
  ao3: Ao3Adapter;
}

const VALID_SORTS = new Set<SearchSort>([
  'relevance',
  'hot',
  'new',
  'votes',
  'reads',
  'updated',
  'words',
]);

const VALID_RATINGS = new Set<Ao3Rating>([
  'not_rated',
  'general',
  'teen',
  'mature',
  'explicit',
]);

function splitCsv(raw: string | undefined): string[] | undefined {
  if (!raw) return undefined;
  const values = raw
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  return values.length > 0 ? values : undefined;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function interleave(a: UnifiedWork[], b: UnifiedWork[]): UnifiedWork[] {
  const out: UnifiedWork[] = [];
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    const left = a[i];
    const right = b[i];
    if (left) out.push(left);
    if (right) out.push(right);
  }
  return out;
}

export function createSearchRoute(deps: SearchRouteDeps): Hono {
  const router = new Hono();

  router.get('/', async (c) => {
    const rawSource = c.req.query('source');
    const source: SourceFilter =
      rawSource === 'wattpad' || rawSource === 'ao3' || rawSource === 'all'
        ? rawSource
        : 'all';

    const rawSort = c.req.query('sort') as SearchSort | undefined;
    const sort = rawSort && VALID_SORTS.has(rawSort) ? rawSort : undefined;

    const rawRating = c.req.query('rating') as Ao3Rating | undefined;
    const rating = rawRating && VALID_RATINGS.has(rawRating) ? rawRating : undefined;

    const ao3Filters: Ao3Filters = {
      ...(c.req.query('fandom')?.trim() ? { fandom: c.req.query('fandom')?.trim() } : {}),
      ...(splitCsv(c.req.query('includeTags'))
        ? { includeTags: splitCsv(c.req.query('includeTags')) }
        : {}),
      ...(splitCsv(c.req.query('excludeTags'))
        ? { excludeTags: splitCsv(c.req.query('excludeTags')) }
        : {}),
      ...(rating ? { rating } : {}),
      ...(splitCsv(c.req.query('warnings'))
        ? { warnings: splitCsv(c.req.query('warnings')) }
        : {}),
      ...(c.req.query('completedOnly') === 'true' || c.req.query('completedOnly') === '1'
        ? { completedOnly: true }
        : {}),
    };

    const hasAo3Filters = Object.keys(ao3Filters).length > 0;
    const query: SearchQuery = {
      source,
      ...(c.req.query('q')?.trim() ? { q: c.req.query('q')?.trim() } : {}),
      ...(c.req.query('tag')?.trim() ? { tag: c.req.query('tag')?.trim() } : {}),
      ...(sort ? { sort } : {}),
      page: parsePositiveInt(c.req.query('page'), 1),
      limit: Math.min(parsePositiveInt(c.req.query('limit'), 20), 40),
      ...(hasAo3Filters ? { ao3: ao3Filters } : {}),
    };

    const mediaProxyBase = getMediaProxyBase(c);
    const ao3Cookie = getAo3Cookie(c);

    try {
      if (source === 'wattpad') {
        const result = await deps.wattpad.search(query, mediaProxyBase);
        return c.json(result);
      }

      if (source === 'ao3') {
        const result = await deps.ao3.search(query, mediaProxyBase, ao3Cookie);
        return c.json(result);
      }

      const [wpSettled, ao3Settled] = await Promise.allSettled([
        deps.wattpad.search(query, mediaProxyBase),
        deps.ao3.search(query, mediaProxyBase, ao3Cookie),
      ]);

      const warnings: string[] = [];
      let wpItems: UnifiedWork[] = [];
      let ao3Items: UnifiedWork[] = [];
      let hasMore = false;

      if (wpSettled.status === 'fulfilled') {
        wpItems = wpSettled.value.items;
        hasMore = hasMore || wpSettled.value.hasMore;
      } else {
        warnings.push('Wattpad search failed.');
      }

      if (ao3Settled.status === 'fulfilled') {
        ao3Items = ao3Settled.value.items;
        hasMore = hasMore || ao3Settled.value.hasMore;
      } else {
        warnings.push('AO3 search failed or rate-limited.');
      }

      if (wpSettled.status === 'rejected' && ao3Settled.status === 'rejected') {
        return c.json({ error: warnings.join(' ') }, 502);
      }

      const combined: SearchResult = {
        items: interleave(wpItems, ao3Items),
        page: query.page ?? 1,
        hasMore,
        ...(warnings.length > 0 ? { warnings } : {}),
      };
      return c.json(combined);
    } catch (err) {
      return handleUpstreamError(c, err);
    }
  });

  return router;
}
