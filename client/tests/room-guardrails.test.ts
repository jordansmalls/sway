import { describe, expect, test } from "bun:test"
import type { DoNotPlayList } from "../src/api/types"
import {
  addArtistToDoNotPlay,
  addTrackToDoNotPlay,
  countDoNotPlayItems,
  EMPTY_DO_NOT_PLAY,
  fromDatetimeLocalValue,
  isSpotifyTrackBlockedByDoNotPlay,
  mergeDoNotPlayLists,
  parseDoNotPlayTrackInput,
  toDatetimeLocalValue,
} from "../src/lib/room-guardrails"

describe("isSpotifyTrackBlockedByDoNotPlay", () => {
  test("returns false when doNotPlay is null, undefined, or empty", () => {
    const track = { id: "sp_123", name: "Levitating", artists: "Dua Lipa" }
    expect(isSpotifyTrackBlockedByDoNotPlay(track, null)).toBe(false)
    expect(isSpotifyTrackBlockedByDoNotPlay(track, undefined)).toBe(false)
    expect(isSpotifyTrackBlockedByDoNotPlay(track, EMPTY_DO_NOT_PLAY)).toBe(
      false
    )
  })

  test("matches by exact spotifyTrackId regardless of title/artist formatting", () => {
    const doNotPlay: DoNotPlayList = {
      tracks: [
        {
          spotifyTrackId: "3n3Ppam7vgaVa1iaRUc9Lp",
          title: "Mr Brightside",
          artist: "The Killers",
        },
      ],
      artists: [],
    }

    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        {
          id: "3n3Ppam7vgaVa1iaRUc9Lp",
          name: "Mr. Brightside (Remastered)",
          artists: "Killers",
        },
        doNotPlay
      )
    ).toBe(true)

    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        {
          id: "different_track_id",
          name: "Somebody Told Me",
          artists: "The Killers",
        },
        doNotPlay
      )
    ).toBe(false)
  })

  test("matches by normalized title + artist and ignores different artists with same title", () => {
    const doNotPlay: DoNotPlayList = {
      tracks: [{ title: "Cha Cha Slide", artist: "DJ Casper" }],
      artists: [],
    }

    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        {
          id: "track_1",
          name: "Cha-Cha Slide",
          artists: "DJ Casper",
        },
        doNotPlay
      )
    ).toBe(true)

    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        {
          id: "track_2",
          name: "Cha Cha Slide (feat. MC Hammer)",
          artists: "DJ Casper, Friends",
        },
        doNotPlay
      )
    ).toBe(true)

    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        {
          id: "track_3",
          name: "Cha Cha Slide",
          artists: "Party Band",
        },
        doNotPlay
      )
    ).toBe(false)
  })

  test("matches by title-only when blocked track has empty artist", () => {
    const doNotPlay: DoNotPlayList = {
      tracks: [{ title: "Chicken Dance", artist: "" }],
      artists: [],
    }

    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        {
          id: "track_1",
          name: "Chicken Dance",
          artists: "The Tweets",
        },
        doNotPlay
      )
    ).toBe(true)

    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        {
          id: "track_2",
          name: "CHICKEN DANCE",
          artists: "Wedding Classics",
        },
        doNotPlay
      )
    ).toBe(true)

    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        {
          id: "track_3",
          name: "Chicken Fried",
          artists: "Zac Brown Band",
        },
        doNotPlay
      )
    ).toBe(false)
  })

  test("matches featured and collaborative artist credits across separators", () => {
    const doNotPlay: DoNotPlayList = {
      tracks: [],
      artists: ["Drake", "Rihanna", "Beyoncé", "Simon & Garfunkel"],
    }

    // Comma-separated credits
    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        { id: "1", name: "Jimmy Cooks", artists: "21 Savage, Drake" },
        doNotPlay
      )
    ).toBe(true)

    // Ampersand collaboration
    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        { id: "2", name: "We Found Love", artists: "Calvin Harris & Rihanna" },
        doNotPlay
      )
    ).toBe(true)

    // feat. / ft. / featuring in artists string
    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        { id: "3", name: "Life Is Good", artists: "Future feat. Drake" },
        doNotPlay
      )
    ).toBe(true)
    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        { id: "4", name: "Wait For U", artists: "Future (ft. Drake)" },
        doNotPlay
      )
    ).toBe(true)

    // Featured artist inside track title
    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        {
          id: "5",
          name: "SICKO MODE (feat. Drake)",
          artists: "Travis Scott",
        },
        doNotPlay
      )
    ).toBe(true)

    // Diacritic-insensitive matching
    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        { id: "6", name: "Crazy In Love", artists: "Beyonce ft. Jay-Z" },
        doNotPlay
      )
    ).toBe(true)

    // Band names containing "&" stay matchable as a whole credit
    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        {
          id: "7",
          name: "The Sound of Silence",
          artists: "Simon & Garfunkel",
        },
        doNotPlay
      )
    ).toBe(true)
  })

  test("prevents substring false positives such as Drake vs Mandrake", () => {
    const doNotPlay: DoNotPlayList = {
      tracks: [],
      artists: ["Drake", "Cher", "Pink"],
    }

    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        { id: "1", name: "Nightfall", artists: "Mandrake" },
        doNotPlay
      )
    ).toBe(false)

    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        { id: "2", name: "Talk to Me", artists: "Drakeo the Ruler" },
        doNotPlay
      )
    ).toBe(false)

    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        { id: "3", name: "Fight for This Love", artists: "Cheryl" },
        doNotPlay
      )
    ).toBe(false)

    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        { id: "4", name: "Time", artists: "Pink Floyd" },
        doNotPlay
      )
    ).toBe(false)

    // "Lil Nas X" should not split trailing X into "Lil Nas"
    expect(
      isSpotifyTrackBlockedByDoNotPlay(
        { id: "5", name: "Old Town Road", artists: "Lil Nas X" },
        { tracks: [], artists: ["Lil Nas"] }
      )
    ).toBe(false)
  })
})

describe("room guardrail helpers", () => {
  test("parses Song - Artist and title-only inputs", () => {
    expect(parseDoNotPlayTrackInput("Cha Cha Slide - DJ Casper")).toEqual({
      title: "Cha Cha Slide",
      artist: "DJ Casper",
    })
    expect(parseDoNotPlayTrackInput("Chicken Dance")).toEqual({
      title: "Chicken Dance",
      artist: "",
    })
    expect(parseDoNotPlayTrackInput("   ")).toBeNull()
  })

  test("deduplicates and merges Do Not Play lists", () => {
    let list = addArtistToDoNotPlay(EMPTY_DO_NOT_PLAY, "Drake")
    list = addArtistToDoNotPlay(list, "drake")
    list = addTrackToDoNotPlay(list, { title: "Macarena", artist: "Los Del Rio" })
    list = addTrackToDoNotPlay(list, { title: "macarena", artist: "los del rio" })

    expect(list.artists).toEqual(["Drake"])
    expect(list.tracks).toEqual([{ title: "Macarena", artist: "Los Del Rio" }])
    expect(countDoNotPlayItems(list)).toBe(2)

    const merged = mergeDoNotPlayLists(list, {
      artists: ["DRAKE", "Nickelback"],
      tracks: [
        { title: "Macarena", artist: "Los Del Rio" },
        { title: "Chicken Dance", artist: "" },
      ],
    })
    expect(merged.artists).toEqual(["Drake", "Nickelback"])
    expect(merged.tracks).toEqual([
      { title: "Macarena", artist: "Los Del Rio" },
      { title: "Chicken Dance", artist: "" },
    ])
  })

  test("converts datetime-local values round-trip cleanly", () => {
    const local = "2026-12-31T21:30"
    const iso = fromDatetimeLocalValue(local)
    expect(iso).not.toBeNull()
    expect(toDatetimeLocalValue(iso)).toBe(local)
    expect(fromDatetimeLocalValue("")).toBeNull()
    expect(toDatetimeLocalValue(null)).toBe("")
  })
})
