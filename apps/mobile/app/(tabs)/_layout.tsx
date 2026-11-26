import { useCallback } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Tabs, useFocusEffect } from "expo-router";
import {
  NavHomeIcon,
  NavLibraryIcon,
  NavProfileIcon,
  NavSearchIcon,
  NavUpdatesIcon,
} from "../../src/components/WattpadIcons";
import { countUnreadUpdates } from "../../src/db/schema";
import { useConfigStore } from "../../src/store/useConfigStore";
import { TOKENS } from "../../src/theme/tokens";

/**
 * Authentic 2017 Wattpad 5-tab icon-only flat white bottom navigation bar
 * (`tab_navigation_bar.xml`): Home, Library (/| |), Search, Updates (with #EF3B3B
 * count pill), Profile. Active tint #FF8C00, inactive #A59C96.
 */
export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const unreadUpdates = useConfigStore((s) => s.unreadUpdatesCount);
  const setUnreadUpdatesCount = useConfigStore((s) => s.setUnreadUpdatesCount);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void countUnreadUpdates()
        .then((count) => {
          if (active) setUnreadUpdatesCount(count);
        })
        .catch(() => {
          // Ignore DB startup races
        });
      return () => {
        active = false;
      };
    }, [setUnreadUpdatesCount]),
  );

  const badgeLabel = unreadUpdates > 99 ? "99+" : String(unreadUpdates);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarShowLabel: false,
        tabBarActiveTintColor: TOKENS.colors.brandOrangePressed,
        tabBarInactiveTintColor: TOKENS.colors.textTabInactive,
        tabBarStyle: {
          backgroundColor: TOKENS.colors.bgPrimary,
          borderTopWidth: 1,
          borderTopColor: TOKENS.colors.borderHairline,
          height: TOKENS.layout.bottomTabBarHeight + insets.bottom,
          paddingTop: 4,
          paddingBottom: Math.max(insets.bottom, 4),
          elevation: 0,
          shadowOpacity: 0,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Home",
          tabBarAccessibilityLabel: "Home",
          tabBarIcon: ({ color }) => <NavHomeIcon size={23} color={color} />,
        }}
      />
      <Tabs.Screen
        name="library"
        options={{
          title: "Library",
          tabBarAccessibilityLabel: "Library",
          tabBarIcon: ({ color }) => <NavLibraryIcon size={22} color={color} />,
        }}
      />
      <Tabs.Screen
        name="search"
        options={{
          title: "Search",
          tabBarAccessibilityLabel: "Search",
          tabBarIcon: ({ color }) => <NavSearchIcon size={21} color={color} />,
        }}
      />
      <Tabs.Screen
        name="updates"
        options={{
          title: "Updates",
          tabBarAccessibilityLabel:
            unreadUpdates > 0 ? `Updates, ${unreadUpdates} unread` : "Updates",
          tabBarIcon: ({ color }) => (
            <View style={styles.badgeAnchor}>
              <NavUpdatesIcon size={23} color={color} />
              {unreadUpdates > 0 ? (
                <View style={styles.unreadPill}>
                  <Text style={styles.unreadPillText} numberOfLines={1}>
                    {badgeLabel}
                  </Text>
                </View>
              ) : null}
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          tabBarAccessibilityLabel: "Profile",
          tabBarIcon: ({ color }) => <NavProfileIcon size={22} color={color} />,
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  badgeAnchor: {
    position: "relative",
    width: 32,
    height: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  unreadPill: {
    position: "absolute",
    top: -1,
    right: -4,
    minWidth: 15,
    height: 14,
    borderRadius: 7,
    paddingHorizontal: 3,
    backgroundColor: TOKENS.colors.notificationRed,
    alignItems: "center",
    justifyContent: "center",
  },
  unreadPillText: {
    color: "#FFFFFF",
    fontSize: 9,
    fontWeight: "700",
    includeFontPadding: false,
  },
});
