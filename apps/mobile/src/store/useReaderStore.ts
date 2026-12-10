import { create } from "zustand";
import * as SecureStore from "expo-secure-store";
import {
  deleteAppSetting,
  getAppSetting,
  setAppSetting,
} from "../db/schema";
import {
  readPreferenceWithMigration,
  writePreference,
  type PreferenceDbAdapter,
  type SecureAdapter,
} from "./preferencePersistence";
import {
  DEFAULT_READER_SETTINGS,
  MAX_AUTO_SCROLL_SPEED,
  MAX_FONT_SIZE,
  MIN_AUTO_SCROLL_SPEED,
  MIN_FONT_SIZE,
  parseReaderSettings,
  type ReaderFontKey,
  type ReaderLineSpacing,
  type ReaderMargin,
  type ReaderMode,
  type ReaderParagraphSpacing,
  type ReaderSettingsValues,
  type ReaderTextAlign,
} from "./readerSettings";
import type { ReaderThemeKey } from "../theme/tokens";

export type {
  ReaderFontKey,
  ReaderLineSpacing,
  ReaderMargin,
  ReaderMode,
  ReaderParagraphSpacing,
  ReaderTextAlign,
};

export interface ReaderSettingsState extends ReaderSettingsValues {
  hydrated: boolean;

  hydrate: () => Promise<void>;
  setTheme: (theme: ReaderThemeKey) => void;
  setOledNight: (oledNight: boolean) => void;
  setFontFamily: (fontFamily: ReaderFontKey) => void;
  stepFontSize: (delta: number) => void;
  setFontSize: (size: number) => void;
  setLineSpacing: (spacing: ReaderLineSpacing) => void;
  setTextAlign: (textAlign: ReaderTextAlign) => void;
  setMargins: (margins: ReaderMargin) => void;
  setParagraphSpacing: (paragraphSpacing: ReaderParagraphSpacing) => void;
  setParagraphIndent: (paragraphIndent: boolean) => void;
  setUseSystemBrightness: (useSystemBrightness: boolean) => void;
  setBrightness: (brightness: number) => void;
  setReadingMode: (mode: ReaderMode) => void;
  setPagingEdgeTaps: (pagingEdgeTaps: boolean) => void;
  setShowInlineComments: (showInlineComments: boolean) => void;
  setAutoExpandNotes: (autoExpandNotes: boolean) => void;
  setAutoScrollSpeed: (speed: number) => void;
  resetDefaults: () => void;
}

const STORAGE_KEY = "reader_settings_v1";

function toValues(state: ReaderSettingsValues): ReaderSettingsValues {
  return {
    theme: state.theme,
    oledNight: state.oledNight,
    fontFamily: state.fontFamily,
    fontSize: state.fontSize,
    lineSpacing: state.lineSpacing,
    textAlign: state.textAlign,
    margins: state.margins,
    paragraphSpacing: state.paragraphSpacing,
    paragraphIndent: state.paragraphIndent,
    useSystemBrightness: state.useSystemBrightness,
    brightness: state.brightness,
    readingMode: state.readingMode,
    pagingEdgeTaps: state.pagingEdgeTaps,
    showInlineComments: state.showInlineComments,
    autoExpandNotes: state.autoExpandNotes,
    autoScrollSpeed: state.autoScrollSpeed,
  };
}

const dbAdapter: PreferenceDbAdapter = {
  get: getAppSetting,
  set: setAppSetting,
  delete: deleteAppSetting,
};

const secureAdapter: SecureAdapter = {
  isAvailable: () => SecureStore.isAvailableAsync(),
  get: (key) => SecureStore.getItemAsync(key),
  set: (key, value) => SecureStore.setItemAsync(key, value),
  delete: (key) => SecureStore.deleteItemAsync(key),
};

async function persist(state: ReaderSettingsValues): Promise<void> {
  try {
    await writePreference(
      STORAGE_KEY,
      JSON.stringify(toValues(state)),
      dbAdapter,
      secureAdapter,
    );
  } catch {
    // Persistence is best-effort; reading settings still apply in-session.
  }
}

export const useReaderStore = create<ReaderSettingsState>((set, get) => {
  const update = (partial: Partial<ReaderSettingsValues>): void => {
    set(partial);
    void persist(get());
  };
  return {
    ...DEFAULT_READER_SETTINGS,
    hydrated: false,

    hydrate: async () => {
      try {
        const raw = await readPreferenceWithMigration(
          STORAGE_KEY,
          dbAdapter,
          secureAdapter,
        );
        if (raw) {
          const parsed = parseReaderSettings(raw);
          if (parsed) set(parsed);
        }
      } catch {
        // Fall back to defaults when storage is unavailable.
      }
      set({ hydrated: true });
    },

    setTheme: (theme) => update({ theme }),
    setOledNight: (oledNight) => update({ oledNight }),
    setFontFamily: (fontFamily) => update({ fontFamily }),
    stepFontSize: (delta) => {
      if (!Number.isFinite(delta)) return;
      update({
        fontSize: Math.max(
          MIN_FONT_SIZE,
          Math.min(MAX_FONT_SIZE, get().fontSize + delta),
        ),
      });
    },
    setFontSize: (size) => {
      if (!Number.isFinite(size)) return;
      update({
        fontSize: Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, size)),
      });
    },
    setLineSpacing: (lineSpacing) => update({ lineSpacing }),
    setTextAlign: (textAlign) => update({ textAlign }),
    setMargins: (margins) => update({ margins }),
    setParagraphSpacing: (paragraphSpacing) => update({ paragraphSpacing }),
    setParagraphIndent: (paragraphIndent) => update({ paragraphIndent }),
    setUseSystemBrightness: (useSystemBrightness) =>
      update({ useSystemBrightness }),
    setBrightness: (brightness) => {
      if (!Number.isFinite(brightness)) return;
      update({
        useSystemBrightness: false,
        brightness: Math.max(0.1, Math.min(1, brightness)),
      });
    },
    setReadingMode: (readingMode) => update({ readingMode }),
    setPagingEdgeTaps: (pagingEdgeTaps) => update({ pagingEdgeTaps }),
    setShowInlineComments: (showInlineComments) =>
      update({ showInlineComments }),
    setAutoExpandNotes: (autoExpandNotes) => update({ autoExpandNotes }),
    setAutoScrollSpeed: (speed) => {
      if (!Number.isFinite(speed)) return;
      const clamped = Math.max(
        MIN_AUTO_SCROLL_SPEED,
        Math.min(MAX_AUTO_SCROLL_SPEED, speed),
      );
      update({ autoScrollSpeed: Math.round(clamped * 10) / 10 });
    },
    resetDefaults: () => update({ ...DEFAULT_READER_SETTINGS }),
  };
});
