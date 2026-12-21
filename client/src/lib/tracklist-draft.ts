import type { Tracklist, TracklistTrackInput, TracklistVisibility } from "@/api/tracklists"

export const TRACKLIST_TITLE_MAX = 120
export const TRACKLIST_DESCRIPTION_MAX = 1000
export const TRACKLIST_MAX_TRACKS = 300
export const TRACK_TEXT_MAX = 200
export const TRACK_KEY_MAX = 16
export const TRACK_NOTE_MAX = 500

export type TrackDraft = {
  clientId?: string
  title: string
  artist: string
  bpm: string
  key: string
  note: string
  spotifyTrackId?: string | null
  spotifyLink?: string | null
  albumArtUrl?: string | null
}

export type TracklistDraft = {
  title: string
  description: string
  visibility: TracklistVisibility
  tracks: TrackDraft[]
}

export type TrackRowErrors = {
  title?: string
  artist?: string
  bpm?: string
  key?: string
  note?: string
}

export type TracklistDraftErrors = {
  title?: string
  description?: string
  tracksLimit?: string
  tracks: Record<number, TrackRowErrors>
}

export function isSafeHttpUrl(value: string | null | undefined): value is string {
  if (!value) return false
  try {
    const parsed = new URL(value)
    return parsed.protocol === "https:" || parsed.protocol === "http:"
  } catch {
    return false
  }
}

export function draftFromTracklist(item: Tracklist): TracklistDraft {
  return {
    title: item.title,
    description: item.description,
    visibility: item.visibility,
    tracks: item.tracks.map((track, index) => ({
      clientId: `track-${item._id}-${index}`,
      title: track.title,
      artist: track.artist,
      bpm: track.bpm == null ? "" : String(track.bpm),
      key: track.key ?? "",
      note: track.note ?? "",
      spotifyTrackId: track.spotifyTrackId,
      spotifyLink: track.spotifyLink,
      albumArtUrl: track.albumArtUrl,
    })),
  }
}

function isEmptyTrackDraft(track: TrackDraft): boolean {
  return (
    !track.title.trim() &&
    !track.artist.trim() &&
    !track.bpm.trim() &&
    !track.key.trim() &&
    !track.note.trim()
  )
}

export function validateTracklistDraft(draft: TracklistDraft): TracklistDraftErrors {
  const errors: TracklistDraftErrors = { tracks: {} }
  const title = draft.title.trim()
  const description = draft.description.trim()

  if (!title) {
    errors.title = "Add a title for this tracklist."
  } else if (title.length > TRACKLIST_TITLE_MAX) {
    errors.title = `Title cannot exceed ${TRACKLIST_TITLE_MAX} characters.`
  }

  if (description.length > TRACKLIST_DESCRIPTION_MAX) {
    errors.description = `Description cannot exceed ${TRACKLIST_DESCRIPTION_MAX} characters.`
  }

  let populatedTrackCount = 0
  draft.tracks.forEach((track, index) => {
    if (isEmptyTrackDraft(track)) return
    populatedTrackCount += 1

    const row: TrackRowErrors = {}
    const trackTitle = track.title.trim()
    const trackArtist = track.artist.trim()
    const trackKey = track.key.trim()
    const trackNote = track.note.trim()

    if (!trackTitle) row.title = "Track title is required."
    else if (trackTitle.length > TRACK_TEXT_MAX) row.title = `Track title cannot exceed ${TRACK_TEXT_MAX} characters.`

    if (!trackArtist) row.artist = "Artist is required."
    else if (trackArtist.length > TRACK_TEXT_MAX) row.artist = `Artist cannot exceed ${TRACK_TEXT_MAX} characters.`

    if (track.bpm.trim()) {
      const bpm = Number(track.bpm)
      if (!Number.isFinite(bpm) || bpm < 1 || bpm > 400) row.bpm = "Enter a BPM from 1 to 400."
    }

    if (trackKey.length > TRACK_KEY_MAX) {
      row.key = `Key cannot exceed ${TRACK_KEY_MAX} characters.`
    }

    if (trackNote.length > TRACK_NOTE_MAX) {
      row.note = `Note cannot exceed ${TRACK_NOTE_MAX} characters.`
    }

    if (Object.keys(row).length) errors.tracks[index] = row
  })

  if (populatedTrackCount > TRACKLIST_MAX_TRACKS) {
    errors.tracksLimit = `A tracklist can contain at most ${TRACKLIST_MAX_TRACKS} tracks.`
  }

  return errors
}

export function normalizeTracklistDraft(draft: TracklistDraft): {
  title: string
  description: string
  visibility: TracklistVisibility
  tracks: TracklistTrackInput[]
} {
  const tracks = draft.tracks.flatMap((track) => {
    if (isEmptyTrackDraft(track)) return []
    return [{
      title: track.title.trim(),
      artist: track.artist.trim(),
      bpm: track.bpm.trim() ? Number(track.bpm) : null,
      key: track.key.trim() || null,
      note: track.note.trim() || null,
      ...(track.spotifyTrackId !== undefined ? { spotifyTrackId: track.spotifyTrackId } : {}),
      ...(track.spotifyLink !== undefined ? { spotifyLink: track.spotifyLink } : {}),
      ...(track.albumArtUrl !== undefined ? { albumArtUrl: track.albumArtUrl } : {}),
    }]
  })

  return {
    title: draft.title.trim(),
    description: draft.description.trim(),
    visibility: draft.visibility,
    tracks,
  }
}
