import { Hono } from 'hono';
import type { Ao3Adapter } from '../adapters/ao3.js';
import type { WattpadAdapter } from '../adapters/wattpad.js';
import {
  getAo3Cookie,
  getMediaProxyBase,
  handleUpstreamError,
  parseSourceParam,
} from '../utils/http.js';

export interface ChaptersRouteDeps {
  wattpad: WattpadAdapter;
  ao3: Ao3Adapter;
}

export function createChaptersRoute(deps: ChaptersRouteDeps): Hono {
  const router = new Hono();

  router.get('/:source/:workId/:chapterId', async (c) => {
    const source = parseSourceParam(c.req.param('source'));
    const workId = c.req.param('workId')?.trim();
    const chapterId = c.req.param('chapterId')?.trim();
    if (!source || !workId || !chapterId) {
      return c.json({ error: 'Invalid source, workId, or chapterId' }, 400);
    }

    const mediaProxyBase = getMediaProxyBase(c);
    try {
      const chapter =
        source === 'wattpad'
          ? await deps.wattpad.getChapter(workId, chapterId, mediaProxyBase)
          : await deps.ao3.getChapter(workId, chapterId, mediaProxyBase, getAo3Cookie(c));
      return c.json(chapter);
    } catch (err) {
      return handleUpstreamError(c, err);
    }
  });

  return router;
}
