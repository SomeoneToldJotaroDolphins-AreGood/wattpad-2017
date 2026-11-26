import * as SecureStore from "expo-secure-store";
import { create } from "zustand";

export type LibraryViewMode = "grid" | "list";
export type LibrarySort = "lastRead" | "title" | "author" | "unread";

const KEYS = {
  relayBaseUrl: "wattpad2017_relay_base_url",
  relaySecret: "wattpad2017_relay_secret",
  ao3Cookie: "wattpad2017_ao3_cookie",
  displayName: "wattpad2017_display_name",
  pinnedFandoms: "wattpad2017_pinned_fandoms",
} as const;

const DEFAULT_PINNED_FANDOMS: string[] = [
  "Harry Potter - J. K. Rowling",
  "Marvel Cinematic Universe",
  "Percy Jackson and the Olympians",
  "Star Wars - All Media Types",
];

function parseStringArray(raw: string): string[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((item) => item.trim());
  } catch {
    return null;
  }
}

async function safeGetSecure(key: string): Promise<string> {
  try {
    const available = await SecureStore.isAvailableAsync();
    if (!available) return "";
    return (await SecureStore.getItemAsync(key)) ?? "";
  } catch {
    return "";
  }
}

async function safeSetSecure(key: string, value: string): Promise<void> {
  try {
    const available = await SecureStore.isAvailableAsync();
    if (!available) return;
    const trimmed = value.trim();
    if (!trimmed) {
      await SecureStore.deleteItemAsync(key);
    } else {
      await SecureStore.setItemAsync(key, trimmed);
    }
  } catch {
    // Graceful degradation on environments without native keychain
  }
}

export interface ConfigState {
  relayBaseUrl: string;
  relaySecret: string;
  ao3Cookie: string;
  displayName: string;
  pinnedFandoms: string[];
  libraryViewMode: LibraryViewMode;
  librarySort: LibrarySort;
  unreadUpdatesCount: number;
  configVersion: number;
  hydrated: boolean;

  hydrate: () => Promise<void>;
  setRelayConfig: (baseUrl: string, secret: string) => Promise<void>;
  setAo3Cookie: (cookie: string) => Promise<void>;
  setDisplayName: (name: string) => Promise<void>;
  addPinnedFandom: (fandom: string) => Promise<void>;
  removePinnedFandom: (fandom: string) => Promise<void>;
  setLibraryViewMode: (mode: LibraryViewMode) => void;
  setLibrarySort: (sort: LibrarySort) => void;
  setUnreadUpdatesCount: (count: number) => void;
}

export const useConfigStore = create<ConfigState>((set, get) => ({
  relayBaseUrl: "",
  relaySecret: "",
  ao3Cookie: "",
  displayName: "Reader",
  pinnedFandoms: DEFAULT_PINNED_FANDOMS,
  libraryViewMode: "grid",
  librarySort: "lastRead",
  unreadUpdatesCount: 0,
  configVersion: 0,
  hydrated: false,

  hydrate: async () => {
    const [relayBaseUrl, relaySecret, ao3Cookie, displayName, pinnedRaw] =
      await Promise.all([
        safeGetSecure(KEYS.relayBaseUrl),
        safeGetSecure(KEYS.relaySecret),
        safeGetSecure(KEYS.ao3Cookie),
        safeGetSecure(KEYS.displayName),
        safeGetSecure(KEYS.pinnedFandoms),
      ]);

    const parsedFandoms = parseStringArray(pinnedRaw);

    set((state) => ({
      relayBaseUrl,
      relaySecret,
      ao3Cookie,
      displayName: displayName || "Reader",
      pinnedFandoms: parsedFandoms ?? DEFAULT_PINNED_FANDOMS,
      configVersion: state.configVersion + 1,
      hydrated: true,
    }));
  },

  setRelayConfig: async (baseUrl: string, secret: string) => {
    const cleanUrl = baseUrl.trim().replace(/\/+$/, "");
    const cleanSecret = secret.trim();
    await Promise.all([
      safeSetSecure(KEYS.relayBaseUrl, cleanUrl),
      safeSetSecure(KEYS.relaySecret, cleanSecret),
    ]);
    set((state) => ({
      relayBaseUrl: cleanUrl,
      relaySecret: cleanSecret,
      configVersion: state.configVersion + 1,
    }));
  },

  setAo3Cookie: async (cookie: string) => {
    const clean = cookie.trim();
    await safeSetSecure(KEYS.ao3Cookie, clean);
    set((state) => ({
      ao3Cookie: clean,
      configVersion: state.configVersion + 1,
    }));
  },

  setDisplayName: async (name: string) => {
    const clean = name.trim() || "Reader";
    await safeSetSecure(KEYS.displayName, clean);
    set({ displayName: clean });
  },

  addPinnedFandom: async (fandom: string) => {
    const clean = fandom.trim();
    if (!clean) return;
    let next: string[] | null = null;
    set((state) => {
      if (
        state.pinnedFandoms.some(
          (item) => item.toLowerCase() === clean.toLowerCase(),
        )
      ) {
        return state;
      }
      next = [...state.pinnedFandoms, clean].slice(0, 12);
      return { pinnedFandoms: next };
    });
    if (next) {
      await safeSetSecure(KEYS.pinnedFandoms, JSON.stringify(next));
    }
  },

  removePinnedFandom: async (fandom: string) => {
    let next: string[] = [];
    set((state) => {
      next = state.pinnedFandoms.filter((item) => item !== fandom);
      return { pinnedFandoms: next };
    });
    await safeSetSecure(KEYS.pinnedFandoms, JSON.stringify(next));
  },

  setLibraryViewMode: (libraryViewMode) => set({ libraryViewMode }),
  setLibrarySort: (librarySort) => set({ librarySort }),
  setUnreadUpdatesCount: (unreadUpdatesCount) => set({ unreadUpdatesCount }),
}));
