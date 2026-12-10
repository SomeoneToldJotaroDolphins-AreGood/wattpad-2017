import * as SecureStore from "expo-secure-store";
import { create } from "zustand";
import {
  deleteAppSetting,
  getAppSetting,
  setAppSetting,
} from "../db/schema";
import {
  readPreferenceWithMigration,
  readSecret,
  writePreference,
  writeSecret,
  type PreferenceDbAdapter,
  type SecureAdapter,
} from "./preferencePersistence";

export type LibraryViewMode = "grid" | "list";
export type LibrarySort = "lastRead" | "title" | "author" | "unread";

const KEYS = {
  ao3Cookie: "wattpad2017_ao3_cookie",
  displayName: "wattpad2017_display_name",
  pinnedFandoms: "wattpad2017_pinned_fandoms",
  recentSearches: "wattpad2017_recent_searches",
  wattpadProxyUrl: "wattpad2017_wattpad_proxy_url",
  libraryViewMode: "wattpad2017_library_view_mode",
  librarySort: "wattpad2017_library_sort",
} as const;

function parseLibraryViewMode(raw: string): LibraryViewMode | null {
  return raw === "grid" || raw === "list" ? raw : null;
}

function parseLibrarySort(raw: string): LibrarySort | null {
  return raw === "lastRead" || raw === "title" || raw === "author" || raw === "unread"
    ? raw
    : null;
}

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
    try {
      const [
        ao3Cookie,
        displayName,
        pinnedRaw,
        recentRaw,
        wattpadProxyUrl,
        viewModeRaw,
        sortRaw,
      ] = await Promise.all([
        readSecret(KEYS.ao3Cookie, secureAdapter),
        readPreferenceWithMigration(KEYS.displayName, dbAdapter, secureAdapter),
        readPreferenceWithMigration(
          KEYS.pinnedFandoms,
          dbAdapter,
          secureAdapter,
        ),
        readPreferenceWithMigration(
          KEYS.recentSearches,
          dbAdapter,
          secureAdapter,
        ),
        readPreferenceWithMigration(
          KEYS.wattpadProxyUrl,
          dbAdapter,
          secureAdapter,
        ),
        readPreferenceWithMigration(
          KEYS.libraryViewMode,
          dbAdapter,
          secureAdapter,
        ),
        readPreferenceWithMigration(
          KEYS.librarySort,
          dbAdapter,
          secureAdapter,
        ),
      ]);

      const parsedFandoms = parseStringArray(pinnedRaw);
      const parsedRecent = parseStringArray(recentRaw);
      const parsedViewMode = parseLibraryViewMode(viewModeRaw);
      const parsedSort = parseLibrarySort(sortRaw);

      set((state) => ({
        ao3Cookie,
        displayName: displayName || "Reader",
        pinnedFandoms: parsedFandoms ?? DEFAULT_PINNED_FANDOMS,
        recentSearches: parsedRecent ?? [],
        wattpadProxyUrl,
        libraryViewMode: parsedViewMode ?? state.libraryViewMode,
        librarySort: parsedSort ?? state.librarySort,
        configVersion: state.configVersion + 1,
      }));
    } catch {
      // Fall back to in-memory defaults if storage fails unexpectedly.
    } finally {
      set({ hydrated: true });
    }
  },

  setAo3Cookie: async (cookie: string) => {
    const clean = cookie.trim();
    await writeSecret(KEYS.ao3Cookie, clean, secureAdapter);
    set((state) => ({
      ao3Cookie: clean,
      configVersion: state.configVersion + 1,
    }));
  },

  setDisplayName: async (name: string) => {
    const clean = name.trim() || "Reader";
    set({ displayName: clean });
    try {
      await writePreference(KEYS.displayName, clean, dbAdapter, secureAdapter);
    } catch {
      // Best-effort preference persistence.
    }
  },

  setWattpadProxyUrl: async (url: string) => {
    const clean = url.trim();
    await writePreference(
      KEYS.wattpadProxyUrl,
      clean,
      dbAdapter,
      secureAdapter,
    );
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
      try {
        await writePreference(
          KEYS.pinnedFandoms,
          JSON.stringify(next),
          dbAdapter,
          secureAdapter,
        );
      } catch {
        // Best-effort preference persistence.
      }
    }
  },

  removePinnedFandom: async (fandom: string) => {
    let next: string[] = [];
    set((state) => {
      next = state.pinnedFandoms.filter((item) => item !== fandom);
      return { pinnedFandoms: next };
    });
    try {
      await writePreference(
        KEYS.pinnedFandoms,
        JSON.stringify(next),
        dbAdapter,
        secureAdapter,
      );
    } catch {
      // Best-effort preference persistence.
    }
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
    try {
      await writePreference(
        KEYS.recentSearches,
        JSON.stringify(next),
        dbAdapter,
        secureAdapter,
      );
    } catch {
      // Best-effort preference persistence.
    }
  },

  removeRecentSearch: async (query: string) => {
    let next: string[] = [];
    set((state) => {
      next = state.recentSearches.filter((item) => item !== query);
      return { recentSearches: next };
    });
    try {
      await writePreference(
        KEYS.recentSearches,
        JSON.stringify(next),
        dbAdapter,
        secureAdapter,
      );
    } catch {
      // Best-effort preference persistence.
    }
  },

  clearRecentSearches: async () => {
    set({ recentSearches: [] });
    try {
      await writePreference(KEYS.recentSearches, "", dbAdapter, secureAdapter);
    } catch {
      // Best-effort preference persistence.
    }
  },

  setLibraryViewMode: (libraryViewMode) => {
    set({ libraryViewMode });
    void writePreference(
      KEYS.libraryViewMode,
      libraryViewMode,
      dbAdapter,
      secureAdapter,
    ).catch(() => undefined);
  },
  setLibrarySort: (librarySort) => {
    set({ librarySort });
    void writePreference(
      KEYS.librarySort,
      librarySort,
      dbAdapter,
      secureAdapter,
    ).catch(() => undefined);
  },
  setUnreadUpdatesCount: (unreadUpdatesCount) => set({ unreadUpdatesCount }),
}));
