import type { RecapThemeVariant, RoomRecap } from "@/api/types"

export type RecapPatternKind = "checkerboard" | "bars" | "stripes" | "dots"

export type RecapTheme = {
  id: RecapThemeVariant
  isDark: boolean
  surface: string
  ink: string
  mutedInk: string
  accent: string
  accentInk: string
  glowRgba: string
  secondaryTeaserBg: string
  patternInk: string
  patternBg: string
  patternKind: RecapPatternKind
  railBg: string
  cardBg: string
  cardBorder: string
  pillBg: string
  progressTrack: string
  progressFill: string
  controlBg: string
  controlBorder: string
}

export type RecapSlideSurface = {
  isDark: boolean
  backgroundColor: string
  backgroundAssetUrl?: string
  backgroundPosition?: string
  backgroundSize?: string
  backgroundOverlay?: string
  backgroundImage?: string
  ink: string
  mutedInk: string
  cardBg: string
  cardBorder: string
  pillBg: string
  progressTrack: string
  progressFill: string
  controlBg: string
  controlBorder: string
}

export const RECAP_THEMES: Record<RecapThemeVariant, RecapTheme> = {
  yellow: {
    id: "yellow",
    isDark: false,
    surface: "#F4F2EA",
    ink: "#141414",
    mutedInk: "rgba(20, 20, 20, 0.62)",
    accent: "#E8C626",
    accentInk: "#141414",
    glowRgba: "rgba(232, 198, 38, 0.34)",
    secondaryTeaserBg: "#FF5E45",
    patternInk: "#141414",
    patternBg: "#FAF9F5",
    patternKind: "checkerboard",
    railBg: "#141414",
    cardBg: "rgba(20, 20, 20, 0.055)",
    cardBorder: "rgba(20, 20, 20, 0.14)",
    pillBg: "rgba(20, 20, 20, 0.08)",
    progressTrack: "rgba(20, 20, 20, 0.2)",
    progressFill: "#141414",
    controlBg: "rgba(20, 20, 20, 0.08)",
    controlBorder: "rgba(20, 20, 20, 0.14)",
  },
  periwinkle: {
    id: "periwinkle",
    isDark: true,
    surface: "#19191B",
    ink: "#F7F7F5",
    mutedInk: "rgba(247, 247, 245, 0.64)",
    accent: "#9AA0FF",
    accentInk: "#141414",
    glowRgba: "rgba(154, 160, 255, 0.36)",
    secondaryTeaserBg: "#FF6B52",
    patternInk: "#F7F7F5",
    patternBg: "#232327",
    patternKind: "bars",
    railBg: "#111113",
    cardBg: "rgba(247, 247, 245, 0.065)",
    cardBorder: "rgba(247, 247, 245, 0.14)",
    pillBg: "rgba(247, 247, 245, 0.1)",
    progressTrack: "rgba(247, 247, 245, 0.22)",
    progressFill: "#F7F7F5",
    controlBg: "rgba(247, 247, 245, 0.1)",
    controlBorder: "rgba(247, 247, 245, 0.16)",
  },
  vermilion: {
    id: "vermilion",
    isDark: false,
    surface: "#F4F2EA",
    ink: "#141414",
    mutedInk: "rgba(20, 20, 20, 0.62)",
    accent: "#FF5436",
    accentInk: "#141414",
    glowRgba: "rgba(255, 84, 54, 0.36)",
    secondaryTeaserBg: "#E8C626",
    patternInk: "#141414",
    patternBg: "#FAF9F5",
    patternKind: "stripes",
    railBg: "#141414",
    cardBg: "rgba(20, 20, 20, 0.055)",
    cardBorder: "rgba(20, 20, 20, 0.14)",
    pillBg: "rgba(20, 20, 20, 0.08)",
    progressTrack: "rgba(20, 20, 20, 0.2)",
    progressFill: "#141414",
    controlBg: "rgba(20, 20, 20, 0.08)",
    controlBorder: "rgba(20, 20, 20, 0.14)",
  },
  lime: {
    id: "lime",
    isDark: true,
    surface: "#19191B",
    ink: "#F7F7F5",
    mutedInk: "rgba(247, 247, 245, 0.64)",
    accent: "#A5E82C",
    accentInk: "#141414",
    glowRgba: "rgba(165, 232, 44, 0.32)",
    secondaryTeaserBg: "#FF5E45",
    patternInk: "#F7F7F5",
    patternBg: "#232327",
    patternKind: "dots",
    railBg: "#111113",
    cardBg: "rgba(247, 247, 245, 0.065)",
    cardBorder: "rgba(247, 247, 245, 0.14)",
    pillBg: "rgba(247, 247, 245, 0.1)",
    progressTrack: "rgba(247, 247, 245, 0.22)",
    progressFill: "#F7F7F5",
    controlBg: "rgba(247, 247, 245, 0.1)",
    controlBorder: "rgba(247, 247, 245, 0.16)",
  },
}

export function getRecapTheme(variant?: RecapThemeVariant): RecapTheme {
  if (variant && variant in RECAP_THEMES) {
    return RECAP_THEMES[variant]
  }
  return RECAP_THEMES.yellow
}

export type RecapSlideId =
  | "intro"
  | "teaser-anthem"
  | "most-wanted"
  | "top-charts"
  | "teaser-age"
  | "listening-age"
  | "sound-status"
  | "teaser-vibe"
  | "nights-arc"
  | "ai-vibe"
  | "summary"

export function isTeaserSlide(slideId: RecapSlideId): boolean {
  return (
    slideId === "teaser-anthem" ||
    slideId === "teaser-age" ||
    slideId === "teaser-vibe"
  )
}

const DARK_PHOTO_TOKENS = {
  isDark: true,
  ink: "#F7F7F5",
  mutedInk: "rgba(247, 247, 245, 0.72)",
  cardBg: "rgba(12, 13, 20, 0.62)",
  cardBorder: "rgba(255, 255, 255, 0.16)",
  pillBg: "rgba(255, 255, 255, 0.14)",
  progressTrack: "rgba(255, 255, 255, 0.24)",
  progressFill: "#FFFFFF",
  controlBg: "rgba(12, 13, 20, 0.44)",
  controlBorder: "rgba(255, 255, 255, 0.22)",
} as const

const LIGHT_PHOTO_TOKENS = {
  isDark: false,
  ink: "#141414",
  mutedInk: "rgba(20, 20, 20, 0.72)",
  cardBg: "rgba(244, 242, 234, 0.84)",
  cardBorder: "rgba(20, 20, 20, 0.16)",
  pillBg: "rgba(20, 20, 20, 0.1)",
  progressTrack: "rgba(20, 20, 20, 0.22)",
  progressFill: "#141414",
  controlBg: "rgba(244, 242, 234, 0.72)",
  controlBorder: "rgba(20, 20, 20, 0.16)",
} as const

export function getRecapSlideSurface(
  slideId: RecapSlideId,
  theme: RecapTheme
): RecapSlideSurface {
  const isCoolTheme = theme.id === "periwinkle" || theme.id === "lime"

  switch (slideId) {
    case "intro":
      return {
        ...DARK_PHOTO_TOKENS,
        backgroundColor: "#090B12",
        backgroundAssetUrl: "/recap-bg/horizon-glow.jpg",
        backgroundPosition: "center",
        backgroundSize: "cover",
        backgroundOverlay:
          "linear-gradient(180deg, rgba(8, 10, 16, 0.34) 0%, rgba(8, 10, 16, 0.44) 52%, rgba(8, 10, 16, 0.74) 100%)",
      }

    case "teaser-anthem":
      return {
        ...DARK_PHOTO_TOKENS,
        backgroundColor: "#141416",
        backgroundAssetUrl: isCoolTheme
          ? "/recap-bg/thermal-violet.jpg"
          : "/recap-bg/thermal-warm.jpg",
        backgroundPosition: "center",
        backgroundSize: "cover",
        backgroundOverlay:
          "radial-gradient(ellipse 84% 56% at 50% 50%, rgba(12, 12, 16, 0.72) 0%, rgba(12, 12, 16, 0.34) 100%)",
      }

    case "most-wanted":
      return {
        ...DARK_PHOTO_TOKENS,
        backgroundColor: "#121114",
        backgroundAssetUrl: "/recap-bg/chroma-rings.png",
        backgroundPosition: "center",
        backgroundSize: "cover",
        backgroundOverlay:
          "linear-gradient(180deg, rgba(12, 11, 15, 0.56) 0%, rgba(12, 11, 15, 0.28) 46%, rgba(12, 11, 15, 0.76) 100%)",
      }

    case "top-charts":
      return {
        ...DARK_PHOTO_TOKENS,
        backgroundColor: "#171719",
        backgroundAssetUrl:
          theme.id === "periwinkle" || theme.id === "vermilion"
            ? "/recap-bg/silk-chrome.jpg"
            : "/recap-bg/silk-iridescent.jpg",
        backgroundPosition: "top center",
        backgroundSize: "cover",
        backgroundOverlay:
          "linear-gradient(180deg, rgba(16, 16, 20, 0.22) 0%, rgba(23, 23, 25, 0.42) 38%, #171719 52%, #171719 100%)",
      }

    case "teaser-age":
      return {
        ...LIGHT_PHOTO_TOKENS,
        backgroundColor: "#E9E4D8",
        backgroundAssetUrl: "/recap-bg/wave-blue.png",
        backgroundPosition: "center",
        backgroundSize: "cover",
        backgroundOverlay:
          "radial-gradient(ellipse 88% 46% at 50% 50%, rgba(235, 230, 219, 0.94) 0%, rgba(235, 230, 219, 0.76) 56%, rgba(235, 230, 219, 0.14) 100%)",
      }

    case "listening-age":
      return {
        ...DARK_PHOTO_TOKENS,
        backgroundColor: "#141418",
        backgroundAssetUrl: "/recap-bg/ripple-top.png",
        backgroundPosition: "top center",
        backgroundSize: "100% auto",
        backgroundOverlay:
          "linear-gradient(180deg, rgba(16, 16, 22, 0.16) 0%, rgba(20, 20, 24, 0.44) 36%, rgba(20, 20, 24, 0.92) 70%)",
      }

    case "sound-status":
      return {
        ...DARK_PHOTO_TOKENS,
        backgroundColor: "#060B1E",
        backgroundAssetUrl: "/recap-bg/neon-arcs.jpg",
        backgroundPosition: "bottom center",
        backgroundSize: "cover",
        backgroundOverlay:
          "linear-gradient(180deg, rgba(6, 11, 30, 0.62) 0%, rgba(6, 11, 30, 0.28) 54%, rgba(6, 11, 30, 0.58) 100%)",
      }

    case "teaser-vibe":
      return {
        ...DARK_PHOTO_TOKENS,
        backgroundColor: "#0E101A",
        backgroundAssetUrl:
          theme.id === "periwinkle" || theme.id === "vermilion"
            ? "/recap-bg/silk-iridescent.jpg"
            : "/recap-bg/silk-chrome.jpg",
        backgroundPosition: "center",
        backgroundSize: "cover",
        backgroundOverlay:
          "radial-gradient(ellipse 84% 56% at 50% 50%, rgba(10, 11, 18, 0.76) 0%, rgba(10, 11, 18, 0.42) 100%)",
      }

    case "nights-arc":
      return {
        ...DARK_PHOTO_TOKENS,
        backgroundColor: "#141418",
        backgroundAssetUrl: isCoolTheme
          ? "/recap-bg/thermal-warm.jpg"
          : "/recap-bg/thermal-violet.jpg",
        backgroundPosition: "center",
        backgroundSize: "cover",
        backgroundOverlay:
          "linear-gradient(180deg, rgba(12, 12, 18, 0.54) 0%, rgba(12, 12, 18, 0.72) 100%)",
      }

    case "ai-vibe":
      return {
        ...DARK_PHOTO_TOKENS,
        backgroundColor: "#12131E",
        backgroundAssetUrl: "/recap-bg/thermal-aura.png",
        backgroundPosition: "center",
        backgroundSize: "cover",
        backgroundOverlay:
          "linear-gradient(180deg, rgba(12, 13, 22, 0.56) 0%, rgba(12, 13, 22, 0.7) 100%)",
      }

    case "summary":
      return {
        isDark: theme.isDark,
        backgroundColor: theme.surface,
        ink: theme.ink,
        mutedInk: theme.mutedInk,
        cardBg: theme.cardBg,
        cardBorder: theme.cardBorder,
        pillBg: theme.pillBg,
        progressTrack: theme.progressTrack,
        progressFill: theme.progressFill,
        controlBg: theme.controlBg,
        controlBorder: theme.controlBorder,
      }
  }
}

export function buildRecapSlides(recap: RoomRecap): RecapSlideId[] {
  const slides: RecapSlideId[] = ["intro"]

  if (recap.stats.mostWantedTrack) {
    slides.push("teaser-anthem")
    slides.push("most-wanted")
  }

  if (
    recap.stats.topSongs.length >= 2 ||
    recap.stats.topArtists.length >= 2
  ) {
    slides.push("top-charts")
  }

  if (recap.stats.listeningAge || recap.stats.soundStatus) {
    slides.push("teaser-age")
  }

  if (recap.stats.listeningAge) {
    slides.push("listening-age")
  }

  if (recap.stats.soundStatus) {
    slides.push("sound-status")
  }

  const hasNightsArc = Boolean(
    recap.stats.openerTrack &&
      (recap.stats.closerTrack || recap.stats.peakMoment)
  )
  const hasAiVibe =
    (recap.aiStatus === "ready" && Boolean(recap.aiInsight)) ||
    recap.aiStatus === "pending"

  if (hasNightsArc || hasAiVibe) {
    slides.push("teaser-vibe")
  }

  if (hasNightsArc) {
    slides.push("nights-arc")
  }

  if (hasAiVibe) {
    slides.push("ai-vibe")
  }

  slides.push("summary")
  return slides
}

export function formatRecapDate(isoDate?: string | null): string | null {
  if (!isoDate) return null
  const date = new Date(isoDate)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date)
}

export function getRecapYear(recap: RoomRecap): string {
  const candidate = recap.endedAt ?? recap.startedAt ?? recap.generatedAt
  const parsed = candidate ? new Date(candidate) : null
  if (parsed && !Number.isNaN(parsed.getTime())) {
    return String(parsed.getFullYear())
  }
  return String(new Date().getFullYear())
}

export function formatDurationMinutes(minutes: number): string {
  const rounded = Math.max(1, Math.round(minutes))
  if (rounded < 60) {
    return `${rounded}m`
  }
  const hours = Math.floor(rounded / 60)
  const remainder = rounded % 60
  return remainder > 0 ? `${hours}h ${remainder}m` : `${hours}h`
}

export function formatTimeWindow(startIso: string, endIso: string): string {
  const start = new Date(startIso)
  const end = new Date(endIso)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return "Peak window"
  }
  const formatter = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  })
  return `${formatter.format(start)} – ${formatter.format(end)}`
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat().format(Math.max(0, Math.round(value)))
}
