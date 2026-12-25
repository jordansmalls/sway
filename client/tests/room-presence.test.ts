import { describe, expect, it } from "bun:test"
import { QueryClient } from "@tanstack/react-query"
import {
  applyPresenceToRoomCaches,
  buildPresenceTooltip,
  resolveEffectiveRoomRole,
} from "../src/lib/room-presence"

describe("Room presence client helpers", () => {
  it("prioritizes dj over display over guest when a tab holds multiple subscriptions", () => {
    expect(resolveEffectiveRoomRole({ guest: 1, dj: 0, display: 0 })).toBe("guest")
    expect(resolveEffectiveRoomRole({ guest: 1, dj: 0, display: 1 })).toBe("display")
    expect(resolveEffectiveRoomRole({ guest: 1, dj: 1, display: 1 })).toBe("dj")
  })

  it("formats active and ended presence tooltips", () => {
    expect(
      buildPresenceTooltip({
        active: true,
        liveGuests: 12,
        uniqueGuests: 28,
        peakConcurrentGuests: 15,
      })
    ).toBe("12 live now · 28 unique joined · 15 peak concurrent")

    expect(
      buildPresenceTooltip({
        active: false,
        liveGuests: 0,
        uniqueGuests: 28,
        peakConcurrentGuests: 15,
      })
    ).toBe("28 unique joined · 15 peak concurrent")
  })

  it("updates matching room detail and active summary caches without mutating unrelated rooms", () => {
    const queryClient = new QueryClient()
    const detailKey = ["rooms", "detail", "LIVE1"] as const
    const activeSummaryKey = ["rooms", "active", "summary"] as const

    queryClient.setQueryData(detailKey, {
      success: true,
      message: "ok",
      roomDetails: {
        _id: "room-1",
        roomName: "Rooftop",
        roomDescription: "Live set",
        roomCode: "LIVE1",
        active: true,
        allowExplicit: true,
        liveGuests: 1,
        uniqueGuests: 1,
        peakConcurrentGuests: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    })
    queryClient.setQueryData(activeSummaryKey, {
      success: true,
      activeRoom: {
        _id: "room-1",
        roomName: "Rooftop",
        roomDescription: "Live set",
        roomCode: "LIVE1",
        active: true,
        allowExplicit: true,
        liveGuests: 1,
        uniqueGuests: 1,
        peakConcurrentGuests: 1,
        requestsReceived: 0,
        requestsPlayed: 0,
        requestsWaiting: 0,
        totalVotes: 0,
        recentRequests: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    })

    // Unrelated room update should be ignored.
    applyPresenceToRoomCaches(
      queryClient,
      { roomId: "other-room", liveGuests: 99, uniqueGuests: 99, peakConcurrentGuests: 99 },
      { detailKey, activeSummaryKey }
    )
    expect(
      queryClient.getQueryData<{ roomDetails: { liveGuests: number } }>(detailKey)?.roomDetails
        .liveGuests
    ).toBe(1)

    // Matching room updates both caches in place.
    applyPresenceToRoomCaches(
      queryClient,
      { roomId: "room-1", liveGuests: 14, uniqueGuests: 22, peakConcurrentGuests: 18 },
      { detailKey, activeSummaryKey }
    )
    expect(
      queryClient.getQueryData<{
        roomDetails: { liveGuests: number; uniqueGuests: number; peakConcurrentGuests: number }
      }>(detailKey)?.roomDetails
    ).toMatchObject({
      liveGuests: 14,
      uniqueGuests: 22,
      peakConcurrentGuests: 18,
    })
    expect(
      queryClient.getQueryData<{
        activeRoom: { liveGuests: number; uniqueGuests: number; peakConcurrentGuests: number }
      }>(activeSummaryKey)?.activeRoom
    ).toMatchObject({
      liveGuests: 14,
      uniqueGuests: 22,
      peakConcurrentGuests: 18,
    })
  })
})
