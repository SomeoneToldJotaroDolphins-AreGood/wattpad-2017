import { useConfigStore } from "../store/useConfigStore";
import { RelayClient } from "./relayClient";

/**
 * Shared RelayClient bound to the live Zustand/SecureStore configuration.
 */
export const relayClient = new RelayClient({
  getConfig: () => {
    const { relayBaseUrl, relaySecret, ao3Cookie } = useConfigStore.getState();
    return {
      baseUrl: relayBaseUrl,
      secret: relaySecret,
      ao3Cookie: ao3Cookie || undefined,
    };
  },
});
