import { create } from "zustand";
import type { UnifiedWork, WorkId } from "@wattpad2017/shared";
import { getAppSetting, setAppSetting } from "../db/schema";
import type { DismissedWorkSignal, ViewedWorkSignal } from "../recommendations/engine";
import {
  parseDismissedSignals,
  parseViewedSignals,
  removeDismissedSignal,
  upsertDismissedSignal,
  upsertViewedSignal,
  workToDismissedSignal,
  workToViewedSignal,
} from "../recommendations/feedback";

const KEYS = {
  recentViews: "wattpad2017_rec_recent_views",
  dismissedWorks: "wattpad2017_rec_dismissed",
} as const;

export interface RecommendationState {
  recentViews: ViewedWorkSignal[];
  dismissedWorks: DismissedWorkSignal[];
  hydrated: boolean;

  hydrate: () => Promise<void>;
  recordViewedWork: (work: UnifiedWork) => void;
  dismissWork: (work: UnifiedWork) => void;
  undoDismissWork: (workId: WorkId) => void;
  clearDismissedWorks: () => void;
}

export const useRecommendationStore = create<RecommendationState>((set, get) => ({
  recentViews: [],
  dismissedWorks: [],
  hydrated: false,

  hydrate: async () => {
    try {
      const [viewsRaw, dismissedRaw] = await Promise.all([
        getAppSetting(KEYS.recentViews),
        getAppSetting(KEYS.dismissedWorks),
      ]);
      set({
        recentViews: parseViewedSignals(viewsRaw),
        dismissedWorks: parseDismissedSignals(dismissedRaw),
      });
    } catch {
      // Fall back to empty defaults if SQLite read fails.
    } finally {
      set({ hydrated: true });
    }
  },

  recordViewedWork: (work) => {
    if (work.isLocked) return;
    const signal = workToViewedSignal(work);
    const next = upsertViewedSignal(get().recentViews, signal);
    set({ recentViews: next });
    void setAppSetting(KEYS.recentViews, JSON.stringify(next)).catch(
      () => undefined,
    );
  },

  dismissWork: (work) => {
    const signal = workToDismissedSignal(work);
    const next = upsertDismissedSignal(get().dismissedWorks, signal);
    set({ dismissedWorks: next });
    void setAppSetting(KEYS.dismissedWorks, JSON.stringify(next)).catch(
      () => undefined,
    );
  },

  undoDismissWork: (workId) => {
    const next = removeDismissedSignal(get().dismissedWorks, workId);
    set({ dismissedWorks: next });
    void setAppSetting(KEYS.dismissedWorks, JSON.stringify(next)).catch(
      () => undefined,
    );
  },

  clearDismissedWorks: () => {
    set({ dismissedWorks: [] });
    void setAppSetting(KEYS.dismissedWorks, "").catch(() => undefined);
  },
}));
