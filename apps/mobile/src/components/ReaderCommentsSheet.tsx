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
  onClose: () => void;
}

export function ReaderCommentsSheet({
  visible,
  title,
  comments,
  loading,
  error,
  onClose,
}: ReaderCommentsSheetProps) {
  const insets = useSafeAreaInsets();

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={styles.dismissArea} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <View style={styles.header}>
            <Text style={styles.title} numberOfLines={1}>
              {title}
            </Text>
            <Pressable onPress={onClose} hitSlop={10}>
              <X size={20} color={TOKENS.colors.textPrimary} />
            </Pressable>
          </View>
          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator color={TOKENS.colors.brandOrange} />
            </View>
          ) : error ? (
            <View style={styles.centerBox}>
              <Text style={styles.message}>{error}</Text>
            </View>
          ) : comments.length === 0 ? (
            <View style={styles.centerBox}>
              <Text style={styles.message}>No comments yet.</Text>
            </View>
          ) : (
            <FlatList
              data={comments}
              keyExtractor={(comment) => comment.id}
              style={styles.list}
              ItemSeparatorComponent={() => <View style={styles.hairline} />}
              renderItem={({ item }) => <CommentRow comment={item} />}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

function CommentRow({ comment }: { comment: UnifiedComment }) {
  const monogram = comment.author.name.trim().charAt(0).toUpperCase() || "?";
  return (
    <View style={styles.commentRow}>
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{monogram}</Text>
      </View>
      <View style={styles.commentBody}>
        <View style={styles.commentMetaRow}>
          <Text style={styles.commentAuthor} numberOfLines={1}>
            {comment.author.name}
          </Text>
          <Text style={styles.commentTime}>
            {formatRelativeTime(comment.createdAt)}
          </Text>
        </View>
        <Text style={styles.commentText}>{stripHtmlToText(comment.body)}</Text>
        {comment.replyCount ? (
          <Text style={styles.replyCount}>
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
    backgroundColor: TOKENS.colors.bgPrimary,
    maxHeight: "70%",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: TOKENS.colors.borderHairline,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: TOKENS.colors.borderHairline,
    gap: 12,
  },
  title: {
    flex: 1,
    fontSize: 15,
    fontWeight: "700",
    color: TOKENS.colors.textPrimary,
  },
  centerBox: {
    paddingVertical: 36,
    alignItems: "center",
    paddingHorizontal: 24,
  },
  message: {
    fontSize: 13,
    color: TOKENS.colors.textSecondary,
    textAlign: "center",
    lineHeight: 19,
  },
  list: {
    flexGrow: 0,
  },
  hairline: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: TOKENS.colors.borderHairline,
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
    backgroundColor: TOKENS.colors.bgChip,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    fontSize: 14,
    fontWeight: "700",
    color: TOKENS.colors.textSecondary,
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
    color: TOKENS.colors.textPrimary,
  },
  commentTime: {
    fontSize: 11,
    color: TOKENS.colors.textMuted,
  },
  commentText: {
    fontSize: 13,
    lineHeight: 19,
    color: TOKENS.colors.textPrimary,
  },
  replyCount: {
    fontSize: 11,
    color: TOKENS.colors.textSecondary,
    marginTop: 2,
  },
});
