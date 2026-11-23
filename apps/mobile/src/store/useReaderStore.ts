import { create } from "zustand";
import * as SecureStore from "expo-secure-store";
import {
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  parseReaderSettings,
  type ReaderFontKey,
  type ReaderLineSpacing,
  type ReaderMode,
  type ReaderSettingsValues,
} from "./readerSettings";
import type { ReaderThemeKey } from "../theme/tokens";

export type { ReaderFontKey, ReaderLineSpacing, ReaderMode };

export interface ReaderSettingsState extends ReaderSettingsValues {
  hydrated: boolean;

  hydrate: () => Promise<void>;
  setTheme: (theme: ReaderThemeKey) => void;
  setOledNight: (oledNight: boolean) => void;
  setFontFamily: (fontFamily: ReaderFontKey) => void;
  stepFontSize: (delta: number) => void;
  setFontSize: (size: number) => void;
  setLineSpacing: (spacing: ReaderLineSpacing) => void;
  setBrightness: (brightness: number) => void;
  setReadingMode: (mode: ReaderMode) => void;
}

const STORAGE_KEY = "reader_settings_v1";

async function persist(state: ReaderSettingsValues): Promise<void> {
  try {
    if (!(await SecureStore.isAvailableAsync())) return;
    await SecureStore.setItemAsync(
      STORAGE_KEY,
      JSON.stringify({
        theme: state.theme,
        oledNight: state.oledNight,
        fontFamily: state.fontFamily,
        fontSize: state.fontSize,
        lineSpacing: state.lineSpacing,
        brightness: state.brightness,
        readingMode: state.readingMode,
      }),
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
    theme: "light",
    oledNight: false,
    fontFamily: "georgia",
    fontSize: 17,
    lineSpacing: "normal",
    brightness: 0.85,
    readingMode: "scroll",
    hydrated: false,

    hydrate: async () => {
      try {
        if (await SecureStore.isAvailableAsync()) {
          const raw = await SecureStore.getItemAsync(STORAGE_KEY);
          if (raw) {
            const parsed = parseReaderSettings(raw);
            if (parsed) set(parsed);
          }
        }
      } catch {
        // Fall back to defaults when SecureStore is unavailable.
      }
      set({ hydrated: true });
    },

    setTheme: (theme) => update({ theme }),
    setOledNight: (oledNight) => update({ oledNight }),
    setFontFamily: (fontFamily) => update({ fontFamily }),
    stepFontSize: (delta) =>
      update({
        fontSize: Math.max(
          MIN_FONT_SIZE,
          Math.min(MAX_FONT_SIZE, get().fontSize + delta),
        ),
      }),
    setFontSize: (size) =>
      update({
        fontSize: Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, size)),
      }),
    setLineSpacing: (lineSpacing) => update({ lineSpacing }),
    setBrightness: (brightness) =>
      update({ brightness: Math.max(0.1, Math.min(1, brightness)) }),
    setReadingMode: (readingMode) => update({ readingMode }),
  };
});
