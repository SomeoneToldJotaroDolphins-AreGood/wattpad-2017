import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import * as Sharing from "expo-sharing";
import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import { AppHeader } from "../src/components/AppHeader";
import {
  getDefaultWattpadProxyUrl,
  normalizeProxyBaseUrl,
} from "../src/api/wattpadProxy";
import { useConfigStore } from "../src/store/useConfigStore";
import {
  exportLibraryBackup,
  importLibraryBackup,
} from "../src/db/schema";
import { parseLibraryBackup } from "../src/db/backup";
import { clearCoverCache, getCoverCacheSize } from "../src/db/cacheManager";
import { formatBytes } from "../src/utils/format";
import { TOKENS } from "../src/theme/tokens";

export default function SettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const storedCookie = useConfigStore((s) => s.ao3Cookie);
  const storedName = useConfigStore((s) => s.displayName);
  const storedProxyUrl = useConfigStore((s) => s.wattpadProxyUrl);
  const setAo3Cookie = useConfigStore((s) => s.setAo3Cookie);
  const setDisplayName = useConfigStore((s) => s.setDisplayName);
  const setWattpadProxyUrl = useConfigStore((s) => s.setWattpadProxyUrl);

  const defaultProxyUrl = getDefaultWattpadProxyUrl();

  const [cookie, setCookie] = useState(storedCookie);
  const [displayName, setDisplayNameLocal] = useState(storedName);
  const [proxyUrl, setProxyUrl] = useState(storedProxyUrl);
  const [proxyTestMsg, setProxyTestMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [cacheSize, setCacheSize] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const proxyTestAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setCookie(storedCookie);
  }, [storedCookie]);

  useEffect(() => {
    setDisplayNameLocal(storedName);
  }, [storedName]);

  useEffect(() => {
    setProxyUrl(storedProxyUrl);
  }, [storedProxyUrl]);

  useEffect(() => {
    return () => {
      proxyTestAbortRef.current?.abort();
    };
  }, []);

  const refreshCacheSize = useCallback(() => {
    void getCoverCacheSize()
      .then(setCacheSize)
      .catch(() => setCacheSize(null));
  }, []);

  useEffect(refreshCacheSize, [refreshCacheSize]);

  const handleSaveCookie = useCallback(async () => {
    setBusy("cookie");
    try {
      await setAo3Cookie(cookie);
      Alert.alert(
        "Saved",
        cookie.trim()
          ? "AO3 session cookie stored. It is only sent directly to archiveofourown.org."
          : "AO3 session cookie removed.",
      );
    } catch {
      Alert.alert("Could not save", "Secure storage is unavailable.");
    } finally {
      setBusy(null);
    }
  }, [cookie, setAo3Cookie]);

  const handleSaveName = useCallback(async () => {
    const clean = displayName.trim() || "Reader";
    if (clean === storedName) return;
    setBusy("name");
    try {
      await setDisplayName(clean);
    } finally {
      setBusy(null);
    }
  }, [displayName, storedName, setDisplayName]);

  const handleSaveProxy = useCallback(async () => {
    const trimmed = proxyUrl.trim();
    const normalized = trimmed ? normalizeProxyBaseUrl(trimmed) : "";
    if (trimmed && !normalized) {
      Alert.alert(
        "Invalid Proxy URL",
        "Enter a valid https:// base URL (for example, https://wattpad2017-proxy.example.workers.dev).",
      );
      return;
    }

    setBusy("proxy");
    try {
      const value = normalized ?? "";
      await setWattpadProxyUrl(value);
      setProxyUrl(value);
      setProxyTestMsg(null);
      Alert.alert(
        "Saved",
        value
          ? "Wattpad fallback proxy URL saved. It will only be used when direct Wattpad connections fail."
          : defaultProxyUrl
            ? "Custom proxy override cleared. Using the built-in fallback proxy."
            : "Wattpad fallback proxy URL cleared.",
      );
    } catch {
      Alert.alert("Could not save", "Local storage is unavailable.");
    } finally {
      setBusy(null);
    }
  }, [proxyUrl, setWattpadProxyUrl, defaultProxyUrl]);

  const handleTestProxy = useCallback(async () => {
    const effective = normalizeProxyBaseUrl(proxyUrl.trim() || defaultProxyUrl);
    if (!effective) {
      setProxyTestMsg({
        ok: false,
        text: "Enter a valid https:// proxy URL first.",
      });
      return;
    }

    proxyTestAbortRef.current?.abort();
    const controller = new AbortController();
    proxyTestAbortRef.current = controller;
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 10_000);

    setBusy("proxy-test");
    setProxyTestMsg(null);
    try {
      const res = await fetch(`${effective}/health`, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (!res.ok) {
        setProxyTestMsg({
          ok: false,
          text: `Proxy responded with HTTP ${res.status}.`,
        });
        return;
      }
      const data = (await res.json().catch(() => null)) as { ok?: unknown } | null;
      if (data && data.ok === true) {
        setProxyTestMsg({ ok: true, text: "Proxy reachable and healthy." });
      } else {
        setProxyTestMsg({
          ok: false,
          text: "Unexpected response from proxy /health endpoint.",
        });
      }
    } catch (err) {
      if (controller.signal.aborted && !timedOut) return;
      setProxyTestMsg({
        ok: false,
        text: timedOut
          ? "Proxy health check timed out after 10s."
          : err instanceof Error
            ? err.message
            : "Could not reach proxy.",
      });
    } finally {
      clearTimeout(timeoutId);
      if (proxyTestAbortRef.current === controller) {
        proxyTestAbortRef.current = null;
      }
      setBusy(null);
    }
  }, [proxyUrl, defaultProxyUrl]);

  const handleClearCache = useCallback(() => {
    Alert.alert(
      "Clear cover cache",
      "Downloaded cover images will be removed. Your library, chapters and reading progress are kept.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clear",
          style: "destructive",
          onPress: () => {
            setBusy("cache");
            void clearCoverCache()
              .then((freed) => {
                Alert.alert("Cache cleared", `${formatBytes(freed)} freed.`);
                refreshCacheSize();
              })
              .catch(() => Alert.alert("Could not clear cache"))
              .finally(() => setBusy(null));
          },
        },
      ],
    );
  }, [refreshCacheSize]);

  const handleExport = useCallback(async () => {
    setBusy("export");
    try {
      const backup = await exportLibraryBackup();
      const dir = new Directory(Paths.cache, "backups");
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
      const stamp = new Date(backup.exportedAt)
        .toISOString()
        .slice(0, 10);
      const file = new File(dir, `wattpad2017-library-${stamp}.json`);
      if (file.exists) file.delete();
      file.create();
      file.write(JSON.stringify(backup, null, 2));

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, {
          mimeType: "application/json",
          dialogTitle: "Export library backup",
          UTI: "public.json",
        });
      } else {
        Alert.alert("Backup written", file.uri);
      }
    } catch (err) {
      Alert.alert(
        "Export failed",
        err instanceof Error ? err.message : "Could not write the backup file.",
      );
    } finally {
      setBusy(null);
    }
  }, []);

  const handleImport = useCallback(async () => {
    setBusy("import");
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ["application/json", "text/plain"],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (picked.canceled) return;
      const asset = picked.assets[0];
      if (!asset) return;

      const raw = await new File(asset.uri).text();
      const backup = parseLibraryBackup(raw);
      if (!backup) {
        Alert.alert(
          "Invalid backup",
          "That file is not a valid Wattpad 2017 library backup.",
        );
        return;
      }

      Alert.alert(
        "Import library",
        `Merge ${backup.works.length} works and ${backup.readingLists.length} reading lists? Existing entries are kept and updated, never deleted.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Import",
            onPress: () => {
              setBusy("import");
              void importLibraryBackup(backup)
                .then((result) => {
                  Alert.alert(
                    "Import complete",
                    `${result.works} works, ${result.chapters} chapters and ${result.lists} lists merged.`,
                  );
                  refreshCacheSize();
                })
                .catch(() => Alert.alert("Import failed"))
                .finally(() => setBusy(null));
            },
          },
        ],
      );
    } catch (err) {
      Alert.alert(
        "Import failed",
        err instanceof Error ? err.message : "Could not read that file.",
      );
    } finally {
      setBusy(null);
    }
  }, [refreshCacheSize]);

  return (
    <View style={styles.screen}>
      <AppHeader title="Settings" variant="white" onBack={() => router.back()} />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            styles.content,
            { paddingBottom: Math.max(insets.bottom, 24) },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.sectionLabel}>AO3 LOCKED WORKS (OPTIONAL)</Text>
          <View style={styles.group}>
            <Text style={styles.fieldLabel}>AO3 Session Cookie</Text>
            <TextInput
              style={styles.input}
              value={cookie}
              onChangeText={setCookie}
              placeholder="_otwarchive_session=..."
              placeholderTextColor={TOKENS.colors.textMuted}
              accessibilityLabel="AO3 session cookie"
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
            />
            <View style={styles.hairline} />
            <Pressable
              style={({ pressed }) => [
                styles.primaryButton,
                pressed && styles.primaryButtonPressed,
              ]}
              onPress={() => void handleSaveCookie()}
              disabled={busy === "cookie"}
              accessibilityRole="button"
            >
              <Text style={styles.primaryButtonLabel}>SAVE COOKIE</Text>
            </Pressable>
            <Text style={styles.helpText}>
              Only needed for archive-locked AO3 works. Stored in the device
              keychain and sent directly to archiveofourown.org only.
            </Text>
          </View>

          <Text style={styles.sectionLabel}>WATTPAD FALLBACK PROXY (OPTIONAL)</Text>
          <View style={styles.group}>
            <Text style={styles.fieldLabel}>Fallback Proxy Base URL</Text>
            <TextInput
              style={styles.input}
              value={proxyUrl}
              onChangeText={(text) => {
                setProxyUrl(text);
                if (proxyTestMsg) setProxyTestMsg(null);
              }}
              placeholder={defaultProxyUrl ?? "https://your-worker.workers.dev"}
              placeholderTextColor={TOKENS.colors.textMuted}
              accessibilityLabel="Wattpad fallback proxy URL"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />
            <View style={styles.hairline} />
            <View style={styles.buttonRow}>
              <Pressable
                style={({ pressed }) => [
                  styles.primaryButton,
                  pressed && styles.primaryButtonPressed,
                ]}
                onPress={() => void handleSaveProxy()}
                disabled={busy === "proxy"}
                accessibilityRole="button"
              >
                <Text style={styles.primaryButtonLabel}>SAVE</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.secondaryButton,
                  pressed && styles.secondaryButtonPressed,
                ]}
                onPress={() => void handleTestProxy()}
                disabled={busy === "proxy-test"}
                accessibilityRole="button"
              >
                {busy === "proxy-test" ? (
                  <ActivityIndicator size="small" color={TOKENS.colors.brandOrange} />
                ) : (
                  <Text style={styles.secondaryButtonLabel}>TEST</Text>
                )}
              </Pressable>
            </View>
            {proxyTestMsg ? (
              <Text
                style={[
                  styles.connectionMessage,
                  {
                    color: proxyTestMsg.ok
                      ? TOKENS.colors.tealDark
                      : TOKENS.colors.ao3Crimson,
                  },
                ]}
              >
                {proxyTestMsg.text}
              </Text>
            ) : null}
            <Text style={styles.helpText}>
              Used automatically only when direct connections to wattpad.com fail
              (for example, ISP or BTK blocks). AO3 traffic and cookies never pass
              through this proxy.
            </Text>
          </View>

          <Text style={styles.sectionLabel}>PROFILE</Text>
          <View style={styles.group}>
            <Text style={styles.fieldLabel}>Display Name</Text>
            <TextInput
              style={styles.input}
              value={displayName}
              onChangeText={setDisplayNameLocal}
              placeholder="Reader"
              placeholderTextColor={TOKENS.colors.textMuted}
              accessibilityLabel="Display name"
              onSubmitEditing={() => void handleSaveName()}
              onBlur={() => void handleSaveName()}
              returnKeyType="done"
            />
          </View>

          <Text style={styles.sectionLabel}>STORAGE</Text>
          <View style={styles.group}>
            <View style={styles.statRow}>
              <Text style={styles.statLabel}>Cover image cache</Text>
              <Text style={styles.statValue}>
                {cacheSize === null ? "—" : formatBytes(cacheSize)}
              </Text>
            </View>
            <View style={styles.hairline} />
            <Pressable
              style={({ pressed }) => [
                styles.secondaryButton,
                pressed && styles.secondaryButtonPressed,
              ]}
              onPress={handleClearCache}
              disabled={busy === "cache"}
              accessibilityRole="button"
            >
              <Text style={styles.secondaryButtonLabel}>CLEAR COVER CACHE</Text>
            </Pressable>
            <Text style={styles.helpText}>
              Chapters and reading progress live in the local database and are
              not affected.
            </Text>
          </View>

          <Text style={styles.sectionLabel}>BACKUP</Text>
          <View style={styles.group}>
            <Pressable
              style={({ pressed }) => [
                styles.primaryButton,
                pressed && styles.primaryButtonPressed,
              ]}
              onPress={() => void handleExport()}
              disabled={busy === "export"}
              accessibilityRole="button"
            >
              {busy === "export" ? (
                <ActivityIndicator size="small" color={TOKENS.colors.textOnOrange} />
              ) : (
                <Text style={styles.primaryButtonLabel}>EXPORT LIBRARY JSON</Text>
              )}
            </Pressable>
            <View style={styles.rowSpacer} />
            <Pressable
              style={({ pressed }) => [
                styles.secondaryButton,
                pressed && styles.secondaryButtonPressed,
              ]}
              onPress={() => void handleImport()}
              disabled={busy === "import"}
              accessibilityRole="button"
            >
              {busy === "import" ? (
                <ActivityIndicator size="small" color={TOKENS.colors.brandOrange} />
              ) : (
                <Text style={styles.secondaryButtonLabel}>IMPORT LIBRARY JSON</Text>
              )}
            </Pressable>
            <Text style={styles.helpText}>
              Backups include your library, downloaded chapters, reading
              progress and lists. Secrets and cookies are never exported.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  flex: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  sectionLabel: {
    fontSize: TOKENS.typography.subTabLabel.fontSize,
    fontWeight: "600",
    letterSpacing: 0.6,
    color: TOKENS.colors.textSecondary,
    marginTop: 20,
    marginBottom: 8,
  },
  group: {
    backgroundColor: TOKENS.colors.bgPrimary,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    borderRadius: TOKENS.radius.card,
    padding: 14,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: "500",
    color: TOKENS.colors.textSecondary,
    marginBottom: 6,
  },
  input: {
    minHeight: 44,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    borderRadius: TOKENS.radius.button,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    textAlignVertical: "center",
    includeFontPadding: false,
    color: TOKENS.colors.textPrimary,
  },
  hairline: {
    height: 1,
    backgroundColor: TOKENS.colors.borderHairline,
    marginVertical: 12,
  },
  buttonRow: {
    flexDirection: "row",
    gap: 8,
  },
  rowSpacer: {
    height: 8,
  },
  primaryButton: {
    flex: 1,
    height: 44,
    borderRadius: TOKENS.radius.button,
    backgroundColor: TOKENS.colors.brandOrange,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryButtonPressed: {
    backgroundColor: TOKENS.colors.brandOrangePressed,
  },
  primaryButtonLabel: {
    color: TOKENS.colors.textOnOrange,
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: 0.6,
  },
  secondaryButton: {
    flex: 1,
    height: 44,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderButton,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryButtonPressed: {
    backgroundColor: TOKENS.colors.bgSectionBand,
  },
  secondaryButtonLabel: {
    color: TOKENS.colors.textPrimary,
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.6,
  },
  connectionMessage: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: 10,
  },
  helpText: {
    fontSize: 11,
    lineHeight: 16,
    color: TOKENS.colors.textSecondary,
    marginTop: 10,
  },
  statRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  statLabel: {
    fontSize: 13,
    color: TOKENS.colors.textPrimary,
  },
  statValue: {
    fontSize: 13,
    fontWeight: "600",
    color: TOKENS.colors.textSecondary,
  },
});
