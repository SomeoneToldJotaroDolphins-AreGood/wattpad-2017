import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Check, FileDown, X } from "lucide-react-native";
import type { UnifiedWork } from "@wattpad2017/shared";
import {
  generateWorkPdf,
  sharePdfFile,
  type PdfExportProgress,
  type PdfExportResult,
} from "../export/pdfExporter";
import {
  DEFAULT_PDF_EXPORT_OPTIONS,
  type PdfExportOptions,
  type PdfExportScope,
  type PdfFontSize,
  type PdfFontStyle,
  type PdfPageSize,
} from "../export/pdfHtml";
import { TOKENS } from "../theme/tokens";

export interface ExportPdfModalProps {
  visible: boolean;
  work: UnifiedWork | null;
  downloadedCount: number;
  onClose: () => void;
  onLibraryUpdated?: () => void;
}

const PAGE_SIZE_OPTIONS: readonly { key: PdfPageSize; label: string }[] = [
  { key: "a4", label: "A4" },
  { key: "letter", label: "Letter" },
  { key: "book", label: 'Book 6×9"' },
];

const FONT_STYLE_OPTIONS: readonly { key: PdfFontStyle; label: string }[] = [
  { key: "serif", label: "Serif" },
  { key: "sans", label: "Sans" },
];

const FONT_SIZE_OPTIONS: readonly { key: PdfFontSize; label: string }[] = [
  { key: "small", label: "Small" },
  { key: "medium", label: "Medium" },
  { key: "large", label: "Large" },
];

interface PendingSharePayload {
  result: PdfExportResult;
  title: string;
}

/**
 * Flat 2017-styled bottom sheet for configuring and running story PDF exports.
 */
export function ExportPdfModal({
  visible,
  work,
  downloadedCount,
  onClose,
  onLibraryUpdated,
}: ExportPdfModalProps) {
  const insets = useSafeAreaInsets();
  const [options, setOptions] = useState<PdfExportOptions>(
    DEFAULT_PDF_EXPORT_OPTIONS,
  );
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<PdfExportProgress | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingShareRef = useRef<PendingSharePayload | null>(null);

  const totalChapters = work
    ? work.chapters.length > 0
      ? work.chapters.filter((ch) => !ch.isLocked).length
      : work.stats.parts
    : 0;
  const showScopeToggle =
    downloadedCount > 0 && totalChapters > 0 && downloadedCount < totalChapters;

  useEffect(() => {
    if (!visible && abortRef.current) {
      abortRef.current.abort();
    }
  }, [visible]);

  useEffect(() => {
    if (visible) {
      setOptions((prev) => ({
        ...prev,
        scope: "all",
      }));
    }
  }, [visible, work?.id]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (dismissTimerRef.current) {
        clearTimeout(dismissTimerRef.current);
      }
      pendingShareRef.current = null;
    };
  }, []);

  const presentShare = useCallback(async (payload: PendingSharePayload) => {
    try {
      const shared = await sharePdfFile(payload.result.fileUri, payload.title);
      if (!shared) {
        Alert.alert("PDF Saved", payload.result.fileUri);
      }
    } catch {
      Alert.alert("PDF Saved", payload.result.fileUri);
    }
  }, []);

  const flushPendingShare = useCallback(() => {
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    const payload = pendingShareRef.current;
    pendingShareRef.current = null;
    if (payload) {
      void presentShare(payload);
    }
  }, [presentShare]);

  const handleClosePress = useCallback(() => {
    if (exporting) {
      abortRef.current?.abort();
      return;
    }
    onClose();
  }, [exporting, onClose]);

  const handleExport = useCallback(async () => {
    if (!work || exporting) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setExporting(true);
    setProgress(null);

    const effectiveOptions: PdfExportOptions = showScopeToggle
      ? options
      : { ...options, scope: "all" };

    try {
      const result = await generateWorkPdf(work, effectiveOptions, {
        signal: controller.signal,
        onProgress: (nextProgress) => {
          setProgress(nextProgress);
        },
      });

      if (result.downloadedNewChapters) {
        onLibraryUpdated?.();
      }

      if (result.aborted) {
        return;
      }

      const payload: PendingSharePayload = { result, title: work.title };

      if (Platform.OS === "ios") {
        if (dismissTimerRef.current) {
          clearTimeout(dismissTimerRef.current);
        }
        pendingShareRef.current = payload;
        onClose();
        dismissTimerRef.current = setTimeout(flushPendingShare, 450);
        return;
      }

      onClose();
      await presentShare(payload);
    } catch (err) {
      if (!controller.signal.aborted) {
        Alert.alert(
          "PDF Export Failed",
          err instanceof Error ? err.message : "Could not generate PDF.",
        );
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setExporting(false);
      setProgress(null);
    }
  }, [
    work,
    exporting,
    showScopeToggle,
    options,
    onLibraryUpdated,
    onClose,
    flushPendingShare,
    presentShare,
  ]);

  const unitWord =
    work?.source === "ao3"
      ? totalChapters === 1
        ? "chapter"
        : "chapters"
      : totalChapters === 1
        ? "part"
        : "parts";

  const scopeStatusText =
    totalChapters > 0 && downloadedCount >= totalChapters
      ? `All ${totalChapters} ${unitWord} ready offline`
      : totalChapters > 0
        ? `${totalChapters} ${unitWord} will be downloaded first`
        : downloadedCount > 0
          ? `${downloadedCount} cached ${downloadedCount === 1 ? "chapter" : "chapters"}`
          : "Chapters will be fetched before export";

  const progressLabel = (() => {
    if (!progress) return "Preparing PDF…";
    switch (progress.stage) {
      case "fetching_metadata":
        return "Loading chapter list…";
      case "downloading":
        return `Downloading ${progress.completed} of ${progress.total}: ${progress.currentChapterTitle}`;
      case "building_html":
        return `Formatting ${progress.chapterCount} chapters…`;
      case "rendering_pdf":
        return "Generating PDF…";
    }
  })();

  return (
    <Modal
      visible={visible && Boolean(work)}
      transparent
      animationType="fade"
      onRequestClose={handleClosePress}
      onDismiss={flushPendingShare}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={styles.dismissArea}
          onPress={exporting ? undefined : onClose}
        />
        <View
          style={[
            styles.sheet,
            { paddingBottom: Math.max(insets.bottom + 4, 16) },
          ]}
        >
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={styles.title}>Export as PDF</Text>
              {work ? (
                <Text style={styles.subtitle} numberOfLines={1}>
                  {work.title} · {work.author.name}
                </Text>
              ) : null}
            </View>
            <Pressable
              onPress={handleClosePress}
              hitSlop={10}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel={exporting ? "Cancel PDF export" : "Close"}
            >
              <X size={20} color={TOKENS.colors.textPrimary} />
            </Pressable>
          </View>

          <ScrollView
            style={styles.bodyScroll}
            contentContainerStyle={styles.bodyContent}
          >
            {/* Chapters / Scope */}
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>CHAPTERS</Text>
              {showScopeToggle ? (
                <View style={styles.chipRow}>
                  {(
                    [
                      {
                        key: "all" as PdfExportScope,
                        label: `Full Story (${totalChapters})`,
                      },
                      {
                        key: "downloaded" as PdfExportScope,
                        label: `Downloaded Only (${downloadedCount})`,
                      },
                    ] as const
                  ).map((item) => {
                    const active = options.scope === item.key;
                    return (
                      <Pressable
                        key={item.key}
                        disabled={exporting}
                        onPress={() =>
                          setOptions((prev) => ({ ...prev, scope: item.key }))
                        }
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        style={[styles.chip, active && styles.chipActive]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            active && styles.chipTextActive,
                          ]}
                        >
                          {item.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : (
                <View style={styles.statusPill}>
                  <Text style={styles.statusPillText}>{scopeStatusText}</Text>
                </View>
              )}
            </View>

            {/* Page Size */}
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>PAGE SIZE</Text>
              <View style={styles.chipRow}>
                {PAGE_SIZE_OPTIONS.map((item) => {
                  const active = options.pageSize === item.key;
                  return (
                    <Pressable
                      key={item.key}
                      disabled={exporting}
                      onPress={() =>
                        setOptions((prev) => ({ ...prev, pageSize: item.key }))
                      }
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={[styles.chip, active && styles.chipActive]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          active && styles.chipTextActive,
                        ]}
                      >
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Typography */}
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>TYPOGRAPHY</Text>
              <View style={styles.chipRow}>
                {FONT_STYLE_OPTIONS.map((item) => {
                  const active = options.fontStyle === item.key;
                  return (
                    <Pressable
                      key={item.key}
                      disabled={exporting}
                      onPress={() =>
                        setOptions((prev) => ({ ...prev, fontStyle: item.key }))
                      }
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={[styles.chip, active && styles.chipActive]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          active && styles.chipTextActive,
                        ]}
                      >
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <View style={[styles.chipRow, styles.chipRowSpaced]}>
                {FONT_SIZE_OPTIONS.map((item) => {
                  const active = options.fontSize === item.key;
                  return (
                    <Pressable
                      key={item.key}
                      disabled={exporting}
                      onPress={() =>
                        setOptions((prev) => ({ ...prev, fontSize: item.key }))
                      }
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={[styles.chip, active && styles.chipActive]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          active && styles.chipTextActive,
                        ]}
                      >
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Options */}
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>INCLUDE</Text>
              <Pressable
                style={styles.toggleRow}
                disabled={exporting}
                onPress={() =>
                  setOptions((prev) => ({
                    ...prev,
                    includeCoverAndMeta: !prev.includeCoverAndMeta,
                  }))
                }
                accessibilityRole="checkbox"
                accessibilityState={{ checked: options.includeCoverAndMeta }}
              >
                <View
                  style={[
                    styles.checkbox,
                    options.includeCoverAndMeta && styles.checkboxChecked,
                  ]}
                >
                  {options.includeCoverAndMeta ? (
                    <Check
                      size={13}
                      color={TOKENS.colors.textOnOrange}
                      strokeWidth={3}
                    />
                  ) : null}
                </View>
                <Text style={styles.toggleLabel}>
                  Cover, synopsis &amp; table of contents
                </Text>
              </Pressable>

              <Pressable
                style={styles.toggleRow}
                disabled={exporting}
                onPress={() =>
                  setOptions((prev) => ({
                    ...prev,
                    includeAuthorNotes: !prev.includeAuthorNotes,
                  }))
                }
                accessibilityRole="checkbox"
                accessibilityState={{ checked: options.includeAuthorNotes }}
              >
                <View
                  style={[
                    styles.checkbox,
                    options.includeAuthorNotes && styles.checkboxChecked,
                  ]}
                >
                  {options.includeAuthorNotes ? (
                    <Check
                      size={13}
                      color={TOKENS.colors.textOnOrange}
                      strokeWidth={3}
                    />
                  ) : null}
                </View>
                <Text style={styles.toggleLabel}>Author&apos;s notes</Text>
              </Pressable>
            </View>

            {/* Progress Banner */}
            {exporting ? (
              <View style={styles.progressBox}>
                {progress?.stage === "downloading" ? (
                  <>
                    <View style={styles.progressTrack}>
                      <View
                        style={[
                          styles.progressFill,
                          {
                            width: `${Math.round(
                              (progress.completed /
                                Math.max(1, progress.total)) *
                                100,
                            )}%`,
                          },
                        ]}
                      />
                    </View>
                    <View style={styles.progressRow}>
                      <Text style={styles.progressText} numberOfLines={1}>
                        {progressLabel}
                      </Text>
                      <Pressable onPress={() => abortRef.current?.abort()}>
                        <Text style={styles.cancelText}>CANCEL</Text>
                      </Pressable>
                    </View>
                  </>
                ) : (
                  <View style={styles.spinnerRow}>
                    <ActivityIndicator
                      size="small"
                      color={TOKENS.colors.brandOrange}
                    />
                    <Text style={styles.progressText} numberOfLines={1}>
                      {progressLabel}
                    </Text>
                  </View>
                )}
              </View>
            ) : null}
          </ScrollView>

          <View style={styles.footer}>
            <Pressable
              style={({ pressed }) => [
                styles.exportBtn,
                exporting && styles.exportBtnDisabled,
                pressed && !exporting && styles.exportBtnPressed,
              ]}
              onPress={() => void handleExport()}
              disabled={exporting}
              accessibilityRole="button"
              accessibilityLabel="Export as PDF"
            >
              <FileDown
                size={18}
                color={
                  exporting
                    ? TOKENS.colors.disabledText
                    : TOKENS.colors.textOnOrange
                }
              />
              <Text
                style={[
                  styles.exportBtnText,
                  exporting && styles.exportBtnTextDisabled,
                ]}
              >
                {exporting ? "EXPORTING…" : "EXPORT AS PDF"}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
  },
  dismissArea: {
    flex: 1,
  },
  sheet: {
    backgroundColor: TOKENS.colors.bgPrimary,
    maxHeight: "85%",
    borderTopWidth: 1,
    borderTopColor: TOKENS.colors.borderHairline,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  headerText: {
    flex: 1,
    marginRight: 10,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
  },
  subtitle: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
    marginTop: 2,
  },
  closeBtn: {
    minWidth: 40,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  bodyScroll: {
    flexGrow: 0,
  },
  bodyContent: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
    gap: 14,
  },
  section: {
    gap: 7,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
    color: TOKENS.colors.textSecondary,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  chipRowSpaced: {
    marginTop: 2,
  },
  chip: {
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: TOKENS.radius.button,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
    justifyContent: "center",
    alignItems: "center",
  },
  chipActive: {
    borderColor: TOKENS.colors.completedTeal,
    backgroundColor: "#E8F8F8",
  },
  chipText: {
    fontSize: 13,
    fontWeight: "500",
    color: TOKENS.colors.textPrimary,
  },
  chipTextActive: {
    color: TOKENS.colors.tealDark,
    fontWeight: "700",
  },
  statusPill: {
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: TOKENS.radius.chip,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
  },
  statusPillText: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
  },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 6,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: TOKENS.radius.chip,
    borderWidth: 1.5,
    borderColor: TOKENS.colors.textMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxChecked: {
    backgroundColor: TOKENS.colors.completedTeal,
    borderColor: TOKENS.colors.completedTeal,
  },
  toggleLabel: {
    fontSize: 14,
    color: TOKENS.colors.textPrimary,
  },
  progressBox: {
    padding: 10,
    borderRadius: TOKENS.radius.button,
    backgroundColor: "#FFF7E8",
    borderWidth: 1,
    borderColor: "#F2E4CC",
    gap: 6,
  },
  progressTrack: {
    height: 3,
    backgroundColor: TOKENS.colors.borderHairline,
    overflow: "hidden",
  },
  progressFill: {
    height: 3,
    backgroundColor: TOKENS.colors.completedTeal,
  },
  progressRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  spinnerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  progressText: {
    flex: 1,
    fontSize: 12,
    color: TOKENS.colors.textPrimary,
  },
  cancelText: {
    fontSize: 11,
    fontWeight: "700",
    color: TOKENS.colors.brandOrangeLink,
  },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: TOKENS.colors.borderHairline,
  },
  exportBtn: {
    height: 44,
    borderRadius: TOKENS.radius.button,
    backgroundColor: TOKENS.colors.brandOrange,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  exportBtnPressed: {
    backgroundColor: TOKENS.colors.brandOrangePressed,
  },
  exportBtnDisabled: {
    backgroundColor: TOKENS.colors.disabledBg,
    borderWidth: 1,
    borderColor: TOKENS.colors.disabledBorder,
  },
  exportBtnText: {
    fontSize: 14,
    fontWeight: "700",
    letterSpacing: 0.7,
    color: TOKENS.colors.textOnOrange,
  },
  exportBtnTextDisabled: {
    color: TOKENS.colors.disabledText,
  },
});
