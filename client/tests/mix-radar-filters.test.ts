import { describe, expect, it } from "bun:test"
import { QueryClient } from "@tanstack/react-query"

import {
  countAdminQueueFilters,
  DEFAULT_ADMIN_QUEUE_FILTERS,
  fetchIncrementalLibraryMatches,
  filterAdminQueueRequests,
  getEffectiveHighVoteThreshold,
  getPartialCachedLibraryMatchResponse,
  hasActiveAdminQueueFilters,
  HIGH_VOTE_FALLBACK_THRESHOLD,
  HIGH_VOTE_THRESHOLD,
  invalidateLibraryMatchCache,
  type AdminQueueFilters,
  type LibraryMatchAnchorTrack,
  type LibraryMatchEntry,
  type LibraryMatchResponse,
  type LibraryMatchTrackQuery,
} from "../src/api/library"
import type { RequestStatus } from "../src/api/types"

type MinimalRequest = {
  _id: string
  status: RequestStatus
  votes: number
  boothFlagged?: boolean
}

const makeMatch = (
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

describe("filterAdminQueueRequests & one-tap booth queue filters", () => {
  const sampleQueue: MinimalRequest[] = [
    { _id: "now-playing", status: "playing", votes: 6, boothFlagged: false },
    { _id: "r-mix-crate-high", status: "pending", votes: 5, boothFlagged: true },
    { _id: "r-mix-crate-low", status: "pending", votes: 1, boothFlagged: false },
    { _id: "r-far-crate-high", status: "pending", votes: 4, boothFlagged: false },
    { _id: "r-outside-flagged", status: "pending", votes: 2, boothFlagged: true },
    { _id: "r-outside-low", status: "pending", votes: 1, boothFlagged: false },
  ]

  const sampleMatches: Record<string, LibraryMatchEntry> = {
    "now-playing": makeMatch({
      inCrate: true,
      mixFit: {
        bpmDelta: 0,
        effectiveBpmDelta: 0,
        bpmPercentDelta: 0,
        bpmRelation: "direct",
        camelotCompatibility: "exact",
        sharedCrateCount: 1,
        score: 100,
        isMixableNow: true,
      },
    }),
    "r-mix-crate-high": makeMatch({
      inCrate: true,
      mixFit: {
        bpmDelta: 2,
        effectiveBpmDelta: 2,
        bpmPercentDelta: 1.6,
        bpmRelation: "direct",
        camelotCompatibility: "adjacent",
        sharedCrateCount: 1,
        score: 92,
        isMixableNow: true,
      },
    }),
    "r-mix-crate-low": makeMatch({
      inCrate: true,
      mixFit: {
        bpmDelta: -63,
        effectiveBpmDelta: 0,
        bpmPercentDelta: 0,
        bpmRelation: "half_time",
        camelotCompatibility: "relative",
        sharedCrateCount: 0,
        score: 82,
        isMixableNow: true,
      },
    }),
    "r-far-crate-high": makeMatch({
      inCrate: true,
      mixFit: {
        bpmDelta: -26,
        effectiveBpmDelta: -26,
        bpmPercentDelta: 20.6,
        bpmRelation: "direct",
        camelotCompatibility: "clash",
        sharedCrateCount: 0,
        score: 20,
        isMixableNow: false,
      },
    }),
    "r-outside-flagged": makeMatch({
      inCrate: false,
      bpm: null,
      camelotKey: null,
      musicalKey: null,
      genre: null,
      crateNames: [],
      mixFit: {
        bpmDelta: null,
        camelotCompatibility: "unknown",
        sharedCrateCount: 0,
        score: null,
        isMixableNow: false,
      },
    }),
    "r-outside-low": makeMatch({
      inCrate: false,
      bpm: null,
      camelotKey: null,
      musicalKey: null,
      genre: null,
      crateNames: [],
    }),
  }

  it("returns all requests when no filters are active", () => {
    expect(hasActiveAdminQueueFilters(DEFAULT_ADMIN_QUEUE_FILTERS)).toBe(false)
    const result = filterAdminQueueRequests(
      sampleQueue,
      DEFAULT_ADMIN_QUEUE_FILTERS,
      sampleMatches
    )
    expect(result.map((r) => r._id)).toEqual(sampleQueue.map((r) => r._id))
  })

  it("filters Mixable Now to pending tracks with isMixableNow === true (excluding Now Playing)", () => {
    const filters: AdminQueueFilters = {
      ...DEFAULT_ADMIN_QUEUE_FILTERS,
      mixableNow: true,
    }
    const result = filterAdminQueueRequests(sampleQueue, filters, sampleMatches)
    expect(result.map((r) => r._id)).toEqual([
      "r-mix-crate-high",
      "r-mix-crate-low",
    ])
  })

  it("filters In My Crates to tracks matched in DJ library", () => {
    const filters: AdminQueueFilters = {
      ...DEFAULT_ADMIN_QUEUE_FILTERS,
      inCrates: true,
    }
    const result = filterAdminQueueRequests(sampleQueue, filters, sampleMatches)
    expect(result.map((r) => r._id)).toEqual([
      "now-playing",
      "r-mix-crate-high",
      "r-mix-crate-low",
      "r-far-crate-high",
    ])
  })

  it("filters High Votes using primary threshold (>= 3) or fallback (>= 2) when max votes is 2", () => {
    expect(getEffectiveHighVoteThreshold(sampleQueue)).toBe(HIGH_VOTE_THRESHOLD)
    const highResult = filterAdminQueueRequests(
      sampleQueue,
      { ...DEFAULT_ADMIN_QUEUE_FILTERS, highVotes: true },
      sampleMatches
    )
    expect(highResult.map((r) => r._id)).toEqual([
      "now-playing",
      "r-mix-crate-high",
      "r-far-crate-high",
    ])

    // Fallback when top votes are 2
    const warmQueue: MinimalRequest[] = [
      { _id: "a", status: "pending", votes: 2 },
      { _id: "b", status: "pending", votes: 1 },
      { _id: "c", status: "pending", votes: 2 },
    ]
    expect(getEffectiveHighVoteThreshold(warmQueue)).toBe(
      HIGH_VOTE_FALLBACK_THRESHOLD
    )
    expect(
      filterAdminQueueRequests(warmQueue, {
        ...DEFAULT_ADMIN_QUEUE_FILTERS,
        highVotes: true,
      }).map((r) => r._id)
    ).toEqual(["a", "c"])

    // When all rows have <= 1 vote, none match High Votes
    const coldQueue: MinimalRequest[] = [
      { _id: "a", status: "pending", votes: 1 },
      { _id: "b", status: "pending", votes: 0 },
    ]
    expect(
      filterAdminQueueRequests(coldQueue, {
        ...DEFAULT_ADMIN_QUEUE_FILTERS,
        highVotes: true,
      })
    ).toEqual([])
  })

  it("filters Booth Flagged tracks and supports combined filter toggles", () => {
    const flaggedOnly = filterAdminQueueRequests(
      sampleQueue,
      { ...DEFAULT_ADMIN_QUEUE_FILTERS, boothFlagged: true },
      sampleMatches
    )
    expect(flaggedOnly.map((r) => r._id)).toEqual([
      "r-mix-crate-high",
      "r-outside-flagged",
    ])

    // Combined: Mixable Now + High Votes + Booth Flagged
    const combined = filterAdminQueueRequests(
      sampleQueue,
      {
        mixableNow: true,
        inCrates: true,
        highVotes: true,
        boothFlagged: true,
      },
      sampleMatches
    )
    expect(combined.map((r) => r._id)).toEqual(["r-mix-crate-high"])

    // Impossible combination returns empty array
    const none = filterAdminQueueRequests(
      sampleQueue,
      {
        ...DEFAULT_ADMIN_QUEUE_FILTERS,
        mixableNow: true,
        boothFlagged: true,
      },
      {
        ...sampleMatches,
        "r-mix-crate-high": makeMatch({
          mixFit: {
            bpmDelta: 20,
            camelotCompatibility: "clash",
            sharedCrateCount: 0,
            score: 15,
            isMixableNow: false,
          },
        }),
      }
    )
    expect(none).toEqual([])
  })

  it("computes accurate per-filter counts", () => {
    expect(countAdminQueueFilters(sampleQueue, sampleMatches)).toEqual({
      mixableNow: 2,
      inCrates: 4,
      highVotes: 3,
      boothFlagged: 2,
    })
  })
})

describe("anchor-aware incremental library match caching", () => {
  it("fetches incrementally within the same anchor and refreshes mixFit cleanly when Now Playing changes", async () => {
    const queryClient = new QueryClient()
    const calls: Array<{
      ids: string[]
      anchorTitle: string | null
    }> = []

    const fetcher = async (
      batch: LibraryMatchTrackQuery[],
      anchorTrack?: LibraryMatchAnchorTrack | null
    ): Promise<LibraryMatchResponse> => {
      calls.push({
        ids: batch.map((t) => t.id),
        anchorTitle: anchorTrack?.title ?? null,
      })

      const matches: Record<string, LibraryMatchEntry> = {}
      for (const track of batch) {
        const isMixable =
          anchorTrack?.title === "Track A"
            ? track.title === "House Cut"
            : track.title === "Garage Cut"
        matches[track.id] = makeMatch({
          mixFit: {
            bpmDelta: isMixable ? 0 : 24,
            effectiveBpmDelta: isMixable ? 0 : 24,
            bpmPercentDelta: isMixable ? 0 : 18.8,
            bpmRelation: "direct",
            camelotCompatibility: isMixable ? "exact" : "clash",
            sharedCrateCount: isMixable ? 1 : 0,
            score: isMixable ? 95 : 18,
            isMixableNow: isMixable,
            ...(isMixable
              ? {}
              : {
                  bridgeSuggestions: [
                    {
                      title: `Bridge from ${anchorTrack?.title ?? "none"}`,
                      artist: "Bridge DJ",
                      bpm: 118,
                      camelotKey: "8A",
                      sharedCrateCount: 1,
                      reason: "Links both crates · 118 BPM · 8A",
                    },
                  ],
                }),
          },
        })
      }
      return { success: true, hasLibrary: true, matches }
    }

    const anchorA: LibraryMatchAnchorTrack = {
      title: "Track A",
      artist: "DJ One",
    }
    const anchorB: LibraryMatchAnchorTrack = {
      title: "Track B",
      artist: "DJ Two",
    }

    const tracks1: LibraryMatchTrackQuery[] = [
      { id: "req-1", title: "House Cut", artist: "Artist 1" },
    ]

    // 1. Initial fetch under Anchor A
    const resA1 = await fetchIncrementalLibraryMatches(
      queryClient,
      tracks1,
      fetcher,
      anchorA
    )
    expect(calls).toEqual([{ ids: ["req-1"], anchorTitle: "Track A" }])
    expect(resA1.matches["req-1"].mixFit?.isMixableNow).toBe(true)

    // 2. One new track arrives under the SAME Anchor A -> only fetches the 1 new track!
    const tracks2: LibraryMatchTrackQuery[] = [
      ...tracks1,
      { id: "req-2", title: "Garage Cut", artist: "Artist 2" },
    ]

    const partialA = getPartialCachedLibraryMatchResponse(
      queryClient,
      tracks2,
      anchorA
    )
    expect(Object.keys(partialA?.matches ?? {})).toEqual(["req-1"])

    const resA2 = await fetchIncrementalLibraryMatches(
      queryClient,
      tracks2,
      fetcher,
      anchorA
    )
    expect(calls).toEqual([
      { ids: ["req-1"], anchorTitle: "Track A" },
      { ids: ["req-2"], anchorTitle: "Track A" },
    ])
    expect(resA2.matches["req-1"].mixFit?.isMixableNow).toBe(true)
    expect(resA2.matches["req-2"].mixFit?.isMixableNow).toBe(false)
    expect(resA2.matches["req-2"].mixFit?.bridgeSuggestions?.[0].title).toBe(
      "Bridge from Track A"
    )

    // 3. Now Playing switches to Anchor B -> fetches fresh mixFit + bridges for both tracks!
    const resB = await fetchIncrementalLibraryMatches(
      queryClient,
      tracks2,
      fetcher,
      anchorB
    )
    expect(calls).toHaveLength(3)
    expect(calls[2]).toEqual({
      ids: ["req-1", "req-2"],
      anchorTitle: "Track B",
    })
    expect(resB.matches["req-1"].mixFit?.isMixableNow).toBe(false)
    expect(resB.matches["req-1"].mixFit?.bridgeSuggestions?.[0].title).toBe(
      "Bridge from Track B"
    )
    expect(resB.matches["req-2"].mixFit?.isMixableNow).toBe(true)

    // 4. Switching back to Anchor A serves from Anchor A's cache with ZERO network calls
    const resACached = await fetchIncrementalLibraryMatches(
      queryClient,
      tracks2,
      fetcher,
      anchorA
    )
    expect(calls).toHaveLength(3)
    expect(resACached.matches["req-1"].mixFit?.isMixableNow).toBe(true)

    // 5. Invalidating library match cache clears ALL per-anchor caches
    invalidateLibraryMatchCache(queryClient)
    await fetchIncrementalLibraryMatches(queryClient, tracks2, fetcher, anchorA)
    expect(calls).toHaveLength(4)
    expect(calls[3]).toEqual({
      ids: ["req-1", "req-2"],
      anchorTitle: "Track A",
    })
  })

  it("propagates hasLibrary: false across anchor switches until library cache is invalidated", async () => {
    const queryClient = new QueryClient()
    let callCount = 0

    const fetcher = async (): Promise<LibraryMatchResponse> => {
      callCount += 1
      return { success: true, hasLibrary: false, matches: {} }
    }

    const tracks: LibraryMatchTrackQuery[] = [
      { id: "req-1", title: "Levels", artist: "Avicii" },
    ]

    const first = await fetchIncrementalLibraryMatches(
      queryClient,
      tracks,
      fetcher,
      { title: "Anchor 1", artist: "DJ" }
    )
    expect(first.hasLibrary).toBe(false)
    expect(callCount).toBe(1)

    // Switching anchor still avoids hitting the network while hasLibrary === false
    const second = await fetchIncrementalLibraryMatches(
      queryClient,
      tracks,
      fetcher,
      { title: "Anchor 2", artist: "DJ" }
    )
    expect(second.hasLibrary).toBe(false)
    expect(callCount).toBe(1)
  })
})
