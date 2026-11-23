# AGENTS.md

## Hard Constraints & Guardrails
1. **Strict Network Isolation (Türkiye / BTK Resilience):** `apps/mobile` MUST NEVER make direct HTTP, API, or image requests to `wattpad.com`, `img.wattpad.com`, `archiveofourown.org`, or any other blocked upstream host. Every JSON call and image URL must route through `relayClient.ts` (`/api/*` and `/api/media?url=...`).
2. **$0 Free-Tier Only (No Cloud DB):**
   - Relay host: stateless TypeScript/Hono API on Vercel Hobby Tier (with `Dockerfile` fallback for Google Cloud Run / Render Free).
   - Never use Cloudflare `*.workers.dev`, `*.pages.dev`, or paid/expiring cloud databases.
   - Persist all library state, reading lists, downloaded chapters, cover images, and reading positions locally on-device using `expo-sqlite` and `expo-file-system`.
3. **Single-User Relay Lock:** Protect all relay endpoints with an `X-Relay-Secret` header (stored in `expo-secure-store` on-device and as an env var on the server). Return `404` on missing or invalid secrets.
4. **Zero Ads & Zero Modern Bloat:** Never install ad SDKs, trackers, coin counters, paid-story badges, promotional banners, or TikTok-style vertical feeds. Strip promotional/sponsored items in the sanitizer before data reaches the UI.
5. **AO3 Politeness & Resilience:** Never issue parallel request bursts against AO3. Always serialize/throttle AO3 requests and updates checks with exponential backoff on `429`/`503`, gracefully handle missing user/collection icons, and cache every fetched chapter in local SQLite.
6. **Strict 2017 Visual Fidelity:** Keep the UI flat, orange (`#FF500A`) on white, and cover-focused (Material 1 / iOS 10–11 era). Reject modern pill buttons, rounded `16px` cards, heavy drop shadows, glassmorphism, floating tab bars, and persistent reader bars.
7. **Strict TypeScript:** Zero `any` types across all workspaces. `pnpm -r typecheck` must pass at the end of every phase.
