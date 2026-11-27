/**
 * Authentic 2017 Wattpad v6.x visual tokens (verified against pre-rebrand APK
 * `resources.arsc` and October 2017 Play Store screenshots).
 * Classic Wattpad orange (#FF9912 / #FF8C00), #00B2B2 teal tabs/progress,
 * #F8F7F2 warm paper canvas, #DED8CF hairlines, flat Material 1 geometry.
 */
export const TOKENS = {
  colors: {
    brandOrange: "#FF9912", // wattpad_orange
    brandOrangePressed: "#FF8C00", // wattpad_dark_orange (also active bottom tab tint)
    brandOrangeDeep: "#D25D07", // action_bar_menu_item_pressed
    brandOrangeLink: "#B84D00", // WCAG AA accessible orange text/links on light surfaces
    wattpadRed: "#FF500A", // wattpad_red (2017 APK accent)
    completedTeal: "#00B2B2", // wattpad_teal (sub-tab underline, progress bars, completed badge)
    tealDark: "#006B6E", // wattpad_dark_teal (WCAG AA on white & #E8F8F8)
    notificationRed: "#EF3B3B", // nav_tab_notification_indicator
    /** Used exclusively as a 16px-tall corner AO3 pill on AO3 cards/covers. */
    ao3Crimson: "#990000",
    wattpadTintBg: "#FFF8EE",
    wattpadBorder: "#F0D5AC",
    ao3TintBg: "#FAF2F1",
    ao3Border: "#E5C6C3",

    bgPrimary: "#FFFFFF",
    bgSectionBand: "#EEEDE5", // placeholder_fill
    bgLibraryCanvas: "#F8F7F2", // beige_background / discover_background / library_background
    bgChip: "#EDEDED", // wattpad_light_grey
    borderHairline: "#DED8CF", // list_divider / bottom_bar_stroke / list_item_border
    borderCover: "#DED8CF", // placeholder_border
    borderButton: "#B5AFA6", // flat 2017 outline button border

    textPrimary: "#333333", // wattpad_dark_grey
    textHeading: "#3D3A36", // greyish_brown
    textBodySecondary: "#4E4B46", // activity_feed_story_description
    textSecondary: "#635E5A", // WCAG AA secondary metadata
    textSubTabInactive: "#66615C", // WCAG AA unselected sub-tab label
    textTabInactive: "#766F6A", // WCAG AA 3:1+ UI icon/tab label
    textMuted: "#6B655F", // WCAG AA muted timestamps & placeholders
    textOnOrange: "#FFFFFF",

    progressTrack: "#DED8CF", // classic below-cover progress track
    progressTrackLight: "#CCCCCC", // reading_progress_seek_bar_unfilled
    offlineBadgeBg: "#2CA627", // green_darkened
    offlineText: "#1E7B1A", // WCAG AA green offline status text
    disabledBg: "#E4DFD7",
    disabledBorder: "#CFC9BF",
    disabledText: "#5F5A54",
    commentBubbleBg: "#CCCCCC", // classic grey inline comment speech bubble
    commentBubbleActive: "#F89B33", // comment_dialog_comment_clickable_text

    readerLightBg: "#FFFFFF", // reader_theme_normal_background
    readerLightText: "#000000", // reader_theme_normal_text
    readerLightSecondary: "#666666", // reader_theme_normal_settings_font
    readerLightNoteBg: "#F4F4F4", // reader_theme_normal_button

    readerSepiaBg: "#FBF0DA", // reader_theme_sepia_background
    readerSepiaText: "#5A4637", // reader_theme_sepia_text
    readerSepiaSecondary: "#6B5B4B", // reader_theme_sepia_settings_font (WCAG AA)
    readerSepiaNoteBg: "#F8F5F0", // reader_theme_sepia_button

    readerNightBg: "#181818",
    readerOledBg: "#000000", // reader_theme_inverted_background
    readerNightText: "#999999", // reader_theme_inverted_text
    readerNightSecondary: "#AAAAAA", // reader_theme_inverted_text_light
    readerNightNoteBg: "#222222", // reader_theme_inverted_settings_button
  },

  radius: {
    cover: 1,
    chip: 3,
    button: 3,
    card: 2,
  },

  layout: {
    topBarHeight: 52,
    subTabBarHeight: 44,
    subTabIndicatorHeight: 3,
    bottomTabBarHeight: 50,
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
    cardTitle: { fontSize: 12, fontWeight: "500" as const, lineHeight: 16 },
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
      border: "#D0CCBC",
    };
  }
  if (theme === "night") {
    return {
      bg: oledNight ? TOKENS.colors.readerOledBg : TOKENS.colors.readerNightBg,
      text: TOKENS.colors.readerNightText,
      secondary: TOKENS.colors.readerNightSecondary,
      noteBg: TOKENS.colors.readerNightNoteBg,
      border: "#555555",
    };
  }
  return {
    bg: TOKENS.colors.readerLightBg,
    text: TOKENS.colors.readerLightText,
    secondary: TOKENS.colors.readerLightSecondary,
    noteBg: TOKENS.colors.readerLightNoteBg,
    border: "#DDDDDD",
  };
}
