import type { ReaderThemeKey } from "../theme/tokens";

export type ReaderFontKey = "georgia" | "merriweather" | "system" | "mono";
export type ReaderLineSpacing = "compact" | "normal" | "relaxed";
export type ReaderMode = "scroll" | "paging";
export type ReaderTextAlign = "left" | "justify";
export type ReaderMargin = "narrow" | "normal" | "wide";
export type ReaderParagraphSpacing = "compact" | "normal" | "wide";

export const MIN_FONT_SIZE = 13;
export const MAX_FONT_SIZE = 26;
export const MIN_AUTO_SCROLL_SPEED = 0.5;
export const MAX_AUTO_SCROLL_SPEED = 3.0;

export interface ReaderSettingsValues {
  theme: ReaderThemeKey;
  oledNight: boolean;
  fontFamily: ReaderFontKey;
  fontSize: number;
  lineSpacing: ReaderLineSpacing;
  textAlign: ReaderTextAlign;
  margins: ReaderMargin;
  paragraphSpacing: ReaderParagraphSpacing;
  paragraphIndent: boolean;
  useSystemBrightness: boolean;
  brightness: number;
  readingMode: ReaderMode;
  pagingEdgeTaps: boolean;
  showInlineComments: boolean;
  autoExpandNotes: boolean;
  autoScrollSpeed: number;
}

export const DEFAULT_READER_SETTINGS: ReaderSettingsValues = {
  theme: "light",
  oledNight: false,
  fontFamily: "georgia",
  fontSize: 17,
  lineSpacing: "normal",
  textAlign: "left",
  margins: "normal",
  paragraphSpacing: "normal",
  paragraphIndent: false,
  useSystemBrightness: true,
  brightness: 0.85,
  readingMode: "scroll",
  pagingEdgeTaps: false,
  showInlineComments: true,
  autoExpandNotes: false,
  autoScrollSpeed: 1.0,
};

const THEMES: readonly ReaderThemeKey[] = ["light", "sepia", "night"];
const FONTS: readonly ReaderFontKey[] = [
  "georgia",
  "merriweather",
  "system",
  "mono",
];
const SPACINGS: readonly ReaderLineSpacing[] = ["compact", "normal", "relaxed"];
const MODES: readonly ReaderMode[] = ["scroll", "paging"];
const ALIGNMENTS: readonly ReaderTextAlign[] = ["left", "justify"];
const MARGINS: readonly ReaderMargin[] = ["narrow", "normal", "wide"];
const PARAGRAPH_SPACINGS: readonly ReaderParagraphSpacing[] = [
  "compact",
  "normal",
  "wide",
];

function pick<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function clampNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : fallback;
}

/** Validates persisted JSON against the allowed enums/ranges (trust boundary). */
export function parseReaderSettings(raw: string): ReaderSettingsValues | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const obj = data as Record<string, unknown>;
  return {
    theme: pick(obj.theme, THEMES, DEFAULT_READER_SETTINGS.theme),
    oledNight: obj.oledNight === true,
    fontFamily: pick(obj.fontFamily, FONTS, DEFAULT_READER_SETTINGS.fontFamily),
    fontSize: clampNumber(
      obj.fontSize,
      MIN_FONT_SIZE,
      MAX_FONT_SIZE,
      DEFAULT_READER_SETTINGS.fontSize,
    ),
    lineSpacing: pick(
      obj.lineSpacing,
      SPACINGS,
      DEFAULT_READER_SETTINGS.lineSpacing,
    ),
    textAlign: pick(obj.textAlign, ALIGNMENTS, DEFAULT_READER_SETTINGS.textAlign),
    margins: pick(obj.margins, MARGINS, DEFAULT_READER_SETTINGS.margins),
    paragraphSpacing: pick(
      obj.paragraphSpacing,
      PARAGRAPH_SPACINGS,
      DEFAULT_READER_SETTINGS.paragraphSpacing,
    ),
    paragraphIndent: obj.paragraphIndent === true,
    useSystemBrightness:
      typeof obj.useSystemBrightness === "boolean"
        ? obj.useSystemBrightness
        : DEFAULT_READER_SETTINGS.useSystemBrightness,
    brightness: clampNumber(
      obj.brightness,
      0.1,
      1,
      DEFAULT_READER_SETTINGS.brightness,
    ),
    readingMode: pick(
      obj.readingMode,
      MODES,
      DEFAULT_READER_SETTINGS.readingMode,
    ),
    pagingEdgeTaps: obj.pagingEdgeTaps === true,
    showInlineComments:
      typeof obj.showInlineComments === "boolean"
        ? obj.showInlineComments
        : DEFAULT_READER_SETTINGS.showInlineComments,
    autoExpandNotes: obj.autoExpandNotes === true,
    autoScrollSpeed: clampNumber(
      obj.autoScrollSpeed,
      MIN_AUTO_SCROLL_SPEED,
      MAX_AUTO_SCROLL_SPEED,
      DEFAULT_READER_SETTINGS.autoScrollSpeed,
    ),
  };
}
