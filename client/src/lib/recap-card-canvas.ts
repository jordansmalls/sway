import type { RecapTrackSummary, RoomRecap } from "@/api/types"
import {
  formatCount,
  formatDurationMinutes,
  formatRecapDate,
  getRecapYear,
  type RecapTheme,
} from "@/components/recap/recap-themes"

export const RECAP_CARD_WIDTH = 1080
export const RECAP_CARD_HEIGHT = 1920

const ALLOWED_SPOTIFY_CDN_HOSTS = new Set<string>([
  "i.scdn.co",
  "mosaic.scdn.co",
  "image-cdn-ak.spotifycdn.com",
  "image-cdn-fa.spotifycdn.com",
])

const DISPLAY_FONT_STACK =
  '"DM Sans Variable", "DM Sans", -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", system-ui, sans-serif'

const IMAGE_LOAD_TIMEOUT_MS = 6000

export interface RenderRecapShareCardOptions {
  apiBaseUrl?: string
  artworkTimeoutMs?: number
}

export type ShareOrDownloadOutcome = "shared" | "downloaded" | "cancelled"

function getDefaultApiBaseUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
  return (env?.VITE_API_URL || "").replace(/\/$/, "")
}

export function buildProxiedArtworkUrl(
  albumArtUrl?: string | null,
  apiBaseUrl = getDefaultApiBaseUrl()
): string | null {
  if (!albumArtUrl || typeof albumArtUrl !== "string") return null
  const trimmed = albumArtUrl.trim()
  if (!trimmed) return null

  // Allow relative same-origin static assets directly.
  if (trimmed.startsWith("/")) {
    return trimmed
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  if (
    parsed.protocol === "https:" &&
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.port === "" &&
    ALLOWED_SPOTIFY_CDN_HOSTS.has(parsed.hostname.toLowerCase())
  ) {
    const cleanBase = apiBaseUrl.replace(/\/$/, "")
    return `${cleanBase}/api/media/spotify-image?url=${encodeURIComponent(parsed.toString())}`
  }

  if (typeof window !== "undefined" && parsed.origin === window.location.origin) {
    return parsed.toString()
  }

  return null
}

function loadCorsImage(
  url: string,
  timeoutMs = IMAGE_LOAD_TIMEOUT_MS
): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = "anonymous"
    img.decoding = "async"

    let settled = false
    const finish = (result: HTMLImageElement | null) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      img.onload = null
      img.onerror = null
      resolve(result)
    }

    const timer = window.setTimeout(() => finish(null), timeoutMs)

    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        finish(img)
      } else {
        finish(null)
      }
    }
    img.onerror = () => finish(null)
    img.src = url
  })
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2))
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + width, y, x + width, y + height, r)
  ctx.arcTo(x + width, y + height, x, y + height, r)
  ctx.arcTo(x, y + height, x, y, r)
  ctx.arcTo(x, y, x + width, y, r)
  ctx.closePath()
}

function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (!text) return ""
  if (ctx.measureText(text).width <= maxWidth) return text

  const ellipsis = "…"
  let low = 0
  let high = text.length

  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    const candidate = `${text.slice(0, mid).trimEnd()}${ellipsis}`
    if (ctx.measureText(candidate).width <= maxWidth) {
      low = mid
    } else {
      high = mid - 1
    }
  }

  return `${text.slice(0, Math.max(1, low)).trimEnd()}${ellipsis}`
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []

  const lines: string[] = []
  let current = ""

  for (let i = 0; i < words.length; i++) {
    const word = words[i]!
    const candidate = current ? `${current} ${word}` : word

    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate
      continue
    }

    if (!current) {
      // Single word wider than maxWidth
      if (lines.length === maxLines - 1) {
        lines.push(truncateText(ctx, words.slice(i).join(" "), maxWidth))
        return lines
      }
      lines.push(truncateText(ctx, word, maxWidth))
      continue
    }

    if (lines.length === maxLines - 1) {
      const remaining = `${current} ${words.slice(i).join(" ")}`
      lines.push(truncateText(ctx, remaining, maxWidth))
      return lines
    }

    lines.push(current)
    current = word
  }

  if (current) {
    lines.push(truncateText(ctx, current, maxWidth))
  }

  return lines.slice(0, maxLines)
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  theme: RecapTheme
): void {
  // Base surface fill
  ctx.fillStyle = theme.surface
  ctx.fillRect(0, 0, RECAP_CARD_WIDTH, RECAP_CARD_HEIGHT)

  // Subtle top-to-bottom atmospheric tone shift
  const toneGrad = ctx.createLinearGradient(0, 0, 0, RECAP_CARD_HEIGHT)
  if (theme.isDark) {
    toneGrad.addColorStop(0, "rgba(255, 255, 255, 0.04)")
    toneGrad.addColorStop(0.45, "rgba(0, 0, 0, 0)")
    toneGrad.addColorStop(1, "rgba(0, 0, 0, 0.28)")
  } else {
    toneGrad.addColorStop(0, "rgba(255, 255, 255, 0.55)")
    toneGrad.addColorStop(0.5, "rgba(255, 255, 255, 0)")
    toneGrad.addColorStop(1, "rgba(20, 20, 20, 0.06)")
  }
  ctx.fillStyle = toneGrad
  ctx.fillRect(0, 0, RECAP_CARD_WIDTH, RECAP_CARD_HEIGHT)

  // Upper-right theme accent glow
  const upperGlow = ctx.createRadialGradient(
    RECAP_CARD_WIDTH * 0.88,
    RECAP_CARD_HEIGHT * 0.14,
    30,
    RECAP_CARD_WIDTH * 0.88,
    RECAP_CARD_HEIGHT * 0.14,
    680
  )
  upperGlow.addColorStop(0, theme.glowRgba)
  upperGlow.addColorStop(1, "rgba(0, 0, 0, 0)")
  ctx.fillStyle = upperGlow
  ctx.fillRect(0, 0, RECAP_CARD_WIDTH, RECAP_CARD_HEIGHT)

  // Lower-left subtle ambient wash
  const lowerGlow = ctx.createRadialGradient(
    RECAP_CARD_WIDTH * 0.12,
    RECAP_CARD_HEIGHT * 0.86,
    20,
    RECAP_CARD_WIDTH * 0.12,
    RECAP_CARD_HEIGHT * 0.86,
    560
  )
  lowerGlow.addColorStop(0, theme.glowRgba)
  lowerGlow.addColorStop(1, "rgba(0, 0, 0, 0)")
  ctx.save()
  ctx.globalAlpha = 0.55
  ctx.fillStyle = lowerGlow
  ctx.fillRect(0, 0, RECAP_CARD_WIDTH, RECAP_CARD_HEIGHT)
  ctx.restore()
}

function drawPatternBackdrop(
  ctx: CanvasRenderingContext2D,
  theme: RecapTheme,
  x: number,
  y: number,
  width: number,
  height: number
): void {
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, width, height)
  ctx.clip()

  ctx.fillStyle = theme.patternBg
  ctx.fillRect(x, y, width, height)

  ctx.fillStyle = theme.patternInk

  switch (theme.patternKind) {
    case "checkerboard": {
      const tile = 44
      for (let row = 0; row * tile < height + tile; row++) {
        for (let col = 0; col * tile < width + tile; col++) {
          if ((row + col) % 2 === 0) {
            ctx.fillRect(x + col * tile, y + row * tile, tile, tile)
          }
        }
      }
      break
    }
    case "bars": {
      const step = 36
      ctx.globalAlpha = 0.88
      for (let cx = x; cx < x + width; cx += step) {
        ctx.fillRect(cx, y, step / 2, height)
      }
      break
    }
    case "stripes": {
      ctx.translate(x + width / 2, y + height / 2)
      ctx.rotate(Math.PI / 4)
      const span = Math.hypot(width, height) + 80
      const step = 42
      for (let sx = -span / 2; sx < span / 2; sx += step) {
        ctx.fillRect(sx, -span / 2, step / 2, span)
      }
      break
    }
    case "dots": {
      const step = 42
      ctx.globalAlpha = 0.9
      for (let dy = y + step / 2; dy < y + height + step; dy += step) {
        for (let dx = x + step / 2; dx < x + width + step; dx += step) {
          ctx.beginPath()
          ctx.arc(dx, dy, 11, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      break
    }
  }

  ctx.restore()
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  size: number
): void {
  const srcW = img.naturalWidth
  const srcH = img.naturalHeight
  const srcSide = Math.min(srcW, srcH)
  const sx = (srcW - srcSide) / 2
  const sy = (srcH - srcSide) / 2
  ctx.drawImage(img, sx, sy, srcSide, srcSide, x, y, size, size)
}

function drawVinylFallbackEmblem(
  ctx: CanvasRenderingContext2D,
  theme: RecapTheme,
  x: number,
  y: number,
  size: number,
  monogram: string
): void {
  const cx = x + size / 2
  const cy = y + size / 2

  ctx.fillStyle = theme.railBg
  ctx.fillRect(x, y, size, size)

  // Soft accent radial glow behind the vinyl
  const glow = ctx.createRadialGradient(cx, cy, size * 0.08, cx, cy, size * 0.48)
  glow.addColorStop(0, theme.glowRgba)
  glow.addColorStop(1, "rgba(0, 0, 0, 0)")
  ctx.fillStyle = glow
  ctx.fillRect(x, y, size, size)

  // Outer vinyl record disc
  const discRadius = size * 0.38
  ctx.beginPath()
  ctx.arc(cx, cy, discRadius, 0, Math.PI * 2)
  ctx.fillStyle = "#121215"
  ctx.fill()
  ctx.lineWidth = 4
  ctx.strokeStyle = theme.accent
  ctx.stroke()

  // Concentric vinyl grooves
  const grooveRatios = [0.33, 0.28, 0.23]
  for (const ratio of grooveRatios) {
    ctx.beginPath()
    ctx.arc(cx, cy, size * ratio, 0, Math.PI * 2)
    ctx.lineWidth = 2
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)"
    ctx.stroke()
  }

  // Vinyl sheen arc
  ctx.beginPath()
  ctx.arc(cx, cy, size * 0.31, -Math.PI * 0.8, -Math.PI * 0.35)
  ctx.lineWidth = 6
  ctx.lineCap = "round"
  ctx.strokeStyle = "rgba(255, 255, 255, 0.45)"
  ctx.stroke()

  // Center label with monogram
  const labelRadius = size * 0.16
  ctx.beginPath()
  ctx.arc(cx, cy, labelRadius, 0, Math.PI * 2)
  ctx.fillStyle = theme.accent
  ctx.fill()

  ctx.fillStyle = theme.accentInk
  ctx.font = `900 ${Math.round(size * 0.13)}px ${DISPLAY_FONT_STACK}`
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText(monogram, cx, cy + 2)
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  options: {
    bg: string
    color: string
    border?: string
    fontSize?: number
    fontWeight?: number
    padX?: number
    height?: number
    alignRight?: boolean
  }
): number {
  const fontSize = options.fontSize ?? 22
  const fontWeight = options.fontWeight ?? 700
  const padX = options.padX ?? 22
  const height = options.height ?? 44

  ctx.save()
  ctx.font = `${fontWeight} ${fontSize}px ${DISPLAY_FONT_STACK}`
  const textWidth = ctx.measureText(label).width
  const width = textWidth + padX * 2
  const drawX = options.alignRight ? x - width : x

  traceRoundedRect(ctx, drawX, y, width, height, height / 2)
  ctx.fillStyle = options.bg
  ctx.fill()

  if (options.border) {
    ctx.lineWidth = 1.5
    ctx.strokeStyle = options.border
    ctx.stroke()
  }

  ctx.fillStyle = options.color
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText(label, drawX + width / 2, y + height / 2 + 1)
  ctx.restore()

  return width
}

function pickHeadlineStats(recap: RoomRecap): Array<{ label: string; value: string }> {
  const { stats } = recap

  const tiles: Array<{ label: string; value: string }> = [
    { label: "Songs Played", value: formatCount(stats.totalPlayed) },
    { label: "Total Requests", value: formatCount(stats.totalRequests) },
  ]

  let usedVotes = false
  if (stats.minutesOfMusicPlayed && stats.minutesOfMusicPlayed > 0) {
    tiles.push({
      label: "Minutes of Music",
      value: formatCount(stats.minutesOfMusicPlayed),
    })
  } else if (stats.durationMinutes && stats.durationMinutes > 0) {
    tiles.push({
      label: "Live Duration",
      value: formatDurationMinutes(stats.durationMinutes),
    })
  } else {
    usedVotes = true
    tiles.push({
      label: "Total Votes",
      value: formatCount(stats.totalVotes),
    })
  }

  if (stats.uniqueParticipants > 0) {
    tiles.push({
      label: "Crowd Size",
      value: formatCount(stats.uniqueParticipants),
    })
  } else if (!usedVotes) {
    tiles.push({
      label: "Total Votes",
      value: formatCount(stats.totalVotes),
    })
  } else if (recap.aiStatus === "ready" && recap.aiInsight?.topGenre) {
    tiles.push({
      label: "Top Genre",
      value: recap.aiInsight.topGenre,
    })
  } else {
    tiles.push({
      label: "Top Artists",
      value: formatCount(stats.topArtists.length),
    })
  }

  return tiles
}

function pickFeaturedTracks(recap: RoomRecap): RecapTrackSummary[] {
  const playedTop = recap.stats.topSongs.filter((song) => song.played)
  const source =
    playedTop.length >= 3
      ? playedTop
      : recap.stats.topSongs.length > 0
        ? recap.stats.topSongs
        : playedTop

  if (source.length > 0) {
    return source.slice(0, 5)
  }

  if (recap.stats.mostWantedTrack) {
    return [recap.stats.mostWantedTrack]
  }

  return []
}

function pickHeroArtworkUrl(recap: RoomRecap): string | null {
  return (
    recap.stats.mostWantedTrack?.albumArtUrl ??
    recap.stats.topSongs.find((song) => Boolean(song.albumArtUrl))?.albumArtUrl ??
    recap.stats.topArtists.find((artist) => Boolean(artist.albumArtUrl))?.albumArtUrl ??
    null
  )
}

export async function renderRecapShareCardPng(
  recap: RoomRecap,
  theme: RecapTheme,
  options?: RenderRecapShareCardOptions
): Promise<Blob> {
  if (typeof document === "undefined") {
    throw new Error("Canvas rendering requires a browser environment.")
  }

  // Ensure web fonts have settled when available so display numerals look crisp.
  if (document.fonts && typeof document.fonts.ready?.then === "function") {
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => window.setTimeout(resolve, 600)),
      ])
    } catch {
      // Proceed with fallback system font stack
    }
  }

  const canvas = document.createElement("canvas")
  canvas.width = RECAP_CARD_WIDTH
  canvas.height = RECAP_CARD_HEIGHT

  const ctx = canvas.getContext("2d")
  if (!ctx) {
    throw new Error("Could not initialize 2D canvas context.")
  }

  const rawArtUrl = pickHeroArtworkUrl(recap)
  const proxiedArtUrl = buildProxiedArtworkUrl(rawArtUrl, options?.apiBaseUrl)
  const heroImage = proxiedArtUrl
    ? await loadCorsImage(proxiedArtUrl, options?.artworkTimeoutMs)
    : null

  const padX = 72
  const contentWidth = RECAP_CARD_WIDTH - padX * 2
  const yearLabel = getRecapYear(recap)
  const formattedDate = formatRecapDate(recap.endedAt ?? recap.startedAt)

  // 1. Themed gradient + ambient glow background
  drawBackground(ctx, theme)

  // 2. Top bar: SWAY wordmark + RECAP YEAR badge
  const topBarY = 72
  ctx.save()
  ctx.fillStyle = theme.accent
  ctx.beginPath()
  ctx.arc(padX + 10, topBarY + 22, 10, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = theme.ink
  ctx.font = `900 34px ${DISPLAY_FONT_STACK}`
  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  ctx.fillText("SWAY", padX + 32, topBarY + 24)
  ctx.restore()

  drawPill(ctx, `RECAP ${yearLabel}`, RECAP_CARD_WIDTH - padX, topBarY, {
    bg: theme.pillBg,
    color: theme.ink,
    border: theme.cardBorder,
    fontSize: 20,
    fontWeight: 700,
    padX: 22,
    height: 44,
    alignRight: true,
  })

  // 3. Room name + DJ handle + date
  const titleStartY = 156
  ctx.save()
  ctx.fillStyle = theme.ink
  const titleFontSize = recap.roomName.length > 26 ? 54 : 64
  const titleLineHeight = Math.round(titleFontSize * 1.08)
  ctx.font = `900 ${titleFontSize}px ${DISPLAY_FONT_STACK}`
  ctx.textAlign = "left"
  ctx.textBaseline = "top"

  const titleLines = wrapLines(ctx, recap.roomName || "Sway Room Recap", contentWidth, 2)
  titleLines.forEach((line, idx) => {
    ctx.fillText(line, padX, titleStartY + idx * titleLineHeight)
  })
  ctx.restore()

  const metaY = titleStartY + Math.max(1, titleLines.length) * titleLineHeight + 14
  const metaParts: string[] = []
  if (recap.djUsername) metaParts.push(`@${recap.djUsername}`)
  if (formattedDate) metaParts.push(formattedDate)
  const metaLine = metaParts.join("  ·  ")

  if (metaLine) {
    ctx.save()
    ctx.fillStyle = theme.mutedInk
    ctx.font = `600 26px ${DISPLAY_FONT_STACK}`
    ctx.textAlign = "left"
    ctx.textBaseline = "top"
    ctx.fillText(truncateText(ctx, metaLine, contentWidth), padX, metaY)
    ctx.restore()
  }

  // 4. Hero Pattern Frame + Featured Top Track Artwork
  const frameY = 368
  const frameH = 480
  const frameRadius = 32
  const railW = 148

  ctx.save()
  traceRoundedRect(ctx, padX, frameY, contentWidth, frameH, frameRadius)
  ctx.clip()

  // Left vertical rail
  ctx.fillStyle = theme.railBg
  ctx.fillRect(padX, frameY, railW, frameH)

  ctx.save()
  ctx.translate(padX + railW / 2, frameY + frameH / 2)
  ctx.rotate(-Math.PI / 2)
  ctx.fillStyle = theme.accent
  ctx.font = `900 88px ${DISPLAY_FONT_STACK}`
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText(yearLabel, 0, 2)
  ctx.restore()

  // Right geometric pattern panel
  const patternX = padX + railW
  const patternW = contentWidth - railW
  drawPatternBackdrop(ctx, theme, patternX, frameY, patternW, frameH)

  // Centered square album artwork with shadow & border
  const artSize = 356
  const artX = patternX + (patternW - artSize) / 2
  const artY = frameY + (frameH - artSize) / 2
  const artRadius = 26

  ctx.save()
  ctx.shadowColor = "rgba(0, 0, 0, 0.38)"
  ctx.shadowBlur = 42
  ctx.shadowOffsetY = 18
  traceRoundedRect(ctx, artX, artY, artSize, artSize, artRadius)
  ctx.fillStyle = theme.railBg
  ctx.fill()
  ctx.restore()

  ctx.save()
  traceRoundedRect(ctx, artX, artY, artSize, artSize, artRadius)
  ctx.clip()
  if (heroImage) {
    drawCoverImage(ctx, heroImage, artX, artY, artSize)
  } else {
    const monogram = (recap.roomName.trim()[0] || "S").toUpperCase()
    drawVinylFallbackEmblem(ctx, theme, artX, artY, artSize, monogram)
  }
  ctx.restore()

  // Crisp inner frame stroke matching SummarySlide
  ctx.save()
  traceRoundedRect(ctx, artX, artY, artSize, artSize, artRadius)
  ctx.lineWidth = 8
  ctx.strokeStyle = theme.surface
  ctx.stroke()
  ctx.restore()

  ctx.restore() // end frame clip

  // Outer subtle border on hero frame
  ctx.save()
  traceRoundedRect(ctx, padX, frameY, contentWidth, frameH, frameRadius)
  ctx.lineWidth = 2
  ctx.strokeStyle = theme.cardBorder
  ctx.stroke()
  ctx.restore()

  // 5. Featured #1 Track Ribbon (or Vibe Title badge)
  const heroTrack = recap.stats.mostWantedTrack ?? recap.stats.topSongs[0] ?? null
  const ribbonY = frameY + frameH + 28
  if (heroTrack) {
    const tagW = drawPill(ctx, "#1 TRACK", padX, ribbonY + 4, {
      bg: theme.accent,
      color: theme.accentInk,
      fontSize: 19,
      fontWeight: 800,
      padX: 18,
      height: 40,
    })

    ctx.save()
    const textX = padX + tagW + 18
    const availW = contentWidth - tagW - 18
    ctx.fillStyle = theme.ink
    ctx.font = `800 28px ${DISPLAY_FONT_STACK}`
    ctx.textAlign = "left"
    ctx.textBaseline = "middle"
    const summaryLabel = `${heroTrack.title}  —  ${heroTrack.artist}`
    ctx.fillText(truncateText(ctx, summaryLabel, availW), textX, ribbonY + 25)
    ctx.restore()
  } else if (recap.aiStatus === "ready" && recap.aiInsight?.vibeTitle) {
    drawPill(ctx, recap.aiInsight.vibeTitle, padX, ribbonY + 4, {
      bg: theme.accent,
      color: theme.accentInk,
      fontSize: 20,
      fontWeight: 800,
      padX: 20,
      height: 40,
    })
  }

  // 6. Headline Stats 2x2 Grid
  const statsStartY = 954
  const statGap = 20
  const statCardW = (contentWidth - statGap) / 2
  const statCardH = 122
  const statTiles = pickHeadlineStats(recap)

  statTiles.forEach((tile, index) => {
    const col = index % 2
    const row = Math.floor(index / 2)
    const cx = padX + col * (statCardW + statGap)
    const cy = statsStartY + row * (statCardH + statGap)
    const isPrimary = index === 0

    ctx.save()
    traceRoundedRect(ctx, cx, cy, statCardW, statCardH, 24)
    ctx.fillStyle = isPrimary ? theme.accent : theme.cardBg
    ctx.fill()

    if (!isPrimary) {
      ctx.lineWidth = 2
      ctx.strokeStyle = theme.cardBorder
      ctx.stroke()
    }

    const valueFontSize = tile.value.length > 10 ? 38 : 50
    ctx.fillStyle = isPrimary ? theme.accentInk : theme.ink
    ctx.font = `900 ${valueFontSize}px ${DISPLAY_FONT_STACK}`
    ctx.textAlign = "left"
    ctx.textBaseline = "top"
    ctx.fillText(truncateText(ctx, tile.value, statCardW - 56), cx + 28, cy + 20)

    ctx.fillStyle = isPrimary ? "rgba(20, 20, 20, 0.72)" : theme.mutedInk
    ctx.font = `600 22px ${DISPLAY_FONT_STACK}`
    ctx.fillText(truncateText(ctx, tile.label, statCardW - 56), cx + 28, cy + 80)
    ctx.restore()
  })

  // 7. Top 3–5 Played Tracks List with Artist & Vote Counts
  const tracksHeaderY = 1254
  ctx.save()
  ctx.fillStyle = theme.mutedInk
  ctx.font = `700 22px ${DISPLAY_FONT_STACK}`
  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  const sectionLabel = "TOP PLAYED TRACKS"
  ctx.fillText(sectionLabel, padX, tracksHeaderY)

  const labelWidth = ctx.measureText(sectionLabel).width
  ctx.strokeStyle = theme.cardBorder
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(padX + labelWidth + 20, tracksHeaderY)
  ctx.lineTo(RECAP_CARD_WIDTH - padX, tracksHeaderY)
  ctx.stroke()
  ctx.restore()

  const featuredTracks = pickFeaturedTracks(recap)
  const listStartY = 1294
  const rowH = 86
  const rowGap = 12

  if (featuredTracks.length > 0) {
    featuredTracks.forEach((track, idx) => {
      const ry = listStartY + idx * (rowH + rowGap)
      const isTop = idx === 0

      ctx.save()
      traceRoundedRect(ctx, padX, ry, contentWidth, rowH, 20)
      ctx.fillStyle = theme.cardBg
      ctx.fill()
      ctx.lineWidth = 1.5
      ctx.strokeStyle = theme.cardBorder
      ctx.stroke()

      // Rank numeral
      ctx.fillStyle = isTop ? theme.accent : theme.mutedInk
      ctx.font = `900 30px ${DISPLAY_FONT_STACK}`
      ctx.textAlign = "center"
      ctx.textBaseline = "middle"
      ctx.fillText(String(idx + 1), padX + 42, ry + rowH / 2 + 1)

      // Vote count pill on the right
      const voteLabel = `${formatCount(track.votes)} ${track.votes === 1 ? "vote" : "votes"}`
      const pillW = drawPill(ctx, voteLabel, RECAP_CARD_WIDTH - padX - 18, ry + (rowH - 42) / 2, {
        bg: isTop ? theme.accent : theme.pillBg,
        color: isTop ? theme.accentInk : theme.ink,
        fontSize: 20,
        fontWeight: 700,
        padX: 18,
        height: 42,
        alignRight: true,
      })

      // Track title & artist
      const textX = padX + 82
      const maxTextW = contentWidth - 82 - pillW - 36

      ctx.fillStyle = theme.ink
      ctx.font = `700 26px ${DISPLAY_FONT_STACK}`
      ctx.textAlign = "left"
      ctx.textBaseline = "top"
      ctx.fillText(truncateText(ctx, track.title, maxTextW), textX, ry + 15)

      ctx.fillStyle = theme.mutedInk
      ctx.font = `500 21px ${DISPLAY_FONT_STACK}`
      ctx.fillText(truncateText(ctx, track.artist, maxTextW), textX, ry + 48)
      ctx.restore()
    })
  } else {
    ctx.save()
    traceRoundedRect(ctx, padX, listStartY, contentWidth, 160, 24)
    ctx.fillStyle = theme.cardBg
    ctx.fill()
    ctx.lineWidth = 1.5
    ctx.strokeStyle = theme.cardBorder
    ctx.stroke()

    ctx.fillStyle = theme.mutedInk
    ctx.font = `600 26px ${DISPLAY_FONT_STACK}`
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillText(
      "No tracks recorded for this session yet.",
      RECAP_CARD_WIDTH / 2,
      listStartY + 80
    )
    ctx.restore()
  }

  // 8. Footer Watermark (`sway.onl` + room code)
  const footerDividerY = 1806
  ctx.save()
  ctx.strokeStyle = theme.cardBorder
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(padX, footerDividerY)
  ctx.lineTo(RECAP_CARD_WIDTH - padX, footerDividerY)
  ctx.stroke()

  const footerCenterY = 1852
  ctx.fillStyle = theme.mutedInk
  ctx.font = `700 26px ${DISPLAY_FONT_STACK}`
  ctx.textAlign = "left"
  ctx.textBaseline = "middle"
  ctx.fillText("sway.onl", padX, footerCenterY)

  const roomTag = recap.roomCode ? `ROOM · ${recap.roomCode.toUpperCase()}` : "SWAY RECAP"
  drawPill(ctx, roomTag, RECAP_CARD_WIDTH - padX, footerCenterY - 21, {
    bg: theme.pillBg,
    color: theme.ink,
    border: theme.cardBorder,
    fontSize: 20,
    fontWeight: 700,
    padX: 20,
    height: 42,
    alignRight: true,
  })
  ctx.restore()

  // Export clean PNG Blob
  return await new Promise<Blob>((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob)
          } else {
            reject(new Error("Could not encode recap card PNG."))
          }
        },
        "image/png"
      )
    } catch (err) {
      reject(
        err instanceof Error
          ? err
          : new Error("Could not export recap card image.")
      )
    }
  })
}

export async function shareOrDownloadRecapCard(
  blob: Blob,
  filename: string,
  shareMeta?: { title?: string; text?: string }
): Promise<ShareOrDownloadOutcome> {
  const safeFilename = filename.endsWith(".png") ? filename : `${filename}.png`

  const file =
    typeof File !== "undefined"
      ? new File([blob], safeFilename, { type: "image/png" })
      : null

  if (
    file &&
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function"
  ) {
    let canShareFile: boolean
    try {
      canShareFile = navigator.canShare({ files: [file] })
    } catch {
      canShareFile = false
    }

    if (canShareFile) {
      try {
        await navigator.share({
          files: [file],
          title: shareMeta?.title ?? "Sway Room Recap",
          text: shareMeta?.text,
        })
        return "shared"
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return "cancelled"
        }
        // Fall through to direct download if Web Share rejects (e.g. lost user gesture on async render)
      }
    }
  }

  const objectUrl = URL.createObjectURL(blob)
  try {
    const link = document.createElement("a")
    link.href = objectUrl
    link.download = safeFilename
    link.rel = "noopener"
    link.style.display = "none"
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
  }

  return "downloaded"
}
