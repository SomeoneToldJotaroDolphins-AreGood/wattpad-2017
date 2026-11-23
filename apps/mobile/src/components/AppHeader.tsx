import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArrowLeft } from "lucide-react-native";
import { TOKENS } from "../theme/tokens";

export interface AppHeaderProps {
  title: string;
  variant?: "orange" | "white";
  showBrandMark?: boolean;
  onBack?: () => void;
  leftSlot?: ReactNode;
  rightSlot?: ReactNode;
}

/**
 * Classic 2017 Wattpad 52px flat top bar (solid #FF500A orange or crisp white).
 */
export function AppHeader({
  title,
  variant = "orange",
  showBrandMark = false,
  onBack,
  leftSlot,
  rightSlot,
}: AppHeaderProps) {
  const insets = useSafeAreaInsets();
  const isOrange = variant === "orange";
  const fgColor = isOrange
    ? TOKENS.colors.textOnOrange
    : TOKENS.colors.textPrimary;

  return (
    <View
      style={[
        styles.wrapper,
        {
          paddingTop: insets.top,
          backgroundColor: isOrange
            ? TOKENS.colors.brandOrange
            : TOKENS.colors.bgPrimary,
          borderBottomWidth: isOrange ? 0 : StyleSheet.hairlineWidth,
          borderBottomColor: TOKENS.colors.borderHairline,
        },
      ]}
    >
      <View style={styles.bar}>
        <View style={styles.leftGroup}>
          {onBack ? (
            <Pressable
              onPress={onBack}
              accessibilityRole="button"
              accessibilityLabel="Go back"
              hitSlop={8}
              style={styles.iconButton}
            >
              <ArrowLeft size={22} color={fgColor} strokeWidth={2.2} />
            </Pressable>
          ) : null}

          {showBrandMark ? (
            <View
              style={[
                styles.brandMark,
                {
                  borderColor: isOrange
                    ? TOKENS.colors.textOnOrange
                    : TOKENS.colors.brandOrange,
                },
              ]}
            >
              <Text
                style={[
                  styles.brandMarkText,
                  {
                    color: isOrange
                      ? TOKENS.colors.textOnOrange
                      : TOKENS.colors.brandOrange,
                  },
                ]}
              >
                W
              </Text>
            </View>
          ) : null}

          {leftSlot}

          <Text
            numberOfLines={1}
            style={[styles.title, { color: fgColor }]}
          >
            {title}
          </Text>
        </View>

        {rightSlot ? <View style={styles.rightGroup}>{rightSlot}</View> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: "100%",
  },
  bar: {
    height: TOKENS.layout.topBarHeight,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  leftGroup: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
    gap: 10,
  },
  rightGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  iconButton: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: TOKENS.radius.button,
  },
  brandMark: {
    width: 24,
    height: 24,
    borderRadius: 3,
    borderWidth: 1.75,
    alignItems: "center",
    justifyContent: "center",
  },
  brandMarkText: {
    fontSize: 13,
    fontWeight: "800",
    letterSpacing: -0.5,
  },
  title: {
    ...TOKENS.typography.topBarTitle,
    flexShrink: 1,
  },
});
