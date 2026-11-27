import { parseWorkId, type WorkId } from "@wattpad2017/shared";

export interface CoverPalette {
  background: string;
  accent: string;
  text: string;
  subtext: string;
  rule: string;
}

/**
 * Muted editorial book-jacket palettes for deterministic AO3 GeneratedCoverCard.
 * Hashed from the work's primary fandom so works in the same fandom share a cohesive tone.
 */
const AO3_EDITORIAL_PALETTES: readonly CoverPalette[] = [
  {
    background: "#2C3E50", // Slate blue
    accent: "#5D7D9A",
    text: "#F5F7FA",
    subtext: "#CBD5E1",
    rule: "rgba(255,255,255,0.28)",
  },
  {
    background: "#1E4D4E", // Deep teal
    accent: "#3B8686",
    text: "#F2FAFA",
    subtext: "#B8D8D8",
    rule: "rgba(255,255,255,0.28)",
  },
  {
    background: "#363333", // Warm charcoal
    accent: "#786F6B",
    text: "#F7F5F4",
    subtext: "#CFCAC7",
    rule: "rgba(255,255,255,0.25)",
  },
  {
    background: "#5C2434", // Muted burgundy
    accent: "#9C465D",
    text: "#FDF4F6",
    subtext: "#E4C4CC",
    rule: "rgba(255,255,255,0.28)",
  },
  {
    background: "#3E4A2F", // Editorial olive
    accent: "#6E8056",
    text: "#F5F7F2",
    subtext: "#CCD5C0",
    rule: "rgba(255,255,255,0.28)",
  },
  {
    background: "#45304F", // Muted plum
    accent: "#7A5A8A",
    text: "#F7F3FA",
    subtext: "#D4C5DC",
    rule: "rgba(255,255,255,0.28)",
  },
  {
    background: "#4D382B", // Espresso brown
    accent: "#8A654F",
    text: "#FAF6F3",
    subtext: "#DECFC5",
    rule: "rgba(255,255,255,0.28)",
  },
  {
    background: "#283B4A", // Midnight steel
    accent: "#4E708A",
    text: "#F2F6F9",
    subtext: "#C2D2DE",
    rule: "rgba(255,255,255,0.28)",
  },
];

/** Deterministic FNV-1a 32-bit hash for stable AO3 cover colors. */
export function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function getAo3CoverPalette(
  fandoms: readonly string[] | undefined,
  fallbackSeed: string,
): CoverPalette {
  const key = (fandoms?.[0]?.trim() || fallbackSeed || "ao3").toLowerCase();
  const idx = hashString(key) % AO3_EDITORIAL_PALETTES.length;
  return AO3_EDITORIAL_PALETTES[idx] ?? AO3_EDITORIAL_PALETTES[0]!;
}

/** Compact 2017-style counters (e.g. 42100 -> "42.1K", 1250000 -> "1.3M"). */
export function formatCompactCount(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "0";
  if (value < 1_000) return String(Math.floor(value));
  if (value < 10_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  if (value < 1_000_000) {
    return `${(value / 1_000).toFixed(value < 100_000 ? 1 : 0).replace(/\.0$/, "")}K`;
  }
  return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

export function formatRelativeTime(isoOrEpoch: string | number, nowMs = Date.now()): string {
  const ts = typeof isoOrEpoch === "number" ? isoOrEpoch : Date.parse(isoOrEpoch);
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  const diffMonth = Math.floor(diffDay / 30);
  if (diffMonth < 12) return `${diffMonth}mo ago`;
  return `${Math.floor(diffMonth / 12)}y ago`;
}

/** Computes clamped 0..1 progress fraction across total chapters. */
export function computeReadingProgress(
  chapterIndex: number | undefined,
  totalParts: number,
): number {
  if (chapterIndex === undefined || totalParts <= 0) return 0;
  const clamped = Math.max(0, Math.min(chapterIndex + 1, totalParts));
  return Math.max(0, Math.min(1, clamped / totalParts));
}

/**
 * Normalizes a saved `percentComplete` (supporting both 0..1 and legacy 0..100 scales)
 * or falls back to `computeReadingProgress` from chapter index and part count.
 */
export function normalizeProgressFraction(
  percentComplete: number | undefined,
  chapterIndex: number | undefined,
  totalParts: number,
): number {
  if (
    percentComplete !== undefined &&
    Number.isFinite(percentComplete) &&
    percentComplete > 0
  ) {
    const normalized = percentComplete > 1 ? percentComplete / 100 : percentComplete;
    return Math.min(1, Math.max(0, normalized));
  }
  return computeReadingProgress(chapterIndex, totalParts);
}

/**
 * Parses a direct Wattpad/AO3 URL or canonical WorkId (`wp:123` / `ao3:456`)
 * from the search bar so users can jump straight to a story.
 */
export function parseDirectWorkInput(raw: string): WorkId | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const parsed = parseWorkId(trimmed);
  if (parsed && /^\d+$/.test(parsed.sourceId)) {
    return `${parsed.source === "wattpad" ? "wp" : "ao3"}:${parsed.sourceId}`;
  }

  const wpMatch = /wattpad\.com\/story\/(\d+)/i.exec(trimmed);
  if (wpMatch?.[1]) {
    return `wp:${wpMatch[1]}`;
  }

  const ao3Match = /archiveofourown\.org\/works\/(\d+)/i.exec(trimmed);
  if (ao3Match?.[1]) {
    return `ao3:${ao3Match[1]}`;
  }

  return null;
}

/** Human-readable byte size for cache/storage displays. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}
