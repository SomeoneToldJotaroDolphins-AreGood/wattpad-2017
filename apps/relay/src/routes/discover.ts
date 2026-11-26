import { Hono } from 'hono';
import type { DiscoverResponse, SourceFilter } from '@wattpad2017/shared';
import type { Ao3Adapter } from '../adapters/ao3.js';
import type { WattpadAdapter } from '../adapters/wattpad.js';
import { getAo3Cookie, getMediaProxyBase, handleUpstreamError } from '../utils/http.js';

export interface DiscoverRouteDeps {
  wattpad: WattpadAdapter;
  ao3: Ao3Adapter;
}

function parseSourceFilter(raw: string | undefined): SourceFilter {
  if (raw === 'wattpad' || raw === 'ao3' || raw === 'all') return raw;
  return 'all';
}

export function createDiscoverRoute(deps: DiscoverRouteDeps): Hono {
  const router = new Hono();

  router.get('/', async (c) => {
    const source = parseSourceFilter(c.req.query('source'));
    const mediaProxyBase = getMediaProxyBase(c);
    const ao3Cookie = getAo3Cookie(c);

    try {
      if (source === 'wattpad') {
        const result = await deps.wattpad.discover(mediaProxyBase);
        return c.json(result);
      }

      if (source === 'ao3') {
        const result = await deps.ao3.discover(mediaProxyBase, ao3Cookie);
        return c.json(result);
      }

      const [wpSettled, ao3Settled] = await Promise.allSettled([
        deps.wattpad.discover(mediaProxyBase),
        deps.ao3.discover(mediaProxyBase, ao3Cookie),
      ]);

      const warnings: string[] = [];
      const featured = [];
      const shelves = [];

      if (wpSettled.status === 'fulfilled') {
        featured.push(...wpSettled.value.featured.slice(0, 3));
        shelves.push(...wpSettled.value.shelves);
      } else {
        warnings.push('Wattpad discover is temporarily unavailable.');
      }

      if (ao3Settled.status === 'fulfilled') {
        featured.push(...ao3Settled.value.featured.slice(0, 2));
        shelves.push(...ao3Settled.value.shelves);
      } else {
        warnings.push('AO3 discover is temporarily unavailable.');
      }

      if (wpSettled.status === 'rejected' && ao3Settled.status === 'rejected') {
        return c.json({ error: warnings.join(' ') }, 502);
      }

      const response: DiscoverResponse = {
        featured,
        shelves,
        ...(warnings.length > 0 ? { warnings } : {}),
      };
      return c.json(response);
    } catch (err) {
      return handleUpstreamError(c, err);
    }
  });

  return router;
}
