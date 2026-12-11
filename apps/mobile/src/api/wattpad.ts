import {
  isSponsoredItem,
  makeWorkId,
  sanitizeMediaUrl,
  splitIntoParagraphs,
  stripHtmlToText,
  type ChapterStub,
  type DiscoverResponse,
  type SearchQuery,
  type SearchResult,
  type UnifiedChapter,
  type UnifiedComment,
  type UnifiedWork,
  type WorkStatus,
} from "@wattpad2017/shared";
import { parseRetryAfterHeaderSeconds, UpstreamError } from "./errors";
import type { FetchLike } from "./rateLimiter";
import {
  buildWattpadTagSlug,
  cleanPunctuatedQuery,
  extractRelatedTags,
  mergeAndRankSearchWorks,
  tokenizeSearchQuery,
} from "../utils/searchHelpers";
import {
  buildWattpadProxyUrl,
  formatWattpadConnectionError,
  isWattpadNetworkOrTlsError,
  normalizeProxyBaseUrl,
} from "./wattpadProxy";

const WATTPAD_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 11; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";

const STORY_FIELDS = [
  "id",
  "title",
  "createDate",
  "modifyDate",
  "voteCount",
  "readCount",
  "commentCount",
  "language(id,name)",
  "user(name,username,avatar)",
  "description",
  "cover",
  "completed",
  "tags",
  "mature",
  "rating",
  "isPaywalled",
  "paid",
  "sponsored",
  "promoted",
  "numParts",
  "parts(id,title,wordCount,createDate,modifyDate,commentCount,isPaywalled,paid)",
].join(",");

const MAX_STORYTEXT_PAGES = 50;
const DEFAULT_DIRECT_TIMEOUT_MS = 8000;

const WATTPAD_LANGUAGE_NAMES_BY_ID: Readonly<Record<string, string>> = {
  "1": "English",
  "2": "Français",
  "3": "Italiano",
  "4": "Deutsch",
  "5": "Español",
  "6": "Português",
  "7": "Русский",
  "13": "Nederlands",
  "14": "Polski",
  "15": "Română",
  "16": "العربية",
  "17": "עברית",
  "18": "Filipino",
  "19": "Tiếng Việt",
  "20": "Bahasa Indonesia",
  "21": "हिन्दी",
  "22": "Bahasa Melayu",
  "23": "Türkçe",
  "24": "Česky",
  "46": "Українська",
};

const WATTPAD_LANGUAGE_IDS: Readonly<Record<string, string>> = {
  en: "1",
  english: "1",
  fr: "2",
  french: "2",
  "français": "2",
  it: "3",
  italian: "3",
  italiano: "3",
  de: "4",
  german: "4",
  deutsch: "4",
  es: "5",
  spanish: "5",
  "español": "5",
  pt: "6",
  portuguese: "6",
  "português": "6",
  ru: "7",
  russian: "7",
  "русский": "7",
  nl: "13",
  dutch: "13",
  nederlands: "13",
  pl: "14",
  polish: "14",
  polski: "14",
  ro: "15",
  romanian: "15",
  "română": "15",
  ar: "16",
  arabic: "16",
  "العربية": "16",
  he: "17",
  hebrew: "17",
  "עברית": "17",
  tl: "18",
  fil: "18",
  filipino: "18",
  tagalog: "18",
  vi: "19",
  vietnamese: "19",
  "tiếng việt": "19",
  id: "20",
  indonesian: "20",
  "bahasa indonesia": "20",
  hi: "21",
  hindi: "21",
  "हिन्दी": "21",
  ms: "22",
  malay: "22",
  "bahasa melayu": "22",
  tr: "23",
  turkish: "23",
  "türkçe": "23",
  cs: "24",
  czech: "24",
  "česky": "24",
  uk: "46",
  ukrainian: "46",
  "українська": "46",
};

function resolveWattpadLanguageId(raw: string): string | undefined {
  const clean = raw.trim().toLowerCase();
  if (!clean) return undefined;
  const mapped = WATTPAD_LANGUAGE_IDS[clean];
  if (mapped) return mapped;
  if (/^\d+$/.test(clean) && Number(clean) > 0) {
    return clean;
  }
  return undefined;
}

interface RawWattpadUser {
  name?: unknown;
  username?: unknown;
  avatar?: unknown;
}

interface RawWattpadPart {
  id?: unknown;
  title?: unknown;
  wordCount?: unknown;
  createDate?: unknown;
  modifyDate?: unknown;
  commentCount?: unknown;
  isPaywalled?: unknown;
  paid?: unknown;
}

interface RawWattpadStory {
  id?: unknown;
  title?: unknown;
  createDate?: unknown;
  modifyDate?: unknown;
  voteCount?: unknown;
  readCount?: unknown;
  commentCount?: unknown;
  language?: unknown;
  user?: RawWattpadUser;
  description?: unknown;
  cover?: unknown;
  completed?: unknown;
  tags?: unknown;
  mature?: unknown;
  rating?: unknown;
  isPaywalled?: unknown;
  paid?: unknown;
  sponsored?: unknown;
  promoted?: unknown;
  isSponsored?: unknown;
  numParts?: unknown;
  parts?: unknown;
}

interface RawWattpadSearchResponse {
  stories?: unknown;
  nextUrl?: unknown;
  nexturl?: unknown;
  total?: unknown;
}

interface RawWattpadComment {
  id?: unknown;
  body?: unknown;
  text?: unknown;
  created?: unknown;
  createdAt?: unknown;
  createDate?: unknown;
  user?: RawWattpadUser;
  replyCount?: unknown;
}

function asString(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(/,/g, "").trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asBool(value: unknown): boolean {
  return value === true || value === "true" || value === 1;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => asString(entry).trim())
    .filter((entry) => entry.length > 0);
}

function extractLanguage(value: unknown): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed) {
      return WATTPAD_LANGUAGE_NAMES_BY_ID[trimmed] ?? trimmed;
    }
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return WATTPAD_LANGUAGE_NAMES_BY_ID[String(value)] ?? "English";
  }
  if (value && typeof value === "object") {
    const record = value as { name?: unknown; id?: unknown };
    const name = asString(record.name).trim();
    if (name) return name;
    const id = asString(record.id).trim();
    if (id) {
      return WATTPAD_LANGUAGE_NAMES_BY_ID[id] ?? "English";
    }
  }
  return "English";
}

function isRawSponsored(raw: RawWattpadStory): boolean {
  const tags = asStringArray(raw.tags);
  const title = asString(raw.title);
  return isSponsoredItem({
    isSponsored: asBool(raw.sponsored) || asBool(raw.isSponsored),
    promoted: asBool(raw.promoted),
    title,
    tags,
  });
}

async function safeCancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel?.();
  } catch {
    // React Native fetch Response bodies may not support Web Streams cancel().
  }
}

function normalizeWork(raw: RawWattpadStory): UnifiedWork | null {
  if (isRawSponsored(raw)) return null;

  const sourceId = asString(raw.id).trim();
  if (!sourceId) return null;

  const rawParts = Array.isArray(raw.parts) ? (raw.parts as RawWattpadPart[]) : [];
  const chapters: ChapterStub[] = rawParts.map((part, index) => {
    const stub: ChapterStub = {
      id: asString(part.id),
      title: asString(part.title, `Part ${index + 1}`),
      index,
    };
    const wordCount = asNumber(part.wordCount, 0);
    if (wordCount > 0) stub.wordCount = wordCount;
    const publishedAt = asString(part.modifyDate || part.createDate).trim();
    if (publishedAt) stub.publishedAt = publishedAt;
    const commentCount = asNumber(part.commentCount, 0);
    if (commentCount > 0) stub.commentCount = commentCount;
    if (asBool(part.isPaywalled) || asBool(part.paid)) {
      stub.isLocked = true;
    }
    return stub;
  });

  const user = raw.user ?? {};
  const authorName = asString(user.name || user.username, "Unknown");
  const authorId = asString(user.username || user.name, "unknown");
  const avatarUrl = sanitizeMediaUrl(asString(user.avatar) || null) ?? undefined;
  const coverUrl = sanitizeMediaUrl(asString(raw.cover) || null);

  const status: WorkStatus =
    typeof raw.completed === "boolean"
      ? raw.completed
        ? "completed"
        : "ongoing"
      : "unknown";

  const partsCount = chapters.length > 0 ? chapters.length : asNumber(raw.numParts, 0);
  const totalWordCount = chapters.reduce((sum, ch) => sum + (ch.wordCount ?? 0), 0);

  const work: UnifiedWork = {
    id: makeWorkId("wattpad", sourceId),
    source: "wattpad",
    sourceId,
    title: asString(raw.title, "Untitled"),
    author: avatarUrl
      ? { name: authorName, id: authorId, avatarUrl }
      : { name: authorName, id: authorId },
    coverUrl,
    summary: stripHtmlToText(asString(raw.description)),
    status,
    rating: asBool(raw.mature) ? "Mature" : "General",
    language: extractLanguage(raw.language),
    stats: {
      reads: asNumber(raw.readCount, 0),
      votes: asNumber(raw.voteCount, 0),
      parts: partsCount,
      ...(totalWordCount > 0 ? { wordCount: totalWordCount } : {}),
    },
    tags: {
      freeform: asStringArray(raw.tags),
    },
    chapters,
    updatedAt: asString(raw.modifyDate || raw.createDate, new Date().toISOString()),
  };

  if (asBool(raw.isPaywalled) || asBool(raw.paid)) {
    work.isLocked = true;
  }

  return work;
}

export interface WattpadAdapterOptions {
  fetchFn?: FetchLike;
  getProxyBaseUrl?: () => string | undefined;
  onProxyFallbackChange?: (active: boolean) => void;
  directTimeoutMs?: number;
}

export class WattpadAdapter {
  private readonly fetchFn: FetchLike;
  private readonly getProxyBaseUrl?: () => string | undefined;
  private readonly onProxyFallbackChange?: (active: boolean) => void;
  private readonly directTimeoutMs: number;
  private proxyFallbackActive = false;
  private lastProxyBaseUrl: string | undefined;

  constructor(options: WattpadAdapterOptions = {}) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.getProxyBaseUrl = options.getProxyBaseUrl;
    this.onProxyFallbackChange = options.onProxyFallbackChange;
    this.directTimeoutMs = options.directTimeoutMs ?? DEFAULT_DIRECT_TIMEOUT_MS;
  }

  private resolveProxyBaseUrl(): string | undefined {
    const proxyBase = normalizeProxyBaseUrl(this.getProxyBaseUrl?.());
    if (proxyBase !== this.lastProxyBaseUrl) {
      this.lastProxyBaseUrl = proxyBase;
      if (this.proxyFallbackActive) {
        this.proxyFallbackActive = false;
        this.onProxyFallbackChange?.(false);
      }
    }
    return proxyBase;
  }

  isProxyFallbackActive(): boolean {
    const proxyBase = this.resolveProxyBaseUrl();
    return Boolean(proxyBase && this.proxyFallbackActive);
  }

  resetProxyFallback(): void {
    if (this.proxyFallbackActive) {
      this.proxyFallbackActive = false;
      this.onProxyFallbackChange?.(false);
    }
  }

  private activateProxyFallback(): void {
    if (!this.proxyFallbackActive) {
      this.proxyFallbackActive = true;
      this.onProxyFallbackChange?.(true);
    }
  }

  private async fetchWithOptionalTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number,
  ): Promise<Response> {
    if (!timeoutMs || timeoutMs <= 0) {
      return this.fetchFn(url, init);
    }

    const controller = new AbortController();
    const externalSignal = init.signal;
    if (externalSignal?.aborted) {
      controller.abort();
    }
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      return await this.fetchFn(url, { ...init, signal: controller.signal });
    } catch (err) {
      if (timedOut && !externalSignal?.aborted) {
        throw new Error("Wattpad direct connection timed out");
      }
      throw err;
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    }
  }

  private async fetchViaProxy(
    proxyBase: string,
    targetUrl: string,
    headers: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<Response> {
    try {
      return await this.fetchFn(buildWattpadProxyUrl(proxyBase, targetUrl), {
        headers: {
          Accept: headers.Accept ?? "*/*",
        },
        signal,
      });
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
      if (isWattpadNetworkOrTlsError(err)) {
        throw formatWattpadConnectionError(err, true);
      }
      throw err;
    }
  }

  private async fetchWattpad(
    targetUrl: string,
    headers: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<{ response: Response; usedProxy: boolean; proxyBase?: string }> {
    const proxyBase = this.resolveProxyBaseUrl();

    if (proxyBase && this.proxyFallbackActive) {
      const response = await this.fetchViaProxy(
        proxyBase,
        targetUrl,
        headers,
        signal,
      );
      return { response, usedProxy: true, proxyBase };
    }

    try {
      const response = await this.fetchWithOptionalTimeout(
        targetUrl,
        { headers, signal },
        proxyBase ? this.directTimeoutMs : 0,
      );
      return { response, usedProxy: false, proxyBase };
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
      if (isWattpadNetworkOrTlsError(err)) {
        if (proxyBase) {
          const proxyResponse = await this.fetchViaProxy(
            proxyBase,
            targetUrl,
            headers,
            signal,
          );
          this.activateProxyFallback();
          return { response: proxyResponse, usedProxy: true, proxyBase };
        }
        throw formatWattpadConnectionError(err, false);
      }
      throw err;
    }
  }

  private async fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
    const headers = {
      "User-Agent": WATTPAD_USER_AGENT,
      Accept: "application/json",
    };

    let { response, usedProxy, proxyBase } = await this.fetchWattpad(
      url,
      headers,
      signal,
    );

    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    if (!usedProxy && proxyBase && response.ok && contentType.includes("text/html")) {
      await safeCancelBody(response);
      this.activateProxyFallback();
      response = await this.fetchViaProxy(proxyBase, url, headers, signal);
      usedProxy = true;
    }

    if (!response.ok) {
      const retryAfter = parseRetryAfterHeaderSeconds(
        response.headers.get("retry-after"),
      );
      await safeCancelBody(response);
      throw new UpstreamError(
        `Wattpad upstream error (${response.status})`,
        response.status,
        retryAfter,
      );
    }

    try {
      return (await response.json()) as T;
    } catch (err) {
      if (!usedProxy && proxyBase && err instanceof SyntaxError) {
        this.activateProxyFallback();
        const proxyResponse = await this.fetchViaProxy(
          proxyBase,
          url,
          headers,
          signal,
        );
        if (!proxyResponse.ok) {
          const retryAfter = parseRetryAfterHeaderSeconds(
            proxyResponse.headers.get("retry-after"),
          );
          await safeCancelBody(proxyResponse);
          throw new UpstreamError(
            `Wattpad upstream error (${proxyResponse.status})`,
            proxyResponse.status,
            retryAfter,
          );
        }
        return (await proxyResponse.json()) as T;
      }
      throw err;
    }
  }

  async getWork(storyId: string, signal?: AbortSignal): Promise<UnifiedWork> {
    const url = `https://www.wattpad.com/api/v3/stories/${encodeURIComponent(storyId)}?fields=${encodeURIComponent(STORY_FIELDS)}`;
    const raw = await this.fetchJson<RawWattpadStory>(url, signal);
    const work = normalizeWork(raw);
    if (!work) {
      throw new UpstreamError("Wattpad story unavailable", 404);
    }
    return work;
  }

  async getChapter(
    workId: string,
    chapterId: string,
    signal?: AbortSignal,
  ): Promise<UnifiedChapter> {
    // Load story metadata so we have chapter title, index, prev/next pointers, and paid status.
    let work: UnifiedWork | null = null;
    try {
      work = await this.getWork(workId, signal);
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
      // Proceed with direct part text fetch even if metadata lookup fails.
    }

    const foundIndex = work
      ? work.chapters.findIndex((ch) => ch.id === chapterId)
      : -1;
    const chapterIndex = foundIndex >= 0 ? foundIndex : 0;
    const stub = foundIndex >= 0 ? work?.chapters[foundIndex] : undefined;
    const prevChapterId =
      work && foundIndex > 0 ? work.chapters[foundIndex - 1]?.id : undefined;
    const nextChapterId =
      work && foundIndex >= 0 && foundIndex + 1 < work.chapters.length
        ? work.chapters[foundIndex + 1]?.id
        : undefined;

    if (stub?.isLocked) {
      return {
        id: chapterId,
        workId: makeWorkId("wattpad", workId),
        source: "wattpad",
        title: stub.title,
        index: chapterIndex,
        paragraphs: [],
        prevChapterId,
        nextChapterId,
        isLocked: true,
        wordCount: stub.wordCount,
        commentCount: stub.commentCount,
      };
    }

    const htmlPages: string[] = [];
    let previousPageText = "";

    const storytextHeaders = {
      "User-Agent": WATTPAD_USER_AGENT,
      Accept: "text/html,application/json;q=0.9,*/*;q=0.8",
    };

    for (let page = 0; page < MAX_STORYTEXT_PAGES; page++) {
      const textUrl = `https://www.wattpad.com/apiv2/?m=storytext&id=${encodeURIComponent(chapterId)}&page=${page}`;
      let { response, usedProxy, proxyBase } = await this.fetchWattpad(
        textUrl,
        storytextHeaders,
        signal,
      );

      if (response.status === 402 || response.status === 403) {
        await safeCancelBody(response);
        return {
          id: chapterId,
          workId: makeWorkId("wattpad", workId),
          source: "wattpad",
          title: stub?.title ?? `Part ${chapterIndex + 1}`,
          index: chapterIndex,
          paragraphs: [],
          prevChapterId,
          nextChapterId,
          isLocked: true,
        };
      }

      if (response.status === 404 && page > 0) {
        await safeCancelBody(response);
        break;
      }

      if (!response.ok) {
        const retryAfter = parseRetryAfterHeaderSeconds(
          response.headers.get("retry-after"),
        );
        await safeCancelBody(response);
        throw new UpstreamError(
          `Wattpad chapter text error (${response.status})`,
          response.status,
          retryAfter,
        );
      }

      let rawBody = (await response.text()).trim();
      if (!usedProxy && proxyBase && /^\s*(?:<!doctype\s+html|<html\b)/i.test(rawBody)) {
        this.activateProxyFallback();
        response = await this.fetchViaProxy(
          proxyBase,
          textUrl,
          storytextHeaders,
          signal,
        );
        if (response.status === 402 || response.status === 403) {
          await safeCancelBody(response);
          return {
            id: chapterId,
            workId: makeWorkId("wattpad", workId),
            source: "wattpad",
            title: stub?.title ?? `Part ${chapterIndex + 1}`,
            index: chapterIndex,
            paragraphs: [],
            prevChapterId,
            nextChapterId,
            isLocked: true,
          };
        }
        if (response.status === 404 && page > 0) {
          await safeCancelBody(response);
          break;
        }
        if (!response.ok) {
          const retryAfter = parseRetryAfterHeaderSeconds(
            response.headers.get("retry-after"),
          );
          await safeCancelBody(response);
          throw new UpstreamError(
            `Wattpad chapter text error (${response.status})`,
            response.status,
            retryAfter,
          );
        }
        rawBody = (await response.text()).trim();
      }
      if (!rawBody) break;

      let pageHtml = rawBody;
      if (rawBody.startsWith("{")) {
        try {
          const parsed = JSON.parse(rawBody) as { text?: unknown };
          pageHtml = asString(parsed.text).trim();
        } catch {
          // Treat as raw HTML if not valid JSON.
        }
      }

      if (!pageHtml) {
        break;
      }

      if (pageHtml === previousPageText) {
        // Some Wattpad storytext endpoints are 1-indexed (page=0 and page=1 both
        // return page 1), so probe page=2 once before treating repeats as EOF.
        if (page === 1) {
          continue;
        }
        break;
      }

      htmlPages.push(pageHtml);
      previousPageText = pageHtml;
    }

    const combinedHtml = htmlPages.join("\n");
    const paragraphs = splitIntoParagraphs(combinedHtml);

    return {
      id: chapterId,
      workId: makeWorkId("wattpad", workId),
      source: "wattpad",
      title: stub?.title ?? `Part ${chapterIndex + 1}`,
      index: chapterIndex,
      paragraphs,
      prevChapterId,
      nextChapterId,
      wordCount: stub?.wordCount,
      commentCount: stub?.commentCount,
    };
  }

  private async runStoryQuery(
    endpointPath: "/v4/search/stories" | "/v4/stories",
    params: URLSearchParams,
    query: SearchQuery,
    page: number,
    limit: number,
    signal?: AbortSignal,
  ): Promise<SearchResult> {
    const url = `https://api.wattpad.com${endpointPath}?${params.toString()}`;
    const data = await this.fetchJson<RawWattpadSearchResponse>(url, signal);
    const rawStories = Array.isArray(data.stories)
      ? (data.stories as RawWattpadStory[])
      : [];

    const items = rawStories
      .map((story) => normalizeWork(story))
      .filter((work): work is UnifiedWork => work !== null)
      .filter((work) => {
        if (query.wattpad?.freeOnly && work.isLocked) return false;
        if (query.wattpad?.mature === "exclude" && work.rating === "Mature") {
          return false;
        }
        if (query.wattpad?.mature === "only" && work.rating !== "Mature") {
          return false;
        }
        if (query.wattpad?.completedOnly && work.status === "ongoing") {
          return false;
        }
        return true;
      });

    const hasMore =
      Boolean(asString(data.nextUrl || data.nexturl)) ||
      rawStories.length >= limit;
    const total = asNumber(data.total, 0);

    return {
      items,
      page,
      hasMore,
      ...(total > 0 ? { total } : {}),
    };
  }

  private buildSearchParams(
    query: SearchQuery,
    opts: {
      limit: number;
      offset: number;
      trimmedQuery: string;
      cleanTag: string;
      isKeywordSearch: boolean;
    },
  ): URLSearchParams {
    const params = new URLSearchParams({
      limit: String(opts.limit),
      offset: String(opts.offset),
      fields: `stories(${STORY_FIELDS}),nextUrl,total`,
    });

    if (opts.trimmedQuery) {
      params.set("query", opts.trimmedQuery);
    }
    if (opts.cleanTag) {
      params.set("tag", opts.cleanTag);
    }

    switch (query.sort) {
      case "new":
      case "updated":
        params.set("filter", "new");
        break;
      case "votes":
        params.set("filter", "hot");
        params.set("order", "votes");
        break;
      case "reads":
        params.set("filter", "hot");
        params.set("order", "reads");
        break;
      case "words":
        params.set("filter", "hot");
        params.set("order", "length");
        break;
      case "hot":
        params.set("filter", "hot");
        break;
      case "relevance":
      default:
        // Only default to "hot" when browsing without a keyword query so
        // keyword relevance searches return actual relevance-ranked matches.
        if (!opts.trimmedQuery && !query.wattpad?.completedOnly) {
          params.set("filter", "hot");
        }
        break;
    }

    if (query.wattpad?.completedOnly) {
      params.set("completed", "1");
      if (!params.has("filter")) {
        params.set("filter", "complete");
      }
    }
    if (query.wattpad?.freeOnly) {
      params.set("free", "1");
    }

    if (opts.isKeywordSearch) {
      params.set(
        "mature",
        query.wattpad?.mature === "exclude" ? "false" : "true",
      );
    } else {
      params.set("mature", query.wattpad?.mature === "exclude" ? "0" : "1");
    }

    if (query.wattpad?.language) {
      const langId = resolveWattpadLanguageId(query.wattpad.language);
      if (langId) {
        params.set("language", langId);
      }
    }

    return params;
  }

  async search(query: SearchQuery, signal?: AbortSignal): Promise<SearchResult> {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 40);
    const page = Math.max(query.page ?? 1, 1);
    const offset = (page - 1) * limit;

    const trimmedQuery = query.q?.trim() ?? "";
    const cleanTag = query.tag?.trim().replace(/^#+/, "") ?? "";
    const isKeywordSearch = Boolean(trimmedQuery);

    const params = this.buildSearchParams(query, {
      limit,
      offset,
      trimmedQuery,
      cleanTag,
      isKeywordSearch,
    });

    const primary = await this.runStoryQuery(
      isKeywordSearch ? "/v4/search/stories" : "/v4/stories",
      params,
      query,
      page,
      limit,
      signal,
    );

    // /v4/stories defaults to English when no language is passed, so retry
    // empty tag-only page-1 searches against multi-language /v4/search/stories.
    if (
      !trimmedQuery &&
      cleanTag &&
      !query.wattpad?.language &&
      page === 1 &&
      primary.items.length === 0
    ) {
      const fallbackParams = this.buildSearchParams(query, {
        limit,
        offset,
        trimmedQuery: `#${cleanTag}`,
        cleanTag,
        isKeywordSearch: true,
      });
      const tagFallback = await this.runStoryQuery(
        "/v4/search/stories",
        fallbackParams,
        query,
        page,
        limit,
        signal,
      );
      const fallbackTags = extractRelatedTags(
        tagFallback.items,
        undefined,
        cleanTag,
      );
      return {
        ...tagFallback,
        ...(fallbackTags.length > 0 ? { relatedTags: fallbackTags } : {}),
      };
    }

    if (!isKeywordSearch) {
      if (page === 1 && query.includeRelated !== false) {
        const browseTags = extractRelatedTags(
          primary.items,
          undefined,
          cleanTag,
        );
        if (browseTags.length > 0) {
          return { ...primary, relatedTags: browseTags };
        }
      }
      return primary;
    }

    if (page > 1 || query.includeRelated === false) {
      return primary;
    }

    if (signal?.aborted) {
      const abortErr = new Error("Request aborted");
      abortErr.name = "AbortError";
      throw abortErr;
    }

    const expansionLimit = Math.min(limit, 20);
    const expansionPromises: Array<Promise<SearchResult>> = [];

    // 1. Hot keyword pass: surfaces popular partial/stylized titles missed by relevance-only results.
    if ((!query.sort || query.sort === "relevance") && !query.wattpad?.completedOnly) {
      const hotQuery: SearchQuery = { ...query, sort: "hot" };
      const hotParams = this.buildSearchParams(hotQuery, {
        limit: expansionLimit,
        offset: 0,
        trimmedQuery,
        cleanTag,
        isKeywordSearch: true,
      });
      expansionPromises.push(
        this.runStoryQuery(
          "/v4/search/stories",
          hotParams,
          hotQuery,
          1,
          expansionLimit,
          signal,
        ),
      );
    }

    // 2. Hashtag/tag pass: captures stories indexed primarily by #tag (e.g. #kletka).
    if (!trimmedQuery.startsWith("#") && !cleanTag) {
      const tagSlug = buildWattpadTagSlug(trimmedQuery);
      if (tagSlug) {
        const tagParams = this.buildSearchParams(query, {
          limit: expansionLimit,
          offset: 0,
          trimmedQuery: `#${tagSlug}`,
          cleanTag,
          isKeywordSearch: true,
        });
        expansionPromises.push(
          this.runStoryQuery(
            "/v4/search/stories",
            tagParams,
            query,
            1,
            expansionLimit,
            signal,
          ),
        );
      }
    }

    // 3. Punctuation-cleaned pass: retries stylized inputs like "Kletka | Taekook" as "Kletka Taekook".
    const cleaned = cleanPunctuatedQuery(trimmedQuery);
    if (cleaned && cleaned.toLowerCase() !== trimmedQuery.toLowerCase()) {
      const cleanedParams = this.buildSearchParams(query, {
        limit: expansionLimit,
        offset: 0,
        trimmedQuery: cleaned,
        cleanTag,
        isKeywordSearch: true,
      });
      expansionPromises.push(
        this.runStoryQuery(
          "/v4/search/stories",
          cleanedParams,
          query,
          1,
          expansionLimit,
          signal,
        ),
      );
    }

    const expandedWorks: UnifiedWork[] = [];
    if (expansionPromises.length > 0) {
      const settled = await Promise.allSettled(expansionPromises);
      if (signal?.aborted) {
        const abortErr = new Error("Request aborted");
        abortErr.name = "AbortError";
        throw abortErr;
      }
      for (const entry of settled) {
        if (entry.status === "fulfilled") {
          expandedWorks.push(...entry.value.items);
        }
      }
    }

    const merged = mergeAndRankSearchWorks({
      primary: primary.items,
      expanded: expandedWorks,
      rawQuery: trimmedQuery,
      sort: query.sort,
    });

    let relatedItems = merged.relatedItems;
    let relatedTags = extractRelatedTags(
      [...merged.items, ...relatedItems],
      trimmedQuery,
      cleanTag,
    );

    // Pass 3 (conditional, at most 1 call): fetch related stories from the top co-occurring tag
    // or longest token if fewer than 6 related works were discovered so far.
    if (relatedItems.length < 6) {
      try {
        const firstTagWithSlug = relatedTags.find(
          (tag) => buildWattpadTagSlug(tag).length > 0,
        );
        const relatedSeedLimit = 12;
        let seedCandidates: UnifiedWork[] = [];

        if (firstTagWithSlug) {
          const slug = buildWattpadTagSlug(firstTagWithSlug);
          const relatedQuery: SearchQuery = { ...query, sort: "hot" };
          const relatedParams = this.buildSearchParams(relatedQuery, {
            limit: relatedSeedLimit,
            offset: 0,
            trimmedQuery: `#${slug}`,
            cleanTag: "",
            isKeywordSearch: true,
          });
          const tagRes = await this.runStoryQuery(
            "/v4/search/stories",
            relatedParams,
            relatedQuery,
            1,
            relatedSeedLimit,
            signal,
          );
          seedCandidates = tagRes.items;
        } else if (merged.items.length === 0) {
          const tokens = tokenizeSearchQuery(trimmedQuery);
          if (tokens.length >= 2) {
            const longest = [...tokens].sort((a, b) => b.length - a.length)[0];
            if (longest && longest.length >= 3) {
              const tokenQuery: SearchQuery = { ...query, sort: "hot" };
              const tokenParams = this.buildSearchParams(tokenQuery, {
                limit: relatedSeedLimit,
                offset: 0,
                trimmedQuery: longest,
                cleanTag,
                isKeywordSearch: true,
              });
              const tokenRes = await this.runStoryQuery(
                "/v4/search/stories",
                tokenParams,
                tokenQuery,
                1,
                relatedSeedLimit,
                signal,
              );
              seedCandidates = tokenRes.items;
            }
          }
        }

        if (seedCandidates.length > 0) {
          const directIds = new Set(merged.items.map((w) => w.id));
          const seenRelated = new Set(relatedItems.map((w) => w.id));
          for (const candidate of seedCandidates) {
            if (relatedItems.length >= 12) break;
            if (!directIds.has(candidate.id) && !seenRelated.has(candidate.id)) {
              seenRelated.add(candidate.id);
              relatedItems.push(candidate);
            }
          }
        }
      } catch (err) {
        if (signal?.aborted) {
          throw err;
        }
        // Keep primary & Pass 2 results intact if related enrichment fails.
      }
    }

    if (relatedTags.length < 6 && relatedItems.length > 0) {
      relatedTags = extractRelatedTags(
        [...merged.items, ...relatedItems],
        trimmedQuery,
        cleanTag,
      );
    }

    return {
      items: merged.items,
      page,
      hasMore: primary.hasMore,
      ...(primary.total !== undefined ? { total: primary.total } : {}),
      ...(relatedItems.length > 0 ? { relatedItems } : {}),
      ...(relatedTags.length > 0 ? { relatedTags } : {}),
    };
  }

  async discover(signal?: AbortSignal): Promise<DiscoverResponse> {
    const [hotSettled, newSettled] = await Promise.allSettled([
      this.search({ source: "wattpad", sort: "hot", limit: 20, page: 1 }, signal),
      this.search({ source: "wattpad", sort: "new", limit: 16, page: 1 }, signal),
    ]);

    if (signal?.aborted) {
      if (
        hotSettled.status === "rejected" &&
        hotSettled.reason instanceof Error &&
        hotSettled.reason.name === "AbortError"
      ) {
        throw hotSettled.reason;
      }
      if (
        newSettled.status === "rejected" &&
        newSettled.reason instanceof Error &&
        newSettled.reason.name === "AbortError"
      ) {
        throw newSettled.reason;
      }
      const abortErr = new Error("Request aborted");
      abortErr.name = "AbortError";
      throw abortErr;
    }

    if (hotSettled.status === "rejected" && newSettled.status === "rejected") {
      throw hotSettled.reason;
    }

    const hotItems = hotSettled.status === "fulfilled" ? hotSettled.value.items : [];
    const seenHot = new Set(hotItems.map((item) => item.id));
    const newItems =
      newSettled.status === "fulfilled"
        ? newSettled.value.items.filter((item) => !seenHot.has(item.id))
        : [];

    const featured = (hotItems.length > 0 ? hotItems : newItems).slice(0, 5);
    const completed = [...hotItems, ...newItems].filter(
      (item) => item.status === "completed",
    );

    const shelves = [];
    if (hotItems.length > 0) {
      shelves.push({
        id: "wp-hot",
        title: "Hot on Wattpad",
        source: "wattpad" as const,
        items: hotItems,
      });
    }
    if (newItems.length > 0) {
      shelves.push({
        id: "wp-new",
        title: "Fresh & Rising on Wattpad",
        source: "wattpad" as const,
        items: newItems,
      });
    }
    if (completed.length >= 2 || (newItems.length === 0 && completed.length > 0)) {
      shelves.push({
        id: "wp-completed",
        title: "Completed on Wattpad",
        source: "wattpad" as const,
        items: completed,
      });
    }

    return { featured, shelves };
  }

  async getComments(
    _workId: string,
    chapterId: string,
    paragraphId?: string,
    signal?: AbortSignal,
  ): Promise<UnifiedComment[]> {
    const url = paragraphId
      ? `https://www.wattpad.com/v5/comments/namespaces/parts/resources/${encodeURIComponent(chapterId)}/comments?paragraphId=${encodeURIComponent(paragraphId)}&limit=30`
      : `https://www.wattpad.com/api/v3/story_parts/${encodeURIComponent(chapterId)}/comments?limit=30`;

    try {
      const data = await this.fetchJson<{ comments?: unknown }>(url, signal);
      const rawComments = Array.isArray(data.comments)
        ? (data.comments as RawWattpadComment[])
        : [];

      return rawComments
        .map((comment): UnifiedComment | null => {
          const id = asString(comment.id).trim();
          const body = stripHtmlToText(asString(comment.body || comment.text));
          if (!id || !body) return null;

          const user = comment.user ?? {};
          const authorName = asString(user.name || user.username, "Reader");
          const authorId = asString(user.username || user.name, "reader");
          const avatarUrl =
            sanitizeMediaUrl(asString(user.avatar) || null) ?? undefined;

          return {
            id,
            source: "wattpad",
            author: avatarUrl
              ? { name: authorName, id: authorId, avatarUrl }
              : { name: authorName, id: authorId },
            body,
            createdAt: asString(
              comment.createdAt || comment.created || comment.createDate,
              new Date().toISOString(),
            ),
            ...(paragraphId ? { paragraphId } : {}),
            ...(asNumber(comment.replyCount, 0) > 0
              ? { replyCount: asNumber(comment.replyCount, 0) }
              : {}),
          };
        })
        .filter((item): item is UnifiedComment => item !== null);
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
      return [];
    }
  }
}
