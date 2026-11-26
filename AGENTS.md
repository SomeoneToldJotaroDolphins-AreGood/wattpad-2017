# AGENTS.md

## Hard Constraints & Guardrails
1. **Standalone On-Device Architecture (No Proxy/Relay Server):** Everything runs directly inside `apps/mobile` using `DirectClient` (`WattpadAdapter` + `Ao3Adapter`) with zero external backend, relay, or cloud database. Any optional AO3 session cookie is stored in `expo-secure-store` on-device and sent strictly to `archiveofourown.org`.
2. **Local-Only Persistence ($0 / Offline-First):** Persist all library state, reading lists, downloaded chapters, cover images, and reading positions locally on-device using `expo-sqlite` and `expo-file-system`.
3. **Zero Ads & Zero Modern Bloat:** Never install ad SDKs, trackers, coin counters, paid-story badges, promotional banners, or TikTok-style vertical feeds. Strip promotional/sponsored items in the sanitizer before data reaches the UI.
4. **AO3 Politeness & Resilience:** Never issue parallel request bursts against AO3. Always serialize/throttle AO3 requests and updates checks with exponential backoff on `429`/`503`, gracefully handle missing user/collection icons, and cache every fetched chapter in local SQLite.
5. **Strict 2017 Visual Fidelity:** Keep the UI flat and faithful to the 2017 Wattpad Android v6.x era: classic Wattpad orange (`#FF9912` / `#FF8C00`) action bars and brand mark, `#00B2B2` teal sub-tab underlines and progress bars, warm `#F8F7F2` paper canvas, `#DED8CF` hairlines, classic scalloped Handel-Gothic `W` logo, and cover-focused Material 1 / iOS 10–11 geometry. Reject modern pill buttons, rounded `16px` cards, heavy drop shadows, glassmorphism, floating tab bars, and persistent reader bars.
6. **Strict TypeScript:** Zero `any` types across all workspaces. `pnpm -r typecheck` must pass at the end of every phase.
