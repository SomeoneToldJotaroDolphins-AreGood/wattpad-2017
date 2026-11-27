/**
 * Pure helpers for storing and resolving cached cover image paths relative to
 * the app's Documents directory so iOS sandbox container UUID rotations never
 * break persisted `local_cover_uri` references.
 */
export const COVERS_DIR_NAME = "covers";

function isSafeFilename(name: string): boolean {
  return (
    name.length > 0 &&
    name !== "." &&
    name !== ".." &&
    !name.includes("..") &&
    !name.includes("/") &&
    !name.includes("\\")
  );
}

/**
 * Normalizes a `covers/<filename>` relative path or `file://.../covers/<filename>`
 * URI into the canonical relative `covers/<filename>` form for SQLite storage.
 * Arbitrary `file://` URIs outside `covers/` are preserved as-is; unsafe or
 * non-file paths return `null`.
 */
export function toStoredCoverPath(
  uriOrRelative: string | null | undefined,
): string | null {
  if (!uriOrRelative) return null;
  const trimmed = uriOrRelative.trim();
  if (!trimmed) return null;

  const relMatch = /^covers\/([^/?#]+)$/.exec(trimmed);
  if (relMatch) {
    const filename = relMatch[1] ?? "";
    return isSafeFilename(filename) ? `${COVERS_DIR_NAME}/${filename}` : null;
  }

  if (trimmed.startsWith("file://")) {
    const absMatch = /\/covers\/([^/?#]+)$/.exec(trimmed);
    if (absMatch) {
      const filename = absMatch[1] ?? "";
      return isSafeFilename(filename) ? `${COVERS_DIR_NAME}/${filename}` : null;
    }
    if (
      trimmed.includes("/../") ||
      trimmed.endsWith("/..") ||
      trimmed.includes("\\")
    ) {
      return null;
    }
    return trimmed;
  }

  return null;
}

/**
 * Resolves a stored relative `covers/<filename>` (or legacy/container-rotated
 * `file://.../covers/<filename>`) against the current `documentDirUri`.
 */
export function resolveCoverUri(
  stored: string | null | undefined,
  documentDirUri: string,
): string | null {
  if (!stored) return null;
  const trimmed = stored.trim();
  if (!trimmed) return null;

  const normalized = toStoredCoverPath(trimmed);
  if (!normalized) return null;
  if (normalized.startsWith(`${COVERS_DIR_NAME}/`)) {
    const base = documentDirUri.endsWith("/")
      ? documentDirUri
      : `${documentDirUri}/`;
    return `${base}${normalized}`;
  }

  return normalized;
}
