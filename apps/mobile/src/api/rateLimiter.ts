import { parseRetryAfterHeaderSeconds, UpstreamError } from "./errors";

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export type SleepFn = (ms: number, signal?: AbortSignal) => Promise<void>;

export interface RateLimiterOptions {
  /** Minimum spacing in ms between consecutive queued requests. */
  minDelayMs?: number;
  /** Initial exponential backoff delay on 429/503 responses. */
  baseBackoffMs?: number;
  /** Upper bound for any single backoff delay. */
  maxBackoffMs?: number;
  /** Maximum retry attempts after an initial 429/503 response. */
  maxRetries?: number;
  fetchFn?: FetchLike;
  sleepFn?: SleepFn;
  nowFn?: () => number;
}

function createAbortError(): Error {
  const err = new Error("Request aborted");
  err.name = "AbortError";
  return err;
}

const defaultSleep: SleepFn = (ms, signal) => {
  if (ms <= 0) {
    return signal?.aborted
      ? Promise.reject(createAbortError())
      : Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
};

function parseRetryAfterMs(
  headerValue: string | null,
  nowMs: number,
): number | null {
  const seconds = parseRetryAfterHeaderSeconds(headerValue, nowMs);
  return seconds !== undefined ? seconds * 1000 : null;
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

  enqueue<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const run = this.tail.then(async () => {
      if (signal?.aborted) {
        throw createAbortError();
      }
      const elapsed = this.nowFn() - this.lastRequestAt;
      if (this.lastRequestAt > 0 && elapsed < this.minDelayMs) {
        await this.sleepFn(this.minDelayMs - elapsed, signal);
      }
      if (signal?.aborted) {
        throw createAbortError();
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
    const signal = init?.signal ?? undefined;
    return this.enqueue(async () => {
      let attempt = 0;

      while (true) {
        if (signal?.aborted) {
          throw createAbortError();
        }
        const response = await this.fetchFn(url, init);
        if (response.status !== 429 && response.status !== 503) {
          return response;
        }

        const retryAfterMs = parseRetryAfterMs(
          response.headers.get("retry-after"),
          this.nowFn(),
        );

        // Drain body cleanly without relying on Response.arrayBuffer() in React Native.
        try {
          await response.text();
        } catch {
          // Ignore body drain errors on rate-limited responses.
        }

        if (attempt >= this.maxRetries) {
          const retryAfterSec =
            retryAfterMs !== null ? Math.ceil(retryAfterMs / 1000) : undefined;
          throw new UpstreamError(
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
        await this.sleepFn(waitMs, signal);
        this.lastRequestAt = this.nowFn();
      }
    }, signal);
  }
}
