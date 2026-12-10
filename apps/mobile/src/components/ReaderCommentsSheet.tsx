import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { X } from "lucide-react-native";
import { stripHtmlToText, type UnifiedComment } from "@wattpad2017/shared";
import { TOKENS } from "../theme/tokens";
import { formatRelativeTime } from "../utils/format";

export interface ReaderCommentsSheetProps {
  visible: boolean;
  title: string;
  comments: UnifiedComment[];
  loading: boolean;
  error: string | null;
  nightMode?: boolean;
  onClose: () => void;
}

interface CommentPalette {
  sheetBg: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  avatarBg: string;
}

export function ReaderCommentsSheet({
  visible,
  title,
  comments,
  loading,
  error,
  nightMode = false,
  onClose,
}: ReaderCommentsSheetProps) {
  const insets = useSafeAreaInsets();
  const palette: CommentPalette = nightMode
    ? {
        sheetBg: "#181818",
        border: "#3A3A3A",
        textPrimary: "#E2E2E2",
        textSecondary: "#A8A8A8",
        textMuted: "#888888",
        avatarBg: "#262626",
      }
    : {
        sheetBg: TOKENS.colors.bgPrimary,
        border: TOKENS.colors.borderHairline,
        textPrimary: TOKENS.colors.textPrimary,
        textSecondary: TOKENS.colors.textSecondary,
        textMuted: TOKENS.colors.textMuted,
        avatarBg: TOKENS.colors.bgChip,
      };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.dismissArea} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: palette.sheetBg,
              borderTopColor: palette.border,
              paddingBottom: Math.max(insets.bottom, 12),
            },
          ]}
        >
          <View style={[styles.header, { borderBottomColor: palette.border }]}>
            <Text style={[styles.title, { color: palette.textPrimary }]} numberOfLines={1}>
              {title}
            </Text>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close comments"
            >
              <X size={20} color={palette.textPrimary} />
            </Pressable>
          </View>
          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator color={TOKENS.colors.brandOrange} />
            </View>
          ) : error ? (
            <View style={styles.centerBox}>
              <Text style={[styles.message, { color: palette.textSecondary }]}>
                {error}
              </Text>
            </View>
          ) : comments.length === 0 ? (
            <View style={styles.centerBox}>
              <Text style={[styles.message, { color: palette.textSecondary }]}>
                No comments yet.
              </Text>
            </View>
          ) : (
            <FlatList
              data={comments}
              keyExtractor={(comment) => comment.id}
              style={styles.list}
              ItemSeparatorComponent={() => (
                <View style={[styles.hairline, { backgroundColor: palette.border }]} />
              )}
              renderItem={({ item }) => (
                <CommentRow comment={item} palette={palette} />
              )}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

function CommentRow({
  comment,
  palette,
}: {
  comment: UnifiedComment;
  palette: CommentPalette;
}) {
  const monogram = comment.author.name.trim().charAt(0).toUpperCase() || "?";
  return (
    <View style={styles.commentRow}>
      <View style={[styles.avatar, { backgroundColor: palette.avatarBg }]}>
        <Text style={[styles.avatarText, { color: palette.textSecondary }]}>
          {monogram}
        </Text>
      </View>
      <View style={styles.commentBody}>
        <View style={styles.commentMetaRow}>
          <Text
            style={[styles.commentAuthor, { color: palette.textPrimary }]}
            numberOfLines={1}
          >
            {comment.author.name}
          </Text>
          <Text style={[styles.commentTime, { color: palette.textMuted }]}>
            {formatRelativeTime(comment.createdAt)}
          </Text>
        </View>
        <Text style={[styles.commentText, { color: palette.textPrimary }]}>
          {stripHtmlToText(comment.body)}
        </Text>
        {comment.replyCount ? (
          <Text style={[styles.replyCount, { color: palette.textSecondary }]}>
            {comment.replyCount} {comment.replyCount === 1 ? "reply" : "replies"}
          </Text>
        ) : null}
      </View>
    </View>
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
    maxHeight: "70%",
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  title: {
    flex: 1,
    fontSize: 15,
    fontWeight: "700",
  },
  centerBox: {
    paddingVertical: 36,
    alignItems: "center",
    paddingHorizontal: 24,
  },
  message: {
    fontSize: 13,
    textAlign: "center",
    lineHeight: 19,
  },
  list: {
    flexGrow: 0,
  },
  hairline: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 60,
  },
  commentRow: {
    flexDirection: "row",
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 10,
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    fontSize: 14,
    fontWeight: "700",
  },
  commentBody: {
    flex: 1,
    gap: 3,
  },
  commentMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  commentAuthor: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: "600",
  },
  commentTime: {
    fontSize: 11,
  },
  commentText: {
    fontSize: 13,
    lineHeight: 19,
  },
  replyCount: {
    fontSize: 11,
    marginTop: 2,
  },
});
