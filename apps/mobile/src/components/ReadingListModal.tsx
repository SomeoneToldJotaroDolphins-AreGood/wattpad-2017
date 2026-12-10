import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Check, Plus, X } from "lucide-react-native";
import type { UnifiedWork } from "@wattpad2017/shared";
import {
  addWorkToReadingList,
  createReadingList,
  getReadingLists,
  removeWorkFromReadingList,
  upsertWork,
  type ReadingListRecord,
} from "../db/schema";
import { TOKENS } from "../theme/tokens";

export interface ReadingListModalProps {
  visible: boolean;
  work: UnifiedWork | null;
  onClose: () => void;
  onUpdated?: () => void;
}

/**
 * Compact 2017 modal for toggling a story's membership in Reading Lists.
 */
export function ReadingListModal({
  visible,
  work,
  onClose,
  onUpdated,
}: ReadingListModalProps) {
  const insets = useSafeAreaInsets();
  const [lists, setLists] = useState<ReadingListRecord[]>([]);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);

  const loadLists = useCallback(async () => {
    try {
      const rows = await getReadingLists();
      setLists(rows);
    } catch {
      setLists([]);
    }
  }, []);

  useEffect(() => {
    if (visible) {
      void loadLists();
    }
  }, [visible, loadLists]);

  const handleToggleList = async (list: ReadingListRecord) => {
    if (!work || busy) return;
    setBusy(true);
    try {
      const exists = list.workIds.includes(work.id);
      if (exists) {
        await removeWorkFromReadingList(list.id, work.id);
      } else {
        // Ensure work exists in SQLite before linking to a reading list.
        await upsertWork(work);
        await addWorkToReadingList(list.id, work.id);
      }
      await loadLists();
      onUpdated?.();
    } catch {
      Alert.alert("Reading Lists", "Could not update reading list membership.");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAndAdd = async () => {
    const trimmed = newName.trim();
    if (!trimmed || !work || busy) return;
    setBusy(true);
    try {
      await upsertWork(work);
      const created = await createReadingList(trimmed);
      await addWorkToReadingList(created.id, work.id);
      setNewName("");
      await loadLists();
      onUpdated?.();
    } catch {
      Alert.alert("Reading Lists", "Could not create reading list.");
    } finally {
      setBusy(false);
    }
  };

  const canCreate = Boolean(newName.trim()) && !busy;

  return (
    <Modal
      visible={visible && Boolean(work)}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <Pressable style={styles.dismissArea} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            { paddingBottom: Math.max(insets.bottom, 12) },
          ]}
        >
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={styles.title}>Reading Lists</Text>
              {work ? (
                <Text style={styles.subtitle} numberOfLines={1}>
                  {work.title}
                </Text>
              ) : null}
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Close reading lists"
            >
              <X size={20} color={TOKENS.colors.textPrimary} />
            </Pressable>
          </View>

          <View style={styles.createRow}>
            <TextInput
              value={newName}
              onChangeText={setNewName}
              placeholder="Create new reading list..."
              placeholderTextColor={TOKENS.colors.textMuted}
              style={styles.input}
              accessibilityLabel="New reading list name"
              onSubmitEditing={() => void handleCreateAndAdd()}
              returnKeyType="done"
            />
            <Pressable
              style={[
                styles.createBtn,
                !canCreate && styles.createBtnDisabled,
              ]}
              onPress={() => void handleCreateAndAdd()}
              disabled={!canCreate}
              accessibilityRole="button"
              accessibilityLabel="Create and add to reading list"
              accessibilityState={{ disabled: !canCreate }}
            >
              <Plus
                size={15}
                color={
                  canCreate
                    ? TOKENS.colors.textOnOrange
                    : TOKENS.colors.disabledText
                }
              />
              <Text
                style={[
                  styles.createBtnText,
                  !canCreate && styles.createBtnTextDisabled,
                ]}
              >
                ADD
              </Text>
            </Pressable>
          </View>

          <FlatList
            data={lists}
            keyExtractor={(item) => item.id}
            style={styles.list}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              <Text style={styles.emptyText}>
                No reading lists yet. Create one above to organize this story.
              </Text>
            }
            renderItem={({ item }) => {
              const checked = work ? item.workIds.includes(work.id) : false;
              const countLabel = `${item.workIds.length} ${item.workIds.length === 1 ? "story" : "stories"}`;
              return (
                <Pressable
                  style={styles.row}
                  onPress={() => void handleToggleList(item)}
                  disabled={busy}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked }}
                  accessibilityLabel={`${item.name}, ${countLabel}`}
                >
                  <View style={[styles.box, checked && styles.boxChecked]}>
                    {checked ? (
                      <Check
                        size={13}
                        color={TOKENS.colors.textOnOrange}
                        strokeWidth={3}
                      />
                    ) : null}
                  </View>
                  <View style={styles.rowText}>
                    <Text style={styles.rowName} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={styles.rowCount}>{countLabel}</Text>
                  </View>
                </Pressable>
              );
            }}
          />
        </View>
      </KeyboardAvoidingView>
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
    maxHeight: "75%",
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
  closeBtn: {
    minWidth: 40,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    fontSize: 15,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
  },
  subtitle: {
    fontSize: 12,
    color: TOKENS.colors.textSecondary,
    marginTop: 2,
  },
  createRow: {
    flexDirection: "row",
    gap: 8,
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  input: {
    flex: 1,
    minHeight: 42,
    borderWidth: 1,
    borderColor: TOKENS.colors.borderHairline,
    borderRadius: TOKENS.radius.button,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 13,
    textAlignVertical: "center",
    includeFontPadding: false,
    color: TOKENS.colors.textPrimary,
    backgroundColor: TOKENS.colors.bgLibraryCanvas,
  },
  createBtn: {
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: TOKENS.radius.button,
    backgroundColor: TOKENS.colors.brandOrange,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  createBtnDisabled: {
    backgroundColor: TOKENS.colors.disabledBg,
    borderWidth: 1,
    borderColor: TOKENS.colors.disabledBorder,
  },
  createBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: TOKENS.colors.textOnOrange,
    letterSpacing: 0.4,
  },
  createBtnTextDisabled: {
    color: TOKENS.colors.disabledText,
  },
  list: {
    maxHeight: 280,
  },
  emptyText: {
    fontSize: 13,
    color: TOKENS.colors.textSecondary,
    textAlign: "center",
    padding: 20,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  box: {
    width: 20,
    height: 20,
    borderRadius: TOKENS.radius.chip,
    borderWidth: 1.5,
    borderColor: TOKENS.colors.textMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  boxChecked: {
    backgroundColor: TOKENS.colors.completedTeal,
    borderColor: TOKENS.colors.completedTeal,
  },
  rowText: {
    flex: 1,
  },
  rowName: {
    fontSize: 14,
    fontWeight: "600",
    color: TOKENS.colors.textPrimary,
  },
  rowCount: {
    fontSize: 11,
    color: TOKENS.colors.textSecondary,
    marginTop: 1,
  },
});
