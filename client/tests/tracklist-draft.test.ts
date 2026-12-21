import { describe, expect, it } from "bun:test"
import {
  draftFromTracklist,
  isSafeHttpUrl,
  normalizeTracklistDraft,
  TRACK_KEY_MAX,
  TRACK_NOTE_MAX,
  TRACK_TEXT_MAX,
  TRACKLIST_DESCRIPTION_MAX,
  TRACKLIST_MAX_TRACKS,
  TRACKLIST_TITLE_MAX,
  validateTracklistDraft,
  type TracklistDraft,
} from "../src/lib/tracklist-draft"

const blank = (): TracklistDraft => ({ title: "  Friday set ", description: "  Warm up  ", visibility: "private", tracks: [] })

describe("tracklist draft", () => {
  it("requires a title and complete track title and artist", () => {
    const draft = blank()
    draft.title = "   "
    draft.tracks = [{ title: "Song", artist: " ", bpm: "401", key: "", note: "" }]
    expect(validateTracklistDraft(draft)).toEqual({
      title: "Add a title for this tracklist.",
      tracks: { 0: { artist: "Artist is required.", bpm: "Enter a BPM from 1 to 400." } },
    })
  })

  it("enforces server-matching field length and track count limits", () => {
    const draft = blank()
    draft.title = "a".repeat(TRACKLIST_TITLE_MAX + 1)
    draft.description = "b".repeat(TRACKLIST_DESCRIPTION_MAX + 1)
    draft.tracks = [
      {
        title: "t".repeat(TRACK_TEXT_MAX + 1),
        artist: "r".repeat(TRACK_TEXT_MAX + 1),
        bpm: "124.5",
        key: "k".repeat(TRACK_KEY_MAX + 1),
        note: "n".repeat(TRACK_NOTE_MAX + 1),
      },
    ]
    const errors = validateTracklistDraft(draft)
    expect(errors.title).toContain(String(TRACKLIST_TITLE_MAX))
    expect(errors.description).toContain(String(TRACKLIST_DESCRIPTION_MAX))
    expect(errors.tracks[0]).toEqual({
      title: `Track title cannot exceed ${TRACK_TEXT_MAX} characters.`,
      artist: `Artist cannot exceed ${TRACK_TEXT_MAX} characters.`,
      key: `Key cannot exceed ${TRACK_KEY_MAX} characters.`,
      note: `Note cannot exceed ${TRACK_NOTE_MAX} characters.`,
    })

    const overLimit = blank()
    overLimit.tracks = Array.from({ length: TRACKLIST_MAX_TRACKS + 1 }, (_, i) => ({
      title: `Track ${i}`, artist: "DJ", bpm: "", key: "", note: "",
    }))
    expect(validateTracklistDraft(overLimit).tracksLimit).toContain(String(TRACKLIST_MAX_TRACKS))
  })

  it("trims fields, converts fractional BPM, strips clientId and drops completely empty rows", () => {
    const draft = blank()
    draft.tracks = [
      { clientId: "row-1", title: "  Song  ", artist: " Artist ", bpm: "128.5", key: " 8A ", note: "  intro " },
      { clientId: "row-2", title: " ", artist: "", bpm: "", key: "", note: "" },
    ]
    expect(validateTracklistDraft(draft)).toEqual({ tracks: {} })
    expect(normalizeTracklistDraft(draft)).toEqual({
      title: "Friday set", description: "Warm up", visibility: "private",
      tracks: [{ title: "Song", artist: "Artist", bpm: 128.5, key: "8A", note: "intro" }],
    })
  })

  it("accepts an omitted BPM and normalizes it to null", () => {
    const draft = blank()
    draft.tracks = [{ title: "Song", artist: "Artist", bpm: "", key: "", note: "" }]
    expect(normalizeTracklistDraft(draft).tracks[0]?.bpm).toBeNull()
  })

  it("hydrates editable drafts with stable clientIds and preserves optional Spotify metadata", () => {
    const draft = draftFromTracklist({
      _id: "tl-1",
      title: "Peak Hour",
      description: "Main room",
      visibility: "public",
      trackCount: 1,
      coverArtUrl: "https://img.test/cover.jpg",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-02T00:00:00.000Z",
      owner: { _id: "u-1", username: "dj_test" },
      isOwner: true,
      tracks: [{
        position: 1,
        title: "Opener",
        artist: "DJ Test",
        bpm: 126,
        key: "8A",
        note: null,
        spotifyTrackId: "sp123",
        spotifyLink: "https://open.spotify.com/track/sp123",
        albumArtUrl: "https://img.test/cover.jpg",
      }],
    })
    expect(draft.tracks[0]?.clientId).toBe("track-tl-1-0")
    expect(normalizeTracklistDraft(draft).tracks[0]).toEqual({
      title: "Opener",
      artist: "DJ Test",
      bpm: 126,
      key: "8A",
      note: null,
      spotifyTrackId: "sp123",
      spotifyLink: "https://open.spotify.com/track/sp123",
      albumArtUrl: "https://img.test/cover.jpg",
    })
  })

  it("accepts only http and https URLs in isSafeHttpUrl", () => {
    expect(isSafeHttpUrl("https://open.spotify.com/track/123")).toBe(true)
    expect(isSafeHttpUrl("http://img.test/cover.jpg")).toBe(true)
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false)
    expect(isSafeHttpUrl("data:text/html,<script>alert(1)</script>")).toBe(false)
    expect(isSafeHttpUrl("/relative/path")).toBe(false)
    expect(isSafeHttpUrl(null)).toBe(false)
    expect(isSafeHttpUrl("")).toBe(false)
  })
})
