import { createHash, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { Ao3Adapter } from './adapters/ao3.js';
import { WattpadAdapter } from './adapters/wattpad.js';
import { createChaptersRoute } from './routes/chapters.js';
import { createCommentsRoute } from './routes/comments.js';
import { createDiscoverRoute } from './routes/discover.js';
import { createMediaRoute } from './routes/media.js';
import { createSearchRoute } from './routes/search.js';
import { createWorksRoute } from './routes/works.js';
import { PoliteRateLimiter, type FetchLike } from './utils/rateLimiter.js';

export interface RelayAppOptions {
  relaySecret?: string;
  wattpad?: WattpadAdapter;
  ao3?: Ao3Adapter;
  mediaFetchFn?: FetchLike;
  ao3MinDelayMs?: number;
}

function secretsMatch(expected: string, provided: string): boolean {
  const expectedHash = createHash('sha256').update(expected).digest();
  const providedHash = createHash('sha256').update(provided).digest();
  return timingSafeEqual(expectedHash, providedHash);
}

export function createApp(options: RelayAppOptions = {}): Hono {
  const app = new Hono();

  const resolvedSecret = () => options.relaySecret ?? process.env.RELAY_SECRET ?? '';

  const minDelayEnv = Number.parseInt(process.env.AO3_MIN_DELAY_MS ?? '', 10);
  const ao3MinDelayMs =
    options.ao3MinDelayMs ?? (Number.isFinite(minDelayEnv) && minDelayEnv >= 0 ? minDelayEnv : 1200);

  const wattpad = options.wattpad ?? new WattpadAdapter();
  const ao3 =
    options.ao3 ??
    new Ao3Adapter({
      rateLimiter: new PoliteRateLimiter({ minDelayMs: ao3MinDelayMs }),
    });

  // Single-user relay lock: return 404 on every path if X-Relay-Secret is missing or invalid.
  app.use('*', async (c, next) => {
    const expected = resolvedSecret().trim();
    const provided = c.req.header('x-relay-secret')?.trim() ?? '';
    if (!expected || !provided || !secretsMatch(expected, provided)) {
      return c.text('Not Found', 404);
    }
    await next();
  });

  app.get('/api/health', (c) =>
    c.json({
      ok: true,
      timestamp: new Date().toISOString(),
    }),
  );

  app.route('/api/discover', createDiscoverRoute({ wattpad, ao3 }));
  app.route('/api/search', createSearchRoute({ wattpad, ao3 }));
  app.route('/api/works', createWorksRoute({ wattpad, ao3 }));
  app.route('/api/chapters', createChaptersRoute({ wattpad, ao3 }));
  app.route('/api/comments', createCommentsRoute({ wattpad, ao3 }));
  app.route('/api/media', createMediaRoute({ fetchFn: options.mediaFetchFn }));

  app.notFound((c) => c.text('Not Found', 404));

  return app;
}

export const app = createApp();
