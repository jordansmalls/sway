import { lazy, Suspense, useId } from "react"
import { Link } from "react-router-dom"
import {
  ArrowDown,
  Clock,
  Disc3,
  Flame,
  Link2,
  Loader2,
  Music2,
  RotateCcw,
  Share2,
} from "lucide-react"

import type {
  RecapGroupSoundStatus,
  RecapListeningAge,
  RecapSoundStatusBadge,
  RecapTrackSummary,
  RoomRecap,
} from "@/api/types"
import {
  formatCount,
  formatDurationMinutes,
  formatRecapDate,
  formatTimeWindow,
  getRecapYear,
  type RecapSlideId,
  type RecapSlideSurface,
  type RecapTheme,
} from "@/components/recap/recap-themes"

const LazySpotifyLogo = lazy(() => import("./SpotifyLogo"))

interface RecapPatternFrameProps {
  theme: RecapTheme
  verticalLabel: string
  albumArtUrl?: string
  albumAlt: string
  size?: "hero" | "summary"
}

export function RecapPatternFrame({
  theme,
  verticalLabel,
  albumArtUrl,
  albumAlt,
  size = "hero",
}: RecapPatternFrameProps) {
  const rawId = useId()
  const patternId = `recap-pat-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`
  const isHero = size === "hero"

  return (
    <div
      className={`relative flex w-full overflow-hidden rounded-2xl border ${
        isHero ? "h-[228px] sm:h-[248px]" : "h-[164px] sm:h-[182px]"
      }`}
      style={{
        backgroundColor: theme.patternBg,
        borderColor: theme.cardBorder,
      }}
    >
      {/* Left solid display rail for razor-sharp rotated vertical typography */}
      <div
        className={`relative z-10 flex shrink-0 items-center justify-center overflow-hidden ${
          isHero ? "w-[68px] sm:w-[74px]" : "w-[58px] sm:w-[64px]"
        }`}
        style={{ backgroundColor: theme.railBg }}
      >
        <span
          className={`recap-vertical-display select-none font-black uppercase ${
            isHero ? "text-[42px] sm:text-[46px]" : "text-[38px] sm:text-[42px]"
          }`}
          style={{ color: theme.accent }}
        >
          {verticalLabel}
        </span>
      </div>

      {/* Geometric SVG pattern backdrop + crisp square album art cutout */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden p-4">
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full"
          preserveAspectRatio="none"
        >
          <defs>
            {theme.patternKind === "checkerboard" && (
              <pattern
                id={patternId}
                width="28"
                height="28"
                patternUnits="userSpaceOnUse"
              >
                <rect width="28" height="28" fill={theme.patternBg} />
                <rect width="14" height="14" fill={theme.patternInk} />
                <rect
                  x="14"
                  y="14"
                  width="14"
                  height="14"
                  fill={theme.patternInk}
                />
              </pattern>
            )}
            {theme.patternKind === "bars" && (
              <pattern
                id={patternId}
                width="20"
                height="20"
                patternUnits="userSpaceOnUse"
              >
                <rect width="20" height="20" fill={theme.patternBg} />
                <rect
                  width="10"
                  height="20"
                  fill={theme.patternInk}
                  fillOpacity="0.88"
                />
              </pattern>
            )}
            {theme.patternKind === "stripes" && (
              <pattern
                id={patternId}
                width="20"
                height="20"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect width="20" height="20" fill={theme.patternBg} />
                <rect width="10" height="20" fill={theme.patternInk} />
              </pattern>
            )}
            {theme.patternKind === "dots" && (
              <pattern
                id={patternId}
                width="22"
                height="22"
                patternUnits="userSpaceOnUse"
              >
                <rect width="22" height="22" fill={theme.patternBg} />
                <circle
                  cx="11"
                  cy="11"
                  r="6"
                  fill={theme.patternInk}
                  fillOpacity="0.9"
                />
              </pattern>
            )}
          </defs>
          <rect width="100%" height="100%" fill={`url(#${patternId})`} />
        </svg>

        <div
          className={`relative z-10 aspect-square overflow-hidden rounded-xl shadow-[0_14px_32px_rgba(0,0,0,0.34)] ${
            isHero ? "h-[168px] sm:h-[184px]" : "h-[122px] sm:h-[136px]"
          }`}
          style={{
            backgroundColor: theme.railBg,
            border: `3px solid ${theme.surface}`,
          }}
        >
          {albumArtUrl ? (
            <img
              src={albumArtUrl}
              alt={albumAlt}
              className="h-full w-full object-cover"
              draggable={false}
            />
          ) : (
            <div
              className="flex h-full w-full items-center justify-center"
              style={{ backgroundColor: theme.accent, color: theme.accentInk }}
            >
              <Disc3 className={isHero ? "size-16" : "size-12"} strokeWidth={2.25} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function MiniAlbumCover({
  src,
  alt,
  theme,
}: {
  src?: string
  alt: string
  theme: RecapTheme
}) {
  return (
    <div
      className="size-12 shrink-0 overflow-hidden rounded-lg border"
      style={{
        backgroundColor: theme.railBg,
        borderColor: theme.cardBorder,
      }}
    >
      {src ? (
        <img
          src={src}
          alt={alt}
          className="h-full w-full object-cover"
          draggable={false}
        />
      ) : (
        <div
          className="flex h-full w-full items-center justify-center"
          style={{ backgroundColor: theme.accent, color: theme.accentInk }}
        >
          <Music2 className="size-5" />
        </div>
      )}
    </div>
  )
}

function SoundStatusEmblem({
  badge,
  accent,
}: {
  badge: RecapSoundStatusBadge
  accent: string
}) {
  const rawId = useId()
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, "")
  const mainGradId = `recap-badge-main-${safeId}`
  const shineGradId = `recap-badge-shine-${safeId}`
  const glowGradId = `recap-badge-glow-${safeId}`

  return (
    <svg
      viewBox="0 0 140 140"
      className="recap-emblem-pop size-[140px] shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={mainGradId} x1="15%" y1="10%" x2="85%" y2="90%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
          <stop offset="42%" stopColor={accent} />
          <stop offset="100%" stopColor={accent} stopOpacity="0.55" />
        </linearGradient>
        <linearGradient id={shineGradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.72" />
          <stop offset="55%" stopColor="#D8E0FF" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={glowGradId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={accent} stopOpacity="0.34" />
          <stop offset="100%" stopColor={accent} stopOpacity="0" />
        </radialGradient>
      </defs>

      <circle cx="70" cy="70" r="62" fill={`url(#${glowGradId})`} />

      {badge === "heart-lock" && (
        <g>
          {/* Lock shackle */}
          <path
            d="M48 56V40C48 27.85 57.85 18 70 18C82.15 18 92 27.85 92 40V56"
            fill="none"
            stroke={`url(#${mainGradId})`}
            strokeWidth="10"
            strokeLinecap="round"
          />
          {/* Heart-shaped padlock body */}
          <path
            d="M70 119C70 119 30 94.5 30 65.5C30 52.8 40 43.5 52 43.5C59.8 43.5 66.2 47.6 70 53.6C73.8 47.6 80.2 43.5 88 43.5C100 43.5 110 52.8 110 65.5C110 94.5 70 119 70 119Z"
            fill="#1D1D24"
            stroke={`url(#${mainGradId})`}
            strokeWidth="4.5"
            strokeLinejoin="round"
          />
          <path
            d="M70 114C70 114 35 91.5 35 66C35 55.6 43 48.5 52.5 48.5C59.5 48.5 65.6 52.4 70 58.6C74.4 52.4 80.5 48.5 87.5 48.5C97 48.5 105 55.6 105 66C105 91.5 70 114 70 114Z"
            fill={`url(#${shineGradId})`}
          />
          {/* Keyhole */}
          <circle cx="70" cy="74" r="7.5" fill={accent} />
          <path
            d="M66.2 79L64.5 94H75.5L73.8 79Z"
            fill={accent}
          />
        </g>
      )}

      {badge === "orbit" && (
        <g>
          <ellipse
            cx="70"
            cy="70"
            rx="54"
            ry="22"
            transform="rotate(-26 70 70)"
            fill="none"
            stroke={`url(#${mainGradId})`}
            strokeWidth="3.5"
          />
          <ellipse
            cx="70"
            cy="70"
            rx="54"
            ry="22"
            transform="rotate(26 70 70)"
            fill="none"
            stroke="rgba(255,255,255,0.42)"
            strokeWidth="2.5"
          />
          <circle
            cx="70"
            cy="70"
            r="22"
            fill="#1D1D24"
            stroke={`url(#${mainGradId})`}
            strokeWidth="4.5"
          />
          <circle cx="70" cy="70" r="16" fill={`url(#${shineGradId})`} />
          <circle cx="70" cy="70" r="7" fill={accent} />
          <circle cx="115" cy="48" r="6" fill={accent} />
          <circle cx="26" cy="92" r="4.5" fill="#FFFFFF" />
        </g>
      )}

      {badge === "spark" && (
        <g>
          <circle
            cx="70"
            cy="70"
            r="48"
            fill="none"
            stroke="rgba(255,255,255,0.18)"
            strokeWidth="1.75"
            strokeDasharray="4 6"
          />
          <path
            d="M70 16L80 56L120 70L80 84L70 124L60 84L20 70L60 56Z"
            fill="#1D1D24"
            stroke={`url(#${mainGradId})`}
            strokeWidth="4.25"
            strokeLinejoin="round"
          />
          <path
            d="M70 25L77 58L110 70L77 82L70 115L63 82L30 70L63 58Z"
            fill={`url(#${shineGradId})`}
          />
          <path
            d="M42 42L53 53M98 42L87 53M42 98L53 87M98 98L87 87"
            stroke={accent}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <circle cx="70" cy="70" r="8" fill={accent} />
        </g>
      )}

      {badge === "vinyl" && (
        <g>
          <circle
            cx="70"
            cy="70"
            r="52"
            fill="#1A1A20"
            stroke={`url(#${mainGradId})`}
            strokeWidth="4.25"
          />
          <circle
            cx="70"
            cy="70"
            r="41"
            fill="none"
            stroke="rgba(255,255,255,0.22)"
            strokeWidth="1.75"
          />
          <circle
            cx="70"
            cy="70"
            r="32"
            fill="none"
            stroke="rgba(255,255,255,0.16)"
            strokeWidth="1.75"
          />
          <path
            d="M36 42A44 44 0 0 1 70 26"
            fill="none"
            stroke="#FFFFFF"
            strokeOpacity="0.65"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <path
            d="M104 98A44 44 0 0 1 70 114"
            fill="none"
            stroke={accent}
            strokeOpacity="0.7"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <circle cx="70" cy="70" r="19" fill={accent} />
          <circle cx="70" cy="70" r="6" fill="#141418" />
        </g>
      )}

      {badge === "waves" && (
        <g>
          <path
            d="M18 70C30 46 42 46 54 70C66 94 78 94 90 70C102 46 114 46 122 70"
            fill="none"
            stroke={`url(#${mainGradId})`}
            strokeWidth="6.5"
            strokeLinecap="round"
          />
          <path
            d="M24 47C38 29 52 29 66 47C80 65 94 65 116 47"
            fill="none"
            stroke="rgba(255,255,255,0.52)"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <path
            d="M24 93C38 111 52 111 66 93C80 75 94 75 116 93"
            fill="none"
            stroke={accent}
            strokeOpacity="0.7"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
        </g>
      )}
    </svg>
  )
}

interface IntroSlideProps {
  recap: RoomRecap
  theme: RecapTheme
  surface: RecapSlideSurface
}

function IntroSlide({ recap, theme, surface }: IntroSlideProps) {
  const formattedDate = formatRecapDate(recap.endedAt ?? recap.startedAt)
  const { stats } = recap

  const fourthStat =
    stats.durationMinutes && stats.durationMinutes > 0
      ? {
          label: "Live Duration",
          value: formatDurationMinutes(stats.durationMinutes),
        }
      : stats.minutesOfMusicPlayed && stats.minutesOfMusicPlayed > 0
        ? {
            label: "Music Played",
            value: `${formatCount(stats.minutesOfMusicPlayed)}m`,
          }
        : null

  const statTiles = [
    { label: "Total Requests", value: formatCount(stats.totalRequests) },
    { label: "Songs Played", value: formatCount(stats.totalPlayed) },
    { label: "Total Votes", value: formatCount(stats.totalVotes) },
    ...(fourthStat ? [fourthStat] : []),
  ]

  return (
    <div className="flex h-full flex-col justify-between gap-6">
      <div className="recap-stagger-1 pt-2">
        <h1
          className="recap-display-tight break-words text-[42px] font-black leading-[0.96] sm:text-[48px]"
          style={{ color: surface.ink }}
        >
          {recap.roomName}
        </h1>

        {recap.roomDescription && (
          <p
            className="mt-2.5 line-clamp-3 text-[15px] font-normal leading-snug tracking-[-0.015em]"
            style={{ color: surface.mutedInk }}
          >
            {recap.roomDescription}
          </p>
        )}

        <div
          className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-normal"
          style={{ color: surface.mutedInk }}
        >
          {recap.djUsername && (
            <span className="font-medium" style={{ color: surface.ink }}>
              @{recap.djUsername}
            </span>
          )}
          {recap.djUsername && formattedDate && <span aria-hidden="true">·</span>}
          {formattedDate && <span>{formattedDate}</span>}
        </div>
      </div>

      <div className="recap-stagger-2">
        <div className="grid grid-cols-2 gap-2.5">
          {statTiles.map((tile, index) => (
            <div
              key={tile.label}
              className={`rounded-2xl border p-4 backdrop-blur-md ${
                statTiles.length === 3 && index === 2 ? "col-span-2" : ""
              }`}
              style={{
                backgroundColor: index === 0 ? theme.accent : surface.cardBg,
                borderColor: index === 0 ? "transparent" : surface.cardBorder,
                color: index === 0 ? theme.accentInk : surface.ink,
              }}
            >
              <div className="recap-display-tight text-[36px] font-black leading-none sm:text-[40px]">
                {tile.value}
              </div>
              <div
                className="mt-1.5 text-xs font-normal tracking-[-0.015em]"
                style={{
                  color:
                    index === 0
                      ? "rgba(20, 20, 20, 0.72)"
                      : surface.mutedInk,
                }}
              >
                {tile.label}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div
        className="recap-stagger-3 text-right text-xs font-normal tracking-[-0.015em]"
        style={{ color: surface.mutedInk }}
      >
        Tap to continue
      </div>
    </div>
  )
}

interface TeaserSlideProps {
  variant: "anthem" | "age" | "vibe"
  surface: RecapSlideSurface
}

function TeaserSlide({ variant, surface }: TeaserSlideProps) {
  const copy =
    variant === "anthem"
      ? {
          heading: "One track ran the room tonight.",
          subheading: "Big reveal in 3... 2... 1...",
          sizeClass: "text-[40px] sm:text-[46px]",
        }
      : variant === "age"
        ? {
            heading: "Time is a construct, but we kept track anyway.",
            subheading: "Let's see how this crowd really sounded.",
            sizeClass: "text-[34px] sm:text-[40px]",
          }
        : {
            heading: "Every track told part of the story.",
            subheading: "Let's trace how the night came together.",
            sizeClass: "text-[36px] sm:text-[42px]",
          }
  const cornerColor = surface.isDark
    ? "rgba(255, 255, 255, 0.34)"
    : "rgba(20, 20, 20, 0.32)"

  return (
    <div className="relative flex h-full flex-col items-center justify-center px-3 py-8 text-center">
      {/* Minimal architectural corner framing lines */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-1 inset-y-4"
      >
        <span
          className="absolute left-0 top-0 h-6 w-6 border-l-2 border-t-2"
          style={{ borderColor: cornerColor }}
        />
        <span
          className="absolute right-0 top-0 h-6 w-6 border-r-2 border-t-2"
          style={{ borderColor: cornerColor }}
        />
        <span
          className="absolute bottom-0 left-0 h-6 w-6 border-b-2 border-l-2"
          style={{ borderColor: cornerColor }}
        />
        <span
          className="absolute bottom-0 right-0 h-6 w-6 border-b-2 border-r-2"
          style={{ borderColor: cornerColor }}
        />
      </div>

      <div className="relative z-10 max-w-[310px]">
        <h2
          className={`recap-display-tight recap-stagger-1 font-black leading-[0.98] ${copy.sizeClass}`}
          style={{ color: surface.ink }}
        >
          {copy.heading}
        </h2>
        <p
          className="recap-stagger-2 mt-5 text-base font-normal leading-snug tracking-[-0.02em] sm:text-lg"
          style={{ color: surface.mutedInk }}
        >
          {copy.subheading}
        </p>
      </div>
    </div>
  )
}

interface MostWantedSlideProps {
  track: RecapTrackSummary
  theme: RecapTheme
  surface: RecapSlideSurface
}

function MostWantedSlide({ track, theme, surface }: MostWantedSlideProps) {
  return (
    <div className="flex h-full flex-col justify-between gap-4">
      <div className="recap-stagger-1">
        <h2
          className="recap-display text-[30px] font-black leading-[0.98] sm:text-[34px]"
          style={{ color: surface.ink }}
        >
          The room couldn&apos;t get enough.
        </h2>
        <p
          className="mt-1.5 text-sm font-normal tracking-[-0.015em]"
          style={{ color: surface.mutedInk }}
        >
          Tonight&apos;s #1 most wanted track.
        </p>
      </div>

      <div className="recap-stagger-2">
        <RecapPatternFrame
          theme={theme}
          verticalLabel="NO. 1"
          albumArtUrl={track.albumArtUrl}
          albumAlt={`${track.title} by ${track.artist}`}
          size="hero"
        />
      </div>

      <div className="recap-stagger-3 flex flex-col gap-3">
        <div>
          <h3
            className="recap-heading line-clamp-2 text-[26px] font-black leading-[1.04] sm:text-[30px]"
            style={{ color: surface.ink }}
          >
            {track.title}
          </h3>
          <p
            className="mt-1 truncate text-base font-normal tracking-[-0.015em]"
            style={{ color: surface.mutedInk }}
          >
            {track.artist}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className="inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold tracking-[-0.025em]"
            style={{
              backgroundColor: theme.accent,
              color: theme.accentInk,
            }}
          >
            {formatCount(track.votes)} {track.votes === 1 ? "vote" : "votes"}
          </span>

          <span
            className="inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium tracking-[-0.025em] backdrop-blur-md"
            style={{
              backgroundColor: surface.pillBg,
              borderColor: surface.cardBorder,
              color: surface.ink,
            }}
          >
            {track.played ? "Played tonight" : "Most requested"}
          </span>

          {track.spotifyLink && (
            <a
              href={track.spotifyLink}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open on Spotify"
              title="Open on Spotify"
              data-recap-interactive="true"
              className="ml-auto inline-flex size-9 items-center justify-center rounded-full transition-transform hover:scale-105 active:scale-95"
            >
              <Suspense
                fallback={
                  <span className="inline-block size-7 rounded-full opacity-30" />
                }
              >
                <LazySpotifyLogo className="size-7" />
              </Suspense>
            </a>
          )}
        </div>
      </div>
    </div>
  )
}

interface TopChartsSlideProps {
  recap: RoomRecap
  theme: RecapTheme
  surface: RecapSlideSurface
}

function TopChartsSlide({ recap, theme, surface }: TopChartsSlideProps) {
  const topSongs = recap.stats.topSongs.slice(0, 5)
  const topArtists = recap.stats.topArtists.slice(0, 5)
  const featuredArtUrl =
    topSongs.find((song) => Boolean(song.albumArtUrl))?.albumArtUrl ??
    topArtists.find((artist) => Boolean(artist.albumArtUrl))?.albumArtUrl
  const featuredAlt = topSongs[0]
    ? `${topSongs[0].title} by ${topSongs[0].artist}`
    : `${recap.roomName} top tracks`

  const bottomRightStat =
    recap.aiStatus === "ready" && recap.aiInsight?.topGenre
      ? { label: "Top Genre", value: recap.aiInsight.topGenre }
      : { label: "Songs Played", value: formatCount(recap.stats.totalPlayed) }

  return (
    <div className="flex h-full flex-col justify-between gap-4 pt-1">
      {/* Top heading + hero square album art over the iridescent backdrop */}
      <div className="flex flex-col items-center">
        <div className="recap-stagger-1 w-full text-center">
          <h2
            className="recap-display text-[26px] font-black leading-[1.02] sm:text-[30px]"
            style={{ color: surface.ink }}
          >
            Who ran the queue?
          </h2>
        </div>

        <div className="recap-stagger-2 mt-4 flex w-full justify-center">
          <div className="aspect-square w-[192px] overflow-hidden rounded-md bg-[#111113] shadow-[0_18px_42px_rgba(0,0,0,0.52)] sm:w-[214px]">
            {featuredArtUrl ? (
              <img
                src={featuredArtUrl}
                alt={featuredAlt}
                className="h-full w-full object-cover"
                draggable={false}
              />
            ) : (
              <div
                className="flex h-full w-full items-center justify-center"
                style={{
                  backgroundColor: theme.accent,
                  color: theme.accentInk,
                }}
              >
                <Disc3 className="size-16" strokeWidth={2} />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Open, unboxed editorial columns on pure matte charcoal */}
      <div className="recap-stagger-3 grid grid-cols-2 gap-5 pt-2">
        <div className="min-w-0">
          <div
            className="mb-2 text-xs font-normal tracking-[-0.015em]"
            style={{ color: surface.mutedInk }}
          >
            Top Artists
          </div>
          {topArtists.length > 0 ? (
            <ol className="space-y-1.5">
              {topArtists.map((artist, idx) => (
                <li
                  key={`${artist.artist}-${idx}`}
                  className="flex items-baseline gap-2 text-[14px] leading-snug sm:text-[15px]"
                >
                  <span
                    className="w-3 shrink-0 text-[13px] font-normal tabular-nums"
                    style={{ color: theme.accent, opacity: 0.78 }}
                  >
                    {idx + 1}
                  </span>
                  <span
                    className="truncate font-bold"
                    style={{ color: theme.accent }}
                  >
                    {artist.artist}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-xs font-normal" style={{ color: surface.mutedInk }}>
              No artists yet
            </p>
          )}
        </div>

        <div className="min-w-0">
          <div
            className="mb-2 text-xs font-normal tracking-[-0.015em]"
            style={{ color: surface.mutedInk }}
          >
            Top Songs
          </div>
          {topSongs.length > 0 ? (
            <ol className="space-y-1.5">
              {topSongs.map((song, idx) => (
                <li
                  key={`${song.spotifyTrackId}-${idx}`}
                  className="flex items-baseline gap-2 text-[14px] leading-snug sm:text-[15px]"
                >
                  <span
                    className="w-3 shrink-0 text-[13px] font-normal tabular-nums"
                    style={{ color: theme.accent, opacity: 0.78 }}
                  >
                    {idx + 1}
                  </span>
                  <span
                    className="truncate font-bold"
                    style={{ color: theme.accent }}
                  >
                    {song.title}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-xs font-normal" style={{ color: surface.mutedInk }}>
              No songs yet
            </p>
          )}
        </div>
      </div>

      {/* Bottom editorial stat pair */}
      <div className="recap-stagger-4 grid grid-cols-2 gap-5 pb-1 pt-1">
        <div className="min-w-0">
          <div
            className="text-xs font-normal tracking-[-0.015em]"
            style={{ color: surface.mutedInk }}
          >
            Total Votes
          </div>
          <div
            className="recap-display-tight mt-0.5 text-[24px] font-black leading-none sm:text-[26px]"
            style={{ color: theme.accent }}
          >
            {formatCount(recap.stats.totalVotes)}
          </div>
        </div>

        <div className="min-w-0">
          <div
            className="text-xs font-normal tracking-[-0.015em]"
            style={{ color: surface.mutedInk }}
          >
            {bottomRightStat.label}
          </div>
          <div
            className="recap-display mt-0.5 truncate text-[20px] font-black leading-tight sm:text-[22px]"
            style={{ color: theme.accent }}
            title={bottomRightStat.value}
          >
            {bottomRightStat.value}
          </div>
        </div>
      </div>
    </div>
  )
}

interface ListeningAgeSlideProps {
  listeningAge: RecapListeningAge
  theme: RecapTheme
}

function ListeningAgeSlide({ listeningAge, theme }: ListeningAgeSlideProps) {
  return (
    <div className="flex h-full flex-col items-center justify-center py-6 text-center">
      <div className="recap-stagger-1">
        <h2 className="recap-display text-[28px] font-black leading-[1.02] text-[#F7F7F5] sm:text-[32px]">
          Average listening age
        </h2>
      </div>

      <div className="recap-emblem-pop mt-5 flex flex-col items-center justify-center">
        <div
          className="recap-age-numeral recap-display-tight text-[148px] font-black leading-[0.88] tabular-nums sm:text-[168px]"
          style={{ color: theme.accent }}
        >
          {Math.round(listeningAge.age)}
        </div>
      </div>

      <div className="recap-stagger-3 mt-5 max-w-[290px]">
        <p className="text-[15px] font-normal leading-snug tracking-[-0.015em] text-[#F7F7F5]/90 sm:text-base">
          {listeningAge.comment}
        </p>
        {listeningAge.averageReleaseYear !== null && (
          <p className="mt-2 text-xs font-normal tracking-[-0.015em] text-[#F7F7F5]/55">
            Avg. release year: {listeningAge.averageReleaseYear}
          </p>
        )}
      </div>
    </div>
  )
}

interface SoundStatusSlideProps {
  soundStatus: RecapGroupSoundStatus
  theme: RecapTheme
}

function SoundStatusSlide({ soundStatus, theme }: SoundStatusSlideProps) {
  return (
    <div className="flex h-full flex-col items-center justify-between py-5 text-center">
      <div className="recap-stagger-1 max-w-[320px]">
        <h2 className="text-base font-medium leading-snug tracking-[-0.02em] text-[#F7F7F5]/80 sm:text-lg">
          The room&apos;s sound status
        </h2>
        <p
          className="recap-display mt-1.5 text-[36px] font-black leading-[0.98] sm:text-[42px]"
          style={{ color: theme.accent }}
        >
          {soundStatus.title}
        </p>
      </div>

      <div className="my-auto flex items-center justify-center py-4">
        <SoundStatusEmblem badge={soundStatus.badge} accent={theme.accent} />
      </div>

      <p className="recap-stagger-3 max-w-[300px] text-[15px] font-normal leading-snug tracking-[-0.015em] text-[#F7F7F5]/85 sm:text-base">
        {soundStatus.description}
      </p>
    </div>
  )
}

interface NightsArcSlideProps {
  recap: RoomRecap
  theme: RecapTheme
  surface: RecapSlideSurface
}

function NightsArcSlide({ recap, theme, surface }: NightsArcSlideProps) {
  const { openerTrack, closerTrack, peakMoment } = recap.stats

  return (
    <div className="flex h-full flex-col justify-between gap-4">
      <div className="recap-stagger-1">
        <h2
          className="recap-display text-[30px] font-black leading-[0.98] sm:text-[34px]"
          style={{ color: surface.ink }}
        >
          How the night unfolded.
        </h2>
        <p
          className="mt-1.5 text-sm font-normal tracking-[-0.015em]"
          style={{ color: surface.mutedInk }}
        >
          From opening track to peak energy.
        </p>
      </div>

      <div className="flex flex-1 flex-col justify-center gap-3.5">
        {openerTrack && (
          <div
            className="recap-stagger-2 rounded-2xl border p-4 backdrop-blur-md"
            style={{
              backgroundColor: surface.cardBg,
              borderColor: surface.cardBorder,
            }}
          >
            <div className="flex items-center gap-3">
              <MiniAlbumCover
                src={openerTrack.albumArtUrl}
                alt={openerTrack.title}
                theme={theme}
              />
              <div className="min-w-0 flex-1">
                <span
                  className="text-[11px] font-normal"
                  style={{ color: surface.mutedInk }}
                >
                  Opener
                </span>
                <div
                  className="truncate text-[16px] font-bold leading-tight tracking-[-0.025em]"
                  style={{ color: surface.ink }}
                >
                  {openerTrack.title}
                </div>
                <div
                  className="truncate text-xs font-normal"
                  style={{ color: surface.mutedInk }}
                >
                  {openerTrack.artist}
                </div>
              </div>
            </div>

            {closerTrack && (
              <>
                <div className="my-2.5 flex items-center gap-2 pl-4">
                  <div
                    className="flex size-5 items-center justify-center rounded-full"
                    style={{
                      backgroundColor: theme.accent,
                      color: theme.accentInk,
                    }}
                  >
                    <ArrowDown className="size-3" strokeWidth={3} />
                  </div>
                  <div
                    className="h-px flex-1"
                    style={{ backgroundColor: surface.cardBorder }}
                  />
                </div>

                <div className="flex items-center gap-3">
                  <MiniAlbumCover
                    src={closerTrack.albumArtUrl}
                    alt={closerTrack.title}
                    theme={theme}
                  />
                  <div className="min-w-0 flex-1">
                    <span
                      className="text-[11px] font-normal"
                      style={{ color: surface.mutedInk }}
                    >
                      Closer
                    </span>
                    <div
                      className="truncate text-[16px] font-bold leading-tight tracking-[-0.025em]"
                      style={{ color: surface.ink }}
                    >
                      {closerTrack.title}
                    </div>
                    <div
                      className="truncate text-xs font-normal"
                      style={{ color: surface.mutedInk }}
                    >
                      {closerTrack.artist}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {peakMoment && (
          <div
            className="recap-stagger-3 rounded-2xl p-4"
            style={{
              backgroundColor: theme.accent,
              color: theme.accentInk,
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                <Flame className="size-3.5" strokeWidth={2.25} />
                Peak Hype Moment
              </span>
              <span className="inline-flex items-center gap-1 text-xs font-medium">
                <Clock className="size-3" />
                {formatTimeWindow(peakMoment.windowStart, peakMoment.windowEnd)}
              </span>
            </div>

            <div className="recap-display-tight mt-2.5 text-[28px] font-black leading-none">
              {formatCount(peakMoment.activityCount)}{" "}
              <span className="text-base font-medium">
                {peakMoment.activityCount === 1
                  ? "request & vote"
                  : "requests & votes"}
              </span>
            </div>

            {peakMoment.topTrackTitle && (
              <p className="mt-2.5 border-t border-black/15 pt-2 text-xs font-normal leading-snug">
                Standout track:{" "}
                <span className="font-semibold">{peakMoment.topTrackTitle}</span>
                {peakMoment.topTrackArtist
                  ? ` — ${peakMoment.topTrackArtist}`
                  : ""}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

interface AiVibeSlideProps {
  recap: RoomRecap
  theme: RecapTheme
  surface: RecapSlideSurface
}

function AiVibeSlide({ recap, theme, surface }: AiVibeSlideProps) {
  if (recap.aiStatus === "pending" || !recap.aiInsight) {
    return (
      <div className="flex h-full flex-col items-center justify-center text-center">
        <div
          className="recap-stagger-1 flex h-16 items-end justify-center gap-2 rounded-2xl px-6 py-4 backdrop-blur-md"
          style={{
            backgroundColor: surface.cardBg,
            border: `1px solid ${surface.cardBorder}`,
          }}
          aria-hidden="true"
        >
          <span
            className="recap-eq-bar recap-eq-bar-1 h-8 w-2 rounded-full"
            style={{ backgroundColor: theme.accent }}
          />
          <span
            className="recap-eq-bar recap-eq-bar-2 h-10 w-2 rounded-full"
            style={{ backgroundColor: surface.ink }}
          />
          <span
            className="recap-eq-bar recap-eq-bar-3 h-7 w-2 rounded-full"
            style={{ backgroundColor: theme.accent }}
          />
          <span
            className="recap-eq-bar recap-eq-bar-4 h-9 w-2 rounded-full"
            style={{ backgroundColor: surface.ink }}
          />
        </div>

        <h2
          className="recap-display recap-stagger-2 mt-6 max-w-[280px] text-[26px] font-black leading-[1.04]"
          style={{ color: surface.ink }}
        >
          Connecting the tracks from tonight&apos;s set...
        </h2>
        <p
          className="recap-stagger-3 mt-2.5 max-w-[260px] text-sm font-normal leading-relaxed"
          style={{ color: surface.mutedInk }}
        >
          Reading the room&apos;s sound, transitions, and crowd energy.
        </p>
      </div>
    )
  }

  const { aiInsight } = recap

  return (
    <div className="flex h-full flex-col justify-between gap-4">
      <div className="recap-stagger-1">
        <h2
          className="recap-display-tight text-[34px] font-black leading-[0.95] sm:text-[38px]"
          style={{ color: surface.ink }}
        >
          {aiInsight.vibeTitle}
        </h2>

        <p
          className="mt-2.5 text-[15px] font-normal leading-snug tracking-[-0.015em]"
          style={{ color: surface.mutedInk }}
        >
          {aiInsight.headline}
        </p>

        {aiInsight.topGenre && (
          <div className="mt-3">
            <span
              className="inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold"
              style={{
                backgroundColor: theme.accent,
                color: theme.accentInk,
              }}
            >
              {aiInsight.topGenre}
            </span>
          </div>
        )}
      </div>

      <div
        className="recap-stagger-2 rounded-2xl border p-4 backdrop-blur-md"
        style={{
          backgroundColor: surface.cardBg,
          borderColor: surface.cardBorder,
        }}
      >
        <div
          className="flex items-center gap-1.5 text-xs font-semibold"
          style={{ color: theme.accent }}
        >
          <Link2 className="size-3.5" />
          <span style={{ color: surface.ink }}>Unexpected Connection</span>
        </div>

        {aiInsight.connection.tracks.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {aiInsight.connection.tracks.map((trackName, index) => (
              <span
                key={`${trackName}-${index}`}
                className="inline-flex items-center rounded-lg px-2.5 py-1 text-xs font-medium"
                style={{
                  backgroundColor: surface.pillBg,
                  color: surface.ink,
                }}
              >
                {trackName}
              </span>
            ))}
          </div>
        )}

        <p
          className="mt-3 text-[13px] font-normal leading-relaxed"
          style={{ color: surface.ink }}
        >
          {aiInsight.connection.insight}
        </p>
      </div>

      {aiInsight.crowdNote && (
        <div
          className="recap-stagger-3 border-l-[3px] pl-3.5 text-[13px] font-normal leading-snug"
          style={{
            borderColor: theme.accent,
            color: surface.mutedInk,
          }}
        >
          {aiInsight.crowdNote}
        </div>
      )}
    </div>
  )
}

interface SummarySlideProps {
  recap: RoomRecap
  theme: RecapTheme
  viewerIsDj: boolean
  tracklistPath: string
  dashboardPath: string
  onReplay: () => void
  showShareCard?: boolean
  onSaveShareCard?: () => void
  isExportingCard?: boolean
}

function SummarySlide({
  recap,
  theme,
  viewerIsDj,
  tracklistPath,
  dashboardPath,
  onReplay,
  showShareCard = false,
  onSaveShareCard,
  isExportingCard = false,
}: SummarySlideProps) {
  const yearLabel = getRecapYear(recap)
  const heroArtUrl =
    recap.stats.mostWantedTrack?.albumArtUrl ??
    recap.stats.topSongs.find((song) => Boolean(song.albumArtUrl))
      ?.albumArtUrl ??
    recap.stats.topArtists.find((artist) => Boolean(artist.albumArtUrl))
      ?.albumArtUrl

  const topArtists = recap.stats.topArtists.slice(0, 5)
  const topSongs = recap.stats.topSongs.slice(0, 5)

  const leftBottomStat =
    recap.stats.minutesOfMusicPlayed && recap.stats.minutesOfMusicPlayed > 0
      ? {
          label: "Minutes Played",
          value: formatCount(recap.stats.minutesOfMusicPlayed),
        }
      : {
          label: "Total Requests",
          value: formatCount(recap.stats.totalRequests),
        }

  const rightBottomStat =
    recap.aiStatus === "ready" && recap.aiInsight?.topGenre
      ? {
          label: "Top Genre",
          value: recap.aiInsight.topGenre,
        }
      : {
          label: "Songs Played",
          value: formatCount(recap.stats.totalPlayed),
        }

  return (
    <div className="flex h-full flex-col justify-between gap-3">
      {/* Top geometric poster frame */}
      <div className="recap-stagger-1">
        <RecapPatternFrame
          theme={theme}
          verticalLabel={yearLabel}
          albumArtUrl={heroArtUrl}
          albumAlt={`${recap.roomName} recap artwork`}
          size="summary"
        />
      </div>

      {/* Crisp two-column Top Artists & Top Songs */}
      <div className="recap-stagger-2 grid grid-cols-2 gap-3.5 pt-0.5">
        <div className="min-w-0">
          <div
            className="mb-1.5 text-[11px] font-medium tracking-[-0.02em]"
            style={{ color: theme.mutedInk }}
          >
            Top Artists
          </div>
          {topArtists.length > 0 ? (
            <ol className="space-y-1">
              {topArtists.map((artist, idx) => (
                <li
                  key={`${artist.artist}-${idx}`}
                  className="flex items-baseline gap-1.5 text-[12px] leading-tight"
                >
                  <span
                    className="w-3 shrink-0 text-[11px] font-normal tabular-nums"
                    style={{ color: theme.mutedInk }}
                  >
                    {idx + 1}
                  </span>
                  <span
                    className="truncate font-semibold"
                    style={{ color: theme.ink }}
                  >
                    {artist.artist}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-xs font-normal" style={{ color: theme.mutedInk }}>
              No artists yet
            </p>
          )}
        </div>

        <div className="min-w-0">
          <div
            className="mb-1.5 text-[11px] font-medium tracking-[-0.02em]"
            style={{ color: theme.mutedInk }}
          >
            Top Songs
          </div>
          {topSongs.length > 0 ? (
            <ol className="space-y-1">
              {topSongs.map((song, idx) => (
                <li
                  key={`${song.spotifyTrackId}-${idx}`}
                  className="flex items-baseline gap-1.5 text-[12px] leading-tight"
                >
                  <span
                    className="w-3 shrink-0 text-[11px] font-normal tabular-nums"
                    style={{ color: theme.mutedInk }}
                  >
                    {idx + 1}
                  </span>
                  <span
                    className="truncate font-semibold"
                    style={{ color: theme.ink }}
                  >
                    {song.title}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-xs font-normal" style={{ color: theme.mutedInk }}>
              No songs yet
            </p>
          )}
        </div>
      </div>

      {/* Stacked bottom stats so full genre names always fit cleanly */}
      <div
        className="recap-stagger-3 flex flex-col gap-2.5 border-t pt-2.5"
        style={{ borderColor: theme.cardBorder }}
      >
        <div className="flex flex-col">
          <div
            className="text-[11px] font-normal tracking-[-0.015em]"
            style={{ color: theme.mutedInk }}
          >
            {leftBottomStat.label}
          </div>
          <div
            className="recap-display-tight mt-0.5 text-[24px] font-black leading-none sm:text-[26px]"
            style={{ color: theme.ink }}
          >
            {leftBottomStat.value}
          </div>
        </div>

        <div className="flex flex-col">
          <div
            className="text-[11px] font-normal tracking-[-0.015em]"
            style={{ color: theme.mutedInk }}
          >
            {rightBottomStat.label}
          </div>
          <div
            className="recap-display mt-0.5 break-words text-[20px] font-black leading-[1.08] sm:text-[22px]"
            style={{ color: theme.ink }}
          >
            {rightBottomStat.value}
          </div>
        </div>
      </div>

      {/* Minimal Apple-style action row + centered lowercase brand URL */}
      <div className="recap-stagger-4 flex flex-col items-center gap-2.5 pt-1">
        {showShareCard && onSaveShareCard && (
          <button
            type="button"
            onClick={onSaveShareCard}
            disabled={isExportingCard}
            data-recap-interactive="true"
            className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold transition-opacity hover:opacity-90 active:scale-[0.98] disabled:cursor-wait disabled:opacity-70"
            style={{
              backgroundColor: theme.accent,
              color: theme.accentInk,
            }}
          >
            {isExportingCard ? (
              <>
                <Loader2 className="size-3.5 animate-spin" />
                <span>Creating Card...</span>
              </>
            ) : (
              <>
                <Share2 className="size-3.5" strokeWidth={2.2} />
                <span>Save / Share Card</span>
              </>
            )}
          </button>
        )}

        <div
          className="flex items-center justify-center gap-1.5"
          data-recap-interactive="true"
        >
          <Link
            to={tracklistPath}
            data-recap-interactive="true"
            className="inline-flex h-8 items-center justify-center rounded-full px-3.5 text-[11px] font-medium transition-opacity hover:opacity-85 active:scale-[0.98]"
            style={{
              backgroundColor: theme.ink,
              color: theme.surface,
            }}
          >
            <span className="truncate">View Tracklist</span>
          </Link>

          {viewerIsDj && (
            <Link
              to={dashboardPath}
              data-recap-interactive="true"
              className="inline-flex h-8 items-center justify-center rounded-full px-3.5 text-[11px] font-medium transition-opacity hover:opacity-80 active:scale-[0.98]"
              style={{
                backgroundColor: theme.pillBg,
                color: theme.ink,
              }}
            >
              <span className="truncate">Back to Dashboard</span>
            </Link>
          )}

          <button
            type="button"
            onClick={onReplay}
            data-recap-interactive="true"
            aria-label="Replay recap"
            title="Replay recap"
            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full transition-opacity hover:opacity-80 active:scale-[0.96]"
            style={{
              backgroundColor: theme.pillBg,
              color: theme.ink,
            }}
          >
            <RotateCcw className="size-3.5" strokeWidth={2.2} />
          </button>
        </div>

        <span
          className="recap-brand-url text-center text-[10px] font-medium lowercase"
          style={{ color: theme.mutedInk }}
        >
          sway.onl/recap
        </span>
      </div>
    </div>
  )
}

export interface RecapSlideViewProps {
  slideId: RecapSlideId
  recap: RoomRecap
  theme: RecapTheme
  surface: RecapSlideSurface
  viewerIsDj: boolean
  tracklistPath: string
  dashboardPath: string
  onReplay: () => void
  showShareCard?: boolean
  onSaveShareCard?: () => void
  isExportingCard?: boolean
}

export function RecapSlideView({
  slideId,
  recap,
  theme,
  surface,
  viewerIsDj,
  tracklistPath,
  dashboardPath,
  onReplay,
  showShareCard = false,
  onSaveShareCard,
  isExportingCard = false,
}: RecapSlideViewProps) {
  switch (slideId) {
    case "intro":
      return <IntroSlide recap={recap} theme={theme} surface={surface} />
    case "teaser-anthem":
      return <TeaserSlide variant="anthem" surface={surface} />
    case "most-wanted":
      if (!recap.stats.mostWantedTrack) return null
      return (
        <MostWantedSlide
          track={recap.stats.mostWantedTrack}
          theme={theme}
          surface={surface}
        />
      )
    case "top-charts":
      return <TopChartsSlide recap={recap} theme={theme} surface={surface} />
    case "teaser-age":
      return <TeaserSlide variant="age" surface={surface} />
    case "listening-age":
      if (!recap.stats.listeningAge) return null
      return (
        <ListeningAgeSlide
          listeningAge={recap.stats.listeningAge}
          theme={theme}
        />
      )
    case "sound-status":
      if (!recap.stats.soundStatus) return null
      return (
        <SoundStatusSlide
          soundStatus={recap.stats.soundStatus}
          theme={theme}
        />
      )
    case "teaser-vibe":
      return <TeaserSlide variant="vibe" surface={surface} />
    case "nights-arc":
      return <NightsArcSlide recap={recap} theme={theme} surface={surface} />
    case "ai-vibe":
      return <AiVibeSlide recap={recap} theme={theme} surface={surface} />
    case "summary":
      return (
        <SummarySlide
          recap={recap}
          theme={theme}
          viewerIsDj={viewerIsDj}
          tracklistPath={tracklistPath}
          dashboardPath={dashboardPath}
          onReplay={onReplay}
          showShareCard={showShareCard}
          onSaveShareCard={onSaveShareCard}
          isExportingCard={isExportingCard}
        />
      )
  }
}
