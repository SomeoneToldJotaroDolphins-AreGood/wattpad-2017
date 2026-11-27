import { UpstreamError } from "./errors";

export const WATTPAD_ALLOWED_HOSTS = new Set([
  "api.wattpad.com",
  "www.wattpad.com",
  "img.wattpad.com",
  "a.wattpad.com",
]);

const TLS_OR_NETWORK_ERROR_PATTERNS = [
  "ssl",
  "tls",
  "certpathvalidatorexception",
  "trust anchor",
  "certificate",
  "handshake",
  "network request failed",
  "fetch failed",
  "econnreset",
  "connection reset",
  "enotfound",
  "etimedout",
  "timed out",
  "socket",
  "nsurlerrordomain",
  "network connection was lost",
  "could not connect",
  "specified hostname could not be found",
  "secure connection",
] as const;

/**
 * Returns true only for HTTPS URLs targeting Wattpad's API, web, or media hosts.
 */
export function isAllowedWattpadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === "https:" &&
      WATTPAD_ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

/**
 * Validates and normalizes an optional Wattpad fallback proxy base URL.
 * Allows https:// anywhere and http:// only for localhost/127.0.0.1.
 */
export function normalizeProxyBaseUrl(
  raw: string | null | undefined,
): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  try {
    const parsed = new URL(trimmed);
    const hostname = parsed.hostname.toLowerCase();
    const isLocalHttp =
      parsed.protocol === "http:" &&
      (hostname === "localhost" || hostname === "127.0.0.1");
    if (parsed.protocol !== "https:" && !isLocalHttp) {
      return undefined;
    }

    let pathname = parsed.pathname.replace(/\/+$/, "");
    if (pathname.endsWith("/proxy")) {
      pathname = pathname.slice(0, -"/proxy".length).replace(/\/+$/, "");
    }
    return `${parsed.origin}${pathname}`;
  } catch {
    return undefined;
  }
}

/**
 * Reads the build-time fallback proxy URL baked into EXPO_PUBLIC_WATTPAD_PROXY_URL.
 */
export function getDefaultWattpadProxyUrl(): string | undefined {
  return normalizeProxyBaseUrl(process.env.EXPO_PUBLIC_WATTPAD_PROXY_URL);
}

/**
 * Builds the proxy request URL for an allowlisted Wattpad target URL.
 */
export function buildWattpadProxyUrl(
  proxyBaseUrl: string,
  targetUrl: string,
): string {
  const normalizedBase =
    normalizeProxyBaseUrl(proxyBaseUrl) ?? proxyBaseUrl.replace(/\/+$/, "");
  return `${normalizedBase}/proxy?url=${encodeURIComponent(targetUrl)}`;
}

/**
 * Identifies TLS/certificate/ISP-reset/timeout failures eligible for proxy fallback,
 * excluding HTTP upstream responses (UpstreamError) and explicit caller aborts.
 */
export function isWattpadNetworkOrTlsError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof UpstreamError) return false;
  if (err instanceof Error && err.name === "AbortError") return false;
  if (err instanceof TypeError) return true;

  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return TLS_OR_NETWORK_ERROR_PATTERNS.some((pattern) =>
      msg.includes(pattern),
    );
  }

  return false;
}

/**
 * Maps raw Java/iOS TLS and network failures to an actionable user-facing UpstreamError.
 */
export function formatWattpadConnectionError(
  _err: unknown,
  hadProxyConfigured: boolean,
): UpstreamError {
  if (hadProxyConfigured) {
    return new UpstreamError(
      "Could not reach Wattpad directly or via the fallback proxy. Check your internet connection or update the Wattpad proxy URL in Settings.",
      502,
    );
  }
  return new UpstreamError(
    "Could not connect securely to Wattpad — your network or ISP may be blocking or intercepting wattpad.com. Turn on a VPN / Private DNS, or configure a Wattpad fallback proxy URL in Settings.",
    502,
  );
}
