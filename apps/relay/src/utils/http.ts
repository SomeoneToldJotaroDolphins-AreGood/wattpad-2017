import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Source } from '@wattpad2017/shared';
import { UpstreamHttpError } from './errors.js';
import { UpstreamRateLimitError } from './rateLimiter.js';

const VALID_HOST_RE = /^(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\])(?::\d{1,5})?$/;

export function getRelayOrigin(c: Context): string {
  const forwardedProto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  const forwardedHost =
    c.req.header('x-forwarded-host')?.split(',')[0]?.trim() ??
    c.req.header('host')?.trim();

  if (
    (forwardedProto === 'http' || forwardedProto === 'https') &&
    forwardedHost &&
    VALID_HOST_RE.test(forwardedHost)
  ) {
    return `${forwardedProto}://${forwardedHost}`;
  }
  return new URL(c.req.url).origin;
}

export function getMediaProxyBase(c: Context): string {
  return `${getRelayOrigin(c)}/api/media`;
}

export function parseSourceParam(raw: string | undefined): Source | null {
  if (raw === 'wattpad' || raw === 'ao3') return raw;
  return null;
}

export function getAo3Cookie(c: Context): string | undefined {
  const cookie = c.req.header('x-upstream-cookie')?.trim();
  return cookie || undefined;
}

export function handleUpstreamError(c: Context, err: unknown): Response {
  if (err instanceof UpstreamRateLimitError) {
    const status: ContentfulStatusCode = err.status === 503 ? 503 : 429;
    if (err.retryAfterSec) {
      c.header('Retry-After', String(err.retryAfterSec));
    }
    return c.json(
      {
        error: err.message,
        retryAfterSec: err.retryAfterSec,
        retryAfterSeconds: err.retryAfterSec,
      },
      status,
    );
  }

  if (err instanceof UpstreamHttpError) {
    const status: ContentfulStatusCode =
      err.status === 404
        ? 404
        : err.status === 429
          ? 429
          : err.status === 503
            ? 503
            : 502;
    return c.json({ error: err.message }, status);
  }

  return c.json({ error: 'Upstream request failed' }, 502);
}
