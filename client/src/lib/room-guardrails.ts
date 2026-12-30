import type { DoNotPlayList, DoNotPlayTrack } from "@/api/types"

export const EMPTY_DO_NOT_PLAY: DoNotPlayList = {
  tracks: [],
  artists: [],
}

export type GuardrailTrackCandidate = {
  id?: string | null
  spotifyTrackId?: string | null
  name?: string | null
  title?: string | null
  artists?: string | string[] | null
  artist?: string | null
}

/**
 * Normalizes track titles and artist names for deterministic, case- and
 * accent-insensitive guardrail matching.
 */
export function normalizeGuardrailText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

/**
 * Strips trailing featured-artist clauses from a track title, e.g.
 * `"SICKO MODE (feat. Drake)"` -> `"SICKO MODE"`.
 */
function stripTitleFeatureClause(title: string): string {
  return title
    .replace(/\s*[[(]\s*(?:feat\.?|ft\.?|featuring)\s+[^)\]]+[)\]]\s*/gi, " ")
    .replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i, "")
    .trim()
}

/**
 * Extracts featured artist strings embedded inside a track title, e.g.
 * `"SICKO MODE (feat. Drake)"` -> `["Drake"]`.
 */
function extractFeaturedArtistsFromTitle(title: string): string[] {
  const results: string[] = []
  const bracketMatches = title.matchAll(
    /[[(]\s*(?:feat\.?|ft\.?|featuring)\s+([^)\]]+)[)\]]/gi
  )
  for (const match of bracketMatches) {
    if (match[1]) results.push(match[1])
  }

  const trailingMatch = title.match(
    /(?:^|\s)(?:feat\.?|ft\.?|featuring)\s+([^([\]-]+)/i
  )
  if (trailingMatch?.[1]) {
    results.push(trailingMatch[1])
  }

  return results
}

/**
 * Splits a combined artist string into normalized individual artist credits
 * while preserving full-credit variants (such as `"Simon & Garfunkel"` or
 * `"Tyler, The Creator"`) for exact artist comparisons.
 */
export function extractNormalizedArtistCredits(
  rawArtists: string | string[] | null | undefined,
  trackTitle?: string | null
): Set<string> {
  const credits = new Set<string>()

  const inputs: string[] = []
  if (Array.isArray(rawArtists)) {
    for (const item of rawArtists) {
      if (item && item.trim()) inputs.push(item)
    }
  } else if (typeof rawArtists === "string" && rawArtists.trim()) {
    inputs.push(rawArtists)
  }

  if (trackTitle) {
    for (const featured of extractFeaturedArtistsFromTitle(trackTitle)) {
      if (featured.trim()) inputs.push(featured)
    }
  }

  const add = (value: string) => {
    const normalized = normalizeGuardrailText(value)
    if (normalized) credits.add(normalized)
  }

  for (const raw of inputs) {
    add(raw)

    // Normalize parenthetical/bracketed feat clauses into separable segments.
    const unwrapped = raw.replace(/[()[\]]/g, ",")

    // First-level split: commas, semicolons, and explicit featuring markers
    // (preserves "&" band names like "Simon & Garfunkel" inside a segment).
    const commaSegments = unwrapped.split(
      /[,;]|\b(?:feat\.?|ft\.?|featuring)\b/i
    )
    for (const seg of commaSegments) {
      add(seg)

      // Second-level split: collaborations joined by &, +, /, with, vs., or " x ".
      const collabSegments = seg.split(
        /\s*(?:&|\+|\/)\s*|\s+(?:with|vs\.?|x)\s+/i
      )
      for (const collab of collabSegments) {
        add(collab)
      }
    }
  }

  return credits
}

function titlesMatch(trackTitleRaw: string, blockedTitleRaw: string): boolean {
  const blockedNorm = normalizeGuardrailText(blockedTitleRaw)
  if (!blockedNorm) return false

  const trackNorm = normalizeGuardrailText(trackTitleRaw)
  if (!trackNorm) return false
  if (trackNorm === blockedNorm) return true

  const strippedTrack = normalizeGuardrailText(
    stripTitleFeatureClause(trackTitleRaw)
  )
  const strippedBlocked = normalizeGuardrailText(
    stripTitleFeatureClause(blockedTitleRaw)
  )
  return Boolean(strippedTrack && strippedTrack === strippedBlocked)
}

function artistMatchesCredits(
  blockedArtistRaw: string,
  trackCredits: Set<string>
): boolean {
  const normalizedBlocked = normalizeGuardrailText(blockedArtistRaw)
  if (!normalizedBlocked) return false
  return trackCredits.has(normalizedBlocked)
}

/**
 * Checks whether a Spotify search track is blocked by a room's Do Not Play list.
 * Matches by:
 * 1. Exact `spotifyTrackId`
 * 2. Normalized `title` + artist credit (or `title`-only when blocked entry has no artist)
 * 3. Artist credit match (splitting `,`, `&`, `feat.`, `ft.`, etc. without substring false positives)
 */
export function isSpotifyTrackBlockedByDoNotPlay(
  track: GuardrailTrackCandidate,
  doNotPlay?: DoNotPlayList | null
): boolean {
  if (!doNotPlay) return false

  const tracks = Array.isArray(doNotPlay.tracks) ? doNotPlay.tracks : []
  const artists = Array.isArray(doNotPlay.artists) ? doNotPlay.artists : []
  if (tracks.length === 0 && artists.length === 0) return false

  const trackId = (track.id ?? track.spotifyTrackId ?? "").trim()
  const trackTitle = (track.name ?? track.title ?? "").trim()
  const trackArtists = track.artists ?? track.artist ?? ""
  const trackCredits = extractNormalizedArtistCredits(trackArtists, trackTitle)

  for (const blockedArtist of artists) {
    if (artistMatchesCredits(blockedArtist, trackCredits)) {
      return true
    }
  }

  for (const blockedTrack of tracks) {
    const blockedId = (blockedTrack.spotifyTrackId ?? "").trim()
    if (blockedId && trackId && blockedId === trackId) {
      return true
    }

    const blockedTitle = (blockedTrack.title ?? "").trim()
    const blockedArtist = (blockedTrack.artist ?? "").trim()

    if (blockedTitle && blockedArtist) {
      if (
        titlesMatch(trackTitle, blockedTitle) &&
        artistMatchesCredits(blockedArtist, trackCredits)
      ) {
        return true
      }
    } else if (blockedTitle && !blockedArtist) {
      if (titlesMatch(trackTitle, blockedTitle)) {
        return true
      }
    } else if (!blockedTitle && blockedArtist) {
      if (artistMatchesCredits(blockedArtist, trackCredits)) {
        return true
      }
    }
  }

  return false
}

export function countDoNotPlayItems(doNotPlay?: DoNotPlayList | null): number {
  if (!doNotPlay) return 0
  return (doNotPlay.tracks?.length ?? 0) + (doNotPlay.artists?.length ?? 0)
}

export function cloneDoNotPlay(doNotPlay?: DoNotPlayList | null): DoNotPlayList {
  return {
    tracks: (doNotPlay?.tracks ?? []).map((item) => ({
      ...(item.spotifyTrackId ? { spotifyTrackId: item.spotifyTrackId } : {}),
      title: item.title,
      artist: item.artist,
    })),
    artists: [...(doNotPlay?.artists ?? [])],
  }
}

/**
 * Parses `"Song - Artist"` (or `"Song — Artist"` / `"Song – Artist"`) into a
 * `DoNotPlayTrack`, or falls back to a title-only entry when no separator is present.
 */
export function parseDoNotPlayTrackInput(raw: string): DoNotPlayTrack | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const dashMatch = trimmed.match(/^(.+?)\s+[-–—]\s+(.+)$/)
  if (dashMatch) {
    const title = dashMatch[1].trim()
    const artist = dashMatch[2].trim()
    if (title) {
      return { title, artist }
    }
  }

  return { title: trimmed, artist: "" }
}

export function addArtistToDoNotPlay(
  list: DoNotPlayList,
  rawArtist: string
): DoNotPlayList {
  const artist = rawArtist.trim()
  const norm = normalizeGuardrailText(artist)
  if (!norm) return list

  const exists = list.artists.some(
    (existing) => normalizeGuardrailText(existing) === norm
  )
  if (exists) return list

  return {
    ...list,
    artists: [...list.artists, artist],
  }
}

export function addTrackToDoNotPlay(
  list: DoNotPlayList,
  track: DoNotPlayTrack
): DoNotPlayList {
  const title = track.title.trim()
  const artist = track.artist.trim()
  const normTitle = normalizeGuardrailText(title)
  const normArtist = normalizeGuardrailText(artist)
  const spotifyTrackId = track.spotifyTrackId?.trim() || undefined

  if (!normTitle && !spotifyTrackId) return list

  const exists = list.tracks.some((existing) => {
    if (
      spotifyTrackId &&
      existing.spotifyTrackId &&
      existing.spotifyTrackId.trim() === spotifyTrackId
    ) {
      return true
    }
    return (
      normalizeGuardrailText(existing.title) === normTitle &&
      normalizeGuardrailText(existing.artist) === normArtist
    )
  })
  if (exists) return list

  return {
    ...list,
    tracks: [
      ...list.tracks,
      {
        ...(spotifyTrackId ? { spotifyTrackId } : {}),
        title,
        artist,
      },
    ],
  }
}

export function mergeDoNotPlayLists(
  base: DoNotPlayList,
  incoming?: DoNotPlayList | null
): DoNotPlayList {
  if (!incoming) return base
  let next = cloneDoNotPlay(base)
  for (const artist of incoming.artists ?? []) {
    next = addArtistToDoNotPlay(next, artist)
  }
  for (const track of incoming.tracks ?? []) {
    next = addTrackToDoNotPlay(next, track)
  }
  return next
}

export function toDatetimeLocalValue(iso?: string | null): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function fromDatetimeLocalValue(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const date = new Date(trimmed)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

export function formatScheduledAt(iso?: string | null): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date)
}
