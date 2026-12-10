import type { UnifiedParagraph } from './types.js';

export interface SanitizeOptions {
  /** Optional base path/URL for a media proxy. Defaults to "" (direct URLs). */
  mediaProxyBase?: string;
  /** Optional map of Wattpad paragraphId -> comment count. */
  commentCounts?: Readonly<Record<string, number>>;
}

export interface SponsoredCandidate {
  isSponsored?: boolean;
  promoted?: boolean;
  isAd?: boolean;
  title?: string;
  tags?: readonly string[];
}

const ALLOWED_TAGS = new Set([
  'p',
  'em',
  'strong',
  'i',
  'b',
  'u',
  'br',
  'hr',
  'blockquote',
  'img',
]);

const INLINE_FORMATTING_TAGS = new Set(['em', 'strong', 'i', 'b', 'u']);

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

/** Elements whose entire subtree must be discarded (including text). */
const DROP_SUBTREE_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'noscript',
  'svg',
  'math',
  'form',
  'input',
  'button',
  'select',
  'textarea',
  'template',
  'head',
  'title',
  'meta',
  'link',
  'audio',
  'video',
  'canvas',
]);

/** Raw-text tags whose content cannot contain normal HTML tags until the matching close tag. */
const RAW_TEXT_TAGS = new Set(['script', 'style', 'noscript', 'textarea', 'title']);

/** Non-allowed block containers that should break loose text into separate paragraphs. */
const BLOCK_BREAK_TAGS = new Set([
  'div',
  'section',
  'article',
  'header',
  'footer',
  'main',
  'aside',
  'center',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'pre',
  'figure',
  'figcaption',
  'table',
  'tr',
]);

/** Class/ID tokens that indicate ads, promos, upsells, or AO3 accessibility-only headings. */
const BLOCKED_CLASS_OR_ID_TOKENS = new Set([
  'ad',
  'ads',
  'advert',
  'advertisement',
  'ad-slot',
  'ad-unit',
  'ad-banner',
  'ad-container',
  'ad-wrapper',
  'sponsored',
  'sponsor',
  'promo',
  'promotion',
  'promotional',
  'promo-banner',
  'wattpad-promo',
  'paid-story',
  'paid-banner',
  'paid-upsell',
  'upsell',
  'coin-banner',
  'landmark',
]);

const BLOCKED_ATTR_NAMES = new Set([
  'data-ad',
  'data-ad-slot',
  'data-ad-unit',
  'data-sponsored',
  'data-promo',
  'data-upsell',
]);

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00A0',
  ensp: '\u2002',
  emsp: '\u2003',
  thinsp: '\u2009',
  ndash: '\u2013',
  mdash: '\u2014',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201C',
  rdquo: '\u201D',
  laquo: '\u00AB',
  raquo: '\u00BB',
  lsaquo: '\u2039',
  rsaquo: '\u203A',
  hellip: '\u2026',
  bull: '\u2022',
  middot: '\u00B7',
  sect: '\u00A7',
  para: '\u00B6',
  dagger: '\u2020',
  Dagger: '\u2021',
  times: '\u00D7',
  divide: '\u00F7',
  deg: '\u00B0',
  plusmn: '\u00B1',
  euro: '\u20AC',
  pound: '\u00A3',
  yen: '\u00A5',
  cent: '\u00A2',
  hearts: '\u2665',
  copy: '\u00A9',
  reg: '\u00AE',
  trade: '\u2122',
  Agrave: '\u00C0',
  Aacute: '\u00C1',
  Acirc: '\u00C2',
  Atilde: '\u00C3',
  Auml: '\u00C4',
  Aring: '\u00C5',
  AElig: '\u00C6',
  Ccedil: '\u00C7',
  Egrave: '\u00C8',
  Eacute: '\u00C9',
  Ecirc: '\u00CA',
  Euml: '\u00CB',
  Igrave: '\u00CC',
  Iacute: '\u00CD',
  Icirc: '\u00CE',
  Iuml: '\u00CF',
  Ntilde: '\u00D1',
  Ograve: '\u00D2',
  Oacute: '\u00D3',
  Ocirc: '\u00D4',
  Otilde: '\u00D5',
  Ouml: '\u00D6',
  OElig: '\u0152',
  Ugrave: '\u00D9',
  Uacute: '\u00DA',
  Ucirc: '\u00DB',
  Uuml: '\u00DC',
  Yacute: '\u00DD',
  szlig: '\u00DF',
  agrave: '\u00E0',
  aacute: '\u00E1',
  acirc: '\u00E2',
  atilde: '\u00E3',
  auml: '\u00E4',
  aring: '\u00E5',
  aelig: '\u00E6',
  ccedil: '\u00E7',
  egrave: '\u00E8',
  eacute: '\u00E9',
  ecirc: '\u00EA',
  euml: '\u00EB',
  igrave: '\u00EC',
  iacute: '\u00ED',
  icirc: '\u00EE',
  iuml: '\u00EF',
  ntilde: '\u00F1',
  ograve: '\u00F2',
  oacute: '\u00F3',
  ocirc: '\u00F4',
  otilde: '\u00F5',
  ouml: '\u00F6',
  oelig: '\u0153',
  ugrave: '\u00F9',
  uacute: '\u00FA',
  ucirc: '\u00FB',
  uuml: '\u00FC',
  yacute: '\u00FD',
  yuml: '\u00FF',
};

type Token =
  | { type: 'text'; value: string }
  | { type: 'open'; tag: string; attrs: Record<string, string>; selfClosing: boolean }
  | { type: 'close'; tag: string };

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (full, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : full;
    }
    return NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()] ?? full;
  });
}

export function escapeHtmlText(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlAttr(input: string): string {
  return escapeHtmlText(input).replace(/"/g, '&quot;');
}

function unwrapAndValidateMediaUrl(rawUrl: string): URL | null {
  let candidate = rawUrl.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!candidate) return null;

  if (candidate.startsWith('/api/media?')) {
    try {
      const inner = new URL(candidate, 'https://placeholder.local').searchParams.get('url');
      if (!inner) return null;
      candidate = inner.replace(/[\u0000-\u001F\u007F]/g, '').trim();
      if (!candidate) return null;
    } catch {
      return null;
    }
  }

  const normalized = candidate.startsWith('//') ? `https:${candidate}` : candidate;

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  if (parsed.pathname.endsWith('/api/media') && parsed.searchParams.has('url')) {
    const inner = parsed.searchParams.get('url');
    if (!inner) return null;
    const cleanedInner = inner.replace(/[\u0000-\u001F\u007F]/g, '').trim();
    if (!cleanedInner) return null;
    const normalizedInner = cleanedInner.startsWith('//') ? `https:${cleanedInner}` : cleanedInner;
    try {
      parsed = new URL(normalizedInner);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
  }

  return parsed;
}

/**
 * Validates an upstream image URL (unwrapping any legacy `/api/media?url=...` proxy wrapper)
 * and returns a clean `http:`/`https:` URL, or `null` if empty, malformed, or unsafe.
 */
export function sanitizeMediaUrl(rawUrl: string | null | undefined): string | null {
  return rewriteMediaUrl(rawUrl, '');
}

/**
 * Validates an upstream image URL (unwrapping any legacy `/api/media?url=...` wrapper).
 * When `mediaProxyBase` is non-empty, wraps the URL for that proxy; otherwise returns the direct URL.
 */
export function rewriteMediaUrl(
  rawUrl: string | null | undefined,
  mediaProxyBase = '',
): string | null {
  if (!rawUrl) return null;

  const parsed = unwrapAndValidateMediaUrl(rawUrl);
  if (!parsed) return null;

  const base = mediaProxyBase.trim().replace(/\/+$/, '');
  if (base) {
    return `${base}?url=${encodeURIComponent(parsed.toString())}`;
  }

  return parsed.toString();
}

/**
 * Identifies sponsored or promotional story entries so adapters can strip them
 * before data reaches the UI.
 */
export function isSponsoredItem(item: SponsoredCandidate): boolean {
  if (item.isSponsored || item.promoted || item.isAd) {
    return true;
  }
  if (item.tags?.some((tag) => /^(sponsored|promoted|advertisement)$/i.test(tag.trim()))) {
    return true;
  }
  if (item.title && /^\[(sponsored|ad|promoted)\]/i.test(item.title.trim())) {
    return true;
  }
  return false;
}

function hasBlockedAttribute(attrs: Record<string, string>): boolean {
  for (const [key, value] of Object.entries(attrs)) {
    if (BLOCKED_ATTR_NAMES.has(key)) {
      if (value === '' || !/^(false|0|no)$/i.test(value.trim())) {
        return true;
      }
    }
    if (key === 'class' || key === 'id' || key === 'role') {
      const tokens = value.toLowerCase().split(/\s+/).filter(Boolean);
      for (const token of tokens) {
        if (BLOCKED_CLASS_OR_ID_TOKENS.has(token)) {
          return true;
        }
        // Catch compound names like "wattpad-ad-banner" or "story_promo_card" without matching "shadow"/"reader".
        const parts = token.split(/[-_]+/);
        if (
          parts.some(
            (part) =>
              part === 'ad' ||
              part === 'ads' ||
              part === 'advert' ||
              part === 'advertisement' ||
              part === 'sponsored' ||
              part === 'promo' ||
              part === 'upsell',
          )
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

function tokenizeHtml(html: string): Token[] {
  const tokens: Token[] = [];
  const len = html.length;
  let i = 0;

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      tokens.push({ type: 'text', value: html.slice(i) });
      break;
    }

    if (lt > i) {
      tokens.push({ type: 'text', value: html.slice(i, lt) });
    }

    // HTML comments: <!-- ... -->
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }

    // Doctype or processing instructions: <!...> or <?...>
    if (html[lt + 1] === '!' || html[lt + 1] === '?') {
      const end = html.indexOf('>', lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    // Closing tag: </tagName>
    if (html[lt + 1] === '/') {
      const end = html.indexOf('>', lt + 2);
      if (end === -1) {
        break;
      }
      const rawName = html.slice(lt + 2, end).trim().split(/\s+/)[0] ?? '';
      const tag = rawName.toLowerCase();
      if (/^[a-z][a-z0-9:-]*$/.test(tag)) {
        tokens.push({ type: 'close', tag });
      }
      i = end + 1;
      continue;
    }

    // Check if '<' actually starts a tag name.
    const nextChar = html[lt + 1] ?? '';
    if (!/[a-zA-Z]/.test(nextChar)) {
      tokens.push({ type: 'text', value: '<' });
      i = lt + 1;
      continue;
    }

    // Parse opening tag name.
    let pos = lt + 1;
    while (pos < len && /[a-zA-Z0-9:-]/.test(html[pos] ?? '')) {
      pos++;
    }
    const tag = html.slice(lt + 1, pos).toLowerCase();
    const attrs: Record<string, string> = {};
    let selfClosing = false;

    // Parse attributes while respecting single/double quotes (which may contain '>').
    while (pos < len) {
      while (pos < len && /\s/.test(html[pos] ?? '')) pos++;
      if (pos >= len) break;

      const ch = html[pos];
      if (ch === '>') {
        pos++;
        break;
      }
      if (ch === '/' && html[pos + 1] === '>') {
        selfClosing = true;
        pos += 2;
        break;
      }
      if (ch === '/') {
        pos++;
        continue;
      }

      const nameStart = pos;
      while (pos < len && !/[\s=/>]/.test(html[pos] ?? '')) {
        pos++;
      }
      const attrName = html.slice(nameStart, pos).toLowerCase();
      while (pos < len && /\s/.test(html[pos] ?? '')) pos++;

      let attrValue = '';
      if (html[pos] === '=') {
        pos++;
        while (pos < len && /\s/.test(html[pos] ?? '')) pos++;
        const quote = html[pos];
        if (quote === '"' || quote === "'") {
          pos++;
          const valStart = pos;
          while (pos < len && html[pos] !== quote) {
            pos++;
          }
          attrValue = html.slice(valStart, pos);
          if (html[pos] === quote) pos++;
        } else {
          const valStart = pos;
          while (pos < len && !/[\s>]/.test(html[pos] ?? '')) {
            pos++;
          }
          attrValue = html.slice(valStart, pos);
        }
      }

      if (attrName) {
        attrs[attrName] = decodeHtmlEntities(attrValue);
      }
    }

    const isVoid = VOID_TAGS.has(tag);
    tokens.push({
      type: 'open',
      tag,
      attrs,
      selfClosing: selfClosing || isVoid,
    });
    i = pos;

    // Skip raw-text element contents (e.g., <script>...</script>) cleanly.
    if (!selfClosing && !isVoid && RAW_TEXT_TAGS.has(tag)) {
      const closePattern = new RegExp(`</${tag}\\s*>`, 'i');
      const rest = html.slice(i);
      const match = closePattern.exec(rest);
      if (match) {
        i += match.index + match[0].length;
        tokens.push({ type: 'close', tag });
      } else {
        i = len;
      }
    }
  }

  return tokens;
}

function buildImgTag(attrs: Record<string, string>, mediaProxyBase: string): string | null {
  const candidates = [
    attrs['src'],
    attrs['data-src'],
    attrs['data-original'],
    attrs['data-lazy-src'],
  ];

  let rewritten: string | null = null;
  for (const candidate of candidates) {
    if (!candidate) continue;
    // Skip inline blank data-URI placeholders if a real data-src follows.
    if (/^\s*data:/i.test(candidate)) continue;
    rewritten = rewriteMediaUrl(candidate, mediaProxyBase);
    if (rewritten) break;
  }

  if (!rewritten) return null;

  const alt = (attrs['alt'] ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  return alt
    ? `<img src="${escapeHtmlAttr(rewritten)}" alt="${escapeHtmlAttr(alt)}" />`
    : `<img src="${escapeHtmlAttr(rewritten)}" />`;
}

function endsWithBreakOrBlockClose(out: readonly string[]): boolean {
  const last = out[out.length - 1];
  if (!last) return true;
  return (
    last === '<br />' ||
    last === '<hr />' ||
    last === '</p>' ||
    last === '</blockquote>' ||
    last.endsWith('\n')
  );
}

function sanitizeHtmlInternal(
  rawHtml: string,
  options: SanitizeOptions,
  preserveBlockBreaks: boolean,
): string {
  const mediaProxyBase = options.mediaProxyBase ?? '';
  const tokens = tokenizeHtml(rawHtml);

  const out: string[] = [];
  const openStack: string[] = [];
  let skipTag: string | null = null;
  let skipDepth = 0;

  const closeTagInStack = (targetTag: string): void => {
    const idx = openStack.lastIndexOf(targetTag);
    if (idx === -1) return;
    while (openStack.length > idx) {
      const popped = openStack.pop();
      if (popped) out.push(`</${popped}>`);
    }
  };

  for (const token of tokens) {
    if (skipTag !== null) {
      if (token.type === 'open' && !token.selfClosing && token.tag === skipTag) {
        skipDepth++;
      } else if (token.type === 'close' && token.tag === skipTag) {
        skipDepth--;
        if (skipDepth <= 0) {
          skipTag = null;
          skipDepth = 0;
        }
      }
      continue;
    }

    if (token.type === 'text') {
      const decoded = decodeHtmlEntities(token.value);
      out.push(escapeHtmlText(decoded));
      continue;
    }

    if (token.type === 'open') {
      if (DROP_SUBTREE_TAGS.has(token.tag) || hasBlockedAttribute(token.attrs)) {
        if (!token.selfClosing) {
          skipTag = token.tag;
          skipDepth = 1;
        }
        continue;
      }

      if (!ALLOWED_TAGS.has(token.tag)) {
        if (preserveBlockBreaks && BLOCK_BREAK_TAGS.has(token.tag) && !endsWithBreakOrBlockClose(out)) {
          out.push('<br />');
        }
        continue;
      }

      if (token.tag === 'br') {
        out.push('<br />');
        continue;
      }

      if (token.tag === 'hr') {
        out.push('<hr />');
        continue;
      }

      if (token.tag === 'img') {
        const imgHtml = buildImgTag(token.attrs, mediaProxyBase);
        if (imgHtml) out.push(imgHtml);
        continue;
      }

      // Implicitly close an open <p> before starting a new <p>.
      if (token.tag === 'p' && openStack.includes('p')) {
        closeTagInStack('p');
      }

      out.push(`<${token.tag}>`);
      if (!token.selfClosing) {
        openStack.push(token.tag);
      }
      continue;
    }

    // token.type === 'close'
    if (ALLOWED_TAGS.has(token.tag) && !VOID_TAGS.has(token.tag)) {
      closeTagInStack(token.tag);
    } else if (preserveBlockBreaks && BLOCK_BREAK_TAGS.has(token.tag) && !endsWithBreakOrBlockClose(out)) {
      out.push('<br />');
    }
  }

  while (openStack.length > 0) {
    const popped = openStack.pop();
    if (popped) out.push(`</${popped}>`);
  }

  return out.join('').trim();
}

/**
 * Strips dangerous elements, inline styles, and ad/promo wrappers, keeping only the
 * safe formatting allowlist (`p`, `em`, `strong`, `i`, `b`, `u`, `br`, `hr`, `blockquote`, `img`).
 * Suitable for AO3 start/end notes and rich summaries.
 */
export function sanitizeHtml(rawHtml: string, options: SanitizeOptions = {}): string {
  return sanitizeHtmlInternal(rawHtml, options, false);
}

/**
 * Decodes and strips all HTML tags, returning normalized plain text.
 * Useful for summaries, titles, and plain-text comment displays.
 */
export function stripHtmlToText(rawHtml: string): string {
  const sanitized = sanitizeHtmlInternal(rawHtml, {}, true);
  const withBreaks = sanitized
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|blockquote)>/gi, '\n\n')
    .replace(/<hr\s*\/?>/gi, '\n---\n')
    .replace(/<[^>]+>/g, '');

  return decodeHtmlEntities(withBreaks)
    .replace(/\u00A0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function hasVisibleContent(fragmentHtml: string): boolean {
  if (/<img\b/i.test(fragmentHtml) || /<hr\b/i.test(fragmentHtml)) {
    return true;
  }
  const textOnly = decodeHtmlEntities(fragmentHtml.replace(/<[^>]+>/g, ''))
    .replace(/\u00A0/g, ' ')
    .trim();
  return textOnly.length > 0;
}

function trimEdgeBreaks(fragmentHtml: string): string {
  return fragmentHtml
    .replace(/^(?:\s|<br\s*\/?>)+/i, '')
    .replace(/(?:\s|<br\s*\/?>)+$/i, '')
    .trim();
}

/**
 * Sanitizes chapter body HTML and splits it into indexed `UnifiedParagraph` entries.
 * - Preserves Wattpad `data-p-id` paragraph anchors (and attaches `commentCount` when supplied).
 * - Preserves safe inline formatting, standalone `<hr />` dividers, `<blockquote>` blocks, and proxied `<img />`.
 * - Drops scripts, styles, ad/promo wrappers, AO3 landmark headings, and empty spacer paragraphs.
 */
export function splitIntoParagraphs(
  rawHtml: string,
  options: SanitizeOptions = {},
): UnifiedParagraph[] {
  const mediaProxyBase = options.mediaProxyBase ?? '';
  const commentCounts = options.commentCounts;
  const tokens = tokenizeHtml(rawHtml);

  const paragraphs: UnifiedParagraph[] = [];

  let skipTag: string | null = null;
  let skipDepth = 0;

  let currentParts: string[] = [];
  let currentInlineStack: string[] = [];
  let currentParagraphId: string | undefined;
  let inExplicitP = false;

  let blockquoteDepth = 0;
  let blockquoteParts: string[] = [];
  let blockquoteStack: string[] = [];

  let consecutiveLooseBreaks = 0;

  const pushParagraph = (html: string, paragraphId?: string): void => {
    const cleaned = html === '<hr />' ? html : trimEdgeBreaks(html);
    if (!hasVisibleContent(cleaned)) return;

    const entry: UnifiedParagraph = {
      index: paragraphs.length,
      html: cleaned,
    };
    if (paragraphId) {
      entry.paragraphId = paragraphId;
      const count = commentCounts?.[paragraphId];
      if (typeof count === 'number' && count > 0) {
        entry.commentCount = count;
      }
    }
    paragraphs.push(entry);
  };

  const flushCurrent = (): void => {
    while (currentInlineStack.length > 0) {
      const popped = currentInlineStack.pop();
      if (popped) currentParts.push(`</${popped}>`);
    }
    const html = currentParts.join('');
    pushParagraph(html, currentParagraphId);
    currentParts = [];
    currentInlineStack = [];
    currentParagraphId = undefined;
    inExplicitP = false;
    consecutiveLooseBreaks = 0;
  };

  const closeTagOn = (stack: string[], parts: string[], tag: string): void => {
    const idx = stack.lastIndexOf(tag);
    if (idx === -1) return;
    while (stack.length > idx) {
      const popped = stack.pop();
      if (popped) parts.push(`</${popped}>`);
    }
  };

  const flushBlockquote = (): void => {
    while (blockquoteStack.length > 0) {
      const popped = blockquoteStack.pop();
      if (popped) blockquoteParts.push(`</${popped}>`);
    }
    const inner = trimEdgeBreaks(blockquoteParts.join(''));
    if (hasVisibleContent(inner)) {
      pushParagraph(`<blockquote>${inner}</blockquote>`);
    }
    blockquoteParts = [];
    blockquoteStack = [];
    blockquoteDepth = 0;
  };

  for (const token of tokens) {
    if (skipTag !== null) {
      if (token.type === 'open' && !token.selfClosing && token.tag === skipTag) {
        skipDepth++;
      } else if (token.type === 'close' && token.tag === skipTag) {
        skipDepth--;
        if (skipDepth <= 0) {
          skipTag = null;
          skipDepth = 0;
        }
      }
      continue;
    }

    // Handle tokens inside a <blockquote> block.
    if (blockquoteDepth > 0) {
      if (token.type === 'text') {
        blockquoteParts.push(escapeHtmlText(decodeHtmlEntities(token.value)));
        continue;
      }
      if (token.type === 'open') {
        if (DROP_SUBTREE_TAGS.has(token.tag) || hasBlockedAttribute(token.attrs)) {
          if (!token.selfClosing) {
            skipTag = token.tag;
            skipDepth = 1;
          }
          continue;
        }
        if (token.tag === 'blockquote' && !token.selfClosing) {
          blockquoteDepth++;
          continue;
        }
        if (token.tag === 'br') {
          blockquoteParts.push('<br />');
        } else if (token.tag === 'hr') {
          blockquoteParts.push('<hr />');
        } else if (token.tag === 'img') {
          const imgHtml = buildImgTag(token.attrs, mediaProxyBase);
          if (imgHtml) blockquoteParts.push(imgHtml);
        } else if (token.tag === 'p') {
          if (blockquoteStack.includes('p')) {
            closeTagOn(blockquoteStack, blockquoteParts, 'p');
          }
          blockquoteParts.push('<p>');
          if (!token.selfClosing) blockquoteStack.push('p');
        } else if (INLINE_FORMATTING_TAGS.has(token.tag)) {
          blockquoteParts.push(`<${token.tag}>`);
          if (!token.selfClosing) blockquoteStack.push(token.tag);
        }
        continue;
      }

      // Close token inside blockquote.
      if (token.tag === 'blockquote') {
        blockquoteDepth--;
        if (blockquoteDepth <= 0) {
          flushBlockquote();
        }
      } else if (token.tag === 'p' || INLINE_FORMATTING_TAGS.has(token.tag)) {
        closeTagOn(blockquoteStack, blockquoteParts, token.tag);
      }
      continue;
    }

    // Top-level / paragraph-level handling.
    if (token.type === 'text') {
      const decoded = decodeHtmlEntities(token.value);
      if (decoded.trim().length > 0) {
        consecutiveLooseBreaks = 0;
      }
      currentParts.push(escapeHtmlText(decoded));
      continue;
    }

    if (token.type === 'open') {
      if (DROP_SUBTREE_TAGS.has(token.tag) || hasBlockedAttribute(token.attrs)) {
        if (!token.selfClosing) {
          skipTag = token.tag;
          skipDepth = 1;
        }
        continue;
      }

      if (token.tag === 'blockquote') {
        flushCurrent();
        if (!token.selfClosing) {
          blockquoteDepth = 1;
          blockquoteParts = [];
          blockquoteStack = [];
        }
        continue;
      }

      if (token.tag === 'p') {
        flushCurrent();
        inExplicitP = true;
        const pId = token.attrs['data-p-id']?.trim();
        currentParagraphId = pId || undefined;
        continue;
      }

      if (token.tag === 'hr') {
        const savedPId = currentParagraphId;
        const hadExplicitP: boolean = inExplicitP;
        const countBefore = paragraphs.length;
        flushCurrent();
        const flushedParagraph = paragraphs.length > countBefore;
        pushParagraph('<hr />', hadExplicitP && !flushedParagraph ? savedPId : undefined);
        inExplicitP = hadExplicitP;
        continue;
      }

      if (token.tag === 'br') {
        if (!inExplicitP) {
          consecutiveLooseBreaks++;
          if (consecutiveLooseBreaks >= 2) {
            flushCurrent();
            continue;
          }
        }
        currentParts.push('<br />');
        continue;
      }

      if (token.tag === 'img') {
        const imgHtml = buildImgTag(token.attrs, mediaProxyBase);
        if (imgHtml) {
          consecutiveLooseBreaks = 0;
          currentParts.push(imgHtml);
        }
        continue;
      }

      if (INLINE_FORMATTING_TAGS.has(token.tag)) {
        consecutiveLooseBreaks = 0;
        currentParts.push(`<${token.tag}>`);
        if (!token.selfClosing) {
          currentInlineStack.push(token.tag);
        }
        continue;
      }

      if (!inExplicitP && BLOCK_BREAK_TAGS.has(token.tag)) {
        flushCurrent();
      }
      continue;
    }

    // token.type === 'close'
    if (token.tag === 'p') {
      flushCurrent();
    } else if (INLINE_FORMATTING_TAGS.has(token.tag)) {
      closeTagOn(currentInlineStack, currentParts, token.tag);
    } else if (!inExplicitP && BLOCK_BREAK_TAGS.has(token.tag)) {
      flushCurrent();
    }
  }

  if (blockquoteDepth > 0) {
    flushBlockquote();
  }
  flushCurrent();

  return paragraphs;
}
