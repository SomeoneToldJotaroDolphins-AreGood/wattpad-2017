export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export type SleepFn = (ms: number) => Promise<void>;

export interface RateLimiterOptions {
  /** Minimum spacing in ms between consecutive queued requests. */
  minDelayMs?: number;
  /** Initial exponential backoff delay on 429/503 responses. */
  baseBackoffMs?: number;
  /** Upper bound for any single backoff delay (keeps serverless calls within timeout). */
  maxBackoffMs?: number;
  /** Maximum retry attempts after an initial 429/503 response. */
  maxRetries?: number;
  fetchFn?: FetchLike;
  sleepFn?: SleepFn;
  nowFn?: () => number;
}

export class UpstreamRateLimitError extends Error {
  readonly status: number;
  readonly retryAfterSec?: number;

  constructor(message: string, status: number, retryAfterSec?: number) {
    super(message);
    this.name = 'UpstreamRateLimitError';
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

const defaultSleep: SleepFn = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

function parseRetryAfterMs(headerValue: string | null, nowMs: number): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number.parseInt(trimmed, 10) * 1000;
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, parsedDate - nowMs);
  }
  return null;
}

/**
 * Serializes upstream requests (concurrency = 1) with polite spacing and
 * exponential backoff on HTTP 429/503 responses. Built for AO3 politeness.
 */
export class PoliteRateLimiter {
  private readonly minDelayMs: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly maxRetries: number;
  private readonly fetchFn: FetchLike;
  private readonly sleepFn: SleepFn;
  private readonly nowFn: () => number;

  private tail: Promise<void> = Promise.resolve();
  private lastRequestAt = 0;

  constructor(options: RateLimiterOptions = {}) {
    this.minDelayMs = options.minDelayMs ?? 1200;
    this.baseBackoffMs = options.baseBackoffMs ?? 1500;
    this.maxBackoffMs = options.maxBackoffMs ?? 15000;
    this.maxRetries = options.maxRetries ?? 3;
    this.fetchFn = options.fetchFn ?? fetch;
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.nowFn = options.nowFn ?? Date.now;
  }

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(async () => {
      const elapsed = this.nowFn() - this.lastRequestAt;
      if (this.lastRequestAt > 0 && elapsed < this.minDelayMs) {
        await this.sleepFn(this.minDelayMs - elapsed);
      }
      this.lastRequestAt = this.nowFn();
      return task();
    });

    // Keep the queue alive even if an individual task rejects.
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );

    return run;
  }

  fetchWithBackoff(url: string, init?: RequestInit): Promise<Response> {
    return this.enqueue(async () => {
      let attempt = 0;

      while (true) {
        const response = await this.fetchFn(url, init);
        if (response.status !== 429 && response.status !== 503) {
          return response;
        }

        const retryAfterMs = parseRetryAfterMs(
          response.headers.get('retry-after'),
          this.nowFn(),
        );

        // Drain body so sockets can be reused cleanly.
        try {
          await response.arrayBuffer();
        } catch {
          // Ignore body drain errors on rate-limited responses.
        }

        if (attempt >= this.maxRetries) {
          const retryAfterSec =
            retryAfterMs !== null ? Math.ceil(retryAfterMs / 1000) : undefined;
          throw new UpstreamRateLimitError(
            `Upstream rate-limited (${response.status}) after ${attempt + 1} attempts`,
            response.status,
            retryAfterSec,
          );
        }

        const expDelay = this.baseBackoffMs * 2 ** attempt;
        const waitMs = Math.min(
          this.maxBackoffMs,
          retryAfterMs !== null ? Math.max(retryAfterMs, expDelay) : expDelay,
        );
        attempt++;
        await this.sleepFn(waitMs);
        this.lastRequestAt = this.nowFn();
      }
    });
  }
}
