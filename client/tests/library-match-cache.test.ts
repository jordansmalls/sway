import { describe, expect, it } from "bun:test"
import { QueryClient } from "@tanstack/react-query"

import { formatAnalyticsPlaytime } from "../src/api/analytics"
import {
  fetchIncrementalLibraryMatches,
  getLibraryMatchTrackKey,
  getPartialCachedLibraryMatchResponse,
  invalidateLibraryMatchCache,
  libraryKeys,
  type LibraryMatchEntry,
  type LibraryMatchResponse,
  type LibraryMatchTrackQuery,
} from "../src/api/library"

const makeEntry = (
  overrides: Partial<LibraryMatchEntry> = {}
): LibraryMatchEntry => ({
  inCrate: true,
  bpm: 126,
  camelotKey: "8A",
  musicalKey: "Am",
  genre: "House",
  crateNames: ["Peak Hour"],
  ...overrides,
})

describe("incremental library match caching", () => {
  it("fetches all tracks on the first batch, then POSTs only the 1 new track when another arrives", async () => {
    const queryClient = new QueryClient()
    const batchesSent: LibraryMatchTrackQuery[][] = []

    const fetcher = async (
      batch: LibraryMatchTrackQuery[]
    ): Promise<LibraryMatchResponse> => {
      batchesSent.push(batch)
      const matches: Record<string, LibraryMatchEntry> = {}
      for (const track of batch) {
        matches[track.id] =
          track.title === "Levels"
            ? makeEntry({ bpm: 126, crateNames: ["EDM Classics"] })
            : makeEntry({
                inCrate: false,
                bpm: null,
                camelotKey: null,
                musicalKey: null,
                genre: null,
                crateNames: [],
              })
      }
      return { success: true, hasLibrary: true, matches }
    }

    const initialTracks: LibraryMatchTrackQuery[] = [
      { id: "req-1", title: "Levels", artist: "Avicii" },
      { id: "req-2", title: "One More Time", artist: "Daft Punk" },
    ]

    const firstResult = await fetchIncrementalLibraryMatches(
      queryClient,
      initialTracks,
      fetcher
    )

    expect(batchesSent).toHaveLength(1)
    expect(batchesSent[0].map((t) => t.id)).toEqual(["req-1", "req-2"])
    expect(firstResult.hasLibrary).toBe(true)
    expect(firstResult.matches["req-1"].inCrate).toBe(true)
    expect(firstResult.matches["req-2"].inCrate).toBe(false)

    // Adding 1 new track only POSTs that single uncached track and merges cached results.
    const expandedTracks: LibraryMatchTrackQuery[] = [
      ...initialTracks,
      { id: "req-3", title: "Strobe", artist: "deadmau5" },
    ]

    // Partial cache returns already-cached matches synchronously before the new track resolves.
    const partial = getPartialCachedLibraryMatchResponse(
      queryClient,
      expandedTracks
    )
    expect(partial?.hasLibrary).toBe(true)
    expect(Object.keys(partial?.matches ?? {})).toEqual(["req-1", "req-2"])
    expect(partial?.matches["req-3"]).toBeUndefined()

    const secondResult = await fetchIncrementalLibraryMatches(
      queryClient,
      expandedTracks,
      fetcher
    )

    expect(batchesSent).toHaveLength(2)
    expect(batchesSent[1].map((t) => t.id)).toEqual(["req-3"])
    expect(secondResult.matches["req-1"].inCrate).toBe(true)
    expect(secondResult.matches["req-2"].inCrate).toBe(false)
    expect(secondResult.matches["req-3"].inCrate).toBe(false)

    // Re-querying a subset (e.g. toggling tabs or filtering) makes ZERO network calls.
    const subsetResult = await fetchIncrementalLibraryMatches(
      queryClient,
      [
        { id: "req-1-replay", title: "  levels ", artist: "AVICII" },
        { id: "req-3", title: "Strobe", artist: "deadmau5" },
      ],
      fetcher
    )

    expect(batchesSent).toHaveLength(2)
    expect(subsetResult.matches["req-1-replay"].inCrate).toBe(true)
    expect(subsetResult.matches["req-1-replay"].crateNames).toEqual([
      "EDM Classics",
    ])
  })

  it("caches hasLibrary: false so subsequent track additions do not re-query until library invalidation", async () => {
    const queryClient = new QueryClient()
    let callCount = 0
    let serverHasLibrary = false

    const fetcher = async (
      batch: LibraryMatchTrackQuery[]
    ): Promise<LibraryMatchResponse> => {
      callCount += 1
      if (!serverHasLibrary) {
        return { success: true, hasLibrary: false, matches: {} }
      }
      const matches: Record<string, LibraryMatchEntry> = {}
      for (const track of batch) {
        matches[track.id] = makeEntry()
      }
      return { success: true, hasLibrary: true, matches }
    }

    const res1 = await fetchIncrementalLibraryMatches(
      queryClient,
      [{ id: "req-1", title: "Levels", artist: "Avicii" }],
      fetcher
    )
    expect(res1.hasLibrary).toBe(false)
    expect(callCount).toBe(1)

    // Adding a brand new track still makes ZERO requests while hasLibrary: false is cached.
    const res2 = await fetchIncrementalLibraryMatches(
      queryClient,
      [
        { id: "req-1", title: "Levels", artist: "Avicii" },
        { id: "req-2", title: "Titanium", artist: "David Guetta" },
      ],
      fetcher
    )
    expect(res2.hasLibrary).toBe(false)
    expect(callCount).toBe(1)

    // After DJ imports a library, invalidating the cache re-fetches all tracks fresh.
    serverHasLibrary = true
    invalidateLibraryMatchCache(queryClient)

    const res3 = await fetchIncrementalLibraryMatches(
      queryClient,
      [
        { id: "req-1", title: "Levels", artist: "Avicii" },
        { id: "req-2", title: "Titanium", artist: "David Guetta" },
      ],
      fetcher
    )
    expect(callCount).toBe(2)
    expect(res3.hasLibrary).toBe(true)
    expect(res3.matches["req-1"].inCrate).toBe(true)
    expect(res3.matches["req-2"].inCrate).toBe(true)
  })

  it("clears cached matches when libraryKeys.all is invalidated", async () => {
    const queryClient = new QueryClient()
    let callCount = 0

    const fetcher = async (
      batch: LibraryMatchTrackQuery[]
    ): Promise<LibraryMatchResponse> => {
      callCount += 1
      const matches: Record<string, LibraryMatchEntry> = {}
      for (const track of batch) {
        matches[track.id] = makeEntry({ bpm: callCount === 1 ? 124 : 128 })
      }
      return { success: true, hasLibrary: true, matches }
    }

    const tracks: LibraryMatchTrackQuery[] = [
      { id: "req-1", title: "Clarity", artist: "Zedd" },
    ]

    const first = await fetchIncrementalLibraryMatches(
      queryClient,
      tracks,
      fetcher
    )
    expect(first.matches["req-1"].bpm).toBe(124)
    expect(callCount).toBe(1)

    // Invalidate via libraryKeys.all (like any library mutation does).
    await queryClient.invalidateQueries({ queryKey: libraryKeys.all })

    const second = await fetchIncrementalLibraryMatches(
      queryClient,
      tracks,
      fetcher
    )
    expect(callCount).toBe(2)
    expect(second.matches["req-1"].bpm).toBe(128)
  })

  it("deduplicates identical tracks within the same uncached batch", async () => {
    const queryClient = new QueryClient()
    const batchesSent: LibraryMatchTrackQuery[][] = []

    const fetcher = async (
      batch: LibraryMatchTrackQuery[]
    ): Promise<LibraryMatchResponse> => {
      batchesSent.push(batch)
      return {
        success: true,
        hasLibrary: true,
        matches: Object.fromEntries(batch.map((t) => [t.id, makeEntry()])),
      }
    }

    const result = await fetchIncrementalLibraryMatches(
      queryClient,
      [
        { id: "req-1", title: "Levels", artist: "Avicii" },
        { id: "req-2", title: "levels", artist: " avicii " },
      ],
      fetcher
    )

    expect(batchesSent).toHaveLength(1)
    expect(batchesSent[0]).toHaveLength(1)
    expect(result.matches["req-1"].inCrate).toBe(true)
    expect(result.matches["req-2"].inCrate).toBe(true)
    expect(
      getLibraryMatchTrackKey({ title: " Levels ", artist: "AVICII" })
    ).toBe("levels::avicii")
  })
})

describe("formatAnalyticsPlaytime", () => {
  it("formats zero, sub-minute, minutes, and hour+minute playtimes", () => {
    expect(formatAnalyticsPlaytime(undefined)).toBe("0 min")
    expect(formatAnalyticsPlaytime({ totalMinutesPlayed: 0, totalDurationMs: 0 })).toBe("0 min")
    expect(formatAnalyticsPlaytime({ totalMinutesPlayed: 0, totalDurationMs: 25_000 })).toBe("< 1 min")
    expect(formatAnalyticsPlaytime({ totalMinutesPlayed: 42 })).toBe("42 min")
    expect(formatAnalyticsPlaytime({ totalDurationMs: 42 * 60_000 })).toBe("42 min")
    expect(formatAnalyticsPlaytime({ totalMinutesPlayed: 60 })).toBe("1h")
    expect(formatAnalyticsPlaytime({ totalMinutesPlayed: 252 })).toBe("4h 12m")
  })
})
