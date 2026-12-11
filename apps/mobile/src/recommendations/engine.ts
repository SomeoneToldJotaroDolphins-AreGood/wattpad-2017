import type {
  Ao3Filters,
  SearchSort,
  Source,
  SourceFilter,
  UnifiedWork,
  WattpadFilters,
  WorkId,
  WorkStatus,
} from "@wattpad2017/shared";
import { normalizeProgressFraction } from "../utils/format";
import {
  buildWattpadTagSlug,
  normalizeSearchText,
  tokenizeSearchQuery,
} from "../utils/searchHelpers";

export interface LibrarySignalRecord {
  work: UnifiedWork;
  libraryStatus: "current" | "archive";
  addedAt: number;
  lastReadAt: number | null;
  downloadedChapters: number;
  progress: {
    chapterIndex: number;
    percentComplete: number;
    voted: boolean;
    updatedAt: number;
  } | null;
}

export interface ViewedWorkSignal {
  id: WorkId;
  source: Source;
  title: string;
  authorId: string;
  authorName: string;
  fandoms: string[];
  relationships: string[];
  characters: string[];
  freeform: string[];
  language: string;
  rating?: string;
  status: WorkStatus;
  wordCount?: number;
  viewedAt: number;
}

export interface DismissedWorkSignal {
  id: WorkId;
  source: Source;
  title: string;
  authorId: string;
  fandoms: string[];
  relationships: string[];
  freeform: string[];
  dismissedAt: number;
}

export interface WeightedFeature {
  key: string;
  display: string;
  weight: number;
  sourceWorks: Array<{ id: WorkId; title: string; weight: number }>;
  fromPinned?: boolean;
  fromSearch?: boolean;
  sourceHint?: Source;
}

export interface TasteChip {
  label: string;
  kind: "fandom" | "relationship" | "tag" | "search";
  sourceHint?: Source;
}

export interface UserTasteProfile {
  fandoms: Map<string, WeightedFeature>;
  relationships: Map<string, WeightedFeature>;
  characters: Map<string, WeightedFeature>;
  tags: Map<string, WeightedFeature>;
  authors: Map<string, WeightedFeature>;
  keywords: Map<string, number>;
  negativeFandoms: Map<string, number>;
  negativeRelationships: Map<string, number>;
  negativeTags: Map<string, number>;
  negativeAuthors: Map<string, number>;
  sourceAffinity: { ao3: number; wattpad: number };
  completionPreference: number;
  preferredLanguages: Map<string, number>;
  preferredRatings: Map<string, number>;
  preferredWordCountLog: { mean: number; std: number } | null;
  excludedWorkIds: Set<WorkId>;
  pinnedFandomKeys: Set<string>;
  recentSearches: string[];
  libraryCount: number;
  viewedCount: number;
  signalStrength: "none" | "light" | "rich";
  topTasteChips: TasteChip[];
}

export interface RecommendationSeedQuery {
  id: string;
  source: Source;
  q?: string;
  tag?: string;
  sort: SearchSort;
  page: number;
  limit: number;
  ao3?: Ao3Filters;
  wattpad?: WattpadFilters;
  reasonLabel: string;
}

export interface RecommendedWork {
  work: UnifiedWork;
  score: number;
  reason: string;
  matchedTags: string[];
}

export type RatingBucket = "general" | "teen" | "mature" | "explicit";

const NOISE_TAGS = new Set([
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
  "english",
  "chapter",
  "update",
  "oneshot",
  "short",
]);

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "that",
  "with",
  "this",
  "from",
  "they",
  "have",
  "been",
  "were",
  "will",
  "would",
  "could",
  "should",
  "about",
  "into",
  "over",
  "after",
  "before",
  "when",
  "where",
  "what",
  "which",
  "their",
  "there",
  "then",
  "than",
  "them",
  "these",
  "those",
  "some",
  "more",
  "only",
  "just",
  "like",
  "very",
  "your",
  "you",
  "his",
  "her",
  "hers",
  "him",
  "she",
  "not",
  "but",
  "are",
  "was",
  "can",
  "all",
  "out",
  "one",
  "two",
  "who",
  "how",
  "why",
  "its",
  "our",
  "has",
  "had",
  "did",
  "does",
  "story",
  "chapter",
  "part",
]);

const LANGUAGE_ALIASES: Readonly<Record<string, string>> = {
  en: "en",
  english: "en",
  tr: "tr",
  turkish: "tr",
  turkce: "tr",
  türkçe: "tr",
  es: "es",
  spanish: "es",
  espanol: "es",
  español: "es",
  fr: "fr",
  french: "fr",
  francais: "fr",
  français: "fr",
  de: "de",
  german: "de",
  deutsch: "de",
  pt: "pt",
  portuguese: "pt",
  portugues: "pt",
  português: "pt",
  it: "it",
  italian: "it",
  italiano: "it",
  ru: "ru",
  russian: "ru",
  русский: "ru",
  zh: "zh",
  chinese: "zh",
  中文: "zh",
  ja: "ja",
  japanese: "ja",
  日本語: "ja",
  ko: "ko",
  korean: "ko",
  한국어: "ko",
  id: "id",
  indonesian: "id",
  "bahasa indonesia": "id",
  pl: "pl",
  polish: "pl",
  polski: "pl",
  nl: "nl",
  dutch: "nl",
  nederlands: "nl",
  ar: "ar",
  arabic: "ar",
  uk: "uk",
  ukrainian: "uk",
  vi: "vi",
  vietnamese: "vi",
  ro: "ro",
  romanian: "ro",
  cs: "cs",
  czech: "cs",
  he: "he",
  hebrew: "he",
  hi: "hi",
  hindi: "hi",
  ms: "ms",
  malay: "ms",
  tl: "tl",
  filipino: "tl",
  tagalog: "tl",
};

const COLD_START_WATTPAD_TAGS = [
  "fantasy",
  "romance",
  "mystery",
  "scifi",
  "adventure",
  "paranormal",
];

const MS_PER_DAY = 86_400_000;

export function isNoiseTag(raw: string): boolean {
  const norm = normalizeSearchText(raw);
  if (!norm || norm.length < 2) return true;
  if (NOISE_TAGS.has(norm)) return true;
  const compact = norm.replace(/\s+/g, "");
  return NOISE_TAGS.has(compact);
}

/**
 * Normalizes relationship strings so romantic (`A/B` vs `B/A`) are order-insensitive
 * while keeping romantic (`/`) distinct from platonic (`&`).
 */
export function normalizeRelationshipKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";

  if (trimmed.includes("/")) {
    const parts = trimmed
      .split("/")
      .map((p) => normalizeSearchText(p))
      .filter(Boolean)
      .sort();
    return parts.join("/");
  }

  if (trimmed.includes("&")) {
    const parts = trimmed
      .split("&")
      .map((p) => normalizeSearchText(p))
      .filter(Boolean)
      .sort();
    return parts.join("&");
  }

  return normalizeSearchText(trimmed);
}

export function normalizeLanguageCode(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return "";
  const direct = LANGUAGE_ALIASES[trimmed];
  if (direct) return direct;
  const norm = normalizeSearchText(trimmed);
  return LANGUAGE_ALIASES[norm] ?? norm;
}

export function normalizeRatingBucket(raw?: string): RatingBucket | null {
  if (!raw) return null;
  const norm = normalizeSearchText(raw);
  if (!norm) return null;
  if (norm.includes("explicit")) return "explicit";
  if (norm.includes("mature")) return "mature";
  if (norm.includes("teen")) return "teen";
  if (norm.includes("general")) return "general";
  return null;
}

function stripFandomDisambiguator(raw: string): string {
  return raw
    .replace(/\s*\([^)]*\)\s*$/g, "")
    .replace(/\s+-\s+.*$/g, "")
    .trim();
}

function isDirectWorkReference(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (/^(?:wp|ao3):\S+/i.test(trimmed)) return true;
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (/(?:wattpad\.com|archiveofourown\.org)\//i.test(trimmed)) return true;
  return false;
}

function extractKeywords(text: string): string[] {
  const tokens = tokenizeSearchQuery(text);
  return tokens.filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
}

function addWeightedFeature(
  map: Map<string, WeightedFeature>,
  key: string,
  display: string,
  weight: number,
  options?: {
    sourceWork?: { id: WorkId; title: string; weight: number };
    fromPinned?: boolean;
    fromSearch?: boolean;
    sourceHint?: Source;
  },
): void {
  if (!key || weight <= 0) return;
  const existing = map.get(key);
  if (!existing) {
    map.set(key, {
      key,
      display: display.trim(),
      weight,
      sourceWorks: options?.sourceWork ? [options.sourceWork] : [],
      fromPinned: options?.fromPinned,
      fromSearch: options?.fromSearch,
      sourceHint: options?.sourceHint,
    });
    return;
  }

  existing.weight += weight;
  if (options?.fromPinned) existing.fromPinned = true;
  if (options?.fromSearch) existing.fromSearch = true;
  if (!existing.sourceHint && options?.sourceHint) {
    existing.sourceHint = options.sourceHint;
  }
  if (options?.sourceWork) {
    const sw = options.sourceWork;
    const prev = existing.sourceWorks.find((item) => item.id === sw.id);
    if (prev) {
      prev.weight += sw.weight;
    } else {
      existing.sourceWorks.push(sw);
    }
  }
}

function addNegativeWeight(
  map: Map<string, number>,
  key: string,
  weight: number,
): void {
  if (!key || weight <= 0) return;
  map.set(key, (map.get(key) ?? 0) + weight);
}

function sortFeaturesDesc(map: Map<string, WeightedFeature>): WeightedFeature[] {
  return [...map.values()].sort((a, b) => b.weight - a.weight);
}

function normalizeDistribution(raw: Map<string, number>): Map<string, number> {
  let total = 0;
  for (const v of raw.values()) {
    if (v > 0) total += v;
  }
  const out = new Map<string, number>();
  if (total <= 0) return out;
  for (const [k, v] of raw.entries()) {
    if (v > 0) out.set(k, v / total);
  }
  return out;
}

export interface BuildTasteProfileInput {
  libraryWorks: readonly LibrarySignalRecord[];
  readingListWorkIds?: ReadonlySet<WorkId>;
  pinnedFandoms?: readonly string[];
  recentSearches?: readonly string[];
  recentViews?: readonly ViewedWorkSignal[];
  dismissedWorks?: readonly DismissedWorkSignal[];
  nowMs?: number;
}

export function buildTasteProfile(
  input: BuildTasteProfileInput,
): UserTasteProfile {
  const nowMs = input.nowMs ?? Date.now();
  const fandoms = new Map<string, WeightedFeature>();
  const relationships = new Map<string, WeightedFeature>();
  const characters = new Map<string, WeightedFeature>();
  const tags = new Map<string, WeightedFeature>();
  const authors = new Map<string, WeightedFeature>();
  const keywords = new Map<string, number>();

  const negativeFandoms = new Map<string, number>();
  const negativeRelationships = new Map<string, number>();
  const negativeTags = new Map<string, number>();
  const negativeAuthors = new Map<string, number>();

  const excludedWorkIds = new Set<WorkId>();
  const libraryWorkIds = new Set<WorkId>();
  const dismissedWorkIds = new Set<WorkId>();
  const pinnedFandomKeys = new Set<string>();

  for (const dismissed of input.dismissedWorks ?? []) {
    excludedWorkIds.add(dismissed.id);
    dismissedWorkIds.add(dismissed.id);
    const ageDays = Math.max(0, (nowMs - dismissed.dismissedAt) / MS_PER_DAY);
    const negWeight =
      0.35 * (0.25 + 0.75 * Math.exp((-ageDays * Math.LN2) / 45));

    for (const f of dismissed.fandoms) {
      const key = normalizeSearchText(f);
      if (key) addNegativeWeight(negativeFandoms, key, negWeight);
    }
    for (const r of dismissed.relationships) {
      const key = normalizeRelationshipKey(r);
      if (key) addNegativeWeight(negativeRelationships, key, negWeight);
    }
    for (const t of dismissed.freeform) {
      if (isNoiseTag(t)) continue;
      const key = normalizeSearchText(t);
      if (key) addNegativeWeight(negativeTags, key, negWeight);
    }
    const authorNorm = normalizeSearchText(dismissed.authorId);
    if (authorNorm) {
      addNegativeWeight(
        negativeAuthors,
        `${dismissed.source}:${authorNorm}`,
        negWeight,
      );
    }
  }

  let ao3Weight = 0;
  let wpWeight = 0;
  let completedWeight = 0;
  let totalStatusWeight = 0;
  const rawLangWeights = new Map<string, number>();
  const rawRatingWeights = new Map<string, number>();
  const wordCountLogs: Array<{ logW: number; weight: number }> = [];

  const accumulateWorkSignal = (params: {
    id: WorkId;
    source: Source;
    title: string;
    authorId: string;
    authorName: string;
    fandoms: readonly string[];
    relationships: readonly string[];
    characters: readonly string[];
    freeform: readonly string[];
    categories?: readonly string[];
    summary?: string;
    language: string;
    rating?: string;
    status: WorkStatus;
    wordCount?: number;
    weight: number;
  }) => {
    const w = params.weight;
    if (w <= 0) return;
    const sourceWork = { id: params.id, title: params.title, weight: w };

    if (params.source === "ao3") ao3Weight += w;
    else wpWeight += w;

    if (params.status === "completed") {
      completedWeight += w;
      totalStatusWeight += w;
    } else if (params.status === "ongoing") {
      totalStatusWeight += w;
    }

    const langCode = normalizeLanguageCode(params.language);
    if (langCode) {
      rawLangWeights.set(langCode, (rawLangWeights.get(langCode) ?? 0) + w);
    }

    const ratingBucket = normalizeRatingBucket(params.rating);
    if (ratingBucket) {
      rawRatingWeights.set(
        ratingBucket,
        (rawRatingWeights.get(ratingBucket) ?? 0) + w,
      );
    }

    if (params.wordCount && params.wordCount >= 100) {
      wordCountLogs.push({ logW: Math.log10(params.wordCount), weight: w });
    }

    for (const f of params.fandoms) {
      const key = normalizeSearchText(f);
      if (!key) continue;
      addWeightedFeature(fandoms, key, f, w * 1.15, {
        sourceWork,
        sourceHint: params.source,
      });
    }

    for (const r of params.relationships) {
      const key = normalizeRelationshipKey(r);
      if (!key) continue;
      addWeightedFeature(relationships, key, r, w * 1.25, {
        sourceWork,
        sourceHint: params.source,
      });
    }

    for (const c of params.characters) {
      const key = normalizeSearchText(c);
      if (!key) continue;
      addWeightedFeature(characters, key, c, w * 0.75, {
        sourceWork,
        sourceHint: params.source,
      });
    }

    const combinedTags = [
      ...params.freeform,
      ...(params.categories ?? []),
    ];
    for (const tag of combinedTags) {
      if (isNoiseTag(tag)) continue;
      const key = normalizeSearchText(tag);
      if (!key) continue;
      addWeightedFeature(tags, key, tag, w, {
        sourceWork,
        sourceHint: params.source,
      });
    }

    const authorNorm = normalizeSearchText(params.authorId || params.authorName);
    if (authorNorm) {
      addWeightedFeature(
        authors,
        `${params.source}:${authorNorm}`,
        params.authorName || params.authorId,
        w,
        {
          sourceWork,
          sourceHint: params.source,
        },
      );
    }

    const textForKeywords = `${params.title} ${params.summary ?? ""}`;
    const kwTokens = extractKeywords(textForKeywords);
    const seenKw = new Set<string>();
    for (const kw of kwTokens) {
      if (seenKw.has(kw)) continue;
      seenKw.add(kw);
      keywords.set(kw, (keywords.get(kw) ?? 0) + w * 0.35);
    }
  };

  for (const record of input.libraryWorks) {
    excludedWorkIds.add(record.work.id);
    libraryWorkIds.add(record.work.id);

    const totalParts =
      record.work.stats.parts || record.work.chapters.length;
    const progress = record.progress
      ? normalizeProgressFraction(
          record.progress.percentComplete,
          record.progress.chapterIndex,
          totalParts,
        )
      : 0;

    const inReadingList = input.readingListWorkIds?.has(record.work.id) ?? false;
    const base =
      1.0 +
      1.2 * progress +
      (record.progress?.voted ? 0.9 : 0) +
      (record.downloadedChapters > 0 ? 0.4 : 0) +
      (inReadingList ? 0.5 : 0);

    const archiveMult =
      record.libraryStatus === "archive"
        ? progress >= 0.7
          ? 1.15
          : progress < 0.25
            ? 0.45
            : 0.85
        : 1.0;

    const lastTouch =
      record.lastReadAt ?? record.progress?.updatedAt ?? record.addedAt;
    const ageDays = Math.max(0, (nowMs - lastTouch) / MS_PER_DAY);
    const recency = 0.35 + 0.65 * Math.exp((-ageDays * Math.LN2) / 30);
    const weight = base * archiveMult * recency;

    accumulateWorkSignal({
      id: record.work.id,
      source: record.work.source,
      title: record.work.title,
      authorId: record.work.author.id,
      authorName: record.work.author.name,
      fandoms: record.work.tags.fandoms ?? [],
      relationships: record.work.tags.relationships ?? [],
      characters: record.work.tags.characters ?? [],
      freeform: record.work.tags.freeform,
      categories: record.work.tags.categories,
      summary: record.work.summary,
      language: record.work.language,
      rating: record.work.rating,
      status: record.work.status,
      wordCount: record.work.stats.wordCount,
      weight,
    });
  }

  let effectiveViewedCount = 0;
  for (const view of input.recentViews ?? []) {
    if (libraryWorkIds.has(view.id) || dismissedWorkIds.has(view.id)) {
      continue;
    }
    effectiveViewedCount += 1;
    const ageDays = Math.max(0, (nowMs - view.viewedAt) / MS_PER_DAY);
    const weight = 0.45 * (0.15 + 0.85 * Math.exp((-ageDays * Math.LN2) / 10));

    accumulateWorkSignal({
      id: view.id,
      source: view.source,
      title: view.title,
      authorId: view.authorId,
      authorName: view.authorName,
      fandoms: view.fandoms,
      relationships: view.relationships,
      characters: view.characters,
      freeform: view.freeform,
      language: view.language,
      rating: view.rating,
      status: view.status,
      wordCount: view.wordCount,
      weight,
    });
  }

  const hasReadingOrViewSignals =
    input.libraryWorks.length > 0 || effectiveViewedCount > 0;
  const pinnedWeight = hasReadingOrViewSignals ? 0.75 : 1.0;

  for (const rawFandom of input.pinnedFandoms ?? []) {
    const clean = rawFandom.trim();
    const key = normalizeSearchText(clean);
    if (!clean || !key) continue;
    pinnedFandomKeys.add(key);
    addWeightedFeature(fandoms, key, clean, pinnedWeight, {
      fromPinned: true,
      sourceHint: "ao3",
    });
  }

  const validRecentSearches: string[] = [];
  const rawSearches = input.recentSearches ?? [];
  for (const rawSearch of rawSearches) {
    if (validRecentSearches.length >= 5) break;
    const clean = rawSearch.trim();
    if (!clean || isDirectWorkReference(clean)) continue;
    const idx = validRecentSearches.length;
    validRecentSearches.push(clean);
    const searchWeight = 0.65 * Math.pow(0.8, idx);

    for (const kw of extractKeywords(clean)) {
      keywords.set(kw, (keywords.get(kw) ?? 0) + searchWeight * 0.6);
    }

    if (!isNoiseTag(clean)) {
      const key = normalizeSearchText(clean);
      if (key) {
        addWeightedFeature(tags, key, clean, searchWeight, {
          fromSearch: true,
        });
      }
    }
  }

  const totalSourceWeight = ao3Weight + wpWeight;
  const sourceAffinity =
    totalSourceWeight > 0
      ? {
          ao3: ao3Weight / totalSourceWeight,
          wattpad: wpWeight / totalSourceWeight,
        }
      : { ao3: 0.5, wattpad: 0.5 };

  const completionPreference =
    totalStatusWeight > 0 ? completedWeight / totalStatusWeight : 0.5;

  const preferredLanguages = normalizeDistribution(rawLangWeights);
  const preferredRatings = normalizeDistribution(rawRatingWeights);

  let preferredWordCountLog: { mean: number; std: number } | null = null;
  if (wordCountLogs.length > 0) {
    let wSum = 0;
    let mean = 0;
    for (const entry of wordCountLogs) {
      wSum += entry.weight;
      mean += entry.logW * entry.weight;
    }
    if (wSum > 0) {
      mean /= wSum;
      let variance = 0;
      for (const entry of wordCountLogs) {
        const diff = entry.logW - mean;
        variance += entry.weight * diff * diff;
      }
      variance /= wSum;
      preferredWordCountLog = {
        mean,
        std: Math.max(0.35, Math.sqrt(variance)),
      };
    }
  }

  const signalStrength: UserTasteProfile["signalStrength"] =
    input.libraryWorks.length >= 2
      ? "rich"
      : input.libraryWorks.length === 1 ||
          effectiveViewedCount > 0 ||
          validRecentSearches.length > 0
        ? "light"
        : "none";

  const topTasteChips = buildTopTasteChips({
    fandoms,
    relationships,
    tags,
    validRecentSearches,
  });

  return {
    fandoms,
    relationships,
    characters,
    tags,
    authors,
    keywords,
    negativeFandoms,
    negativeRelationships,
    negativeTags,
    negativeAuthors,
    sourceAffinity,
    completionPreference,
    preferredLanguages,
    preferredRatings,
    preferredWordCountLog,
    excludedWorkIds,
    pinnedFandomKeys,
    recentSearches: validRecentSearches,
    libraryCount: input.libraryWorks.length,
    viewedCount: effectiveViewedCount,
    signalStrength,
    topTasteChips,
  };
}

function buildTopTasteChips(input: {
  fandoms: Map<string, WeightedFeature>;
  relationships: Map<string, WeightedFeature>;
  tags: Map<string, WeightedFeature>;
  validRecentSearches: string[];
}): TasteChip[] {
  const chips: TasteChip[] = [];
  const seenLabels = new Set<string>();

  const pushChip = (chip: TasteChip) => {
    const norm = normalizeSearchText(chip.label);
    if (!norm || seenLabels.has(norm)) return;
    seenLabels.add(norm);
    chips.push(chip);
  };

  const sortedFandoms = sortFeaturesDesc(input.fandoms);
  const nonPinnedFandoms = sortedFandoms.filter((f) => f.sourceWorks.length > 0);
  const pinnedFandoms = sortedFandoms.filter((f) => f.sourceWorks.length === 0);

  for (const f of nonPinnedFandoms.slice(0, 2)) {
    pushChip({ label: f.display, kind: "fandom", sourceHint: "ao3" });
  }

  const sortedRels = sortFeaturesDesc(input.relationships).filter(
    (r) => r.sourceWorks.length > 0,
  );
  for (const r of sortedRels.slice(0, 2)) {
    pushChip({ label: r.display, kind: "relationship", sourceHint: "ao3" });
  }

  const sortedTags = sortFeaturesDesc(input.tags).filter(
    (t) => !t.fromSearch && t.sourceWorks.length > 0,
  );
  for (const t of sortedTags.slice(0, 2)) {
    pushChip({
      label: t.display,
      kind: "tag",
      sourceHint: t.sourceHint,
    });
  }

  if (input.validRecentSearches[0] && chips.length < 6) {
    pushChip({ label: input.validRecentSearches[0], kind: "search" });
  }

  if (chips.length < 4) {
    for (const f of pinnedFandoms) {
      if (chips.length >= 6) break;
      pushChip({ label: f.display, kind: "fandom", sourceHint: "ao3" });
    }
  }

  for (const t of sortedTags.slice(2)) {
    if (chips.length >= 6) break;
    pushChip({ label: t.display, kind: "tag", sourceHint: t.sourceHint });
  }

  return chips.slice(0, 6);
}

const AO3_SEED_SORTS: readonly SearchSort[] = ["votes", "bookmarks", "updated"];
const WATTPAD_SEED_SORTS: readonly SearchSort[] = ["hot", "reads", "new"];

export function planRecommendationQueries(
  profile: UserTasteProfile,
  sourceFilter: SourceFilter,
  refreshSeed = 0,
): RecommendationSeedQuery[] {
  const safeSeed = Math.max(0, Math.floor(refreshSeed));
  const queries: RecommendationSeedQuery[] = [];
  const seenSeedKeys = new Set<string>();

  const tryAddSeed = (seed: RecommendationSeedQuery, dedupKey: string) => {
    if (seenSeedKeys.has(dedupKey)) return false;
    seenSeedKeys.add(dedupKey);
    queries.push(seed);
    return true;
  };

  if (sourceFilter !== "wattpad") {
    const ao3Sorts = [
      AO3_SEED_SORTS[safeSeed % AO3_SEED_SORTS.length]!,
      AO3_SEED_SORTS[(safeSeed + 1) % AO3_SEED_SORTS.length]!,
    ];
    const ao3Page = safeSeed >= 3 ? 2 : 1;

    const allFandoms = sortFeaturesDesc(profile.fandoms);
    const nonOriginalFandoms = allFandoms.filter(
      (f) => f.key !== "original work",
    );
    const usableFandoms =
      nonOriginalFandoms.length > 0 ? nonOriginalFandoms : allFandoms;

    const ao3Candidates: Array<{
      dedupKey: string;
      build: (sort: SearchSort, idx: number) => RecommendationSeedQuery;
    }> = [];

    for (const f of usableFandoms.slice(0, 4)) {
      ao3Candidates.push({
        dedupKey: `ao3:fandom:${f.key}`,
        build: (sort, idx) => ({
          id: `ao3-seed-${idx}-fandom`,
          source: "ao3",
          sort,
          page: ao3Page,
          limit: 20,
          ao3: { fandom: f.display },
          reasonLabel: f.display,
        }),
      });
    }

    for (const r of sortFeaturesDesc(profile.relationships).slice(0, 3)) {
      ao3Candidates.push({
        dedupKey: `ao3:rel:${r.key}`,
        build: (sort, idx) => ({
          id: `ao3-seed-${idx}-rel`,
          source: "ao3",
          sort,
          page: ao3Page,
          limit: 20,
          ao3: { relationships: [r.display] },
          reasonLabel: r.display,
        }),
      });
    }

    const ao3Tags = sortFeaturesDesc(profile.tags).filter(
      (t) => t.sourceHint === "ao3" || !t.sourceHint,
    );
    for (const t of ao3Tags.slice(0, 3)) {
      ao3Candidates.push({
        dedupKey: `ao3:tag:${t.key}`,
        build: (sort, idx) => ({
          id: `ao3-seed-${idx}-tag`,
          source: "ao3",
          tag: t.display,
          sort,
          page: ao3Page,
          limit: 20,
          reasonLabel: t.display,
        }),
      });
    }

    for (const s of profile.recentSearches.slice(0, 2)) {
      ao3Candidates.push({
        dedupKey: `ao3:q:${normalizeSearchText(s)}`,
        build: (sort, idx) => ({
          id: `ao3-seed-${idx}-search`,
          source: "ao3",
          q: s,
          sort,
          page: ao3Page,
          limit: 20,
          reasonLabel: s,
        }),
      });
    }

    let ao3Added = 0;
    if (ao3Candidates.length > 0) {
      const startOffset = safeSeed % ao3Candidates.length;
      for (let i = 0; i < ao3Candidates.length && ao3Added < 2; i++) {
        const candidate =
          ao3Candidates[(startOffset + i) % ao3Candidates.length]!;
        const seed = candidate.build(ao3Sorts[ao3Added]!, ao3Added);
        if (tryAddSeed(seed, candidate.dedupKey)) {
          ao3Added += 1;
        }
      }
    }

    if (ao3Added === 0) {
      tryAddSeed(
        {
          id: "ao3-seed-0-cold",
          source: "ao3",
          sort: ao3Sorts[0]!,
          page: (safeSeed % 3) + 1,
          limit: 20,
          reasonLabel: "Top Kudos on AO3",
        },
        "ao3:cold",
      );
    }
  }

  if (sourceFilter !== "ao3") {
    const wpSorts = [
      WATTPAD_SEED_SORTS[safeSeed % WATTPAD_SEED_SORTS.length]!,
      WATTPAD_SEED_SORTS[(safeSeed + 1) % WATTPAD_SEED_SORTS.length]!,
    ];
    const wpPage = safeSeed >= 3 ? 2 : 1;

    // Only apply a Wattpad language filter when user has >= 2 works with a single
    // non-English dominant language (>= 85% share) so cold-start/English works aren't over-filtered.
    let wpLanguageFilter: string | undefined;
    if (profile.libraryCount + profile.viewedCount >= 2) {
      for (const [langCode, share] of profile.preferredLanguages.entries()) {
        if (share >= 0.85 && langCode !== "en") {
          wpLanguageFilter = langCode;
          break;
        }
      }
    }
    const wpFilters: WattpadFilters | undefined = wpLanguageFilter
      ? { language: wpLanguageFilter }
      : undefined;

    const wpCandidates: Array<{
      dedupKey: string;
      build: (
        sort: SearchSort,
        idx: number,
        limit: number,
      ) => RecommendationSeedQuery;
    }> = [];

    const allTags = sortFeaturesDesc(profile.tags);
    const wpPreferredTags = allTags.filter((t) => t.sourceHint === "wattpad");
    const otherTags = allTags.filter((t) => t.sourceHint !== "wattpad");

    for (const t of [...wpPreferredTags, ...otherTags].slice(0, 5)) {
      if (t.fromSearch) continue;
      const slug = buildWattpadTagSlug(t.display);
      if (!slug) continue;
      wpCandidates.push({
        dedupKey: `wp:tag:${slug}`,
        build: (sort, idx, limit) => ({
          id: `wp-seed-${idx}-tag`,
          source: "wattpad",
          tag: slug,
          sort,
          page: wpPage,
          limit,
          ...(wpFilters ? { wattpad: wpFilters } : {}),
          reasonLabel: t.display,
        }),
      });
    }

    for (const s of profile.recentSearches.slice(0, 2)) {
      const norm = normalizeSearchText(s);
      if (!norm) continue;
      wpCandidates.push({
        dedupKey: `wp:q:${norm}`,
        build: (sort, idx, limit) => ({
          id: `wp-seed-${idx}-search`,
          source: "wattpad",
          q: s,
          sort,
          page: wpPage,
          limit,
          ...(wpFilters ? { wattpad: wpFilters } : {}),
          reasonLabel: s,
        }),
      });
    }

    for (const f of sortFeaturesDesc(profile.fandoms).slice(0, 3)) {
      if (f.key === "original work") continue;
      const shortName = stripFandomDisambiguator(f.display);
      const slug = buildWattpadTagSlug(shortName);
      if (!shortName || !slug) continue;
      wpCandidates.push({
        dedupKey: `wp:tag:${slug}`,
        build: (sort, idx, limit) => ({
          id: `wp-seed-${idx}-fandom`,
          source: "wattpad",
          tag: slug,
          sort,
          page: wpPage,
          limit,
          ...(wpFilters ? { wattpad: wpFilters } : {}),
          reasonLabel: shortName,
        }),
      });
    }

    if (wpCandidates.length < 2) {
      for (let i = 0; i < COLD_START_WATTPAD_TAGS.length; i++) {
        const tag =
          COLD_START_WATTPAD_TAGS[
            (safeSeed + i) % COLD_START_WATTPAD_TAGS.length
          ]!;
        wpCandidates.push({
          dedupKey: `wp:tag:${tag}`,
          build: (sort, idx, limit) => ({
            id: `wp-seed-${idx}-cold`,
            source: "wattpad",
            tag,
            sort,
            page: wpPage,
            limit,
            ...(wpFilters ? { wattpad: wpFilters } : {}),
            reasonLabel: tag,
          }),
        });
      }
    }

    let wpAdded = 0;
    const startOffset =
      wpCandidates.length > 0 ? safeSeed % wpCandidates.length : 0;
    for (let i = 0; i < wpCandidates.length && wpAdded < 2; i++) {
      const candidate =
        wpCandidates[(startOffset + i) % wpCandidates.length]!;
      const limit = wpAdded === 0 ? 20 : 16;
      const seed = candidate.build(wpSorts[wpAdded]!, wpAdded, limit);
      if (tryAddSeed(seed, candidate.dedupKey)) {
        wpAdded += 1;
      }
    }
  }

  return queries;
}

function deterministicJitter(workId: string, refreshSeed: number): number {
  if (refreshSeed <= 0) return 0;
  const input = `${workId}:${refreshSeed}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const unit = (hash >>> 0) / 0xffffffff; // 0..1
  return (unit * 2 - 1) * 0.18;
}

function truncateLabel(raw: string, maxLen: number): string {
  const clean = raw.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function workRichnessScore(work: UnifiedWork): number {
  return (
    (work.tags.fandoms?.length ?? 0) +
    (work.tags.relationships?.length ?? 0) +
    work.tags.freeform.length +
    (work.summary ? 1 : 0)
  );
}

interface ScoredCandidate {
  work: UnifiedWork;
  baseScore: number;
  reason: string;
  matchedTags: string[];
  primaryFandomKey: string;
  authorKey: string;
}

export interface RankRecommendationsInput {
  candidates: readonly UnifiedWork[];
  profile: UserTasteProfile;
  sourceFilter: SourceFilter;
  limit?: number;
  refreshSeed?: number;
  nowMs?: number;
}

export function rankRecommendations(
  input: RankRecommendationsInput,
): RecommendedWork[] {
  const {
    candidates,
    profile,
    sourceFilter,
    limit = 16,
    refreshSeed = 0,
    nowMs = Date.now(),
  } = input;

  if (limit <= 0 || candidates.length === 0) return [];

  // Deduplicate candidates, keeping richer metadata if the same work appears twice.
  const deduped = new Map<WorkId, UnifiedWork>();
  for (const work of candidates) {
    if (work.isLocked) continue;
    if (profile.excludedWorkIds.has(work.id)) continue;
    if (sourceFilter !== "all" && work.source !== sourceFilter) continue;

    const existing = deduped.get(work.id);
    if (!existing || workRichnessScore(work) > workRichnessScore(existing)) {
      deduped.set(work.id, work);
    }
  }

  if (deduped.size === 0) return [];

  const scored: ScoredCandidate[] = [];
  const hasLanguageHistory = profile.preferredLanguages.size > 0;
  const knownWorkCount = profile.libraryCount + profile.viewedCount;

  for (const work of deduped.values()) {
    const workContributions = new Map<string, { title: string; weight: number }>();
    const recordFeatureSourceContribution = (
      feat: WeightedFeature,
      contrib: number,
    ) => {
      if (feat.sourceWorks.length === 0 || contrib <= 0) return;
      let totalSourceW = 0;
      for (const sw of feat.sourceWorks) totalSourceW += sw.weight;
      if (totalSourceW <= 0) return;
      for (const sw of feat.sourceWorks) {
        const share = (sw.weight / totalSourceW) * contrib;
        const prev = workContributions.get(sw.id);
        if (prev) prev.weight += share;
        else workContributions.set(sw.id, { title: sw.title, weight: share });
      }
    };

    const matchedTagLabels: Array<{ label: string; score: number }> = [];
    let bestPinnedFandom: { label: string; score: number } | null = null;
    let bestSearchTag: { label: string; score: number } | null = null;
    let bestMatchedRel: { label: string; score: number } | null = null;
    let bestMatchedFandomOrTag: { label: string; score: number } | null = null;

    // 1. Fandom affinity (0..3.2)
    let fandomRaw = 0;
    const seenFandomKeys = new Set<string>();
    for (const f of work.tags.fandoms ?? []) {
      const key = normalizeSearchText(f);
      if (!key || seenFandomKeys.has(key)) continue;
      seenFandomKeys.add(key);
      const feat = profile.fandoms.get(key);
      if (feat) {
        const contrib = Math.min(1.6, feat.weight);
        fandomRaw += contrib;
        recordFeatureSourceContribution(feat, contrib);
        matchedTagLabels.push({ label: f, score: contrib });
        if (feat.fromPinned && feat.sourceWorks.length === 0) {
          if (!bestPinnedFandom || contrib > bestPinnedFandom.score) {
            bestPinnedFandom = { label: f, score: contrib };
          }
        }
        if (!bestMatchedFandomOrTag || contrib > bestMatchedFandomOrTag.score) {
          bestMatchedFandomOrTag = { label: f, score: contrib };
        }
      }
    }

    // Cross-platform fandom check for Wattpad freeform tags / title
    if (work.source === "wattpad" && profile.fandoms.size > 0) {
      const candidateTagNorms = new Set(
        work.tags.freeform.map((t) => normalizeSearchText(t)).filter(Boolean),
      );
      const candidateTagSlugs = new Set(
        work.tags.freeform.map((t) => buildWattpadTagSlug(t)).filter(Boolean),
      );
      const titleNorm = normalizeSearchText(work.title);

      for (const feat of profile.fandoms.values()) {
        if (feat.key === "original work" || seenFandomKeys.has(feat.key)) continue;
        const shortBase = normalizeSearchText(
          stripFandomDisambiguator(feat.display),
        );
        const shortSlug = buildWattpadTagSlug(
          stripFandomDisambiguator(feat.display),
        );
        if (!shortBase || shortBase.length < 3) continue;

        if (
          candidateTagNorms.has(shortBase) ||
          (shortSlug && candidateTagSlugs.has(shortSlug)) ||
          (shortBase.includes(" ") && titleNorm.includes(shortBase))
        ) {
          seenFandomKeys.add(feat.key);
          const contrib = Math.min(1.3, feat.weight * 0.85);
          fandomRaw += contrib;
          recordFeatureSourceContribution(feat, contrib);
          const displayLabel = stripFandomDisambiguator(feat.display);
          matchedTagLabels.push({ label: displayLabel, score: contrib });
          if (feat.fromPinned && feat.sourceWorks.length === 0) {
            if (!bestPinnedFandom || contrib > bestPinnedFandom.score) {
              bestPinnedFandom = { label: displayLabel, score: contrib };
            }
          }
          if (!bestMatchedFandomOrTag || contrib > bestMatchedFandomOrTag.score) {
            bestMatchedFandomOrTag = { label: displayLabel, score: contrib };
          }
        }
      }
    }
    const fandomScore = Math.min(3.2, 3.2 * (1 - Math.exp(-fandomRaw * 0.65)));

    // 2. Relationship affinity (0..3.5)
    let relRaw = 0;
    const seenRelKeys = new Set<string>();
    for (const r of work.tags.relationships ?? []) {
      const key = normalizeRelationshipKey(r);
      if (!key || seenRelKeys.has(key)) continue;
      seenRelKeys.add(key);
      const feat = profile.relationships.get(key);
      if (feat) {
        const contrib = Math.min(2.0, feat.weight);
        relRaw += contrib;
        recordFeatureSourceContribution(feat, contrib * 1.15);
        matchedTagLabels.push({ label: r, score: contrib * 1.15 });
        if (!bestMatchedRel || contrib > bestMatchedRel.score) {
          bestMatchedRel = { label: r, score: contrib };
        }
      }
    }
    const relScore = Math.min(3.5, 3.5 * (1 - Math.exp(-relRaw * 0.7)));

    // 3. Character affinity (0..1.8)
    let charRaw = 0;
    const seenCharKeys = new Set<string>();
    for (const c of work.tags.characters ?? []) {
      const key = normalizeSearchText(c);
      if (!key || seenCharKeys.has(key)) continue;
      seenCharKeys.add(key);
      const feat = profile.characters.get(key);
      if (feat) {
        const contrib = Math.min(1.0, feat.weight);
        charRaw += contrib;
        recordFeatureSourceContribution(feat, contrib * 0.7);
      }
    }
    const charScore = Math.min(1.8, 1.8 * (1 - Math.exp(-charRaw * 0.7)));

    // 4. Tag/trope affinity (0..2.8)
    let tagRaw = 0;
    const seenTagKeys = new Set<string>();
    const candidateTagList = [
      ...work.tags.freeform,
      ...(work.tags.categories ?? []),
    ];
    for (const t of candidateTagList) {
      if (isNoiseTag(t)) continue;
      const key = normalizeSearchText(t);
      if (!key || seenTagKeys.has(key)) continue;
      seenTagKeys.add(key);
      const feat = profile.tags.get(key);
      if (feat) {
        const contrib = Math.min(1.4, feat.weight);
        tagRaw += contrib;
        recordFeatureSourceContribution(feat, contrib);
        matchedTagLabels.push({ label: t, score: contrib });
        if (feat.fromSearch && feat.sourceWorks.length === 0) {
          if (!bestSearchTag || contrib > bestSearchTag.score) {
            bestSearchTag = { label: feat.display, score: contrib };
          }
        }
        if (!bestMatchedFandomOrTag || contrib > bestMatchedFandomOrTag.score) {
          bestMatchedFandomOrTag = { label: t, score: contrib };
        }
      }
    }
    const tagScore = Math.min(2.8, 2.8 * (1 - Math.exp(-tagRaw * 0.55)));

    // 5. Author affinity (0..2.2)
    const authorNorm = normalizeSearchText(work.author.id || work.author.name);
    const authorKey = `${work.source}:${authorNorm}`;
    const authorFeat = authorNorm ? profile.authors.get(authorKey) : undefined;
    const authorScore = authorFeat
      ? Math.min(2.2, 1.1 + authorFeat.weight * 0.55)
      : 0;
    if (authorFeat) {
      recordFeatureSourceContribution(authorFeat, authorScore);
    }

    // 6. Keyword similarity (0..1.5)
    let kwRaw = 0;
    const candKeywords = new Set(
      extractKeywords(`${work.title} ${work.summary}`),
    );
    for (const kw of candKeywords) {
      const kwWeight = profile.keywords.get(kw);
      if (kwWeight) {
        kwRaw += Math.min(0.6, kwWeight);
      }
    }
    const keywordScore = Math.min(1.5, 1.5 * (1 - Math.exp(-kwRaw * 0.6)));

    // 7. Quality & popularity prior (0..1.4)
    const votes = Math.max(0, work.stats.votes);
    const reads = Math.max(0, work.stats.reads);
    const voteLogScore = Math.min(1, Math.log10(1 + votes) / 4.5);
    const ratioScore =
      reads > 50 ? Math.min(1, votes / reads / 0.12) : 0.4;
    const qualityScore = 0.85 * voteLogScore + 0.55 * ratioScore;

    // 8. Structural preferences
    let structuralScore = 0;
    if (profile.completionPreference >= 0.65 && work.status === "completed") {
      structuralScore += 0.4;
    }

    if (
      profile.preferredWordCountLog &&
      work.stats.wordCount &&
      work.stats.wordCount >= 100
    ) {
      const logW = Math.log10(work.stats.wordCount);
      const diff =
        (logW - profile.preferredWordCountLog.mean) /
        Math.max(profile.preferredWordCountLog.std, 0.35);
      structuralScore += 0.35 * Math.exp(-0.5 * diff * diff);
    }

    const candLang = normalizeLanguageCode(work.language);
    if (hasLanguageHistory && candLang) {
      const langShare = profile.preferredLanguages.get(candLang) ?? 0;
      if (langShare > 0) {
        structuralScore += 0.45 * Math.min(1, langShare * 1.4);
      } else if (knownWorkCount >= 2) {
        structuralScore -= 0.6;
      }
    }

    const candRating = normalizeRatingBucket(work.rating);
    if (candRating) {
      const ratingShare = profile.preferredRatings.get(candRating) ?? 0;
      if (ratingShare >= 0.25) {
        structuralScore += 0.25;
      }
    }

    const parsedUpdated = Date.parse(work.updatedAt);
    if (Number.isFinite(parsedUpdated)) {
      const ageDays = (nowMs - parsedUpdated) / MS_PER_DAY;
      if (ageDays >= -1 && ageDays <= 90) {
        structuralScore += 0.2;
      }
    }

    // 9. Source affinity (0..0.35 when sourceFilter === "all")
    const sourceScore =
      sourceFilter === "all"
        ? 0.35 * profile.sourceAffinity[work.source]
        : 0;

    // 10. Negative feedback penalty (capped at 1.6)
    let negRaw = 0;
    for (const f of seenFandomKeys) {
      negRaw += profile.negativeFandoms.get(f) ?? 0;
    }
    for (const r of seenRelKeys) {
      negRaw += (profile.negativeRelationships.get(r) ?? 0) * 1.2;
    }
    for (const t of seenTagKeys) {
      negRaw += profile.negativeTags.get(t) ?? 0;
    }
    if (authorNorm) {
      negRaw += (profile.negativeAuthors.get(authorKey) ?? 0) * 1.5;
    }
    const negativePenalty = Math.min(1.6, negRaw);

    const jitter = deterministicJitter(work.id, refreshSeed);

    const baseScore =
      fandomScore +
      relScore +
      charScore +
      tagScore +
      authorScore +
      keywordScore +
      qualityScore +
      structuralScore +
      sourceScore -
      negativePenalty +
      jitter;

    // Build matched tags list (up to 3 unique, highest scoring first)
    matchedTagLabels.sort((a, b) => b.score - a.score);
    const matchedTags: string[] = [];
    const seenDisplay = new Set<string>();
    for (const entry of matchedTagLabels) {
      const norm = normalizeSearchText(entry.label);
      if (!norm || seenDisplay.has(norm)) continue;
      seenDisplay.add(norm);
      matchedTags.push(entry.label);
      if (matchedTags.length >= 3) break;
    }

    // Build explainable reason
    let topSourceWork: { title: string; weight: number } | null = null;
    for (const sw of workContributions.values()) {
      if (!topSourceWork || sw.weight > topSourceWork.weight) {
        topSourceWork = sw;
      }
    }

    let reason: string;
    if (authorScore > 0) {
      reason = `More by ${work.author.name}`;
    } else if (topSourceWork && topSourceWork.weight >= 0.75) {
      reason = `Because you read "${truncateLabel(topSourceWork.title, 32)}"`;
    } else if (bestMatchedRel) {
      if (matchedTags.length >= 2 && matchedTags[1] !== bestMatchedRel.label) {
        reason = `Matches ${truncateLabel(bestMatchedRel.label, 24)} • ${truncateLabel(matchedTags[1]!, 20)}`;
      } else {
        reason = `Matches ${truncateLabel(bestMatchedRel.label, 34)}`;
      }
    } else if (
      matchedTags.length >= 2 &&
      !bestPinnedFandom &&
      !bestSearchTag
    ) {
      reason = `Matches ${truncateLabel(matchedTags[0]!, 22)} • ${truncateLabel(matchedTags[1]!, 22)}`;
    } else if (bestPinnedFandom && !topSourceWork) {
      reason = `From your pinned fandom: ${truncateLabel(bestPinnedFandom.label, 28)}`;
    } else if (bestSearchTag && !topSourceWork) {
      reason = `Based on your search "${truncateLabel(bestSearchTag.label, 24)}"`;
    } else if (bestMatchedFandomOrTag) {
      reason = `Matches ${truncateLabel(bestMatchedFandomOrTag.label, 32)}`;
    } else if (profile.recentSearches.length > 0 && keywordScore >= 0.35) {
      reason = `Based on your search "${truncateLabel(profile.recentSearches[0]!, 24)}"`;
    } else {
      const fallbackTag =
        work.tags.fandoms?.[0] ??
        work.tags.freeform.find((t) => !isNoiseTag(t));
      reason = fallbackTag
        ? `Popular in ${truncateLabel(fallbackTag, 28)}`
        : `Top-rated on ${work.source === "ao3" ? "AO3" : "Wattpad"}`;
    }

    const primaryFandomKey =
      normalizeSearchText(work.tags.fandoms?.[0] ?? "") ||
      normalizeSearchText(work.tags.freeform[0] ?? "");

    scored.push({
      work,
      baseScore,
      reason,
      matchedTags,
      primaryFandomKey,
      authorKey,
    });
  }

  // Greedy diversity re-ranking
  const remaining = [...scored].sort((a, b) => b.baseScore - a.baseScore);
  const selected: RecommendedWork[] = [];
  const authorCounts = new Map<string, number>();
  const fandomCounts = new Map<string, number>();

  while (remaining.length > 0 && selected.length < limit) {
    let bestIdx = -1;
    let bestAdjusted = -Infinity;

    const lastTwoSameSource =
      sourceFilter === "all" &&
      selected.length >= 2 &&
      selected[selected.length - 1]!.work.source ===
        selected[selected.length - 2]!.work.source
        ? selected[selected.length - 1]!.work.source
        : null;

    const hasOtherSourceAvailable =
      lastTwoSameSource !== null &&
      remaining.some(
        (c) =>
          c.work.source !== lastTwoSameSource &&
          (authorCounts.get(c.authorKey) ?? 0) < 2,
      );

    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i]!;
      const authorCount = authorCounts.get(candidate.authorKey) ?? 0;
      if (authorCount >= 2) continue;

      let adjusted = candidate.baseScore;
      if (authorCount === 1) {
        adjusted -= 0.65;
      }

      if (candidate.primaryFandomKey) {
        const fCount = fandomCounts.get(candidate.primaryFandomKey) ?? 0;
        adjusted -= 0.25 * fCount;
      }

      if (
        hasOtherSourceAvailable &&
        candidate.work.source === lastTwoSameSource
      ) {
        adjusted -= 0.45;
      }

      if (adjusted > bestAdjusted) {
        bestAdjusted = adjusted;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) break;

    const [picked] = remaining.splice(bestIdx, 1);
    if (!picked) break;

    authorCounts.set(
      picked.authorKey,
      (authorCounts.get(picked.authorKey) ?? 0) + 1,
    );
    if (picked.primaryFandomKey) {
      fandomCounts.set(
        picked.primaryFandomKey,
        (fandomCounts.get(picked.primaryFandomKey) ?? 0) + 1,
      );
    }

    selected.push({
      work: picked.work,
      score: bestAdjusted,
      reason: picked.reason,
      matchedTags: picked.matchedTags,
    });
  }

  return selected;
}
