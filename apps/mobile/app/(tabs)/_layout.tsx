import { useCallback } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Tabs, useFocusEffect } from "expo-router";
import {
  Home,
  Library,
  MessageSquare,
  Search,
  User,
} from "lucide-react-native";
import { countUnreadUpdates } from "../../src/db/schema";
import { useConfigStore } from "../../src/store/useConfigStore";
import { TOKENS } from "../../src/theme/tokens";

/**
 * Classic 2017 Wattpad 5-tab flat bottom bar:
 * Home (House), Library (3 Books), Search (Magnifying Glass),
 * Updates (Speech Bubble + unread dot), Profile (Person).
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

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: TOKENS.colors.brandOrange,
        tabBarInactiveTintColor: TOKENS.colors.textTabInactive,
        tabBarStyle: {
          backgroundColor: TOKENS.colors.bgPrimary,
          borderTopWidth: 1,
          borderTopColor: TOKENS.colors.borderHairline,
          height: TOKENS.layout.bottomTabBarHeight + insets.bottom,
          paddingTop: 5,
          paddingBottom: Math.max(insets.bottom, 5),
          elevation: 0,
          shadowOpacity: 0,
        },
        tabBarLabelStyle: {
          ...TOKENS.typography.tabLabel,
          marginTop: 1,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Home",
          tabBarIcon: ({ color, focused }) => (
            <Home size={22} color={color} strokeWidth={focused ? 2.3 : 1.8} />
          ),
        }}
      />
      <Tabs.Screen
        name="library"
        options={{
          title: "Library",
          tabBarIcon: ({ color, focused }) => (
            <Library
              size={22}
              color={color}
              strokeWidth={focused ? 2.3 : 1.8}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="search"
        options={{
          title: "Search",
          tabBarIcon: ({ color, focused }) => (
            <Search size={22} color={color} strokeWidth={focused ? 2.3 : 1.8} />
          ),
        }}
      />
      <Tabs.Screen
        name="updates"
        options={{
          title: "Updates",
          tabBarIcon: ({ color, focused }) => (
            <View style={styles.badgeAnchor}>
              <MessageSquare
                size={22}
                color={color}
                strokeWidth={focused ? 2.3 : 1.8}
              />
              {unreadUpdates > 0 ? <View style={styles.unreadDot} /> : null}
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          tabBarIcon: ({ color, focused }) => (
            <User size={22} color={color} strokeWidth={focused ? 2.3 : 1.8} />
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  badgeAnchor: {
    position: "relative",
    width: 26,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  unreadDot: {
    position: "absolute",
    top: 0,
    right: 0,
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: TOKENS.colors.brandOrange,
  },
});
