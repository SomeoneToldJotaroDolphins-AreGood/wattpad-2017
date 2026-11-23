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
