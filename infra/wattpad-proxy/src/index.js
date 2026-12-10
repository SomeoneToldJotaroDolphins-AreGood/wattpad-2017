const ALLOWED_HOSTS = new Set([
  "api.wattpad.com",
  "www.wattpad.com",
  "img.wattpad.com",
  "a.wattpad.com",
]);

const MEDIA_HOSTS = new Set(["img.wattpad.com", "a.wattpad.com"]);

const WATTPAD_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 11; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";

const MAX_REDIRECTS = 3;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Accept, Content-Type",
};

function parseAllowedWattpadUrl(rawUrl) {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return null;
    if (!ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    return parsed;
  } catch {
    return null;
  }
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
    },
  });
}

async function safeCancelBody(response) {
  try {
    await response?.body?.cancel?.();
  } catch {
    // Ignore stream cancellation failures.
  }
}

/**
 * Handles Wattpad fallback proxy requests with strict host allowlisting,
 * redirect validation, and stripping of any client credentials.
 */
export async function handleWattpadProxyRequest(request, fetchFn = fetch) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const reqUrl = new URL(request.url);
  if (reqUrl.pathname === "/health") {
    return jsonResponse({ ok: true, service: "wattpad2017-proxy" }, 200);
  }

  if (reqUrl.pathname !== "/proxy") {
    return jsonResponse({ error: "Not found" }, 404);
  }

  const targetParam = reqUrl.searchParams.get("url");
  let currentUrl = parseAllowedWattpadUrl(targetParam);
  if (!currentUrl) {
    return jsonResponse(
      { error: "Forbidden or invalid target URL; only HTTPS Wattpad hosts are allowed." },
      403,
    );
  }

  const acceptHeader = request.headers.get("accept") || "*/*";
  let upstreamResponse = null;

  for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
    // Strip Cookie/Authorization by building a clean header object from scratch.
    const upstreamHeaders = {
      "User-Agent": WATTPAD_USER_AGENT,
      Accept: acceptHeader,
    };

    try {
      upstreamResponse = await fetchFn(currentUrl.toString(), {
        method: request.method,
        headers: upstreamHeaders,
        redirect: "manual",
      });
    } catch {
      return jsonResponse({ error: "Upstream request failed" }, 502);
    }

    if (
      upstreamResponse.status >= 300 &&
      upstreamResponse.status < 400
    ) {
      const location = upstreamResponse.headers.get("location");
      if (!location) break;
      await safeCancelBody(upstreamResponse);
      if (hops === MAX_REDIRECTS) {
        return jsonResponse({ error: "Too many upstream redirects" }, 502);
      }

      let resolvedRedirect;
      try {
        resolvedRedirect = new URL(location, currentUrl).toString();
      } catch {
        return jsonResponse({ error: "Invalid upstream redirect URL" }, 403);
      }

      const nextAllowed = parseAllowedWattpadUrl(resolvedRedirect);
      if (!nextAllowed) {
        return jsonResponse(
          { error: "Forbidden redirect target outside Wattpad hosts" },
          403,
        );
      }
      currentUrl = nextAllowed;
      continue;
    }

    break;
  }

  if (!upstreamResponse) {
    return jsonResponse({ error: "Upstream request failed" }, 502);
  }

  const outHeaders = new Headers(CORS_HEADERS);
  const contentType = upstreamResponse.headers.get("content-type");
  if (contentType) {
    outHeaders.set("Content-Type", contentType);
  }
  const retryAfter = upstreamResponse.headers.get("retry-after");
  if (retryAfter) {
    outHeaders.set("Retry-After", retryAfter);
  }
  outHeaders.set(
    "Cache-Control",
    MEDIA_HOSTS.has(currentUrl.hostname.toLowerCase())
      ? "public, max-age=86400"
      : "no-store",
  );

  if (request.method === "HEAD") {
    await safeCancelBody(upstreamResponse);
  }

  return new Response(
    request.method === "HEAD" ? null : upstreamResponse.body,
    {
      status: upstreamResponse.status,
      headers: outHeaders,
    },
  );
}

export default {
  async fetch(request) {
    return handleWattpadProxyRequest(request);
  },
};
