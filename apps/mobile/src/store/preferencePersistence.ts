/**
 * Pure persistence helpers for preferences and secrets.
 *
 * Non-secret preferences store SQLite-first with one-way migration from legacy
 * SecureStore entries and fallback to SecureStore if SQLite fails. This keeps
 * settings reliable in sideloaded iOS IPAs where Keychain entitlement errors
 * (OSStatus -34018) can break SecureStore.
 *
 * Secrets (such as the AO3 session cookie) stay strictly in SecureStore and
 * surface errors instead of silently succeeding.
 */

export interface PreferenceDbAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface SecureAdapter {
  isAvailable(): Promise<boolean>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/**
 * Reads a non-secret preference from SQLite, migrating any legacy non-empty
 * SecureStore value into SQLite on first read.
 */
export async function readPreferenceWithMigration(
  key: string,
  db: PreferenceDbAdapter,
  secure: SecureAdapter,
): Promise<string> {
  try {
    const stored = await db.get(key);
    if (stored !== null) return stored;
  } catch {
    // Fall through to legacy SecureStore lookup.
  }

  try {
    if (await secure.isAvailable()) {
      const legacy = await secure.get(key);
      if (legacy && legacy.length > 0) {
        await db.set(key, legacy).catch(() => undefined);
        return legacy;
      }
    }
  } catch {
    // Ignore Keychain failures on sideloaded builds.
  }

  return "";
}

/**
 * Writes (or deletes when empty after trimming) a non-secret preference.
 * Persists to SQLite first and falls back to SecureStore only if SQLite throws.
 */
export async function writePreference(
  key: string,
  value: string,
  db: PreferenceDbAdapter,
  secure: SecureAdapter,
): Promise<void> {
  const trimmed = value.trim();
  try {
    if (!trimmed) {
      await db.delete(key);
      try {
        if (await secure.isAvailable()) {
          await secure.delete(key);
        }
      } catch {
        // Best-effort cleanup of any legacy Keychain entry.
      }
    } else {
      await db.set(key, trimmed);
    }
    return;
  } catch (dbErr) {
    try {
      if (!(await secure.isAvailable())) {
        throw dbErr;
      }
      if (!trimmed) {
        await secure.delete(key);
      } else {
        await secure.set(key, trimmed);
      }
    } catch {
      throw dbErr;
    }
  }
}

/** Best-effort read for a secret stored strictly in SecureStore. */
export async function readSecret(
  key: string,
  secure: SecureAdapter,
): Promise<string> {
  try {
    if (!(await secure.isAvailable())) return "";
    return (await secure.get(key)) ?? "";
  } catch {
    return "";
  }
}

/**
 * Writes or deletes a secret strictly in SecureStore.
 * Throws if SecureStore is unavailable or the Keychain operation fails.
 */
export async function writeSecret(
  key: string,
  value: string,
  secure: SecureAdapter,
): Promise<void> {
  if (!(await secure.isAvailable())) {
    throw new Error("Secure storage is unavailable.");
  }
  const trimmed = value.trim();
  if (!trimmed) {
    await secure.delete(key);
  } else {
    await secure.set(key, trimmed);
  }
}
