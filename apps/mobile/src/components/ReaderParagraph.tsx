import { useEffect, useMemo, useState } from "react";
import {
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { UnifiedParagraph } from "@wattpad2017/shared";
import { apiClient } from "../api/client";
import type { ReaderPalette } from "../theme/tokens";
import { useConfigStore } from "../store/useConfigStore";
import type { ReaderFontKey, ReaderLineSpacing } from "../store/useReaderStore";
import { parseParagraphHtml } from "../utils/richText";
import { CommentBubbleIcon } from "./WattpadIcons";

export const LINE_HEIGHT_MULTIPLIER: Record<ReaderLineSpacing, number> = {
  compact: 1.35,
  normal: 1.55,
  relaxed: 1.85,
};

export function resolveReaderFontFamily(font: ReaderFontKey): string | undefined {
  switch (font) {
    case "georgia":
      // shortcut: Georgia ships on iOS only; Android falls back to the system serif.
      return Platform.select({ ios: "Georgia", default: "serif" });
    case "merriweather":
      // shortcut: no bundled font assets yet; book serif maps to platform serif.
      return Platform.select({ ios: "Georgia", default: "serif" });
    case "mono":
      return Platform.select({ ios: "Courier", default: "monospace" });
    case "system":
      return undefined;
  }
}

export interface ReaderParagraphProps {
  paragraph: UnifiedParagraph;
  palette: ReaderPalette;
  fontSize: number;
  fontFamily: ReaderFontKey;
  lineSpacing: ReaderLineSpacing;
  contentWidth: number;
  onCommentsPress?: (paragraph: UnifiedParagraph) => void;
}

export function ReaderParagraph({
  paragraph,
  palette,
  fontSize,
  fontFamily,
  lineSpacing,
  contentWidth,
  onCommentsPress,
}: ReaderParagraphProps) {
  const configVersion = useConfigStore((s) => s.configVersion);
  const nodes = useMemo(
    () => parseParagraphHtml(paragraph.html),
    [paragraph.html],
  );
  const [failedImages, setFailedImages] = useState<Record<string, true>>({});

  useEffect(() => {
    setFailedImages({});
  }, [paragraph.html, configVersion]);

  const family = resolveReaderFontFamily(fontFamily);
  const lineHeight = Math.round(fontSize * LINE_HEIGHT_MULTIPLIER[lineSpacing]);
  const textStyle = {
    fontSize,
    lineHeight,
    fontFamily: family,
    color: palette.text,
  };
  const commentCount = paragraph.commentCount ?? 0;

  return (
    <View style={styles.row}>
      <View style={styles.body}>
        {nodes.map((node, nodeIndex) => {
          if (node.kind === "rule") {
            return (
              <Text
                key={nodeIndex}
                style={[styles.sceneBreak, { color: palette.secondary }]}
              >
                * * *
              </Text>
            );
          }
          if (node.kind === "image") {
            if (failedImages[node.url]) return null;
            const source = apiClient.getMediaRequest(node.url);
            if (!source) return null;
            return (
              <Image
                key={nodeIndex}
                source={source}
                style={[
                  styles.inlineImage,
                  contentWidth > 0 ? { maxWidth: contentWidth } : undefined,
                ]}
                resizeMode="contain"
                onError={() =>
                  setFailedImages((prev) => ({ ...prev, [node.url]: true }))
                }
              />
            );
          }
          return (
            <Text
              key={nodeIndex}
              style={[
                textStyle,
                node.quoted && {
                  borderLeftWidth: 3,
                  borderLeftColor: palette.border,
                  paddingLeft: 10,
                  color: palette.secondary,
                },
              ]}
            >
              {node.inlines.map((inline, inlineIndex) => (
                <Text
                  key={inlineIndex}
                  style={{
                    fontWeight: inline.bold ? "700" : "400",
                    fontStyle: inline.italic ? "italic" : "normal",
                    textDecorationLine: inline.underline ? "underline" : "none",
                  }}
                >
                  {inline.text}
                </Text>
              ))}
            </Text>
          );
        })}
      </View>
      {commentCount > 0 && paragraph.paragraphId ? (
        <Pressable
          style={styles.commentBubbleBtn}
          onPress={() => onCommentsPress?.(paragraph)}
          hitSlop={6}
          accessibilityLabel={`${commentCount} comments on this paragraph`}
        >
          {({ pressed }) => (
            <CommentBubbleIcon count={commentCount} active={pressed} />
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginBottom: 16,
    gap: 8,
  },
  body: {
    flex: 1,
    gap: 8,
  },
  sceneBreak: {
    fontSize: 16,
    letterSpacing: 6,
    textAlign: "center",
    marginVertical: 10,
  },
  inlineImage: {
    width: "100%",
    height: 220,
    marginVertical: 6,
  },
  commentBubbleBtn: {
    marginTop: 2,
  },
});
