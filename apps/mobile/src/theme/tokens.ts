/**
 * Exact 2017 Wattpad visual tokens (pre-2018 rebrand era: Material 1 / iOS 10–11).
 * Flat orange-on-white, crisp 2px–4px radii, 1px hairlines, zero glassmorphism.
 */
export const TOKENS = {
  colors: {
    brandOrange: "#FF500A",
    brandOrangePressed: "#E04305",
    completedTeal: "#00B2B2",
    /** Used exclusively as a 16px-tall corner AO3 pill on AO3 cards/covers. */
    ao3Crimson: "#990000",

    bgPrimary: "#FFFFFF",
    bgSectionBand: "#F2F2F2",
    bgLibraryCanvas: "#FAFAFA",
    bgChip: "#EEEEEE",
    borderHairline: "#E5E5E5",
    borderCover: "#E0E0E0",
    borderButton: "#CCCCCC",

    textPrimary: "#222222",
    textSecondary: "#6F6F6F",
    textTabInactive: "#757575",
    textMuted: "#9B9B9B",
    textOnOrange: "#FFFFFF",

    progressTrack: "rgba(0, 0, 0, 0.22)",
    progressTrackLight: "#E0E0E0",
    offlineBadgeBg: "#2E7D32",

    readerLightBg: "#FFFFFF",
    readerLightText: "#222222",
    readerLightSecondary: "#6F6F6F",
    readerLightNoteBg: "#F7F7F7",

    readerSepiaBg: "#F4ECD8",
    readerSepiaText: "#3B2E1E",
    readerSepiaSecondary: "#6E5A44",
    readerSepiaNoteBg: "#EAE0C8",

    readerNightBg: "#181818",
    readerOledBg: "#000000",
    readerNightText: "#CCCCCC",
    readerNightSecondary: "#8C8C8C",
    readerNightNoteBg: "#242424",
  },

  radius: {
    cover: 2,
    chip: 3,
    button: 4,
    card: 4,
  },

  layout: {
    topBarHeight: 52,
    subTabBarHeight: 44,
    subTabIndicatorHeight: 2.5,
    bottomTabBarHeight: 52,
    sectionBandHeight: 8,
    coverAspectRatio: 0.64, // Classic 256x400 (2:3) Wattpad cover
    progressBarHeight: 3,
    libraryGridPadding: 12,
    libraryGridGap: 12,
    readerHorizontalMargin: 22,
  },

  typography: {
    topBarTitle: { fontSize: 19, fontWeight: "600" as const },
    subTabLabel: {
      fontSize: 12,
      fontWeight: "600" as const,
      letterSpacing: 0.6,
    },
    sectionHeader: { fontSize: 16, fontWeight: "700" as const },
    cardTitle: { fontSize: 13, fontWeight: "500" as const, lineHeight: 17 },
    meta: { fontSize: 11, fontWeight: "400" as const, lineHeight: 15 },
    tabLabel: { fontSize: 10, fontWeight: "500" as const },
  },
} as const;

export type ReaderThemeKey = "light" | "sepia" | "night";

export interface ReaderPalette {
  bg: string;
  text: string;
  secondary: string;
  noteBg: string;
  border: string;
}

export function getReaderPalette(
  theme: ReaderThemeKey,
  oledNight: boolean,
): ReaderPalette {
  if (theme === "sepia") {
    return {
      bg: TOKENS.colors.readerSepiaBg,
      text: TOKENS.colors.readerSepiaText,
      secondary: TOKENS.colors.readerSepiaSecondary,
      noteBg: TOKENS.colors.readerSepiaNoteBg,
      border: "#D8CBAF",
    };
  }
  if (theme === "night") {
    return {
      bg: oledNight ? TOKENS.colors.readerOledBg : TOKENS.colors.readerNightBg,
      text: TOKENS.colors.readerNightText,
      secondary: TOKENS.colors.readerNightSecondary,
      noteBg: TOKENS.colors.readerNightNoteBg,
      border: "#303030",
    };
  }
  return {
    bg: TOKENS.colors.readerLightBg,
    text: TOKENS.colors.readerLightText,
    secondary: TOKENS.colors.readerLightSecondary,
    noteBg: TOKENS.colors.readerLightNoteBg,
    border: TOKENS.colors.borderHairline,
  };
}
