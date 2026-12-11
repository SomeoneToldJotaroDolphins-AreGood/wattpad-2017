import {
  sanitizeMediaUrl,
  type Ao3Filters,
  type DiscoverResponse,
  type SearchQuery,
  type SearchResult,
  type SearchSort,
  type Source,
  type SourceFilter,
  type UnifiedChapter,
  type UnifiedComment,
  type UnifiedWork,
  type WattpadFilters,
} from "@wattpad2017/shared";
import { Ao3Adapter } from "./ao3";
import { UpstreamError } from "./errors";
import { PoliteRateLimiter, type FetchLike } from "./rateLimiter";
import { WattpadAdapter } from "./wattpad";
import { normalizeSearchText } from "../utils/searchHelpers";
import {
  buildWattpadProxyUrl,
  isAllowedWattpadUrl,
  normalizeProxyBaseUrl,
} from "./wattpadProxy";

export { UpstreamError } from "./errors";

/**
 * Resolves a media URL for direct on-device rendering/downloading.
 * Preserves local `file://` URIs and unwraps any legacy `/api/media?url=...` proxy URLs.
 */
export function resolveDirectMediaUrl(
  rawUrl: string | null | undefined,
): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("file://")) return trimmed;
  return sanitizeMediaUrl(trimmed);
}

function interleaveUniqueWorks(
  a: readonly UnifiedWork[],
  b: readonly UnifiedWork[],
  excludeIds?: ReadonlySet<string>,
  limit?: number,
): UnifiedWork[] {
  const out: UnifiedWork[] = [];
  const seen = new Set<string>(excludeIds);
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    for (const candidate of [a[i], b[i]]) {
      if (!candidate || seen.has(candidate.id)) continue;
      seen.add(candidate.id);
      out.push(candidate);
      if (limit !== undefined && out.length >= limit) {
        return out;
      }
    }
  }
  return out;
}

function interleaveUniqueTags(
  a: readonly string[],
  b: readonly string[],
  limit = 10,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    for (const raw of [a[i], b[i]]) {
      if (!raw) continue;
      const trimmed = raw.trim();
      const norm = normalizeSearchText(trimmed);
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      out.push(trimmed);
      if (out.length >= limit) {
        return out;
      }
    }
  }
  return out;
}

function createAbortError(): Error {
  const err = new Error("Request aborted");
  err.name = "AbortError";
  return err;
}

export interface DirectClientOptions {
  getAo3Cookie?: () => string | undefined;
  getWattpadProxyUrl?: () => string | undefined;
  onWattpadProxyFallbackChange?: (active: boolean) => void;
  wattpad?: WattpadAdapter;
  ao3?: Ao3Adapter;
  fetchImpl?: FetchLike;
  ao3MinDelayMs?: number;
}

/**
 * On-device client talking directly to Wattpad and AO3 without any proxy/relay server.
 */
export class DirectClient {
  private readonly getAo3Cookie?: () => string | undefined;
  private readonly getWattpadProxyUrl?: () => string | undefined;
  private readonly wattpad: WattpadAdapter;
  private readonly ao3: Ao3Adapter;

  constructor(options: DirectClientOptions = {}) {
    this.getAo3Cookie = options.getAo3Cookie;
    this.getWattpadProxyUrl = options.getWattpadProxyUrl;
    const fetchFn = options.fetchImpl ?? fetch;
    this.wattpad =
      options.wattpad ??
      new WattpadAdapter({
        fetchFn,
        getProxyBaseUrl: options.getWattpadProxyUrl,
        onProxyFallbackChange: options.onWattpadProxyFallbackChange,
      });
    this.ao3 =
      options.ao3 ??
      new Ao3Adapter({
        rateLimiter: new PoliteRateLimiter({
          minDelayMs: options.ao3MinDelayMs ?? 1200,
          fetchFn,
        }),
      });
  }

  getMediaRequest(rawUrl: string | null | undefined): {
    uri: string;
    headers: Record<string, string>;
  } | null {
    const uri = resolveDirectMediaUrl(rawUrl);
    if (!uri) return null;
    if (
      !uri.startsWith("file://") &&
      this.wattpad.isProxyFallbackActive() &&
      isAllowedWattpadUrl(uri)
    ) {
      const proxyBase = normalizeProxyBaseUrl(this.getWattpadProxyUrl?.());
      if (proxyBase) {
        return { uri: buildWattpadProxyUrl(proxyBase, uri), headers: {} };
      }
    }
    return { uri, headers: {} };
  }

  private resolveAo3Cookie(): string | undefined {
    const cookie = this.getAo3Cookie?.()?.trim();
    return cookie || undefined;
  }

  async discover(
    source: SourceFilter = "all",
    signal?: AbortSignal,
  ): Promise<DiscoverResponse> {
    if (source === "wattpad") {
      return this.wattpad.discover(signal);
    }

    if (source === "ao3") {
      return this.ao3.discover(this.resolveAo3Cookie(), signal);
    }

    const ao3Cookie = this.resolveAo3Cookie();
    const [wpSettled, ao3Settled] = await Promise.allSettled([
      this.wattpad.discover(signal),
      this.ao3.discover(ao3Cookie, signal),
    ]);

    if (signal?.aborted) {
      throw createAbortError();
    }

    const warnings: string[] = [];
    const featured: UnifiedWork[] = [];
    const shelves: DiscoverResponse["shelves"] = [];

    if (wpSettled.status === "fulfilled") {
      featured.push(...wpSettled.value.featured.slice(0, 3));
      shelves.push(...wpSettled.value.shelves);
    } else {
      warnings.push("Wattpad discover is temporarily unavailable.");
    }

    if (ao3Settled.status === "fulfilled") {
      featured.push(...ao3Settled.value.featured.slice(0, 2));
      shelves.push(...ao3Settled.value.shelves);
    } else {
      warnings.push("AO3 discover is temporarily unavailable.");
    }

    if (wpSettled.status === "rejected" && ao3Settled.status === "rejected") {
      throw new UpstreamError(warnings.join(" "), 502);
    }

    return {
      featured,
      shelves,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  async search(params: {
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
  }): Promise<SearchResult> {
    const page = Math.max(params.page ?? 1, 1);
    const limit = Math.min(Math.max(params.limit ?? 20, 1), 40);
    const query: SearchQuery = {
      source: params.source,
      ...(params.q?.trim() ? { q: params.q.trim() } : {}),
      ...(params.tag?.trim() ? { tag: params.tag.trim() } : {}),
      ...(params.sort ? { sort: params.sort } : {}),
      page,
      limit,
      ...(params.includeRelated !== undefined
        ? { includeRelated: params.includeRelated }
        : {}),
      ...(params.source !== "wattpad" && params.ao3 ? { ao3: params.ao3 } : {}),
      ...(params.source !== "ao3" && params.wattpad
        ? { wattpad: params.wattpad }
        : {}),
    };

    if (params.source === "wattpad") {
      return this.wattpad.search(query, params.signal);
    }

    if (params.source === "ao3") {
      return this.ao3.search(query, this.resolveAo3Cookie(), params.signal);
    }

    const ao3Cookie = this.resolveAo3Cookie();
    const [wpSettled, ao3Settled] = await Promise.allSettled([
      this.wattpad.search(query, params.signal),
      this.ao3.search(query, ao3Cookie, params.signal),
    ]);

    if (params.signal?.aborted) {
      throw createAbortError();
    }

    const warnings: string[] = [];
    let wpItems: UnifiedWork[] = [];
    let ao3Items: UnifiedWork[] = [];
    let wpRelated: UnifiedWork[] = [];
    let ao3Related: UnifiedWork[] = [];
    let wpRelatedTags: string[] = [];
    let ao3RelatedTags: string[] = [];
    let hasMore = false;
    let total = 0;
    let hasTotal = false;

    if (wpSettled.status === "fulfilled") {
      wpItems = wpSettled.value.items;
      wpRelated = wpSettled.value.relatedItems ?? [];
      wpRelatedTags = wpSettled.value.relatedTags ?? [];
      hasMore = hasMore || wpSettled.value.hasMore;
      if (typeof wpSettled.value.total === "number") {
        total += wpSettled.value.total;
        hasTotal = true;
      }
    } else {
      warnings.push("Wattpad search failed.");
    }

    if (ao3Settled.status === "fulfilled") {
      ao3Items = ao3Settled.value.items;
      ao3Related = ao3Settled.value.relatedItems ?? [];
      ao3RelatedTags = ao3Settled.value.relatedTags ?? [];
      hasMore = hasMore || ao3Settled.value.hasMore;
      if (typeof ao3Settled.value.total === "number") {
        total += ao3Settled.value.total;
        hasTotal = true;
      }
    } else {
      warnings.push("AO3 search failed or rate-limited.");
    }

    if (wpSettled.status === "rejected" && ao3Settled.status === "rejected") {
      throw new UpstreamError(warnings.join(" "), 502);
    }

    const items = interleaveUniqueWorks(wpItems, ao3Items);
    const directIds = new Set(items.map((w) => w.id));
    const relatedItems = interleaveUniqueWorks(
      wpRelated,
      ao3Related,
      directIds,
      16,
    );
    const relatedTags = interleaveUniqueTags(
      wpRelatedTags,
      ao3RelatedTags,
      10,
    );

    return {
      items,
      page,
      hasMore,
      ...(hasTotal && total > 0 ? { total } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
      ...(relatedItems.length > 0 ? { relatedItems } : {}),
      ...(relatedTags.length > 0 ? { relatedTags } : {}),
    };
  }

  async getWork(
    source: Source,
    sourceId: string,
    signal?: AbortSignal,
  ): Promise<UnifiedWork> {
    if (source === "wattpad") {
      return this.wattpad.getWork(sourceId, signal);
    }
    return this.ao3.getWork(sourceId, this.resolveAo3Cookie(), signal);
  }

  async getChapter(
    source: Source,
    workSourceId: string,
    chapterId: string,
    signal?: AbortSignal,
  ): Promise<UnifiedChapter> {
    if (source === "wattpad") {
      return this.wattpad.getChapter(workSourceId, chapterId, signal);
    }
    return this.ao3.getChapter(
      workSourceId,
      chapterId,
      this.resolveAo3Cookie(),
      signal,
    );
  }

  async getComments(
    source: Source,
    workSourceId: string,
    chapterId: string,
    paragraphId?: string,
    signal?: AbortSignal,
  ): Promise<{ comments: UnifiedComment[] }> {
    const comments =
      source === "wattpad"
        ? await this.wattpad.getComments(
            workSourceId,
            chapterId,
            paragraphId,
            signal,
          )
        : await this.ao3.getComments(
            workSourceId,
            chapterId,
            this.resolveAo3Cookie(),
            signal,
          );
    return { comments };
  }
}
