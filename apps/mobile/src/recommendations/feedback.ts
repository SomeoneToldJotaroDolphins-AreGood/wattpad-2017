import type { UnifiedWork, WorkId, WorkStatus } from "@wattpad2017/shared";
import type { DismissedWorkSignal, ViewedWorkSignal } from "./engine";

export const MAX_RECENT_VIEWS = 20;
export const MAX_DISMISSED_WORKS = 100;

function sanitizeStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

function isValidWorkId(value: unknown): value is WorkId {
  return (
    typeof value === "string" &&
    (value.startsWith("wp:") || value.startsWith("ao3:")) &&
    value.length > 3
  );
}

function isValidSource(value: unknown): value is "wattpad" | "ao3" {
  return value === "wattpad" || value === "ao3";
}

function isValidStatus(value: unknown): value is WorkStatus {
  return value === "ongoing" || value === "completed" || value === "unknown";
}

export function workToViewedSignal(
  work: UnifiedWork,
  nowMs = Date.now(),
): ViewedWorkSignal {
  return {
    id: work.id,
    source: work.source,
    title: work.title,
    authorId: work.author.id,
    authorName: work.author.name,
    fandoms: [...(work.tags.fandoms ?? [])],
    relationships: [...(work.tags.relationships ?? [])],
    characters: [...(work.tags.characters ?? [])],
    freeform: [...work.tags.freeform],
    language: work.language,
    ...(work.rating ? { rating: work.rating } : {}),
    status: work.status,
    ...(work.stats.wordCount !== undefined
      ? { wordCount: work.stats.wordCount }
      : {}),
    viewedAt: nowMs,
  };
}

export function workToDismissedSignal(
  work: UnifiedWork,
  nowMs = Date.now(),
): DismissedWorkSignal {
  return {
    id: work.id,
    source: work.source,
    title: work.title,
    authorId: work.author.id,
    fandoms: [...(work.tags.fandoms ?? [])],
    relationships: [...(work.tags.relationships ?? [])],
    freeform: [...work.tags.freeform],
    dismissedAt: nowMs,
  };
}

export function parseViewedSignals(raw: string | null): ViewedWorkSignal[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: ViewedWorkSignal[] = [];
    const seen = new Set<WorkId>();

    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      if (
        !isValidWorkId(obj.id) ||
        !isValidSource(obj.source) ||
        typeof obj.title !== "string" ||
        typeof obj.viewedAt !== "number" ||
        !Number.isFinite(obj.viewedAt)
      ) {
        continue;
      }
      if (seen.has(obj.id)) continue;
      seen.add(obj.id);

      out.push({
        id: obj.id,
        source: obj.source,
        title: obj.title,
        authorId: typeof obj.authorId === "string" ? obj.authorId : "",
        authorName: typeof obj.authorName === "string" ? obj.authorName : "",
        fandoms: sanitizeStringList(obj.fandoms),
        relationships: sanitizeStringList(obj.relationships),
        characters: sanitizeStringList(obj.characters),
        freeform: sanitizeStringList(obj.freeform),
        language: typeof obj.language === "string" ? obj.language : "English",
        ...(typeof obj.rating === "string" ? { rating: obj.rating } : {}),
        status: isValidStatus(obj.status) ? obj.status : "unknown",
        ...(typeof obj.wordCount === "number" && Number.isFinite(obj.wordCount)
          ? { wordCount: obj.wordCount }
          : {}),
        viewedAt: obj.viewedAt,
      });

      if (out.length >= MAX_RECENT_VIEWS) break;
    }

    return out;
  } catch {
    return [];
  }
}

export function parseDismissedSignals(
  raw: string | null,
): DismissedWorkSignal[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: DismissedWorkSignal[] = [];
    const seen = new Set<WorkId>();

    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      if (
        !isValidWorkId(obj.id) ||
        !isValidSource(obj.source) ||
        typeof obj.title !== "string" ||
        typeof obj.dismissedAt !== "number" ||
        !Number.isFinite(obj.dismissedAt)
      ) {
        continue;
      }
      if (seen.has(obj.id)) continue;
      seen.add(obj.id);

      out.push({
        id: obj.id,
        source: obj.source,
        title: obj.title,
        authorId: typeof obj.authorId === "string" ? obj.authorId : "",
        fandoms: sanitizeStringList(obj.fandoms),
        relationships: sanitizeStringList(obj.relationships),
        freeform: sanitizeStringList(obj.freeform),
        dismissedAt: obj.dismissedAt,
      });

      if (out.length >= MAX_DISMISSED_WORKS) break;
    }

    return out;
  } catch {
    return [];
  }
}

export function upsertViewedSignal(
  list: readonly ViewedWorkSignal[],
  next: ViewedWorkSignal,
): ViewedWorkSignal[] {
  return [next, ...list.filter((item) => item.id !== next.id)].slice(
    0,
    MAX_RECENT_VIEWS,
  );
}

export function upsertDismissedSignal(
  list: readonly DismissedWorkSignal[],
  next: DismissedWorkSignal,
): DismissedWorkSignal[] {
  return [next, ...list.filter((item) => item.id !== next.id)].slice(
    0,
    MAX_DISMISSED_WORKS,
  );
}

export function removeDismissedSignal(
  list: readonly DismissedWorkSignal[],
  workId: WorkId,
): DismissedWorkSignal[] {
  return list.filter((item) => item.id !== workId);
}
