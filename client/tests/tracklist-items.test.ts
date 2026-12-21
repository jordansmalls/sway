import { describe, expect, it } from "bun:test"
import type { RoomTracklistSummary, TracklistSummary } from "../src/api/tracklists"
import { mergeMyTracklists } from "../src/lib/tracklist-items"

const createdTracklist = (overrides: Partial<TracklistSummary> = {}): TracklistSummary => ({
  _id: "tl-1",
  title: "Warmup Set",
  description: "Opening grooves",
  visibility: "private",
  trackCount: 4,
  coverArtUrl: null,
  createdAt: "2026-06-01T10:00:00.000Z",
  updatedAt: "2026-06-02T10:00:00.000Z",
  ...overrides,
})

const roomTracklist = (overrides: Partial<RoomTracklistSummary> = {}): RoomTracklistSummary => ({
  _id: "room-1",
  roomId: "room-1",
  roomCode: "ROOF1",
  title: "Rooftop Sunset",
  description: "Live requests",
  trackCount: 12,
  totalVotes: 27,
  coverArtUrl: "https://img.test/roof.jpg",
  createdAt: "2026-06-03T18:00:00.000Z",
  updatedAt: "2026-06-03T22:00:00.000Z",
  ...overrides,
})

describe("mergeMyTracklists", () => {
  it("merges created and past room tracklists newest first by updatedAt", () => {
    const merged = mergeMyTracklists(
      [
        createdTracklist({ _id: "tl-old", updatedAt: "2026-06-01T10:00:00.000Z" }),
        createdTracklist({ _id: "tl-new", updatedAt: "2026-06-05T10:00:00.000Z" }),
      ],
      [
        roomTracklist({ _id: "room-mid", updatedAt: "2026-06-03T22:00:00.000Z" }),
      ],
      "all",
    )

    expect(merged.map((item) => item.key)).toEqual([
      "created:tl-new",
      "room:room-mid",
      "created:tl-old",
    ])
  })

  it("filters to only created or only past room tracklists", () => {
    const created = [createdTracklist({ _id: "same-id" })]
    const rooms = [roomTracklist({ _id: "same-id" })]

    expect(mergeMyTracklists(created, rooms, "created").map((item) => item.key)).toEqual(["created:same-id"])
    expect(mergeMyTracklists(created, rooms, "rooms").map((item) => item.key)).toEqual(["room:same-id"])
    expect(mergeMyTracklists(created, rooms, "all").map((item) => item.key)).toHaveLength(2)
  })

  it("handles invalid timestamps safely without throwing", () => {
    const merged = mergeMyTracklists(
      [createdTracklist({ _id: "tl-invalid", updatedAt: "not-a-date" })],
      [roomTracklist({ _id: "room-valid", updatedAt: "2026-06-03T22:00:00.000Z" })],
      "all",
    )

    expect(merged.map((item) => item.key)).toEqual(["room:room-valid", "created:tl-invalid"])
  })
})
