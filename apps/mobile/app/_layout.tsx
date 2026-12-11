import { useEffect, useState } from "react";
import { StyleSheet } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { getDatabase } from "../src/db/schema";
import { useConfigStore } from "../src/store/useConfigStore";
import { useReaderStore } from "../src/store/useReaderStore";
import { useRecommendationStore } from "../src/store/useRecommendationStore";
import { TOKENS } from "../src/theme/tokens";

export default function RootLayout() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            staleTime: 60_000,
          },
        },
      }),
  );

  const hydrate = useConfigStore((state) => state.hydrate);
  const hydrateReader = useReaderStore((state) => state.hydrate);
  const hydrateRecommendations = useRecommendationStore(
    (state) => state.hydrate,
  );

  useEffect(() => {
    void hydrate();
    void hydrateReader();
    void hydrateRecommendations();
    void getDatabase();
  }, [hydrate, hydrateReader, hydrateRecommendations]);

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <StatusBar style="dark" />
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: TOKENS.colors.bgPrimary },
              animation: "slide_from_right",
            }}
          >
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="story/[id]" />
            <Stack.Screen name="reader/[chapterId]" />
            <Stack.Screen name="settings" />
          </Stack>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: TOKENS.colors.bgPrimary,
  },
});
