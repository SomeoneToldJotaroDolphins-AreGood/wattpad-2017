import { useCallback, useEffect, useState } from "react";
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
import { relayClient } from "../src/api/client";
import { normalizeRelayBaseUrl } from "../src/api/relayClient";
import { useConfigStore } from "../src/store/useConfigStore";
import {
  exportLibraryBackup,
  importLibraryBackup,
} from "../src/db/schema";
import { parseLibraryBackup } from "../src/db/backup";
import { clearCoverCache, getCoverCacheSize } from "../src/db/cacheManager";
import { formatBytes } from "../src/utils/format";
import { TOKENS } from "../src/theme/tokens";

type ConnectionStatus = "idle" | "testing" | "ok" | "failed";

export default function SettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const storedBaseUrl = useConfigStore((s) => s.relayBaseUrl);
  const storedSecret = useConfigStore((s) => s.relaySecret);
  const storedCookie = useConfigStore((s) => s.ao3Cookie);
  const storedName = useConfigStore((s) => s.displayName);
  const setRelayConfig = useConfigStore((s) => s.setRelayConfig);
  const setAo3Cookie = useConfigStore((s) => s.setAo3Cookie);
  const setDisplayName = useConfigStore((s) => s.setDisplayName);

  const [baseUrl, setBaseUrl] = useState(storedBaseUrl);
  const [secret, setSecret] = useState(storedSecret);
  const [cookie, setCookie] = useState(storedCookie);
  const [displayName, setDisplayNameLocal] = useState(storedName);
  const [connection, setConnection] = useState<ConnectionStatus>("idle");
  const [connectionMessage, setConnectionMessage] = useState<string | null>(null);
  const [cacheSize, setCacheSize] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    setBaseUrl(storedBaseUrl);
    setSecret(storedSecret);
    setCookie(storedCookie);
    setDisplayNameLocal(storedName);
  }, [storedBaseUrl, storedSecret, storedCookie, storedName]);

  const refreshCacheSize = useCallback(() => {
    void getCoverCacheSize()
      .then(setCacheSize)
      .catch(() => setCacheSize(null));
  }, []);

  useEffect(refreshCacheSize, [refreshCacheSize]);

  const handleSaveRelay = useCallback(async () => {
    let normalizedUrl: string;
    try {
      normalizedUrl = normalizeRelayBaseUrl(baseUrl);
    } catch (err) {
      Alert.alert(
        "Invalid Relay URL",
        err instanceof Error ? err.message : "Invalid relay base URL.",
      );
      return;
    }
    setBusy("relay");
    try {
      await setRelayConfig(normalizedUrl, secret);
      setConnection("idle");
      setConnectionMessage(null);
      Alert.alert("Saved", "Relay settings stored securely on this device.");
    } catch {
      Alert.alert("Could not save", "Secure storage is unavailable.");
    } finally {
      setBusy(null);
    }
  }, [baseUrl, secret, setRelayConfig]);

  const handleTestConnection = useCallback(async () => {
    setConnection("testing");
    setConnectionMessage(null);
    try {
      const normalizedUrl = normalizeRelayBaseUrl(baseUrl);
      if (!normalizedUrl) {
        setConnection("failed");
        setConnectionMessage("Relay Base URL is not configured in Settings.");
        return;
      }
      // Persist first so the client uses exactly what the user typed.
      await setRelayConfig(normalizedUrl, secret);
      const result = await relayClient.checkHealth();
      if (result.ok) {
        setConnection("ok");
        setConnectionMessage("Relay is reachable and the secret is accepted.");
      } else {
        setConnection("failed");
        setConnectionMessage("Relay responded but reported unhealthy.");
      }
    } catch (err) {
      setConnection("failed");
      setConnectionMessage(
        err instanceof Error ? err.message : "Could not reach the relay.",
      );
    }
  }, [baseUrl, secret, setRelayConfig]);

  const handleSaveCookie = useCallback(async () => {
    setBusy("cookie");
    try {
      await setAo3Cookie(cookie);
      Alert.alert(
        "Saved",
        cookie.trim()
          ? "AO3 session cookie stored. It is only sent to AO3 through your relay."
          : "AO3 session cookie removed.",
      );
    } catch {
      Alert.alert("Could not save", "Secure storage is unavailable.");
    } finally {
      setBusy(null);
    }
  }, [cookie, setAo3Cookie]);

  const handleSaveName = useCallback(async () => {
    setBusy("name");
    try {
      await setDisplayName(displayName);
    } finally {
      setBusy(null);
    }
  }, [displayName, setDisplayName]);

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
        type: "application/json",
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
          <Text style={styles.sectionLabel}>RELAY CONNECTION</Text>
          <View style={styles.group}>
            <Text style={styles.fieldLabel}>Relay Base URL</Text>
            <TextInput
              style={styles.input}
              value={baseUrl}
              onChangeText={setBaseUrl}
              placeholder="https://your-relay.vercel.app"
              placeholderTextColor={TOKENS.colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />
            <View style={styles.hairline} />
            <Text style={styles.fieldLabel}>X-Relay-Secret</Text>
            <TextInput
              style={styles.input}
              value={secret}
              onChangeText={setSecret}
              placeholder="Your private relay secret"
              placeholderTextColor={TOKENS.colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
            />
            <View style={styles.hairline} />
            <View style={styles.buttonRow}>
              <Pressable
                style={({ pressed }) => [
                  styles.primaryButton,
                  pressed && styles.primaryButtonPressed,
                ]}
                onPress={() => void handleSaveRelay()}
                disabled={busy === "relay"}
              >
                <Text style={styles.primaryButtonLabel}>SAVE</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.secondaryButton,
                  pressed && styles.secondaryButtonPressed,
                ]}
                onPress={() => void handleTestConnection()}
                disabled={connection === "testing"}
              >
                {connection === "testing" ? (
                  <ActivityIndicator size="small" color={TOKENS.colors.brandOrange} />
                ) : (
                  <Text style={styles.secondaryButtonLabel}>TEST CONNECTION</Text>
                )}
              </Pressable>
            </View>
            {connectionMessage ? (
              <Text
                style={[
                  styles.connectionMessage,
                  {
                    color:
                      connection === "ok"
                        ? TOKENS.colors.completedTeal
                        : TOKENS.colors.ao3Crimson,
                  },
                ]}
              >
                {connectionMessage}
              </Text>
            ) : null}
            <Text style={styles.helpText}>
              All Wattpad and AO3 traffic goes through this relay. Nothing is
              requested directly from the source sites.
            </Text>
          </View>

          <Text style={styles.sectionLabel}>AO3 LOCKED WORKS (OPTIONAL)</Text>
          <View style={styles.group}>
            <Text style={styles.fieldLabel}>AO3 Session Cookie</Text>
            <TextInput
              style={styles.input}
              value={cookie}
              onChangeText={setCookie}
              placeholder="_otwarchive_session=..."
              placeholderTextColor={TOKENS.colors.textMuted}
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
            >
              <Text style={styles.primaryButtonLabel}>SAVE COOKIE</Text>
            </Pressable>
            <Text style={styles.helpText}>
              Only needed for archive-locked AO3 works. Stored in the device
              keychain and forwarded to AO3 only, never logged by the relay.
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
    backgroundColor: TOKENS.colors.bgPrimary,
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
    backgroundColor: TOKENS.colors.bgSectionBand,
    borderRadius: TOKENS.radius.button,
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 14,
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
    color: TOKENS.colors.textMuted,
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
