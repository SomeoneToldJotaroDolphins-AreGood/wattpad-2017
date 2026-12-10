import { decodeHtmlEntities } from "@wattpad2017/shared";

/**
 * Minimal renderer model for already-sanitized paragraph HTML.
 * Only the shared sanitizer allowlist can reach here (p/em/strong/i/b/u/br/hr/blockquote/img),
 * so this parser never needs to defend against scripts or styles.
 */
export interface RichInline {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

export type RichNode =
  | { kind: "text"; inlines: RichInline[]; quoted: boolean }
  | { kind: "image"; url: string }
  | { kind: "rule" };

const TOKEN_RE = /<[^>]*>|[^<]+/g;

function readAttr(tag: string, name: string): string | null {
  const match = new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(
    tag,
  );
  if (!match) return null;
  return match[2] ?? match[3] ?? null;
}

/** Converts a sanitized paragraph fragment into flat render nodes. */
export function parseParagraphHtml(html: string): RichNode[] {
  const nodes: RichNode[] = [];
  let inlines: RichInline[] = [];
  let bold = 0;
  let italic = 0;
  let underline = 0;
  let quoted = 0;

  const flush = (): void => {
    if (inlines.length === 0) return;
    nodes.push({ kind: "text", inlines, quoted: quoted > 0 });
    inlines = [];
  };

  const pushText = (text: string): void => {
    if (text.length === 0) return;
    const next: RichInline = {
      text,
      bold: bold > 0,
      italic: italic > 0,
      underline: underline > 0,
    };
    const last = inlines[inlines.length - 1];
    if (
      last &&
      last.bold === next.bold &&
      last.italic === next.italic &&
      last.underline === next.underline
    ) {
      last.text += next.text;
      return;
    }
    inlines.push(next);
  };

  for (const token of html.match(TOKEN_RE) ?? []) {
    if (!token.startsWith("<")) {
      pushText(decodeHtmlEntities(token));
      continue;
    }

    const nameMatch = /^<\/?\s*([a-zA-Z0-9]+)/.exec(token);
    const name = nameMatch?.[1]?.toLowerCase();
    if (!name) continue;
    const closing = token.startsWith("</");
    const selfClosing = !closing && /\/>\s*$/.test(token);

    switch (name) {
      case "br":
        pushText("\n");
        break;
      case "hr":
        flush();
        nodes.push({ kind: "rule" });
        break;
      case "img": {
        const src = readAttr(token, "src") ?? readAttr(token, "data-src");
        if (src) {
          flush();
          nodes.push({ kind: "image", url: decodeHtmlEntities(src) });
        }
        break;
      }
      case "strong":
      case "b":
        if (!selfClosing) bold = Math.max(0, bold + (closing ? -1 : 1));
        break;
      case "em":
      case "i":
        if (!selfClosing) italic = Math.max(0, italic + (closing ? -1 : 1));
        break;
      case "u":
        if (!selfClosing) underline = Math.max(0, underline + (closing ? -1 : 1));
        break;
      case "blockquote":
        flush();
        if (!selfClosing) quoted = Math.max(0, quoted + (closing ? -1 : 1));
        break;
      case "p":
        if (closing) flush();
        break;
      default:
        // Unknown wrappers carry no inline styling.
        break;
    }
  }

  flush();
  return nodes;
}

/** Plain-text fallback (used for accessibility labels and previews). */
export function richNodesToText(nodes: RichNode[]): string {
  return nodes
    .map((node) => {
      if (node.kind === "rule") return "---";
      if (node.kind === "image") return "[image]";
      return node.inlines.map((inline) => inline.text).join("");
    })
    .join("\n")
    .trim();
}
