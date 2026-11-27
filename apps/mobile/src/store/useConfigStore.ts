import * as SecureStore from "expo-secure-store";
import { create } from "zustand";

export type LibraryViewMode = "grid" | "list";
export type LibrarySort = "lastRead" | "title" | "author" | "unread";

const KEYS = {
  ao3Cookie: "wattpad2017_ao3_cookie",
  displayName: "wattpad2017_display_name",
  pinnedFandoms: "wattpad2017_pinned_fandoms",
  recentSearches: "wattpad2017_recent_searches",
  wattpadProxyUrl: "wattpad2017_wattpad_proxy_url",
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
  ao3Cookie: string;
  displayName: string;
  pinnedFandoms: string[];
  recentSearches: string[];
  wattpadProxyUrl: string;
  libraryViewMode: LibraryViewMode;
  librarySort: LibrarySort;
  unreadUpdatesCount: number;
  configVersion: number;
  hydrated: boolean;

  hydrate: () => Promise<void>;
  setAo3Cookie: (cookie: string) => Promise<void>;
  setDisplayName: (name: string) => Promise<void>;
  setWattpadProxyUrl: (url: string) => Promise<void>;
  bumpConfigVersion: () => void;
  addPinnedFandom: (fandom: string) => Promise<void>;
  removePinnedFandom: (fandom: string) => Promise<void>;
  addRecentSearch: (query: string) => Promise<void>;
  removeRecentSearch: (query: string) => Promise<void>;
  clearRecentSearches: () => Promise<void>;
  setLibraryViewMode: (mode: LibraryViewMode) => void;
  setLibrarySort: (sort: LibrarySort) => void;
  setUnreadUpdatesCount: (count: number) => void;
}

export const useConfigStore = create<ConfigState>((set, get) => ({
  ao3Cookie: "",
  displayName: "Reader",
  pinnedFandoms: DEFAULT_PINNED_FANDOMS,
  recentSearches: [],
  wattpadProxyUrl: "",
  libraryViewMode: "grid",
  librarySort: "lastRead",
  unreadUpdatesCount: 0,
  configVersion: 0,
  hydrated: false,

  hydrate: async () => {
    const [ao3Cookie, displayName, pinnedRaw, recentRaw, wattpadProxyUrl] =
      await Promise.all([
        safeGetSecure(KEYS.ao3Cookie),
        safeGetSecure(KEYS.displayName),
        safeGetSecure(KEYS.pinnedFandoms),
        safeGetSecure(KEYS.recentSearches),
        safeGetSecure(KEYS.wattpadProxyUrl),
      ]);

    const parsedFandoms = parseStringArray(pinnedRaw);
    const parsedRecent = parseStringArray(recentRaw);

    set((state) => ({
      ao3Cookie,
      displayName: displayName || "Reader",
      pinnedFandoms: parsedFandoms ?? DEFAULT_PINNED_FANDOMS,
      recentSearches: parsedRecent ?? [],
      wattpadProxyUrl,
      configVersion: state.configVersion + 1,
      hydrated: true,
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

  setWattpadProxyUrl: async (url: string) => {
    const clean = url.trim();
    await safeSetSecure(KEYS.wattpadProxyUrl, clean);
    set((state) => ({
      wattpadProxyUrl: clean,
      configVersion: state.configVersion + 1,
    }));
  },

  bumpConfigVersion: () => {
    set((state) => ({
      configVersion: state.configVersion + 1,
    }));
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

  addRecentSearch: async (query: string) => {
    const clean = query.trim();
    if (!clean) return;
    let next: string[] = [];
    set((state) => {
      const filtered = state.recentSearches.filter(
        (item) => item.toLowerCase() !== clean.toLowerCase(),
      );
      next = [clean, ...filtered].slice(0, 8);
      return { recentSearches: next };
    });
    await safeSetSecure(KEYS.recentSearches, JSON.stringify(next));
  },

  removeRecentSearch: async (query: string) => {
    let next: string[] = [];
    set((state) => {
      next = state.recentSearches.filter((item) => item !== query);
      return { recentSearches: next };
    });
    await safeSetSecure(KEYS.recentSearches, JSON.stringify(next));
  },

  clearRecentSearches: async () => {
    set({ recentSearches: [] });
    await safeSetSecure(KEYS.recentSearches, "");
  },

  setLibraryViewMode: (libraryViewMode) => set({ libraryViewMode }),
  setLibrarySort: (librarySort) => set({ librarySort }),
  setUnreadUpdatesCount: (unreadUpdatesCount) => set({ unreadUpdatesCount }),
}));
