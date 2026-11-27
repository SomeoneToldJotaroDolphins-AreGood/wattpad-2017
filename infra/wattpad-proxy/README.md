# Wattpad 2017 Fallback Proxy (Cloudflare Worker)

Zero-dependency Cloudflare Worker used **only** as an automatic fallback when a mobile device's network/ISP blocks or intercepts `*.wattpad.com` (for example, Turkish ISP/BTK SNI resets or fake block-page certificates). AO3 traffic and cookies never pass through this worker.

## 1. Deploy to Cloudflare Workers (Free Tier)

```bash
cd infra/wattpad-proxy
npx wrangler deploy
```

Note the deployed URL (e.g. `https://wattpad2017-proxy.<subdomain>.workers.dev`).

## 2. Verify Health

```bash
curl -sS https://wattpad2017-proxy.<subdomain>.workers.dev/health
# {"ok":true,"service":"wattpad2017-proxy"}
```

## 3. Bake Into Android & iOS Builds (Plug-and-Play)

- **GitHub Actions APK builds**: Add a repository variable named `EXPO_PUBLIC_WATTPAD_PROXY_URL` with your Worker base URL (`https://wattpad2017-proxy.<subdomain>.workers.dev`). `.github/workflows/build-apk.yml` passes it into the Gradle/Expo bundle step automatically.
- **Local / iOS builds**: Export `EXPO_PUBLIC_WATTPAD_PROXY_URL=https://wattpad2017-proxy.<subdomain>.workers.dev` before running `expo run:ios`, `expo run:android`, or `eas build`.
- **Runtime override**: Users can also enter or override the proxy URL anytime in **Profile -> Settings -> Wattpad Fallback Proxy**.
