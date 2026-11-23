import { Hono } from 'hono';
import type { Ao3Adapter } from '../adapters/ao3.js';
import type { WattpadAdapter } from '../adapters/wattpad.js';
import {
  getAo3Cookie,
  getMediaProxyBase,
  handleUpstreamError,
  parseSourceParam,
} from '../utils/http.js';

export interface WorksRouteDeps {
  wattpad: WattpadAdapter;
  ao3: Ao3Adapter;
}

export function createWorksRoute(deps: WorksRouteDeps): Hono {
  const router = new Hono();

  router.get('/:source/:id', async (c) => {
    const source = parseSourceParam(c.req.param('source'));
    const id = c.req.param('id')?.trim();
    if (!source || !id) {
      return c.json({ error: 'Invalid source or work id' }, 400);
    }

    const mediaProxyBase = getMediaProxyBase(c);
    try {
      const work =
        source === 'wattpad'
          ? await deps.wattpad.getWork(id, mediaProxyBase)
          : await deps.ao3.getWork(id, mediaProxyBase, getAo3Cookie(c));
      return c.json(work);
    } catch (err) {
      return handleUpstreamError(c, err);
    }
  });

  return router;
}
