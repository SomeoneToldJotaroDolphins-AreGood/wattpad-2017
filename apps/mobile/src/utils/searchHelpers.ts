import type { SearchSort, UnifiedWork } from "@wattpad2017/shared";

const GENERIC_META_NOISE_TAGS = new Set([
  "fanfiction",
  "fanfic",
  "story",
  "stories",
  "wattpad",
  "book",
  "books",
  "novel",
  "fiction",
  "random",
  "shortstory",
  "wattys",
  "featured",
  "completed",
  "complete",
  "ongoing",
  "general",
  "original",
  "reading",
]);

/**
 * Normalizes text for case-insensitive, diacritic-insensitive, punctuation-tolerant matching.
 * Folds Turkish dotted/dotless I (`İ` / `ı` -> `i`) before NFD diacritic stripping.
 */
export function normalizeSearchText(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/[İı]/g, "i")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Extracts unique normalized search tokens from a raw query string.
 */
export function tokenizeSearchQuery(raw: string): string[] {
  const norm = normalizeSearchText(raw);
  if (!norm) return [];
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const token of norm.split(" ")) {
    if (token && !seen.has(token)) {
      seen.add(token);
      tokens.push(token);
    }
  }
  return tokens;
}

/**
 * Strips decorative separators (`|`, `/`, `-`, `:`, quotes, brackets, etc.) into single spaces
 * while preserving Unicode letters and original casing.
 */
export function cleanPunctuatedQuery(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/[|/\\\-—–:;•·~*[\](){}"'`«»“”‘’]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Builds a compact lowercase hashtag/tag slug compatible with Wattpad tags
 * (preserving Unicode letters/digits such as Turkish `ş,ğ,ü,ö,ç,ı`).
 */
export function buildWattpadTagSlug(raw: string): string {
  if (!raw) return "";
  return raw
    .trim()
    .replace(/^#+/, "")
    .replace(/İ/g, "i")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * Builds a broader AO3 search query fallback when an initial search is sparse,
 * avoiding interference when the user already wrote Lucene/AO3 operators.
 */
export function buildAo3FallbackQuery(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Preserve explicit Lucene/AO3 query syntax untouched.
  if (
    /[*":]/.test(trimmed) ||
    /\b(?:AND|OR|NOT)\b/.test(trimmed) ||
    /(?:^|\s)-\S/.test(trimmed)
  ) {
    return null;
  }

  const cleaned = cleanPunctuatedQuery(trimmed);
  if (cleaned && cleaned !== trimmed) {
    return cleaned;
  }

  const tokens = tokenizeSearchQuery(trimmed);
  if (tokens.length >= 2) {
    return tokens.slice(0, 4).join(" OR ");
  }

  if (tokens.length === 1 && !/\s/.test(trimmed) && trimmed.length >= 3) {
    return `${trimmed}*`;
  }

  return null;
}

function collectWorkTagStrings(work: UnifiedWork): string[] {
  return [
    ...(work.tags.fandoms ?? []),
    ...(work.tags.relationships ?? []),
    ...(work.tags.characters ?? []),
    ...work.tags.freeform,
  ];
}

function buildHaystackParts(work: UnifiedWork) {
  const normTitle = normalizeSearchText(work.title);
  const titleTokens = normTitle ? normTitle.split(" ").filter(Boolean) : [];
  const normAuthor = normalizeSearchText(
    `${work.author.name} ${work.author.id}`,
  );
  const authorTokens = normAuthor ? normAuthor.split(" ").filter(Boolean) : [];

  const rawTags = collectWorkTagStrings(work);
  const normTags = rawTags
    .map((t) => normalizeSearchText(t))
    .filter(Boolean);
  const tagSlugs = rawTags.map((t) => buildWattpadTagSlug(t)).filter(Boolean);
  const tagTokenSet = new Set<string>();
  for (const nt of normTags) {
    for (const tok of nt.split(" ")) {
      if (tok) tagTokenSet.add(tok);
    }
  }

  const normSummary = normalizeSearchText(work.summary);
  const summaryTokens = normSummary
    ? normSummary.split(" ").filter(Boolean)
    : [];

  const allTokens = new Set<string>([
    ...titleTokens,
    ...authorTokens,
    ...tagTokenSet,
    ...summaryTokens,
  ]);

  return {
    normTitle,
    titleTokens,
    normAuthor,
    authorTokens,
    normTags,
    tagSlugs,
    tagTokenSet,
    normSummary,
    summaryTokens,
    allTokens,
  };
}

/**
 * Returns true if every query token matches the work's title, author, tags, or summary
 * (by whole-token match, prefix match, or substring match in normalized metadata).
 */
export function isDirectQueryMatch(
  work: UnifiedWork,
  rawQuery: string,
): boolean {
  const tokens = tokenizeSearchQuery(rawQuery);
  if (tokens.length === 0) return true;

  const h = buildHaystackParts(work);
  const combinedHaystack = [
    h.normTitle,
    h.normAuthor,
    ...h.normTags,
    h.normSummary,
  ]
    .filter(Boolean)
    .join(" ");

  return tokens.every((qTok) => {
    for (const hTok of h.allTokens) {
      if (hTok === qTok || hTok.startsWith(qTok)) {
        return true;
      }
    }
    return combinedHaystack.includes(qTok);
  });
}

/**
 * Scores a work's relevance against `rawQuery`, heavily prioritizing title matches
 * (so stylized titles like `"Kletka | Taekook"` rank near the top for `"Kletka"`)
 * with an engagement tiebreaker.
 */
export function scoreWorkRelevance(
  work: UnifiedWork,
  rawQuery: string,
): number {
  const normQuery = normalizeSearchText(rawQuery);
  const tokens = tokenizeSearchQuery(rawQuery);
  const engagement =
    Math.log10(
      Math.max(1, work.stats.reads + work.stats.votes * 5 + 1),
    ) * 4;

  if (!normQuery || tokens.length === 0) {
    return engagement;
  }

  const h = buildHaystackParts(work);
  const titleTokenSet = new Set(h.titleTokens);
  const authorTokenSet = new Set(h.authorTokens);
  const summaryTokenSet = new Set(h.summaryTokens);
  const querySlug = buildWattpadTagSlug(rawQuery);

  let score = 0;

  // Title matching
  if (h.normTitle === normQuery) {
    score += 120;
  } else if (h.normTitle.startsWith(`${normQuery} `)) {
    score += 100;
  } else if (h.normTitle.includes(normQuery)) {
    score += 85;
  } else if (tokens.every((t) => titleTokenSet.has(t))) {
    score += 80;
  } else {
    let wholeMatches = 0;
    let prefixMatches = 0;
    for (const t of tokens) {
      if (titleTokenSet.has(t)) {
        wholeMatches += 1;
        prefixMatches += 1;
      } else if (h.titleTokens.some((tt) => tt.startsWith(t))) {
        prefixMatches += 1;
      }
    }
    const wholeRatio = wholeMatches / tokens.length;
    const prefixRatio = prefixMatches / tokens.length;
    score += Math.max(wholeRatio * 55, prefixRatio * 35);
  }

  // Author matching
  if (h.normAuthor && (h.normAuthor === normQuery || h.normAuthor.includes(normQuery))) {
    score += 70;
  } else if (tokens.every((t) => authorTokenSet.has(t))) {
    score += 45;
  }

  // Tag / fandom / relationship / character matching
  const hasExactTag =
    h.normTags.some((t) => t === normQuery) ||
    (querySlug.length > 0 && h.tagSlugs.some((s) => s === querySlug));
  if (hasExactTag) {
    score += 50;
  } else {
    const tagMatchCount = tokens.filter(
      (t) =>
        h.tagTokenSet.has(t) ||
        h.normTags.some((nt) => nt.includes(t)),
    ).length;
    if (tagMatchCount === tokens.length) {
      score += 35;
    } else if (tagMatchCount > 0) {
      score += 20 * (tagMatchCount / tokens.length);
    }
  }

  // Summary matching
  if (h.normSummary && h.normSummary.includes(normQuery)) {
    score += 22;
  } else if (h.normSummary) {
    const summaryMatchCount = tokens.filter(
      (t) => summaryTokenSet.has(t) || h.normSummary.includes(t),
    ).length;
    if (summaryMatchCount > 0) {
      score += 12 * (summaryMatchCount / tokens.length);
    }
  }

  return score + engagement;
}

/**
 * Extracts ranked co-occurring tags from returned works, deduplicating normalized variants
 * and filtering out the active query/tag and generic platform noise tags.
 */
export function extractRelatedTags(
  works: readonly UnifiedWork[],
  rawQuery?: string,
  activeTag?: string,
  limit = 10,
): string[] {
  const excludedNorm = new Set<string>();
  const normQ = rawQuery ? normalizeSearchText(rawQuery) : "";
  const normTag = activeTag ? normalizeSearchText(activeTag) : "";
  const qSlug = rawQuery ? buildWattpadTagSlug(rawQuery) : "";
  const tagSlug = activeTag ? buildWattpadTagSlug(activeTag) : "";

  if (normQ) excludedNorm.add(normQ);
  if (normTag) excludedNorm.add(normTag);

  const counts = new Map<
    string,
    { label: string; count: number; order: number }
  >();
  let orderCounter = 0;

  for (const work of works) {
    const perWorkSeen = new Set<string>();
    const candidates = [
      ...(work.tags.relationships ?? []),
      ...(work.tags.fandoms ?? []),
      ...work.tags.freeform,
    ];

    for (const raw of candidates) {
      const display = raw.trim().replace(/^#+/, "");
      if (!display) continue;
      const norm = normalizeSearchText(display);
      const slug = buildWattpadTagSlug(display);
      if (!norm) continue;
      if (
        excludedNorm.has(norm) ||
        (qSlug && slug === qSlug) ||
        (tagSlug && slug === tagSlug) ||
        GENERIC_META_NOISE_TAGS.has(norm) ||
        GENERIC_META_NOISE_TAGS.has(slug)
      ) {
        continue;
      }
      if (perWorkSeen.has(norm)) continue;
      perWorkSeen.add(norm);

      const existing = counts.get(norm);
      if (existing) {
        existing.count += 1;
        // Prefer mixed/capitalized display label over all-lowercase when available.
        if (
          existing.label === existing.label.toLowerCase() &&
          display !== display.toLowerCase()
        ) {
          existing.label = display;
        }
      } else {
        counts.set(norm, {
          label: display,
          count: 1,
          order: orderCounter++,
        });
      }
    }
  }

  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .slice(0, Math.max(0, limit))
    .map((entry) => entry.label);
}

/**
 * Merges primary and expanded search results, promoting genuine query matches into
 * `items` while placing secondary/topic discoveries into `relatedItems`.
 */
export function mergeAndRankSearchWorks(opts: {
  primary: readonly UnifiedWork[];
  expanded: readonly UnifiedWork[];
  relatedSeed?: readonly UnifiedWork[];
  rawQuery: string;
  sort?: SearchSort;
  maxRelated?: number;
}): { items: UnifiedWork[]; relatedItems: UnifiedWork[] } {
  const maxRelated = opts.maxRelated ?? 12;
  const seenIds = new Set<string>();
  const primaryItems: UnifiedWork[] = [];
  const promotedItems: UnifiedWork[] = [];
  const relatedPool: UnifiedWork[] = [];

  for (const work of opts.primary) {
    if (!seenIds.has(work.id)) {
      seenIds.add(work.id);
      primaryItems.push(work);
    }
  }

  for (const work of opts.expanded) {
    if (seenIds.has(work.id)) continue;
    seenIds.add(work.id);
    if (isDirectQueryMatch(work, opts.rawQuery)) {
      promotedItems.push(work);
    } else {
      relatedPool.push(work);
    }
  }

  for (const work of opts.relatedSeed ?? []) {
    if (seenIds.has(work.id)) continue;
    seenIds.add(work.id);
    relatedPool.push(work);
  }

  const combinedDirect = [...primaryItems, ...promotedItems];
  const sort = opts.sort;

  let sortedItems: UnifiedWork[];
  if (!sort || sort === "relevance") {
    sortedItems = combinedDirect
      .map((work, index) => ({
        work,
        index,
        score: scoreWorkRelevance(work, opts.rawQuery),
      }))
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map((entry) => entry.work);
  } else if (sort === "votes") {
    sortedItems = combinedDirect
      .map((work, index) => ({ work, index }))
      .sort(
        (a, b) => b.work.stats.votes - a.work.stats.votes || a.index - b.index,
      )
      .map((entry) => entry.work);
  } else if (sort === "reads") {
    sortedItems = combinedDirect
      .map((work, index) => ({ work, index }))
      .sort(
        (a, b) => b.work.stats.reads - a.work.stats.reads || a.index - b.index,
      )
      .map((entry) => entry.work);
  } else if (sort === "words") {
    sortedItems = combinedDirect
      .map((work, index) => ({ work, index }))
      .sort(
        (a, b) =>
          (b.work.stats.wordCount ?? 0) - (a.work.stats.wordCount ?? 0) ||
          a.index - b.index,
      )
      .map((entry) => entry.work);
  } else {
    const sortedPromoted = promotedItems
      .map((work, index) => ({
        work,
        index,
        score: scoreWorkRelevance(work, opts.rawQuery),
      }))
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map((entry) => entry.work);
    sortedItems = [...primaryItems, ...sortedPromoted];
  }

  return {
    items: sortedItems,
    relatedItems: relatedPool.slice(0, Math.max(0, maxRelated)),
  };
}
