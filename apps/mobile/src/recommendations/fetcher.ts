import type {
  Ao3Filters,
  SearchResult,
  SearchSort,
  SourceFilter,
  UnifiedWork,
  WattpadFilters,
} from "@wattpad2017/shared";
import { UpstreamError } from "../api/errors";
import type { RecommendationSeedQuery } from "./engine";

export interface SearchClientLike {
  search: (params: {
    source: SourceFilter;
    q?: string;
    tag?: string;
    sort?: SearchSort;
    page?: number;
    limit?: number;
    includeRelated?: boolean;
    ao3?: Ao3Filters;
    wattpad?: WattpadFilters;
    signal?: AbortSignal;
  }) => Promise<SearchResult>;
}

export interface FetchCandidatesResult {
  items: UnifiedWork[];
  warnings: string[];
  succeededSeeds: number;
  attemptedSeeds: number;
}

function createAbortError(): Error {
  const err = new Error("Request aborted");
  err.name = "AbortError";
  return err;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

function isRateLimitError(err: unknown): boolean {
  return (
    err instanceof UpstreamError &&
    (err.status === 429 || err.status === 503)
  );
}

/**
 * Fetches candidate stories from planned seeds while respecting AO3 rate limits:
 * Wattpad seeds run concurrently, while AO3 seeds execute strictly sequentially
 * with `includeRelated: false` and bail out gracefully on 429/503.
 */
export async function fetchRecommendationCandidates(
  client: SearchClientLike,
  seedQueries: readonly RecommendationSeedQuery[],
  signal?: AbortSignal,
): Promise<FetchCandidatesResult> {
  if (signal?.aborted) {
    throw createAbortError();
  }

  const wattpadSeeds = seedQueries.filter((s) => s.source === "wattpad");
  const ao3Seeds = seedQueries.filter((s) => s.source === "ao3");

  const runSeed = (seed: RecommendationSeedQuery) =>
    client.search({
      source: seed.source,
      ...(seed.q ? { q: seed.q } : {}),
      ...(seed.tag ? { tag: seed.tag } : {}),
      sort: seed.sort,
      page: seed.page,
      limit: seed.limit,
      includeRelated: false,
      ...(seed.ao3 ? { ao3: seed.ao3 } : {}),
      ...(seed.wattpad ? { wattpad: seed.wattpad } : {}),
      signal,
    });

  const wattpadPromise = Promise.allSettled(
    wattpadSeeds.map((seed) => runSeed(seed)),
  );

  const ao3Results: Array<
    { status: "fulfilled"; value: SearchResult } | { status: "rejected"; reason: unknown }
  > = [];
  let ao3RateLimited = false;

  for (const seed of ao3Seeds) {
    if (signal?.aborted) {
      throw createAbortError();
    }
    try {
      const res = await runSeed(seed);
      ao3Results.push({ status: "fulfilled", value: res });
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) {
        throw createAbortError();
      }
      ao3Results.push({ status: "rejected", reason: err });
      if (isRateLimitError(err)) {
        ao3RateLimited = true;
        break;
      }
    }
  }

  const wpSettled = await wattpadPromise;
  if (signal?.aborted) {
    throw createAbortError();
  }

  const warnings: string[] = [];
  const items: UnifiedWork[] = [];
  const seenIds = new Set<string>();
  let succeededSeeds = 0;
  let wpFailed = 0;
  let ao3Failed = 0;

  for (const entry of wpSettled) {
    if (entry.status === "fulfilled") {
      succeededSeeds += 1;
      for (const work of entry.value.items) {
        if (seenIds.has(work.id)) continue;
        seenIds.add(work.id);
        items.push(work);
      }
    } else {
      if (isAbortError(entry.reason)) {
        throw entry.reason;
      }
      wpFailed += 1;
    }
  }

  for (const entry of ao3Results) {
    if (entry.status === "fulfilled") {
      succeededSeeds += 1;
      for (const work of entry.value.items) {
        if (seenIds.has(work.id)) continue;
        seenIds.add(work.id);
        items.push(work);
      }
    } else {
      ao3Failed += 1;
    }
  }

  if (wattpadSeeds.length > 0 && wpFailed === wattpadSeeds.length) {
    warnings.push("Wattpad recommendations temporarily unavailable.");
  }
  if (ao3RateLimited) {
    warnings.push("AO3 rate-limited; showing available picks.");
  } else if (ao3Seeds.length > 0 && ao3Failed === ao3Seeds.length) {
    warnings.push("AO3 recommendations temporarily unavailable.");
  }

  return {
    items,
    warnings,
    succeededSeeds,
    attemptedSeeds: seedQueries.length,
  };
}
