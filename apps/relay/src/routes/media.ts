import { Hono } from 'hono';
import type { FetchLike } from '../utils/rateLimiter.js';

const MAX_REDIRECTS = 3;
const MAX_MEDIA_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_MEDIA_HOSTS = new Set([
  'img.wattpad.com',
  'a.wattpad.com',
  'static.wattpad.com',
  'media.wattpad.com',
  'media.archiveofourown.org',
  'images.archiveofourown.org',
  'static.archiveofourown.org',
  'otw-ao3-images.s3.amazonaws.com',
]);

const AO3_MEDIA_PATH_PREFIXES = ['/images/', '/rails/active_storage/', '/assets/'];

export function isAllowedMediaUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  // Block embedded credentials or non-standard ports to prevent SSRF tricks.
  if (parsed.username || parsed.password) {
    return null;
  }
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (ALLOWED_MEDIA_HOSTS.has(host)) {
    return parsed;
  }

  // Allow archiveofourown.org strictly for static image/asset paths.
  if (
    host === 'archiveofourown.org' &&
    AO3_MEDIA_PATH_PREFIXES.some((prefix) => parsed.pathname.startsWith(prefix))
  ) {
    return parsed;
  }

  return null;
}

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
  'image/x-icon',
]);

export interface MediaRouteDeps {
  fetchFn?: FetchLike;
}

export function createMediaRoute(deps: MediaRouteDeps = {}): Hono {
  const fetchFn = deps.fetchFn ?? fetch;
  const router = new Hono();

  router.get('/', async (c) => {
    const rawUrl = c.req.query('url')?.trim();
    if (!rawUrl) {
      return c.json({ error: 'Missing url parameter' }, 400);
    }

    let currentUrl = isAllowedMediaUrl(rawUrl);
    if (!currentUrl) {
      return c.json({ error: 'Media host not allowed' }, 403);
    }

    let upstream: Response | null = null;
    try {
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        upstream = await fetchFn(currentUrl.toString(), {
          redirect: 'manual',
          headers: {
            Accept: 'image/*,*/*;q=0.8',
            'User-Agent': 'PersonalReader2017/1.0',
          },
        });

        if (
          upstream.status >= 300 &&
          upstream.status < 400 &&
          upstream.headers.get('location')
        ) {
          const location = upstream.headers.get('location')!;
          await upstream.body?.cancel().catch(() => undefined);
          if (hop === MAX_REDIRECTS) {
            return c.json({ error: 'Too many redirects' }, 502);
          }
          let resolved: string;
          try {
            resolved = new URL(location, currentUrl).toString();
          } catch {
            return c.json({ error: 'Invalid redirect URL' }, 502);
          }
          const validated = isAllowedMediaUrl(resolved);
          if (!validated) {
            return c.json({ error: 'Redirect target not allowed' }, 403);
          }
          currentUrl = validated;
          continue;
        }

        break;
      }
    } catch {
      return c.json({ error: 'Upstream media request failed' }, 502);
    }

    if (!upstream) {
      return c.json({ error: 'Upstream media request failed' }, 502);
    }

    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => undefined);
      return c.json({ error: `Upstream media error (${upstream.status})` }, 502);
    }

    const contentType =
      upstream.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!ALLOWED_IMAGE_MIME_TYPES.has(contentType)) {
      await upstream.body?.cancel().catch(() => undefined);
      return c.json({ error: 'Upstream response is not an allowed raster image' }, 415);
    }

    const contentLengthHeader = upstream.headers.get('content-length');
    const declaredLength = contentLengthHeader
      ? Number.parseInt(contentLengthHeader, 10)
      : Number.NaN;
    if (Number.isFinite(declaredLength) && declaredLength > MAX_MEDIA_BYTES) {
      await upstream.body?.cancel().catch(() => undefined);
      return c.json({ error: 'Media exceeds maximum size' }, 413);
    }

    const headers = new Headers();
    headers.set('Content-Type', contentType);
    headers.set('Cache-Control', 'private, max-age=604800');
    headers.set('Vary', 'X-Relay-Secret');
    headers.set('X-Content-Type-Options', 'nosniff');

    if (
      contentLengthHeader &&
      Number.isFinite(declaredLength) &&
      declaredLength >= 0
    ) {
      headers.set('Content-Length', String(declaredLength));
      return new Response(upstream.body, {
        status: 200,
        headers,
      });
    }

    // Without a valid Content-Length header, read with a hard byte cap so
    // oversized chunked streams return 413 cleanly before headers are sent.
    if (!upstream.body) {
      return new Response(null, { status: 200, headers });
    }
    const reader = upstream.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_MEDIA_BYTES) {
          await reader.cancel().catch(() => undefined);
          return c.json({ error: 'Media exceeds maximum size' }, 413);
        }
        chunks.push(value);
      }
    } catch {
      await reader.cancel().catch(() => undefined);
      return c.json({ error: 'Upstream media request failed' }, 502);
    }

    const combined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    headers.set('Content-Length', String(totalBytes));

    return new Response(combined, {
      status: 200,
      headers,
    });
  });

  return router;
}
