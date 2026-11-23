import { Hono } from 'hono';
import type { Ao3Adapter } from '../adapters/ao3.js';
import type { WattpadAdapter } from '../adapters/wattpad.js';
import {
  getAo3Cookie,
  getMediaProxyBase,
  handleUpstreamError,
  parseSourceParam,
} from '../utils/http.js';

export interface CommentsRouteDeps {
  wattpad: WattpadAdapter;
  ao3: Ao3Adapter;
}

export function createCommentsRoute(deps: CommentsRouteDeps): Hono {
  const router = new Hono();

  router.get('/:source/:workId/:chapterId', async (c) => {
    const source = parseSourceParam(c.req.param('source'));
    const workId = c.req.param('workId')?.trim();
    const chapterId = c.req.param('chapterId')?.trim();
    if (!source || !workId || !chapterId) {
      return c.json({ error: 'Invalid source, workId, or chapterId' }, 400);
    }

    const mediaProxyBase = getMediaProxyBase(c);
    const paragraphId = c.req.query('paragraphId')?.trim() || undefined;

    try {
      const comments =
        source === 'wattpad'
          ? await deps.wattpad.getComments(workId, chapterId, mediaProxyBase, paragraphId)
          : await deps.ao3.getComments(workId, chapterId, mediaProxyBase, getAo3Cookie(c));
      return c.json({ comments });
    } catch (err) {
      return handleUpstreamError(c, err);
    }
  });

  return router;
}
