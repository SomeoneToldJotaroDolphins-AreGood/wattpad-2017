import type { ReaderThemeKey } from "../theme/tokens";

export type ReaderFontKey = "georgia" | "merriweather" | "system" | "mono";
export type ReaderLineSpacing = "compact" | "normal" | "relaxed";
export type ReaderMode = "scroll" | "paging";

export const MIN_FONT_SIZE = 13;
export const MAX_FONT_SIZE = 26;

export interface ReaderSettingsValues {
  theme: ReaderThemeKey;
  oledNight: boolean;
  fontFamily: ReaderFontKey;
  fontSize: number;
  lineSpacing: ReaderLineSpacing;
  brightness: number;
  readingMode: ReaderMode;
}

const THEMES: readonly ReaderThemeKey[] = ["light", "sepia", "night"];
const FONTS: readonly ReaderFontKey[] = [
  "georgia",
  "merriweather",
  "system",
  "mono",
];
const SPACINGS: readonly ReaderLineSpacing[] = ["compact", "normal", "relaxed"];
const MODES: readonly ReaderMode[] = ["scroll", "paging"];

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
    theme: pick(obj.theme, THEMES, "light"),
    oledNight: obj.oledNight === true,
    fontFamily: pick(obj.fontFamily, FONTS, "georgia"),
    fontSize: clampNumber(obj.fontSize, MIN_FONT_SIZE, MAX_FONT_SIZE, 17),
    lineSpacing: pick(obj.lineSpacing, SPACINGS, "normal"),
    brightness: clampNumber(obj.brightness, 0.1, 1, 0.85),
    readingMode: pick(obj.readingMode, MODES, "scroll"),
  };
}
