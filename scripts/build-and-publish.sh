#!/usr/bin/env bash
# Build the release APK and publish everything to a PRIVATE GitHub repo.
# Usage: ./scripts/build-and-publish.sh
#   REPO_NAME=my-name  override the GitHub repo name (default: wattpad-2017)
#   SKIP_BUILD=1       only commit/push + upload an already-built APK
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

REPO_NAME="${REPO_NAME:-wattpad-2017}"
APK="apps/mobile/android/app/build/outputs/apk/release/app-release.apk"
VERSION="$(node -p "require('./apps/mobile/app.json').expo.version")"
TAG="v$VERSION"

# --- preflight -------------------------------------------------------------
for cmd in node pnpm gh git java; do
  command -v "$cmd" >/dev/null || { echo "ERROR: '$cmd' not found in PATH" >&2; exit 1; }
done
gh auth status >/dev/null 2>&1 || { echo "ERROR: run 'gh auth login' first" >&2; exit 1; }

# --- Android SDK (auto-install cmdline-tools if missing) --------------------
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
if [ ! -d "$SDK/platforms/android-36" ]; then
  echo "==> Android SDK platform 36 missing, setting up in $SDK"
  if [ ! -x "$SDK/cmdline-tools/latest/bin/sdkmanager" ]; then
    mkdir -p "$SDK/cmdline-tools"
    ZIP_URL="https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip"
    curl -fL "$ZIP_URL" -o /tmp/cmdline-tools.zip
    unzip -qo /tmp/cmdline-tools.zip -d "$SDK/cmdline-tools"
    mv "$SDK/cmdline-tools/cmdline-tools" "$SDK/cmdline-tools/latest"
    rm /tmp/cmdline-tools.zip
  fi
  yes | "$SDK/cmdline-tools/latest/bin/sdkmanager" --licenses >/dev/null || true
  "$SDK/cmdline-tools/latest/bin/sdkmanager" "platform-tools" "platforms;android-36" "build-tools;36.0.0"
fi
export ANDROID_HOME="$SDK" ANDROID_SDK_ROOT="$SDK"

# --- build ------------------------------------------------------------------
if [ "${SKIP_BUILD:-0}" != "1" ]; then
  echo "==> pnpm install + shared build"
  pnpm install --frozen-lockfile
  pnpm --filter @wattpad2017/shared build

  echo "==> gradlew assembleRelease (release is signed with the debug keystore — sideload only)"
  (cd apps/mobile/android && ./gradlew assembleRelease)
fi
[ -f "$APK" ] || { echo "ERROR: APK not found at $APK" >&2; exit 1; }
echo "==> APK ready: $APK ($(du -h "$APK" | cut -f1))"

# --- git + private GitHub repo ----------------------------------------------
if [ ! -d .git ]; then
  git init -b main
fi
# Identity fallback so the commit never fails on a fresh machine.
git config user.name  >/dev/null 2>&1 || git config user.name  "$(gh api user --jq .login)"
git config user.email >/dev/null 2>&1 || git config user.email "$(gh api user --jq '.id + "+" + .login')@users.noreply.github.com"

# Safety: never commit real secrets (.gitignore covers .env*, node_modules, build outputs).
if git ls-files --others --exclude-standard | grep -E '(^|/)\.env($|\.)' | grep -v '\.env\.example'; then
  echo "ERROR: unignored .env file would be committed — fix .gitignore first" >&2; exit 1
fi

git add -A
git diff --cached --quiet || git commit -m "Wattpad 2017 monorepo + release APK build script ($TAG)"

if ! git remote get-url origin >/dev/null 2>&1; then
  gh repo create "$REPO_NAME" --private --source=. --remote=origin --push
else
  git push -u origin main
fi

# --- APK as a GitHub Release asset (build outputs are gitignored) ------------
if gh release view "$TAG" >/dev/null 2>&1; then
  gh release upload "$TAG" "$APK" --clobber
else
  gh release create "$TAG" "$APK" --title "Wattpad 2017 $TAG" \
    --notes "Release APK (debug-keystore signed, sideload only). Install: download app-release.apk on the phone and open it."
fi

echo "==> Done. Private repo: $(gh repo view --json url --jq .url)  |  APK: $(gh release view "$TAG" --json url --jq .url)"
