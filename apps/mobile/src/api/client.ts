import { useConfigStore } from "../store/useConfigStore";
import { DirectClient } from "./directClient";

/**
 * Shared DirectClient bound to the live Zustand/SecureStore configuration.
 */
export const apiClient = new DirectClient({
  getAo3Cookie: () => {
    const { ao3Cookie } = useConfigStore.getState();
    return ao3Cookie.trim() || undefined;
  },
});
