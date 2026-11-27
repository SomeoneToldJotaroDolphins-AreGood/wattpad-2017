import type { ReaderThemeKey } from "../theme/tokens";

export type PagingDirection = "next" | "prev";
export type PagingTapAction = "dismissChrome" | "toggleChrome" | "prev" | "next";

/**
 * Tuning constants for the iPhone Duo opening/closing-inspired page transition:
 * subtle 3D hinge fold, spatial scale continuity, and progressive glass dissolve.
 */
export const DUO_ANIMATION_CONFIG = {
  perspective: 1100,
  durationMs: 320,
  cancelDurationMs: 200,
  outgoingRotateDeg: 16,
  incomingRotateDeg: 12,
  outgoingScaleEnd: 0.91,
  incomingScaleStart: 0.94,
  outgoingShiftRatio: 0.22,
  incomingShiftRatio: 0.16,
  dragDistanceRatio: 0.55,
  commitProgressThreshold: 0.28,
  flickVelocityThreshold: 0.45,
  flickMinProgress: 0.08,
  rubberBandMax: 0.22,
} as const;

export interface DuoThemeVisuals {
  frostColor: string;
  sheenColor: string;
  sheenPeakOpacity: number;
  shadowColor: string;
  shadowPeakOpacity: number;
  creaseColor: string;
}

export interface ResolvePagingTapInput {
  x: number;
  y: number;
  width: number;
  height: number;
  chromeVisible: boolean;
  edgeTapsEnabled: boolean;
}

/**
 * Resolves a tap on the paging viewport:
 * - While chrome is visible, any tap dismisses options immediately.
 * - By default (`edgeTapsEnabled = false`), any tap toggles reader options.
 * - With edge taps enabled, the top 18% band and center 64% open options while
 *   only the outer 18% left/right strips flip pages.
 */
export function resolvePagingTapAction({
  x,
  y,
  width,
  height,
  chromeVisible,
  edgeTapsEnabled,
}: ResolvePagingTapInput): PagingTapAction {
  if (chromeVisible) return "dismissChrome";
  if (!edgeTapsEnabled) return "toggleChrome";
  if (height > 0 && y < height * 0.18) return "toggleChrome";
  if (width > 0 && x < width * 0.18) return "prev";
  if (width > 0 && x > width * 0.82) return "next";
  return "toggleChrome";
}

/** Captures horizontal paging drags while letting vertical scroll and small jitter pass through. */
export function shouldCapturePagingDrag(
  dx: number,
  dy: number,
  minDistance = 12,
): boolean {
  return Math.abs(dx) >= minDistance && Math.abs(dx) > Math.abs(dy) * 1.35;
}

/**
 * Maps finger drag distance to normalized transition progress [0, 1], applying
 * bounded rubber-band resistance at chapter/book boundaries.
 */
export function computeDragProgress(
  dx: number,
  viewportWidth: number,
  canTurn: boolean,
): number {
  const dragSpan = Math.max(1, viewportWidth * DUO_ANIMATION_CONFIG.dragDistanceRatio);
  const raw = Math.max(0, Math.abs(dx) / dragSpan);
  if (!canTurn) {
    return DUO_ANIMATION_CONFIG.rubberBandMax * (1 - Math.exp(-raw * 2.4));
  }
  return Math.min(1, raw);
}

/** Decides whether a released paging drag completes the page turn or snaps back open. */
export function shouldCommitPagingDrag(
  progress: number,
  vx: number,
  direction: PagingDirection,
  canTurn: boolean,
): boolean {
  if (!canTurn) return false;
  if (progress >= DUO_ANIMATION_CONFIG.commitProgressThreshold) return true;
  const alignedVelocity = direction === "next" ? -vx : vx;
  return (
    alignedVelocity >= DUO_ANIMATION_CONFIG.flickVelocityThreshold &&
    progress >= DUO_ANIMATION_CONFIG.flickMinProgress
  );
}

/** Theme-matched frosted veil, specular glass sheen, and hinge depth shadow colors. */
export function getDuoThemeVisuals(
  theme: ReaderThemeKey,
  oledNight: boolean,
): DuoThemeVisuals {
  if (theme === "sepia") {
    return {
      frostColor: "rgba(251, 240, 218, 0.78)",
      sheenColor: "#FFF9EE",
      sheenPeakOpacity: 0.52,
      shadowColor: "#463220",
      shadowPeakOpacity: 0.16,
      creaseColor: "rgba(255, 248, 232, 0.72)",
    };
  }
  if (theme === "night") {
    if (oledNight) {
      return {
        frostColor: "rgba(8, 8, 12, 0.80)",
        sheenColor: "#CFE0F5",
        sheenPeakOpacity: 0.16,
        shadowColor: "#000000",
        shadowPeakOpacity: 0.55,
        creaseColor: "rgba(207, 224, 245, 0.20)",
      };
    }
    return {
      frostColor: "rgba(24, 24, 24, 0.76)",
      sheenColor: "#D8E4F0",
      sheenPeakOpacity: 0.18,
      shadowColor: "#000000",
      shadowPeakOpacity: 0.42,
      creaseColor: "rgba(216, 228, 240, 0.22)",
    };
  }
  return {
    frostColor: "rgba(255, 255, 255, 0.74)",
    sheenColor: "#FFFFFF",
    sheenPeakOpacity: 0.55,
    shadowColor: "#1E1A16",
    shadowPeakOpacity: 0.14,
    creaseColor: "rgba(255, 255, 255, 0.75)",
  };
}
