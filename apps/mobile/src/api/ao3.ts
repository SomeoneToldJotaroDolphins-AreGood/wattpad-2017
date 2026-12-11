import { load as loadHtml } from "cheerio/slim";
import {
  makeWorkId,
  sanitizeHtml,
  sanitizeMediaUrl,
  splitIntoParagraphs,
  stripHtmlToText,
  type Ao3Category,
  type Ao3Rating,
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
import { PoliteRateLimiter } from "./rateLimiter";
import {
  buildAo3FallbackQuery,
  extractRelatedTags,
  mergeAndRankSearchWorks,
} from "../utils/searchHelpers";

type CheerioDoc = ReturnType<typeof loadHtml>;

const AO3_ORIGIN = "https://archiveofourown.org";
const AO3_USER_AGENT =
  "PersonalReader2017/1.0 (+single-user polite client; respectful rate-limiting)";

const AO3_RATING_IDS: Readonly<Record<Ao3Rating, string>> = {
  not_rated: "9",
  general: "10",
  teen: "11",
  mature: "12",
  explicit: "13",
};

const AO3_CATEGORY_IDS: Readonly<Record<Ao3Category, string>> = {
  gen: "21",
  f_m: "22",
  m_m: "23",
  other: "24",
  f_f: "116",
  multi: "2246",
};

const AO3_WARNING_IDS: Readonly<Record<string, string>> = {
  creator_chose_not_to_use: "14",
  no_warnings: "16",
  violence: "17",
  graphic_violence: "17",
  major_death: "18",
  major_character_death: "18",
  noncon: "19",
  rape_noncon: "19",
  underage: "20",
};

function resolveAo3WarningId(value: string): string {
  const trimmed = value.trim();
  return AO3_WARNING_IDS[trimmed] ?? trimmed;
}

/** AO3 tag URL encoding escapes special punctuation before percent-encoding. */
function encodeAo3TagForPath(tag: string): string {
  const escaped = tag
    .trim()
    .replace(/\//g, "*s*")
    .replace(/\./g, "*d*")
    .replace(/&/g, "*a*")
    .replace(/#/g, "*h*")
    .replace(/\?/g, "*q*");
  return encodeURIComponent(escaped);
}

function parseCount(raw: string): number {
  const digits = raw.replace(/[^0-9]/g, "");
  if (!digits) return 0;
  const n = Number.parseInt(digits, 10);
  return Number.isFinite(n) ? n : 0;
}

function parseAo3TotalCount($: CheerioDoc): number | undefined {
  let found: number | undefined;
  $("h3.heading, h2.heading").each((_, el) => {
    if (found !== undefined) return;
    const text = $(el).text().replace(/\s+/g, " ").trim();
    const ofMatch = /\bof\s+([\d,]+)\s+(?:Found|Works)\b/i.exec(text);
    const leadMatch = /^([\d,]+)\s+(?:Found|Works)\b/i.exec(text);
    const rawCount = ofMatch?.[1] ?? leadMatch?.[1];
    if (rawCount) {
      const n = parseCount(rawCount);
      if (n > 0) found = n;
    }
  });
  return found;
}

function parseChapterCounts(raw: string): {
  parts: number;
  expectedParts: number | null;
} {
  const cleaned = raw.trim();
  const match = /^([\d,]+)\s*\/\s*([\d,]+|\?)/.exec(cleaned);
  if (!match) {
    const single = parseCount(cleaned);
    return {
      parts: Math.max(single, 1),
      expectedParts: single > 0 ? single : null,
    };
  }
  const parts = parseCount(match[1] ?? "1");
  const expectedToken = match[2] ?? "?";
  const expectedParts = expectedToken === "?" ? null : parseCount(expectedToken);
  return { parts: Math.max(parts, 1), expectedParts };
}

function deriveStatus(
  parts: number,
  expectedParts: number | null,
  completeHint?: boolean,
): WorkStatus {
  if (completeHint === true) return "completed";
  if (expectedParts !== null && expectedParts > 0) {
    return parts >= expectedParts ? "completed" : "ongoing";
  }
  return completeHint === false ? "ongoing" : "unknown";
}

function buildAo3CookieHeader(
  upstreamCookie?: string,
  includeViewAdult = false,
): string | undefined {
  const cleaned = upstreamCookie?.trim().replace(/[;\s]+$/, "") ?? "";
  if (!includeViewAdult) {
    return cleaned || undefined;
  }
  if (!cleaned) {
    return "view_adult=true";
  }
  if (/(?:^|;\s*)view_adult=/i.test(cleaned)) {
    return cleaned.replace(/(^|;\s*)view_adult=[^;]*/i, "$1view_adult=true");
  }
  return `${cleaned}; view_adult=true`;
}

function extractAo3AdultProceedPath(
  $: CheerioDoc,
  originalPath: string,
): string | null {
  if ($("#workskin").length > 0) return null;
  const href = $('ul.actions a[href*="view_adult=true"]').first().attr("href")?.trim();
  if (!href) return null;
  const hasAdultWarning =
    $("p.caution").length > 0 ||
    /adult content/i.test($("h2.landmark.heading, p.caution, #main").text());
  if (!hasAdultWarning) return null;

  let relativePath: string | null = null;
  if (href.startsWith("/") && !href.startsWith("//")) {
    relativePath = href;
  } else if (href.startsWith(`${AO3_ORIGIN}/`)) {
    relativePath = href.slice(AO3_ORIGIN.length);
  }
  if (!relativePath) return null;

  if (
    originalPath.includes("show_comments=true") &&
    !/[?&]show_comments=/.test(relativePath)
  ) {
    relativePath += `${relativePath.includes("?") ? "&" : "?"}show_comments=true`;
  }
  return relativePath;
}

function isAo3LockedPage($: CheerioDoc): boolean {
  if ($("#workskin").length > 0) return false;
  const noticeText = $(".flash.error, .flash.notice, #main p").text();
  if (
    /only available to registered users/i.test(noticeText) ||
    /don't have permission to access the page you were trying to reach[\s\S]*log in/i.test(
      noticeText,
    )
  ) {
    return true;
  }
  return (
    $("#loginform form").length > 0 ||
    $("form#new_user_session").length > 0 ||
    $("form#new_user").not("#small_login form, #header form").length > 0
  );
}

function isAo3UnrevealedPage($: CheerioDoc): boolean {
  return (
    $("#workskin").length === 0 &&
    /ongoing challenge and will be revealed soon/i.test(
      $("p.notice, #main .notice").text(),
    )
  );
}

function assertAo3WorkDom($: CheerioDoc): void {
  if (
    $("#workskin").length > 0 ||
    $("#chapters").length > 0 ||
    $("h2.title.heading").length > 0
  ) {
    return;
  }
  const flashError = $(".flash.error")
    .first()
    .text()
    .replace(/\s+/g, " ")
    .trim();
  throw new UpstreamError(
    flashError || "AO3 work page was unavailable or could not be parsed.",
    flashError ? 403 : 502,
  );
}

function extractChapterIdFromHref(href: string | undefined): string | undefined {
  if (!href) return undefined;
  const match = /\/chapters\/(\d+)/.exec(href);
  return match?.[1];
}

function normalizeAo3Url(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/")) {
    return `${AO3_ORIGIN}${trimmed}`;
  }
  return trimmed;
}

function extractTags($: CheerioDoc, selector: string): string[] {
  const result: string[] = [];
  $(selector).each((_, el) => {
    const text = $(el).text().trim();
    if (text) result.push(text);
  });
  return result;
}

async function safeCancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel?.();
  } catch {
    // React Native fetch Response bodies may not support Web Streams cancel().
  }
}

export interface Ao3AdapterOptions {
  rateLimiter?: PoliteRateLimiter;
}

export class Ao3Adapter {
  private readonly rateLimiter: PoliteRateLimiter;

  constructor(options: Ao3AdapterOptions = {}) {
    this.rateLimiter = options.rateLimiter ?? new PoliteRateLimiter();
  }

  private async fetchHtml(
    pathOrUrl: string,
    upstreamCookie?: string,
    signal?: AbortSignal,
    includeViewAdult = false,
  ): Promise<string> {
    const url = pathOrUrl.startsWith("http")
      ? pathOrUrl
      : `${AO3_ORIGIN}${pathOrUrl}`;
    const headers: Record<string, string> = {
      "User-Agent": AO3_USER_AGENT,
      Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
    };

    // Send personal AO3 session cookie strictly to archiveofourown.org; never log it.
    const cookieHeader = buildAo3CookieHeader(upstreamCookie, includeViewAdult);
    if (cookieHeader) {
      headers["Cookie"] = cookieHeader;
    }

    const response = await this.rateLimiter.fetchWithBackoff(url, {
      headers,
      credentials: "omit",
      signal,
    });
    if (response.status === 404) {
      await safeCancelBody(response);
      throw new UpstreamError("AO3 resource not found", 404);
    }
    if (!response.ok) {
      const retryAfter = parseRetryAfterHeaderSeconds(
        response.headers.get("retry-after"),
      );
      await safeCancelBody(response);
      throw new UpstreamError(
        `AO3 upstream error (${response.status})`,
        response.status,
        retryAfter,
      );
    }
    return response.text();
  }

  private async fetchWorkPage(
    path: string,
    upstreamCookie?: string,
    signal?: AbortSignal,
  ): Promise<CheerioDoc> {
    const html = await this.fetchHtml(path, upstreamCookie, signal, true);
    const $ = loadHtml(html);
    const proceedPath = extractAo3AdultProceedPath($, path);
    if (!proceedPath) {
      return $;
    }
    const nextHtml = await this.fetchHtml(
      proceedPath,
      upstreamCookie,
      signal,
      true,
    );
    return loadHtml(nextHtml);
  }

  async getWork(
    workId: string,
    upstreamCookie?: string,
    signal?: AbortSignal,
  ): Promise<UnifiedWork> {
    const $ = await this.fetchWorkPage(
      `/works/${encodeURIComponent(workId)}?view_adult=true`,
      upstreamCookie,
      signal,
    );

    if (isAo3LockedPage($)) {
      return {
        id: makeWorkId("ao3", workId),
        source: "ao3",
        sourceId: workId,
        title: "Locked AO3 Work",
        author: { name: "AO3 Archive", id: "ao3" },
        coverUrl: null,
        summary:
          "This work is restricted to registered AO3 users. Add your personal _otwarchive_session cookie in Settings to read it.",
        status: "unknown",
        language: "English",
        stats: { reads: 0, votes: 0, parts: 0 },
        tags: { freeform: [] },
        chapters: [],
        updatedAt: new Date().toISOString(),
        isLocked: true,
      };
    }

    if (isAo3UnrevealedPage($)) {
      return {
        id: makeWorkId("ao3", workId),
        source: "ao3",
        sourceId: workId,
        title: "Mystery Work (Unrevealed)",
        author: { name: "AO3 Archive", id: "ao3" },
        coverUrl: null,
        summary:
          "This work is part of an ongoing AO3 challenge and has not been revealed yet.",
        status: "unknown",
        language: "English",
        stats: { reads: 0, votes: 0, parts: 0 },
        tags: { freeform: [] },
        chapters: [],
        updatedAt: new Date().toISOString(),
        isLocked: true,
      };
    }

    assertAo3WorkDom($);

    const title =
      $("h2.title.heading").first().text().replace(/\s+/g, " ").trim() ||
      "Untitled";
    const authorLinks = $('h3.byline.heading a[rel="author"]');
    const authorNames = authorLinks
      .map((_, el) => $(el).text().trim())
      .get()
      .filter(Boolean);
    const authorName =
      authorNames.join(", ") ||
      $("h3.byline.heading").first().text().trim() ||
      "Anonymous";
    const authorHref = authorLinks.first().attr("href") ?? "";
    const authorIdMatch = /\/users\/([^/]+)/.exec(authorHref);
    const authorId = authorIdMatch?.[1] ?? authorName;

    const hits = parseCount($("dl.stats dd.hits").first().text());
    const kudos = parseCount($("dl.stats dd.kudos").first().text());
    const wordCount = parseCount($("dl.stats dd.words").first().text());
    const { parts, expectedParts } = parseChapterCounts(
      $("dl.stats dd.chapters").first().text(),
    );

    const statusLabel = $("dl.stats dt.status").first().text().trim();
    const completeHint = /completed/i.test(statusLabel)
      ? true
      : /updated/i.test(statusLabel)
        ? false
        : undefined;
    const status = deriveStatus(parts, expectedParts, completeHint);

    const updatedAt =
      $("dl.stats dd.status").first().text().trim() ||
      $("dl.stats dd.published").first().text().trim() ||
      new Date().toISOString();

    const language =
      $("dl.work.meta dd.language").first().text().trim() || "English";
    const rating =
      $("dl.work.meta dd.rating.tags a.tag").first().text().trim() || undefined;

    const summaryHtml =
      $(".preface .summary.module .userstuff").first().html() ?? "";
    const summary = stripHtmlToText(summaryHtml);

    const chapters: ChapterStub[] = [];
    $("select#selected_id option").each((_, el) => {
      const id = ($(el).attr("value") ?? "").trim();
      if (id) {
        const chIdx = chapters.length;
        const chTitle = $(el).text().trim() || `Chapter ${chIdx + 1}`;
        chapters.push({ id, title: chTitle, index: chIdx });
      }
    });

    if (chapters.length === 0) {
      const seenChapterIds = new Set<string>();
      $("#chapters .chapter").each((_, el) => {
        const link = $(el).find('.title a[href*="/chapters/"]').first();
        const chId = extractChapterIdFromHref(link.attr("href"));
        if (!chId || seenChapterIds.has(chId)) return;
        seenChapterIds.add(chId);
        const chIdx = chapters.length;
        const chTitle =
          $(el).find(".title").first().text().replace(/\s+/g, " ").trim() ||
          `Chapter ${chIdx + 1}`;
        chapters.push({ id: chId, title: chTitle, index: chIdx });
      });
    }

    if (chapters.length === 0) {
      chapters.push({
        id: "single",
        title,
        index: 0,
        ...(wordCount > 0 ? { wordCount } : {}),
      });
    }

    const fandoms = extractTags($, "dl.work.meta dd.fandom.tags a.tag");
    const relationships = extractTags(
      $,
      "dl.work.meta dd.relationship.tags a.tag",
    );
    const characters = extractTags($, "dl.work.meta dd.character.tags a.tag");
    const warnings = extractTags($, "dl.work.meta dd.warning.tags a.tag");
    const categories = extractTags($, "dl.work.meta dd.category.tags a.tag");
    const freeform = extractTags($, "dl.work.meta dd.freeform.tags a.tag");

    return {
      id: makeWorkId("ao3", workId),
      source: "ao3",
      sourceId: workId,
      title,
      author: { name: authorName, id: authorId },
      coverUrl: null,
      summary,
      status,
      ...(rating ? { rating } : {}),
      language,
      stats: {
        reads: hits,
        votes: kudos,
        parts: Math.max(parts, chapters.length),
        expectedParts,
        ...(wordCount > 0 ? { wordCount } : {}),
      },
      tags: {
        ...(fandoms.length > 0 ? { fandoms } : {}),
        ...(relationships.length > 0 ? { relationships } : {}),
        ...(characters.length > 0 ? { characters } : {}),
        ...(warnings.length > 0 ? { warnings } : {}),
        ...(categories.length > 0 ? { categories } : {}),
        freeform,
      },
      chapters,
      updatedAt,
    };
  }

  async getChapter(
    workId: string,
    chapterId: string,
    upstreamCookie?: string,
    signal?: AbortSignal,
  ): Promise<UnifiedChapter> {
    const isSingle = chapterId === "single" || chapterId === workId;
    const path = isSingle
      ? `/works/${encodeURIComponent(workId)}?view_adult=true`
      : `/works/${encodeURIComponent(workId)}/chapters/${encodeURIComponent(chapterId)}?view_adult=true`;

    const $ = await this.fetchWorkPage(path, upstreamCookie, signal);

    if (isAo3LockedPage($)) {
      return {
        id: chapterId,
        workId: makeWorkId("ao3", workId),
        source: "ao3",
        title: "Locked AO3 Chapter",
        index: 0,
        paragraphs: [],
        isLocked: true,
      };
    }

    if (isAo3UnrevealedPage($)) {
      return {
        id: chapterId,
        workId: makeWorkId("ao3", workId),
        source: "ao3",
        title: "Mystery Work (Unrevealed)",
        index: 0,
        paragraphs: [],
        isLocked: true,
      };
    }

    assertAo3WorkDom($);

    // Determine chapter index and prev/next navigation from dropdown, entire-work DOM, or nav links.
    const optionIds: string[] = [];
    let selectedIndex = 0;
    $("select#selected_id option").each((_, el) => {
      const val = ($(el).attr("value") ?? "").trim();
      if (val) {
        const optIdx = optionIds.length;
        optionIds.push(val);
        if ($(el).attr("selected") !== undefined || val === chapterId) {
          selectedIndex = optIdx;
        }
      }
    });

    const chapterEls = $("#chapters .chapter").toArray();
    const domChapters = chapterEls.map((el, idx) => {
      const node = $(el);
      const href = node.find('.title a[href*="/chapters/"]').first().attr("href");
      const id = extractChapterIdFromHref(href);
      return { node, id, idx };
    });

    if (optionIds.length === 0 && !isSingle && domChapters.length > 1) {
      const seenDomIds = new Set<string>();
      for (const entry of domChapters) {
        if (!entry.id || seenDomIds.has(entry.id)) continue;
        seenDomIds.add(entry.id);
        const optIdx = optionIds.length;
        optionIds.push(entry.id);
        if (entry.id === chapterId) {
          selectedIndex = optIdx;
        }
      }
    }

    const matchedDomChapter = !isSingle
      ? domChapters.find((entry) => entry.id === chapterId)
      : undefined;
    const targetChapterEl =
      matchedDomChapter?.node ??
      (chapterEls.length > 0 ? $(chapterEls[0]) : null);

    const prevFromNav = extractChapterIdFromHref(
      $("li.chapter.previous a").first().attr("href"),
    );
    const nextFromNav = extractChapterIdFromHref(
      $("li.chapter.next a").first().attr("href"),
    );

    const prevChapterId =
      prevFromNav ?? (selectedIndex > 0 ? optionIds[selectedIndex - 1] : undefined);
    const nextChapterId =
      nextFromNav ??
      (selectedIndex + 1 < optionIds.length
        ? optionIds[selectedIndex + 1]
        : undefined);

    const chapterHeading = (
      targetChapterEl
        ? targetChapterEl.find(".title").first()
        : $("#chapters .chapter .title").first()
    )
      .text()
      .replace(/\s+/g, " ")
      .trim();
    const workTitle =
      $("h2.title.heading").first().text().replace(/\s+/g, " ").trim() ||
      "Untitled";
    const title = chapterHeading || workTitle;

    // Extract start notes separately from chapter prose.
    const startNoteFragments: string[] = [];
    if (selectedIndex === 0 || isSingle) {
      const workStartNotes = $(
        ".preface .notes.module:not(.end) .userstuff",
      )
        .first()
        .html();
      if (workStartNotes) startNoteFragments.push(workStartNotes);
    }
    const chapterStartNotes = (
      targetChapterEl
        ? targetChapterEl.find(".notes.module:not(.end) .userstuff")
        : $("#chapters .chapter .notes.module:not(.end) .userstuff")
    )
      .first()
      .html();
    if (chapterStartNotes) startNoteFragments.push(chapterStartNotes);

    const sanitizedStartNotes = startNoteFragments
      .map((fragment) => sanitizeHtml(fragment))
      .filter((fragment) => fragment.length > 0)
      .join("\n");

    // Extract end notes separately from chapter prose.
    const endNoteFragments: string[] = [];
    const chapterEndNotes = (
      targetChapterEl
        ? targetChapterEl.find(".end.notes.module .userstuff")
        : $("#chapters .chapter .end.notes.module .userstuff")
    )
      .first()
      .html();
    if (chapterEndNotes) endNoteFragments.push(chapterEndNotes);
    if (isSingle || !nextChapterId) {
      const workEndNotes = $(
        ".afterword .end.notes.module .userstuff, #work_endnotes .userstuff",
      )
        .first()
        .html();
      if (workEndNotes && workEndNotes !== chapterEndNotes) {
        endNoteFragments.push(workEndNotes);
      }
    }

    const sanitizedEndNotes = endNoteFragments
      .map((fragment) => sanitizeHtml(fragment))
      .filter((fragment) => fragment.length > 0)
      .join("\n");

    // Extract only the chapter prose container (never notes or summaries).
    let proseHtml = "";
    if (targetChapterEl) {
      const directBody = targetChapterEl.children(".userstuff");
      if (directBody.length > 0) {
        proseHtml = directBody.first().html() ?? "";
      } else {
        targetChapterEl.find(".userstuff").each((_, el) => {
          if (!proseHtml && $(el).closest(".notes, .summary").length === 0) {
            proseHtml = $(el).html() ?? "";
          }
        });
      }
    } else {
      const chapterBodyCandidates = $(
        "#chapters .chapter > .userstuff, #chapters > .userstuff",
      );
      if (chapterBodyCandidates.length > 0) {
        proseHtml = chapterBodyCandidates.first().html() ?? "";
      } else {
        // Fallback: find any .userstuff inside #chapters that is not inside .notes or .summary.
        $("#chapters .userstuff").each((_, el) => {
          if (!proseHtml && $(el).closest(".notes, .summary").length === 0) {
            proseHtml = $(el).html() ?? "";
          }
        });
      }
    }

    const paragraphs = splitIntoParagraphs(proseHtml);
    const kudos = parseCount($("dl.stats dd.kudos").first().text());
    const commentCount = parseCount($("dl.stats dd.comments").first().text());

    return {
      id: chapterId,
      workId: makeWorkId("ao3", workId),
      source: "ao3",
      title,
      index: selectedIndex,
      ...(sanitizedStartNotes ? { startNotes: sanitizedStartNotes } : {}),
      ...(sanitizedEndNotes ? { endNotes: sanitizedEndNotes } : {}),
      paragraphs,
      ...(prevChapterId ? { prevChapterId } : {}),
      ...(nextChapterId ? { nextChapterId } : {}),
      ...(kudos > 0 ? { votes: kudos } : {}),
      ...(commentCount > 0 ? { commentCount } : {}),
    };
  }

  private parseBlurbList($: CheerioDoc): UnifiedWork[] {
    const items: UnifiedWork[] = [];

    $("ol.work.index.group > li.work.blurb, ol.index.group > li.work.blurb").each((_, el) => {
      const card = $(el);
      const idAttr = card.attr("id") ?? "";
      const titleLink = card.find('h4.heading a[href*="/works/"]').first();
      const href = titleLink.attr("href") ?? "";
      const idMatch = /work_(\d+)/.exec(idAttr) ?? /\/works\/(\d+)/.exec(href);
      const sourceId = idMatch?.[1];
      if (!sourceId) return;

      const title = titleLink.text().trim() || "Untitled";
      const authorLinks = card.find('h4.heading a[rel="author"]');
      const authorNames = authorLinks
        .map((__, aEl) => $(aEl).text().trim())
        .get()
        .filter(Boolean);
      const authorName = authorNames.join(", ") || "Anonymous";
      const authorHref = authorLinks.first().attr("href") ?? "";
      const authorId = /\/users\/([^/]+)/.exec(authorHref)?.[1] ?? authorName;

      const fandoms = card
        .find("h5.fandoms a.tag")
        .map((__, tagEl) => $(tagEl).text().trim())
        .get()
        .filter(Boolean);
      const warnings = card
        .find("ul.tags li.warnings a.tag")
        .map((__, tagEl) => $(tagEl).text().trim())
        .get()
        .filter(Boolean);
      const relationships = card
        .find("ul.tags li.relationships a.tag")
        .map((__, tagEl) => $(tagEl).text().trim())
        .get()
        .filter(Boolean);
      const characters = card
        .find("ul.tags li.characters a.tag")
        .map((__, tagEl) => $(tagEl).text().trim())
        .get()
        .filter(Boolean);
      const freeform = card
        .find("ul.tags li.freeforms a.tag")
        .map((__, tagEl) => $(tagEl).text().trim())
        .get()
        .filter(Boolean);

      const rating =
        card.find("ul.required-tags span.rating").first().attr("title")?.trim() ||
        card.find("ul.required-tags span.rating").first().text().trim() ||
        undefined;

      const isCompleteClass =
        card.find("ul.required-tags span.complete-yes").length > 0;
      const isWipClass =
        card.find("ul.required-tags span.complete-no").length > 0;
      const categoryAttr =
        card.find("ul.required-tags span.category").first().attr("title") ?? "";
      const categories = categoryAttr
        .split(",")
        .map((c) => c.trim())
        .filter((c) => c.length > 0 && !/^no category$/i.test(c));

      const hits = parseCount(card.find("dl.stats dd.hits").first().text());
      const kudos = parseCount(card.find("dl.stats dd.kudos").first().text());
      const wordCount = parseCount(card.find("dl.stats dd.words").first().text());
      const { parts, expectedParts } = parseChapterCounts(
        card.find("dl.stats dd.chapters").first().text(),
      );

      const status = deriveStatus(
        parts,
        expectedParts,
        isCompleteClass ? true : isWipClass ? false : undefined,
      );

      const summaryHtml =
        card.find("blockquote.userstuff.summary").first().html() ?? "";
      const language =
        card.find("dl.stats dd.language").first().text().trim() || "English";
      const updatedAt =
        card.find("p.datetime").first().text().trim() || new Date().toISOString();

      items.push({
        id: makeWorkId("ao3", sourceId),
        source: "ao3",
        sourceId,
        title,
        author: { name: authorName, id: authorId },
        coverUrl: null,
        summary: stripHtmlToText(summaryHtml),
        status,
        ...(rating ? { rating } : {}),
        language,
        stats: {
          reads: hits,
          votes: kudos,
          parts,
          expectedParts,
          ...(wordCount > 0 ? { wordCount } : {}),
        },
        tags: {
          ...(fandoms.length > 0 ? { fandoms } : {}),
          ...(relationships.length > 0 ? { relationships } : {}),
          ...(characters.length > 0 ? { characters } : {}),
          ...(warnings.length > 0 ? { warnings } : {}),
          ...(categories.length > 0 ? { categories } : {}),
          freeform,
        },
        chapters: [],
        updatedAt,
      });
    });

    return items;
  }

  async search(
    query: SearchQuery,
    upstreamCookie?: string,
    signal?: AbortSignal,
  ): Promise<SearchResult> {
    const page = Math.max(query.page ?? 1, 1);
    const cleanTag = query.tag?.trim().replace(/^#+/, "") ?? "";
    const hasAdvancedFilters = Boolean(
      query.ao3?.fandom?.trim() ||
        query.ao3?.includeTags?.length ||
        query.ao3?.excludeTags?.length ||
        query.ao3?.relationships?.length ||
        query.ao3?.characters?.length ||
        query.ao3?.categories?.length ||
        query.ao3?.rating ||
        query.ao3?.warnings?.length ||
        query.ao3?.completedOnly ||
        query.ao3?.singleChapter ||
        (query.ao3?.crossover && query.ao3.crossover !== "include") ||
        (query.ao3?.minWords !== undefined && query.ao3.minWords > 0) ||
        (query.ao3?.maxWords !== undefined && query.ao3.maxWords > 0) ||
        query.ao3?.language?.trim() ||
        query.q?.trim() ||
        (query.sort && query.sort !== "relevance" && query.sort !== "updated"),
    );

    const trimmedQuery = query.q?.trim() ?? "";
    const buildSearchUrl = (
      extraQuery?: string,
      includeCleanTag = !extraQuery,
    ): string => {
      const params = new URLSearchParams();
      params.set("commit", "Search");
      params.set("page", String(page));

      const qValue = extraQuery ?? (trimmedQuery || undefined);
      if (qValue) {
        params.set("work_search[query]", qValue);
      }
      if (query.ao3?.fandom?.trim()) {
        params.set("work_search[fandom_names]", query.ao3.fandom.trim());
      }

      // Generic tapped tags can be relationships, characters, warnings, or freeform —
      // AO3's other_tag_names matches all tag categories, while includeTags targets freeform.
      if (cleanTag && includeCleanTag) {
        params.set("work_search[other_tag_names]", cleanTag);
      }
      if (query.ao3?.relationships?.length) {
        const rels = query.ao3.relationships.map((t) => t.trim()).filter(Boolean);
        if (rels.length > 0) {
          params.set("work_search[relationship_names]", rels.join(","));
        }
      }
      if (query.ao3?.characters?.length) {
        const chars = query.ao3.characters.map((t) => t.trim()).filter(Boolean);
        if (chars.length > 0) {
          params.set("work_search[character_names]", chars.join(","));
        }
      }
      if (query.ao3?.includeTags?.length) {
        const freeform = query.ao3.includeTags.map((t) => t.trim()).filter(Boolean);
        if (freeform.length > 0) {
          params.set("work_search[freeform_names]", freeform.join(","));
        }
      }
      if (query.ao3?.excludeTags?.length) {
        const excluded = query.ao3.excludeTags.map((t) => t.trim()).filter(Boolean);
        if (excluded.length > 0) {
          params.set("work_search[excluded_tag_names]", excluded.join(","));
        }
      }
      if (query.ao3?.rating) {
        params.set("work_search[rating_ids]", AO3_RATING_IDS[query.ao3.rating]);
      }
      if (query.ao3?.categories?.length) {
        for (const cat of query.ao3.categories) {
          const catId = AO3_CATEGORY_IDS[cat];
          if (catId) {
            params.append("work_search[category_ids][]", catId);
          }
        }
      }
      if (query.ao3?.warnings?.length) {
        for (const warning of query.ao3.warnings) {
          params.append(
            "work_search[archive_warning_ids][]",
            resolveAo3WarningId(warning),
          );
        }
      }
      if (query.ao3?.completedOnly) {
        params.set("work_search[complete]", "T");
      }
      if (query.ao3?.singleChapter) {
        params.set("work_search[single_chapter]", "1");
      }
      if (query.ao3?.crossover === "exclude") {
        params.set("work_search[crossover]", "F");
      } else if (query.ao3?.crossover === "only") {
        params.set("work_search[crossover]", "T");
      }

      const minW =
        query.ao3?.minWords !== undefined &&
        Number.isFinite(query.ao3.minWords) &&
        query.ao3.minWords > 0
          ? Math.floor(query.ao3.minWords)
          : undefined;
      const maxW =
        query.ao3?.maxWords !== undefined &&
        Number.isFinite(query.ao3.maxWords) &&
        query.ao3.maxWords > 0
          ? Math.floor(query.ao3.maxWords)
          : undefined;
      if (minW && maxW) {
        params.set("work_search[word_count]", `${minW}-${maxW}`);
      } else if (minW) {
        params.set("work_search[word_count]", `>${minW}`);
      } else if (maxW) {
        params.set("work_search[word_count]", `<${maxW}`);
      }

      if (query.ao3?.language?.trim()) {
        params.set("work_search[language_id]", query.ao3.language.trim());
      }

      const sortColumnMap: Partial<
        Record<NonNullable<SearchQuery["sort"]>, string>
      > = {
        votes: "kudos_count",
        hot: "kudos_count",
        bookmarks: "bookmarks_count",
        reads: "hits",
        updated: "revised_at",
        new: "created_at",
        words: "word_count",
        ...(qValue ? { relevance: "_score" } : {}),
      };
      const sortColumn = query.sort ? sortColumnMap[query.sort] : undefined;
      if (sortColumn) {
        params.set("work_search[sort_column]", sortColumn);
        params.set("work_search[sort_direction]", "desc");
      }

      return `/works/search?${params.toString()}`;
    };

    let html: string;
    if (cleanTag && !hasAdvancedFilters) {
      const encodedTag = encodeAo3TagForPath(cleanTag);
      const tagPath = `/tags/${encodedTag}/works?page=${page}`;
      try {
        html = await this.fetchHtml(tagPath, upstreamCookie, signal);
      } catch (err) {
        if (err instanceof UpstreamError && err.status === 404) {
          html = await this.fetchHtml(
            buildSearchUrl(cleanTag),
            upstreamCookie,
            signal,
          );
        } else {
          throw err;
        }
      }
    } else {
      html = await this.fetchHtml(buildSearchUrl(), upstreamCookie, signal);
    }

    const $ = loadHtml(html);
    let items = this.parseBlurbList($);
    const hasMore = $("ol.pagination li.next a").length > 0;
    const total = parseAo3TotalCount($);

    let relatedItems: UnifiedWork[] = [];
    let relatedTags =
      page === 1 && query.includeRelated !== false
        ? extractRelatedTags(items, trimmedQuery, cleanTag)
        : [];

    if (
      page === 1 &&
      trimmedQuery &&
      query.includeRelated !== false &&
      items.length < 5
    ) {
      const fallbackQuery = buildAo3FallbackQuery(trimmedQuery);
      if (fallbackQuery && !signal?.aborted) {
        try {
          const fallbackHtml = await this.fetchHtml(
            buildSearchUrl(fallbackQuery, true),
            upstreamCookie,
            signal,
          );
          const fallbackItems = this.parseBlurbList(loadHtml(fallbackHtml));
          const merged = mergeAndRankSearchWorks({
            primary: items,
            expanded: fallbackItems,
            rawQuery: trimmedQuery,
            sort: query.sort,
          });
          items = merged.items;
          relatedItems = merged.relatedItems;
          relatedTags = extractRelatedTags(
            [...items, ...relatedItems],
            trimmedQuery,
            cleanTag,
          );
        } catch (err) {
          if (signal?.aborted) {
            throw err;
          }
          // Keep primary AO3 results intact if polite fallback fails or is rate-limited.
        }
      }
    }

    return {
      items,
      page,
      hasMore,
      ...(total !== undefined ? { total } : {}),
      ...(relatedItems.length > 0 ? { relatedItems } : {}),
      ...(relatedTags.length > 0 ? { relatedTags } : {}),
    };
  }

  async discover(
    upstreamCookie?: string,
    signal?: AbortSignal,
  ): Promise<DiscoverResponse> {
    // Single polite AO3 request — never send parallel bursts.
    const topKudos = await this.search(
      { source: "ao3", sort: "votes", page: 1 },
      upstreamCookie,
      signal,
    );

    const completed = topKudos.items.filter(
      (item) => item.status === "completed",
    );
    const shelves = [
      {
        id: "ao3-top-kudos",
        title: "Top Kudos on AO3",
        source: "ao3" as const,
        items: topKudos.items,
      },
    ];

    if (completed.length > 0) {
      shelves.push({
        id: "ao3-completed",
        title: "Completed on AO3",
        source: "ao3" as const,
        items: completed,
      });
    }

    return {
      featured: topKudos.items.slice(0, 3),
      shelves,
    };
  }

  async getComments(
    workId: string,
    chapterId: string,
    upstreamCookie?: string,
    signal?: AbortSignal,
  ): Promise<UnifiedComment[]> {
    const isSingle = chapterId === "single" || chapterId === workId;
    const path = isSingle
      ? `/works/${encodeURIComponent(workId)}?show_comments=true&view_adult=true`
      : `/works/${encodeURIComponent(workId)}/chapters/${encodeURIComponent(chapterId)}?show_comments=true&view_adult=true`;

    const $ = await this.fetchWorkPage(path, upstreamCookie, signal);

    const comments: UnifiedComment[] = [];
    $("ol.thread li.comment").each((_, el) => {
      const node = $(el);
      const idAttr = node.attr("id") ?? "";
      const id =
        idAttr.replace(/^comment_/, "") || `ao3-c-${comments.length + 1}`;

      const bylineLink = node.find("h4.heading.byline a").first();
      const authorName =
        bylineLink.text().trim() ||
        node
          .find("h4.heading.byline")
          .first()
          .text()
          .replace(/\s+/g, " ")
          .trim() ||
        "Guest";
      const authorHref = bylineLink.attr("href") ?? "";
      const authorId = /\/users\/([^/]+)/.exec(authorHref)?.[1] ?? authorName;

      // Gracefully handle missing or default AO3 icons.
      const rawIcon = normalizeAo3Url(node.find(".icon img").first().attr("src"));
      const avatarUrl =
        rawIcon && !/icon_user\.png$/i.test(rawIcon)
          ? (sanitizeMediaUrl(rawIcon) ?? undefined)
          : undefined;

      const bodyHtml = node.find("blockquote.userstuff").first().html() ?? "";
      const body = stripHtmlToText(bodyHtml);
      if (!body) return;

      const createdAt =
        node
          .find("span.posted.datetime")
          .first()
          .text()
          .replace(/\s+/g, " ")
          .trim() || new Date().toISOString();

      comments.push({
        id,
        source: "ao3",
        author: avatarUrl
          ? { name: authorName, id: authorId, avatarUrl }
          : { name: authorName, id: authorId },
        body,
        createdAt,
      });
    });

    return comments;
  }
}
