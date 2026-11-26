import type {
  Ao3Filters,
  DiscoverResponse,
  SearchResult,
  SearchSort,
  Source,
  SourceFilter,
  UnifiedChapter,
  UnifiedComment,
  UnifiedWork,
} from "@wattpad2017/shared";

/**
 * Upstream hosts that apps/mobile MUST NEVER contact directly (BTK resilience).
 */
const BLOCKED_DIRECT_HOSTS = [
  "wattpad.com",
  "archiveofourown.org",
  "otwarchive.org",
];

export interface RelayAuthConfig {
  baseUrl: string;
  secret: string;
  ao3Cookie?: string;
}

export class RelayError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "RelayError";
  }
}

export function normalizeRelayBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new RelayError(0, "Invalid relay base URL.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new RelayError(0, "Relay URL must use http:// or https://.");
  }
  const host = parsed.hostname.toLowerCase();
  for (const blocked of BLOCKED_DIRECT_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) {
      throw new RelayError(
        0,
        "Direct upstream URLs are blocked. Configure your self-hosted relay URL instead.",
      );
    }
  }
  return trimmed;
}

/**
 * Ensures any media URL used by <Image> or File.downloadFileAsync goes through
 * the configured relay's /api/media endpoint and never hits an upstream host directly.
 */
export function resolveRelayMediaUrl(
  rawUrl: string | null | undefined,
  relayBaseUrl: string,
): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("file://")) return trimmed;

  const base = normalizeRelayBaseUrl(relayBaseUrl);
  if (!base) return null;

  if (trimmed.startsWith("/api/media")) {
    return `${base}${trimmed}`;
  }

  const normalized = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;

  try {
    const parsed = new URL(normalized);
    if (
      parsed.pathname.endsWith("/api/media") &&
      parsed.searchParams.has("url")
    ) {
      const innerUrl = parsed.searchParams.get("url")?.trim();
      if (!innerUrl) return null;
      return `${base}/api/media?url=${encodeURIComponent(innerUrl)}`;
    }
    return `${base}/api/media?url=${encodeURIComponent(normalized)}`;
  } catch {
    return null;
  }
}

export interface RelayClientOptions {
  getConfig: () => RelayAuthConfig;
  fetchImpl?: typeof fetch;
}

function parseRetryAfterHeaderSeconds(
  headerValue: string | null,
): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (/^\d+$/.test(trimmed)) {
    const sec = Number.parseInt(trimmed, 10);
    return Number.isFinite(sec) && sec > 0 ? sec : undefined;
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const diffSec = Math.ceil((parsedDate - Date.now()) / 1000);
    return diffSec > 0 ? diffSec : undefined;
  }
  return undefined;
}

export class RelayClient {
  private readonly getConfig: () => RelayAuthConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(options: RelayClientOptions) {
    this.getConfig = options.getConfig;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  getMediaRequest(rawUrl: string | null | undefined): {
    uri: string;
    headers: Record<string, string>;
  } | null {
    const trimmedRaw = rawUrl?.trim();
    if (!trimmedRaw) return null;
    if (trimmedRaw.startsWith("file://")) {
      return { uri: trimmedRaw, headers: {} };
    }

    const { baseUrl, secret } = this.getConfig();
    const trimmedSecret = secret.trim();
    if (!baseUrl.trim() || !trimmedSecret) return null;
    let uri: string | null = null;
    try {
      uri = resolveRelayMediaUrl(trimmedRaw, baseUrl);
    } catch {
      return null;
    }
    if (!uri) return null;
    if (uri.startsWith("file://")) {
      return { uri, headers: {} };
    }
    return {
      uri,
      headers: {
        "X-Relay-Secret": trimmedSecret,
      },
    };
  }

  private async requestJson<T>(
    path: string,
    options?: {
      source?: Source | SourceFilter;
      signal?: AbortSignal;
    },
  ): Promise<T> {
    const config = this.getConfig();
    const base = normalizeRelayBaseUrl(config.baseUrl);
    if (!base) {
      throw new RelayError(0, "Relay Base URL is not configured in Settings.");
    }
    if (!config.secret.trim()) {
      throw new RelayError(0, "Relay Secret is not configured in Settings.");
    }

    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-Relay-Secret": config.secret.trim(),
    };

    // Only forward optional AO3 cookie on AO3-targeted requests.
    if (
      config.ao3Cookie?.trim() &&
      (options?.source === "ao3" || options?.source === "all")
    ) {
      headers["X-Upstream-Cookie"] = config.ao3Cookie.trim();
    }

    const response = await this.fetchImpl(`${base}${path}`, {
      method: "GET",
      headers,
      signal: options?.signal,
    });

    if (!response.ok) {
      let message = `Relay request failed (${response.status})`;
      let retryAfterSeconds: number | undefined;
      try {
        const body = (await response.json()) as {
          error?: string;
          retryAfterSeconds?: number;
          retryAfterSec?: number;
        };
        if (body.error) message = body.error;
        if (typeof body.retryAfterSeconds === "number") {
          retryAfterSeconds = body.retryAfterSeconds;
        } else if (typeof body.retryAfterSec === "number") {
          retryAfterSeconds = body.retryAfterSec;
        }
      } catch {
        // Ignore non-JSON error body
      }
      if (retryAfterSeconds === undefined) {
        retryAfterSeconds = parseRetryAfterHeaderSeconds(
          response.headers.get("retry-after"),
        );
      }
      throw new RelayError(response.status, message, retryAfterSeconds);
    }

    return (await response.json()) as T;
  }

  async checkHealth(signal?: AbortSignal): Promise<{ ok: boolean }> {
    return this.requestJson<{ ok: boolean }>("/api/health", { signal });
  }

  async discover(
    source: SourceFilter = "all",
    signal?: AbortSignal,
  ): Promise<DiscoverResponse> {
    return this.requestJson<DiscoverResponse>(
      `/api/discover?source=${encodeURIComponent(source)}`,
      { source, signal },
    );
  }

  async search(params: {
    source: SourceFilter;
    q?: string;
    tag?: string;
    sort?: SearchSort;
    page?: number;
    limit?: number;
    ao3?: Ao3Filters;
    signal?: AbortSignal;
  }): Promise<SearchResult> {
    const query = new URLSearchParams();
    query.set("source", params.source);
    if (params.q) query.set("q", params.q);
    if (params.tag) query.set("tag", params.tag);
    if (params.sort) query.set("sort", params.sort);
    if (params.page && params.page > 1) query.set("page", String(params.page));
    if (params.limit && params.limit > 0) {
      query.set("limit", String(params.limit));
    }

    if (params.ao3) {
      if (params.ao3.fandom) query.set("fandom", params.ao3.fandom);
      if (params.ao3.includeTags?.length) {
        query.set("includeTags", params.ao3.includeTags.join(","));
      }
      if (params.ao3.excludeTags?.length) {
        query.set("excludeTags", params.ao3.excludeTags.join(","));
      }
      if (params.ao3.rating) query.set("rating", params.ao3.rating);
      if (params.ao3.warnings?.length) {
        query.set("warnings", params.ao3.warnings.join(","));
      }
      if (params.ao3.completedOnly) query.set("completedOnly", "true");
    }

    return this.requestJson<SearchResult>(`/api/search?${query.toString()}`, {
      source: params.source,
      signal: params.signal,
    });
  }

  async getWork(
    source: Source,
    sourceId: string,
    signal?: AbortSignal,
  ): Promise<UnifiedWork> {
    return this.requestJson<UnifiedWork>(
      `/api/works/${encodeURIComponent(source)}/${encodeURIComponent(sourceId)}`,
      { source, signal },
    );
  }

  async getChapter(
    source: Source,
    workSourceId: string,
    chapterId: string,
    signal?: AbortSignal,
  ): Promise<UnifiedChapter> {
    return this.requestJson<UnifiedChapter>(
      `/api/chapters/${encodeURIComponent(source)}/${encodeURIComponent(workSourceId)}/${encodeURIComponent(chapterId)}`,
      { source, signal },
    );
  }

  async getComments(
    source: Source,
    workSourceId: string,
    chapterId: string,
    paragraphId?: string,
    signal?: AbortSignal,
  ): Promise<{ comments: UnifiedComment[] }> {
    const qs = paragraphId
      ? `?paragraphId=${encodeURIComponent(paragraphId)}`
      : "";
    return this.requestJson<{ comments: UnifiedComment[] }>(
      `/api/comments/${encodeURIComponent(source)}/${encodeURIComponent(workSourceId)}/${encodeURIComponent(chapterId)}${qs}`,
      { source, signal },
    );
  }
}
