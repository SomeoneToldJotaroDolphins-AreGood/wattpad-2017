/**
 * Pure HTML + filename + MIME utilities for story PDF export.
 * Contains zero Expo/React Native imports so it can be unit-tested under Node.
 */
import {
  decodeHtmlEntities,
  escapeHtmlText,
  sanitizeHtml,
  stripHtmlToText,
  type UnifiedChapter,
  type UnifiedWork,
} from "@wattpad2017/shared";
import { formatCompactCount, getAo3CoverPalette } from "../utils/format";

export type PdfPageSize = "a4" | "letter" | "book";
export type PdfFontStyle = "serif" | "sans";
export type PdfFontSize = "small" | "medium" | "large";
export type PdfExportScope = "all" | "downloaded";

export interface PdfExportOptions {
  scope: PdfExportScope;
  pageSize: PdfPageSize;
  fontStyle: PdfFontStyle;
  fontSize: PdfFontSize;
  includeCoverAndMeta: boolean;
  includeAuthorNotes: boolean;
}

export const DEFAULT_PDF_EXPORT_OPTIONS: PdfExportOptions = {
  scope: "all",
  pageSize: "a4",
  fontStyle: "serif",
  fontSize: "medium",
  includeCoverAndMeta: true,
  includeAuthorNotes: true,
};

export interface PdfPageDimensions {
  width: number;
  height: number;
  cssSize: string;
  marginCss: string;
}

export const PDF_PAGE_DIMENSIONS: Record<PdfPageSize, PdfPageDimensions> = {
  a4: { width: 595, height: 842, cssSize: "A4", marginCss: "18mm 16mm" },
  letter: { width: 612, height: 792, cssSize: "letter", marginCss: "18mm 16mm" },
  book: { width: 432, height: 648, cssSize: "6in 9in", marginCss: "14mm 12mm" },
};

const FONT_SIZE_PT: Record<PdfFontSize, { body: string; lineHeight: string }> = {
  small: { body: "10.5pt", lineHeight: "1.55" },
  medium: { body: "12pt", lineHeight: "1.62" },
  large: { body: "14pt", lineHeight: "1.68" },
};

const FONT_FAMILY_CSS: Record<PdfFontStyle, string> = {
  serif: 'Georgia, "Times New Roman", "Liberation Serif", serif',
  sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
};

const TURKISH_TRANSLIT: Readonly<Record<string, string>> = {
  ı: "i",
  İ: "I",
  ş: "s",
  Ş: "S",
  ğ: "g",
  Ğ: "G",
  ç: "c",
  Ç: "C",
  ö: "o",
  Ö: "O",
  ü: "u",
  Ü: "U",
  ß: "ss",
};

function escapeAttr(value: string): string {
  return escapeHtmlText(value).replace(/"/g, "&quot;");
}

function sanitizeFilenameSlug(raw: string): string {
  const transliterated = raw.replace(/[ıİşŞğĞçÇöÖüÜß]/g, (ch) => TURKISH_TRANSLIT[ch] ?? ch);
  const ascii = transliterated
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
  return ascii
    .replace(/[^A-Za-z0-9\s_-]+/g, " ")
    .trim()
    .replace(/[\s-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "");
}

/**
 * Produces an ASCII-safe, URI-safe `.pdf` filename so iOS `NSURL` and Android
 * `FileProvider` never choke on special characters, spaces, or path traversal.
 */
export function buildPdfFilename(title: string, fallbackId?: string): string {
  const slug = sanitizeFilenameSlug(title).slice(0, 72).replace(/[-_]+$/g, "");
  if (slug.length > 0) {
    return `${slug}.pdf`;
  }
  const safeFallback = fallbackId ? sanitizeFilenameSlug(fallbackId).slice(0, 48) : "";
  return safeFallback ? `story-${safeFallback}.pdf` : "story.pdf";
}

/** Inspects leading magic bytes to identify embedded cover image MIME types. */
export function detectImageMimeType(bytes: Uint8Array): string | null {
  if (bytes.length < 4) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }

  // GIF: 47 49 46 38 ("GIF8")
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return "image/gif";
  }

  // WEBP: "RIFF" at 0..3 and "WEBP" at 8..11
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

/**
 * Deduplicates cached chapters, drops locked empty placeholders, and orders
 * chapters to match `work.chapters` stub order (falling back to `chapter.index`).
 */
export function orderChaptersForExport(
  work: UnifiedWork,
  chapters: readonly UnifiedChapter[],
): UnifiedChapter[] {
  const byId = new Map<string, UnifiedChapter>();
  for (const ch of chapters) {
    if (ch.isLocked && ch.paragraphs.length === 0) continue;
    if (!byId.has(ch.id)) {
      byId.set(ch.id, ch);
    }
  }

  const ordered: UnifiedChapter[] = [];
  const usedIds = new Set<string>();

  for (const stub of work.chapters) {
    const match = byId.get(stub.id);
    if (match && !usedIds.has(match.id)) {
      ordered.push(match);
      usedIds.add(match.id);
    }
  }

  const remaining = Array.from(byId.values())
    .filter((ch) => !usedIds.has(ch.id))
    .sort((a, b) => a.index - b.index);

  return ordered.concat(remaining);
}

function rewriteImageTags(
  html: string,
  resolveMediaUrl?: (url: string) => string | null,
): string {
  if (!resolveMediaUrl) return html;
  return html.replace(/<img\b[^>]*>/gi, (tag) => {
    const srcMatch = /\bsrc\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag);
    const rawSrc = srcMatch?.[2] ?? srcMatch?.[3];
    if (!rawSrc) return "";
    const decoded = decodeHtmlEntities(rawSrc);
    const resolved = resolveMediaUrl(decoded);
    if (!resolved) return "";
    const altMatch = /\balt\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag);
    const rawAlt = altMatch?.[2] ?? altMatch?.[3];
    return rawAlt !== undefined
      ? `<img src="${escapeAttr(resolved)}" alt="${escapeAttr(decodeHtmlEntities(rawAlt))}" />`
      : `<img src="${escapeAttr(resolved)}" />`;
  });
}

/**
 * Re-sanitizes a paragraph fragment and formats it cleanly for print/PDF HTML.
 */
export function renderParagraphHtmlForPdf(
  html: string,
  resolveMediaUrl?: (url: string) => string | null,
): string {
  const sanitized = sanitizeHtml(html);
  const withMedia = rewriteImageTags(sanitized, resolveMediaUrl).trim();
  if (!withMedia) return "";

  if (/^<hr\s*\/?>$/i.test(withMedia)) {
    return '<div class="scene-break">* * *</div>';
  }

  if (/^<blockquote>[\s\S]*<\/blockquote>$/i.test(withMedia)) {
    return withMedia;
  }

  if (/^<img\b[^>]*>$/i.test(withMedia)) {
    return `<figure class="inline-image">${withMedia}</figure>`;
  }

  const outerPMatch = /^<p>([\s\S]*)<\/p>$/i.exec(withMedia);
  if (outerPMatch && !/<\/p>\s*<p>/i.test(outerPMatch[1] ?? "")) {
    const inner = (outerPMatch[1] ?? "").trim();
    return inner ? `<p class="prose">${inner}</p>` : "";
  }

  return `<p class="prose">${withMedia}</p>`;
}

export interface PdfDocumentInput {
  work: UnifiedWork;
  chapters: readonly UnifiedChapter[];
  options: PdfExportOptions;
  coverDataUri?: string | null;
  exportedAt?: Date;
  skippedChapters?: number;
  resolveMediaUrl?: (url: string) => string | null;
}

function renderTagGroup(label: string, tags: readonly string[] | undefined): string {
  if (!tags || tags.length === 0) return "";
  const chips = tags
    .map((t) => `<span class="tag-chip">${escapeHtmlText(t)}</span>`)
    .join("");
  return `<div class="tag-group"><span class="tag-label">${escapeHtmlText(label)}:</span> ${chips}</div>`;
}

function isSafeDataImageUri(uri: string | null | undefined): uri is string {
  return Boolean(uri && /^data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+$/i.test(uri));
}

/**
 * Builds a complete, self-contained, print-ready HTML document for `expo-print`.
 */
export function buildStoryPdfHtml(input: PdfDocumentInput): string {
  const {
    work,
    chapters,
    options,
    coverDataUri,
    exportedAt = new Date(),
    skippedChapters = 0,
    resolveMediaUrl,
  } = input;

  const pageDim = PDF_PAGE_DIMENSIONS[options.pageSize];
  const fontSpec = FONT_SIZE_PT[options.fontSize];
  const fontFamily = FONT_FAMILY_CSS[options.fontStyle];
  const unitLabel = work.source === "ao3" ? "Chapter" : "Part";
  const sourceLabel = work.source === "ao3" ? "Archive of Our Own" : "Wattpad";
  const accentColor = work.source === "ao3" ? "#990000" : "#FF9912";
  const palette = getAo3CoverPalette(work.tags.fandoms, work.id);
  const exportedDateStr = exportedAt.toISOString().slice(0, 10);

  const parts: string[] = [];

  parts.push("<!DOCTYPE html>");
  parts.push('<html lang="en">');
  parts.push("<head>");
  parts.push('<meta charset="utf-8" />');
  parts.push(`<title>${escapeHtmlText(work.title)}</title>`);
  parts.push("<style>");
  parts.push(`
    @page {
      size: ${pageDim.cssSize};
      margin: ${pageDim.marginCss};
      @bottom-center {
        content: counter(page);
        font-size: 9pt;
        color: #777777;
      }
    }
    * {
      box-sizing: border-box;
    }
    body {
      margin: 0;
      padding: 0;
      color: #1F1D1A;
      font-family: ${fontFamily};
      font-size: ${fontSpec.body};
      line-height: ${fontSpec.lineHeight};
      word-wrap: break-word;
      overflow-wrap: break-word;
    }
    .cover-page {
      page-break-after: always;
      break-after: page;
    }
    .cover-header {
      text-align: center;
      margin-bottom: 18pt;
    }
    .cover-img {
      display: block;
      margin: 0 auto 14pt auto;
      max-width: 150pt;
      max-height: 230pt;
      border-radius: 3pt;
      border: 1px solid #DED8CF;
    }
    .cover-card {
      width: 150pt;
      min-height: 215pt;
      margin: 0 auto 14pt auto;
      padding: 18pt 14pt;
      border-radius: 3pt;
      background-color: ${palette.background};
      color: ${palette.text};
      text-align: left;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .cover-card-kicker {
      font-size: 8pt;
      letter-spacing: 1pt;
      text-transform: uppercase;
      color: ${palette.subtext};
      border-bottom: 1px solid ${palette.rule};
      padding-bottom: 6pt;
      margin-bottom: 10pt;
    }
    .cover-card-title {
      font-size: 14pt;
      font-weight: 700;
      line-height: 1.25;
      margin: 0 0 8pt 0;
      color: ${palette.text};
    }
    .cover-card-author {
      font-size: 9.5pt;
      color: ${palette.subtext};
    }
    .book-title {
      font-size: 21pt;
      font-weight: 700;
      line-height: 1.22;
      margin: 0 0 6pt 0;
      color: #1F1D1A;
    }
    .book-author {
      font-size: 12pt;
      color: #55514C;
      margin: 0 0 10pt 0;
    }
    .meta-pills {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 5pt;
      margin-bottom: 14pt;
    }
    .meta-pill {
      display: inline-block;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 8.5pt;
      font-weight: 600;
      padding: 2pt 7pt;
      border-radius: 3pt;
      border: 1px solid #DED8CF;
      color: #4E4B46;
      background: #F8F7F2;
    }
    .meta-pill-source {
      background: ${accentColor};
      border-color: ${accentColor};
      color: #FFFFFF;
    }
    .section-rule {
      height: 1px;
      background: #DED8CF;
      margin: 12pt 0;
      border: none;
    }
    .synopsis h2, .tags-section h2, .toc-section h2 {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 9.5pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.6pt;
      color: #635E5A;
      margin: 0 0 6pt 0;
    }
    .synopsis p {
      margin: 0 0 8pt 0;
      font-size: 10.5pt;
      line-height: 1.5;
      color: #333333;
    }
    .tag-group {
      margin-bottom: 5pt;
      font-size: 9.5pt;
      line-height: 1.45;
    }
    .tag-label {
      font-weight: 700;
      color: #4E4B46;
    }
    .tag-chip {
      display: inline-block;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 8.5pt;
      padding: 1pt 5pt;
      margin: 1pt 3pt 1pt 0;
      border-radius: 2pt;
      background: #F3F1EC;
      color: #3D3A36;
    }
    .toc-list {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .toc-item {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 10pt;
      padding: 3.5pt 0;
      border-bottom: 1px dotted #E2DDD4;
      font-size: 10pt;
    }
    .toc-item-title {
      color: #2B2824;
    }
    .toc-item-words {
      font-size: 8.5pt;
      color: #77726B;
      white-space: nowrap;
    }
    .chapter {
      page-break-before: always;
      break-before: page;
    }
    .chapter.chapter-first-inline {
      page-break-before: auto;
      break-before: auto;
    }
    .chapter-header {
      margin-bottom: 16pt;
      padding-bottom: 8pt;
      border-bottom: 2px solid ${accentColor};
    }
    .chapter-kicker {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 8.5pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.8pt;
      color: #6B655F;
      margin-bottom: 3pt;
    }
    .chapter-title {
      font-size: 16pt;
      font-weight: 700;
      line-height: 1.25;
      margin: 0;
      color: #1F1D1A;
    }
    .note-box {
      background: #F8F7F2;
      border-left: 3pt solid #00B2B2;
      padding: 8pt 11pt;
      margin: 12pt 0;
      font-size: 0.92em;
      line-height: 1.5;
      color: #3D3A36;
      break-inside: avoid;
    }
    .note-box-label {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 8pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.6pt;
      color: #006B6E;
      margin-bottom: 4pt;
    }
    .note-box p {
      margin: 0 0 6pt 0;
    }
    .note-box p:last-child {
      margin-bottom: 0;
    }
    p.prose {
      margin: 0 0 0.78em 0;
      orphans: 3;
      widows: 3;
    }
    blockquote {
      margin: 10pt 0 12pt 0;
      padding: 4pt 0 4pt 11pt;
      border-left: 2.5pt solid #CFC9BF;
      color: #4E4B46;
      font-style: italic;
    }
    blockquote p {
      margin: 0 0 6pt 0;
    }
    blockquote p:last-child {
      margin-bottom: 0;
    }
    .scene-break {
      text-align: center;
      letter-spacing: 6pt;
      color: #6B655F;
      margin: 14pt 0;
      font-size: 10pt;
    }
    figure.inline-image {
      margin: 12pt 0;
      text-align: center;
      break-inside: avoid;
    }
    img {
      max-width: 100%;
      height: auto;
    }
    .colophon {
      margin-top: 28pt;
      padding-top: 10pt;
      border-top: 1px solid #DED8CF;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 8.5pt;
      color: #6B655F;
      text-align: center;
    }
  `);
  parts.push("</style>");
  parts.push("</head>");
  parts.push("<body>");

  if (options.includeCoverAndMeta) {
    parts.push('<section class="cover-page">');
    parts.push('<div class="cover-header">');

    if (isSafeDataImageUri(coverDataUri)) {
      parts.push(
        `<img class="cover-img" src="${escapeAttr(coverDataUri)}" alt="${escapeAttr(work.title)}" />`,
      );
    } else {
      const fandomHeader = work.tags.fandoms?.[0] || sourceLabel;
      parts.push('<div class="cover-card">');
      parts.push(`<div class="cover-card-kicker">${escapeHtmlText(fandomHeader)}</div>`);
      parts.push('<div>');
      parts.push(`<div class="cover-card-title">${escapeHtmlText(work.title)}</div>`);
      parts.push(`<div class="cover-card-author">by ${escapeHtmlText(work.author.name)}</div>`);
      parts.push("</div>");
      parts.push("</div>");
    }

    parts.push(`<h1 class="book-title">${escapeHtmlText(work.title)}</h1>`);
    parts.push(`<p class="book-author">by ${escapeHtmlText(work.author.name)}</p>`);

    parts.push('<div class="meta-pills">');
    parts.push(`<span class="meta-pill meta-pill-source">${escapeHtmlText(sourceLabel)}</span>`);
    const statusLabel =
      work.status === "completed"
        ? "Completed"
        : work.status === "ongoing"
          ? "Ongoing"
          : "Status Unknown";
    parts.push(`<span class="meta-pill">${escapeHtmlText(statusLabel)}</span>`);
    if (work.rating) {
      parts.push(`<span class="meta-pill">${escapeHtmlText(work.rating)}</span>`);
    }
    if (work.language) {
      parts.push(`<span class="meta-pill">${escapeHtmlText(work.language)}</span>`);
    }
    if (work.stats.wordCount) {
      parts.push(
        `<span class="meta-pill">${escapeHtmlText(formatCompactCount(work.stats.wordCount))} words</span>`,
      );
    }
    parts.push(
      `<span class="meta-pill">${chapters.length} ${chapters.length === 1 ? unitLabel : `${unitLabel}s`}</span>`,
    );
    parts.push("</div>");
    parts.push("</div>");

    const cleanSummary = stripHtmlToText(work.summary);
    if (cleanSummary) {
      parts.push('<hr class="section-rule" />');
      parts.push('<div class="synopsis"><h2>Synopsis</h2>');
      for (const para of cleanSummary.split(/\n{2,}/)) {
        const trimmed = para.trim();
        if (trimmed) {
          parts.push(`<p>${escapeHtmlText(trimmed).replace(/\n/g, "<br />")}</p>`);
        }
      }
      parts.push("</div>");
    }

    const tagBlocks = [
      renderTagGroup("Fandoms", work.tags.fandoms),
      renderTagGroup("Relationships", work.tags.relationships),
      renderTagGroup("Characters", work.tags.characters),
      renderTagGroup("Warnings", work.tags.warnings),
      renderTagGroup("Categories", work.tags.categories),
      renderTagGroup("Tags", work.tags.freeform),
    ].filter(Boolean);

    if (tagBlocks.length > 0) {
      parts.push('<hr class="section-rule" />');
      parts.push(`<div class="tags-section"><h2>Tags</h2>${tagBlocks.join("")}</div>`);
    }

    if (chapters.length > 0) {
      const stubWordCounts = new Map<string, number>();
      for (const stub of work.chapters) {
        if (typeof stub.wordCount === "number" && stub.wordCount > 0) {
          stubWordCounts.set(stub.id, stub.wordCount);
        }
      }
      parts.push('<hr class="section-rule" />');
      parts.push('<div class="toc-section"><h2>Table of Contents</h2><ul class="toc-list">');
      for (const ch of chapters) {
        const wc = ch.wordCount ?? stubWordCounts.get(ch.id);
        const wordsHtml = wc
          ? `<span class="toc-item-words">${escapeHtmlText(formatCompactCount(wc))} words</span>`
          : "";
        parts.push(
          `<li class="toc-item"><span class="toc-item-title">${escapeHtmlText(ch.title)}</span>${wordsHtml}</li>`,
        );
      }
      parts.push("</ul></div>");
    }

    parts.push("</section>");
  }

  chapters.forEach((chapter, idx) => {
    const firstNoCoverClass =
      !options.includeCoverAndMeta && idx === 0 ? " chapter-first-inline" : "";
    parts.push(`<section class="chapter${firstNoCoverClass}">`);
    parts.push('<header class="chapter-header">');
    parts.push(
      `<div class="chapter-kicker">${escapeHtmlText(unitLabel)} ${chapter.index + 1}</div>`,
    );
    parts.push(`<h2 class="chapter-title">${escapeHtmlText(chapter.title)}</h2>`);
    parts.push("</header>");

    if (options.includeAuthorNotes && chapter.startNotes) {
      const safeNotes = sanitizeHtml(chapter.startNotes);
      if (safeNotes) {
        parts.push('<aside class="note-box">');
        parts.push('<div class="note-box-label">Author&apos;s Start Note</div>');
        parts.push(rewriteImageTags(safeNotes, resolveMediaUrl));
        parts.push("</aside>");
      }
    }

    for (const para of chapter.paragraphs) {
      const rendered = renderParagraphHtmlForPdf(para.html, resolveMediaUrl);
      if (rendered) parts.push(rendered);
    }

    if (options.includeAuthorNotes && chapter.endNotes) {
      const safeEndNotes = sanitizeHtml(chapter.endNotes);
      if (safeEndNotes) {
        parts.push('<aside class="note-box">');
        parts.push('<div class="note-box-label">Author&apos;s End Note</div>');
        parts.push(rewriteImageTags(safeEndNotes, resolveMediaUrl));
        parts.push("</aside>");
      }
    }

    parts.push("</section>");
  });

  const omittedReason =
    options.scope === "downloaded" ? "not downloaded" : "locked or unavailable";
  const skippedNotice =
    skippedChapters > 0
      ? ` · ${skippedChapters} ${omittedReason} ${skippedChapters === 1 ? "chapter" : "chapters"} omitted`
      : "";
  parts.push(
    `<footer class="colophon">Exported from Wattpad 2017 · Source: ${escapeHtmlText(sourceLabel)} (#${escapeHtmlText(work.sourceId)}) · ${escapeHtmlText(exportedDateStr)}${escapeHtmlText(skippedNotice)}</footer>`,
  );

  parts.push("</body>");
  parts.push("</html>");
  return parts.join("\n");
}
