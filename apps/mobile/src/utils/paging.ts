/**
 * Pure paging math for the 2017 reader's Paging mode.
 * Pages are measured blocks of consecutive paragraphs (never split mid-paragraph).
 */
export interface ReaderPage {
  startIndex: number;
  endIndex: number;
}

/**
 * Greedily groups paragraph heights into pages of `pageHeight`.
 * A paragraph taller than a full page gets its own page.
 * `firstBudget`/`lastBudget` reserve space for the chapter header/footer
 * (both default to the full page height).
 */
export function buildPages(
  heights: readonly number[],
  pageHeight: number,
  gap = 0,
  firstBudget = pageHeight,
  lastBudget = pageHeight,
): ReaderPage[] {
  if (heights.length === 0 || pageHeight <= 0) return [];
  const first = Math.max(1, firstBudget);
  const last = Math.max(1, lastBudget);
  const phantomFooter = Math.max(0, pageHeight - last);

  // The reserved footer space is modeled as a phantom trailing block so the
  // greedy packer naturally pushes overflow into an extra final page.
  const blocks = phantomFooter > 0 ? [...heights, phantomFooter] : heights;
  const pages: ReaderPage[] = [];
  let start = 0;
  let used = 0;
  let budget = first;
  for (let i = 0; i < blocks.length; i++) {
    const height = blocks[i] ?? 0;
    const needed = used > 0 ? height + gap : height;
    if (used > 0 && used + needed > budget) {
      pages.push({ startIndex: start, endIndex: i - 1 });
      start = i;
      used = height;
      budget = pageHeight;
    } else {
      used += needed;
    }
  }
  // The phantom block is never rendered; clamp the final page to real paragraphs.
  // If the phantom landed alone on a fresh page, all real paragraphs are already paged.
  if (start < heights.length) {
    pages.push({ startIndex: start, endIndex: heights.length - 1 });
  }
  return pages;
}

/** Maps a paragraph index to its page index (0 when unknown). */
export function pageIndexOfParagraph(
  pages: readonly ReaderPage[],
  paragraphIndex: number,
): number {
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    if (
      page &&
      paragraphIndex >= page.startIndex &&
      paragraphIndex <= page.endIndex
    ) {
      return i;
    }
  }
  return 0;
}

/** Clamps a page index into the valid range (0 for empty page lists). */
export function clampPageIndex(pageIndex: number, pageCount: number): number {
  if (pageCount <= 0) return 0;
  return Math.max(0, Math.min(pageCount - 1, pageIndex));
}

export interface PagingLayoutSignatureInput {
  chapterId: string;
  paragraphCount: number;
  contentWidth: number;
  fontSize: number;
  fontFamily: string;
  lineSpacing: string;
  textAlign: string;
  paragraphIndent: boolean;
  showInlineComments: boolean;
}

/**
 * Builds a deterministic signature for every layout property that affects
 * measured paragraph heights in Paging mode. Returns `""` until the chapter,
 * paragraphs, and viewport width are ready for measurement.
 */
export function buildPagingLayoutSignature(
  input: PagingLayoutSignatureInput,
): string {
  if (
    !input.chapterId ||
    input.paragraphCount <= 0 ||
    !Number.isFinite(input.contentWidth) ||
    input.contentWidth <= 0
  ) {
    return "";
  }
  const roundedWidth = Math.round(input.contentWidth * 100) / 100;
  return [
    input.chapterId,
    input.paragraphCount,
    roundedWidth,
    input.fontSize,
    input.fontFamily,
    input.lineSpacing,
    input.textAlign,
    input.paragraphIndent ? 1 : 0,
    input.showInlineComments ? 1 : 0,
  ].join("|");
}

export interface ParagraphMeasureBuffer {
  signature: string;
  heights: (number | null)[];
  measuredCount: number;
}

/** Creates a fresh per-signature buffer tracking which paragraphs reported layout. */
export function createParagraphMeasureBuffer(
  signature: string,
  paragraphCount: number,
): ParagraphMeasureBuffer {
  return {
    signature,
    heights: new Array<number | null>(Math.max(0, paragraphCount)).fill(null),
    measuredCount: 0,
  };
}

/**
 * Records a measured paragraph height into `buffer`.
 * Returns `true` when the full chapter measurement is complete and changed
 * (first completion or a subsequent height adjustment after completion).
 */
export function recordMeasuredHeight(
  buffer: ParagraphMeasureBuffer,
  index: number,
  rawHeight: number,
): boolean {
  if (index < 0 || index >= buffer.heights.length) return false;
  const height = Number.isFinite(rawHeight) ? Math.max(0, rawHeight) : 0;
  const prev = buffer.heights[index];
  if (prev === null) {
    buffer.heights[index] = height;
    buffer.measuredCount += 1;
    return buffer.measuredCount === buffer.heights.length;
  }
  if (prev === height) return false;
  buffer.heights[index] = height;
  return buffer.measuredCount === buffer.heights.length;
}

/** Returns true when `measured` matches the active layout signature and paragraph count. */
export function isMeasurementComplete(
  measured: { signature: string; heights: readonly number[] },
  activeSignature: string,
  paragraphCount: number,
): boolean {
  return (
    activeSignature.length > 0 &&
    measured.signature === activeSignature &&
    paragraphCount > 0 &&
    measured.heights.length === paragraphCount
  );
}
