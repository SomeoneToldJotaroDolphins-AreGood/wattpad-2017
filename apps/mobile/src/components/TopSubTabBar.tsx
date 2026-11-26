import { Pressable, StyleSheet, Text, View } from "react-native";
import { TOKENS } from "../theme/tokens";

export interface SubTabItem<T extends string> {
  key: T;
  label: string;
}

export interface TopSubTabBarProps<T extends string> {
  tabs: readonly SubTabItem<T>[];
  activeKey: T;
  onChange: (key: T) => void;
}

/**
 * Classic 2017 Material 1 / Wattpad 44px uppercase sub-tab strip
 * with a crisp 2.5px #FF500A bottom underline indicator.
 */
export function TopSubTabBar<T extends string>({
  tabs,
  activeKey,
  onChange,
}: TopSubTabBarProps<T>) {
  return (
    <View style={styles.container} accessibilityRole="tablist">
      {tabs.map((tab) => {
        const isActive = tab.key === activeKey;
        return (
          <Pressable
            key={tab.key}
            onPress={() => onChange(tab.key)}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: isActive }}
            style={styles.tab}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.label,
                isActive ? styles.labelActive : styles.labelInactive,
              ]}
            >
              {tab.label.toUpperCase()}
            </Text>
            <View
              style={[
                styles.indicator,
                isActive ? styles.indicatorActive : styles.indicatorInactive,
              ]}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    minHeight: TOKENS.layout.subTabBarHeight,
    backgroundColor: TOKENS.colors.bgPrimary,
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: TOKENS.colors.borderHairline,
  },
  tab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
    paddingHorizontal: 6,
    paddingVertical: 10,
  },
  label: {
    ...TOKENS.typography.subTabLabel,
    textAlign: "center",
    includeFontPadding: false,
    flexShrink: 1,
  },
  labelActive: {
    color: TOKENS.colors.textPrimary,
  },
  labelInactive: {
    color: TOKENS.colors.textSubTabInactive,
  },
  indicator: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    height: TOKENS.layout.subTabIndicatorHeight,
  },
  indicatorActive: {
    backgroundColor: TOKENS.colors.completedTeal,
  },
  indicatorInactive: {
    backgroundColor: "transparent",
  },
});
