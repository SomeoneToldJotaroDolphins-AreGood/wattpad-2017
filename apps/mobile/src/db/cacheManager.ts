/**
 * Local cache accounting + clearing (cover image files only).
 * Chapter text lives in SQLite and is managed by the library, not here.
 */
import { Directory, File, Paths } from "expo-file-system";
import { resolveCoverUri } from "../utils/coverPath";
import { clearAllLocalCoverUris } from "./schema";

function coversDirectory(): Directory {
  return new Directory(Paths.document, "covers");
}

export async function getCoverCacheSize(): Promise<number> {
  try {
    const dir = coversDirectory();
    if (!dir.exists) return 0;
    let total = 0;
    for (const entry of dir.list()) {
      if (entry instanceof File) {
        total += entry.size ?? 0;
      }
    }
    return total;
  } catch {
    return 0;
  }
}

/** Deletes downloaded cover files; returns bytes freed. */
export async function clearCoverCache(): Promise<number> {
  let freed = 0;
  try {
    const dir = coversDirectory();
    if (dir.exists) {
      for (const entry of dir.list()) {
        if (entry instanceof File) {
          const size = entry.size ?? 0;
          try {
            entry.delete();
            freed += size;
          } catch {
            // Best-effort: a locked file must not abort the whole clear.
          }
        }
      }
    }
  } catch {
    // Cache clearing is best-effort.
  }
  try {
    await clearAllLocalCoverUris();
  } catch {
    // Best-effort: SQLite cleanup must not throw after files are deleted.
  }
  return freed;
}

/** Best-effort deletion of a single cached cover file by file:// URI or relative cover path. */
export function deleteLocalCoverFile(uri: string | null | undefined): void {
  const resolved = resolveCoverUri(uri, Paths.document.uri);
  if (!resolved || !resolved.startsWith("file://")) return;
  try {
    const file = new File(resolved);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Best-effort: ignore missing or locked cover files.
  }
}
