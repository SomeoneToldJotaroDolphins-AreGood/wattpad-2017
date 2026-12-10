import { stripHtmlToText, type UnifiedParagraph } from "@wattpad2017/shared";
import type {
  ReaderMargin,
  ReaderParagraphSpacing,
} from "../store/readerSettings";

export const MARGIN_PX: Record<ReaderMargin, number> = {
  narrow: 14,
  normal: 22,
  wide: 34,
};

export const PARAGRAPH_GAP_PX: Record<ReaderParagraphSpacing, number> = {
  compact: 10,
  normal: 16,
  wide: 24,
};

export interface SearchMatch {
  paragraphIndex: number;
  start: number;
  end: number;
}

export interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

/** Counts whitespace-delimited words across all chapter paragraphs. */
export function countChapterWords(paragraphs: readonly UnifiedParagraph[]): number {
  let count = 0;
  for (const p of paragraphs) {
    const plain = stripHtmlToText(p.html).trim();
    if (!plain) continue;
    const tokens = plain.split(/\s+/);
    for (const token of tokens) {
      if (token.length > 0) count += 1;
    }
  }
  return count;
}

/** Estimates remaining reading minutes from total chapter words and progress 0..1. */
export function estimateReadingMinutesLeft(
  totalWords: number,
  progressFraction: number,
  wpm = 230,
): number {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(progressFraction) ? progressFraction : 0));
  if (totalWords <= 0 || clamped >= 0.99 || wpm <= 0) return 0;
  const remainingWords = totalWords * (1 - clamped);
  return Math.max(1, Math.ceil(remainingWords / wpm));
}

/** Formats remaining reading minutes into a compact label. */
export function formatReadingTimeLeft(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return "Done";
  if (minutes < 60) return `${Math.round(minutes)} min left`;
  const hrs = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  return mins === 0 ? `${hrs}h left` : `${hrs}h ${mins}m left`;
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Finds all case-insensitive non-overlapping matches in plain-text paragraphs. */
export function findParagraphMatches(
  paragraphs: readonly UnifiedParagraph[],
  query: string,
): SearchMatch[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const pattern = escapeRegExp(trimmed);
  const matches: SearchMatch[] = [];

  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i];
    if (!p) continue;
    const haystack = stripHtmlToText(p.html);
    const re = new RegExp(pattern, "gi");
    let match: RegExpExecArray | null;
    while ((match = re.exec(haystack)) !== null) {
      if (match[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      matches.push({
        paragraphIndex: i,
        start: match.index,
        end: match.index + match[0].length,
      });
    }
  }
  return matches;
}

/** Splits text into alternating plain and highlighted segments (case-insensitive). */
export function splitTextWithHighlights(
  text: string,
  query: string,
): HighlightSegment[] {
  const trimmed = query.trim();
  if (!trimmed || !text) return [{ text, highlighted: false }];

  const re = new RegExp(escapeRegExp(trimmed), "gi");
  const segments: HighlightSegment[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(text)) !== null) {
    if (match[0].length === 0) {
      re.lastIndex += 1;
      continue;
    }
    if (match.index > cursor) {
      segments.push({ text: text.slice(cursor, match.index), highlighted: false });
    }
    segments.push({
      text: match[0],
      highlighted: true,
    });
    cursor = match.index + match[0].length;
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), highlighted: false });
  }

  return segments.length > 0 ? segments : [{ text, highlighted: false }];
}

/** Builds a clean single-line excerpt for a saved bookmark. */
export function buildBookmarkExcerpt(
  paragraph: UnifiedParagraph | undefined,
  fallbackTitle: string,
  maxLen = 110,
): string {
  if (!paragraph) return fallbackTitle;
  const normalized = stripHtmlToText(paragraph.html).replace(/\s+/g, " ").trim();
  if (!normalized) return fallbackTitle;
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

/** Interprets a touch delta as next/prev page swipe when predominantly horizontal. */
export function computeHorizontalSwipeDirection(
  dx: number,
  dy: number,
  threshold = 48,
): "next" | "prev" | null {
  if (Math.abs(dx) < threshold) return null;
  if (Math.abs(dx) <= Math.abs(dy) * 1.5) return null;
  return dx < 0 ? "next" : "prev";
}
