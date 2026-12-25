import type { QueryClient } from "@tanstack/react-query"

import type { ActiveRoomSummary } from "@/api/rooms"
import type { Room } from "@/api/types"

export type RoomRole = "guest" | "dj" | "display"

export type RoomSubscriptionCounts = Record<RoomRole, number>

export type RoomPresencePayload = {
  roomId: string
  liveGuests: number
  uniqueGuests: number
  peakConcurrentGuests: number
}

/** Role priority when one tab holds multiple subscriptions for the same room. */
export function resolveEffectiveRoomRole(counts: RoomSubscriptionCounts): RoomRole {
  if (counts.dj > 0) return "dj"
  if (counts.display > 0) return "display"
  return "guest"
}

export function buildPresenceTooltip({
  active,
  liveGuests,
  uniqueGuests,
  peakConcurrentGuests,
}: {
  active: boolean
  liveGuests: number
  uniqueGuests: number
  peakConcurrentGuests: number
}) {
  const parts: string[] = []
  if (active) {
    parts.push(`${liveGuests.toLocaleString()} live now`)
  }
  parts.push(`${uniqueGuests.toLocaleString()} unique joined`)
  parts.push(`${peakConcurrentGuests.toLocaleString()} peak concurrent`)
  return parts.join(" · ")
}

type RoomDetailsCache = {
  success: true
  message: string
  roomDetails: Room
}

type ActiveRoomSummaryCache = {
  success: true
  activeRoom: ActiveRoomSummary | null
}

/** Sync live presence into the cached room details and active-room summary queries without refetching. */
export function applyPresenceToRoomCaches(
  queryClient: QueryClient,
  presence: RoomPresencePayload,
  keys: { detailKey?: readonly unknown[]; activeSummaryKey: readonly unknown[] }
) {
  if (keys.detailKey) {
    queryClient.setQueryData<RoomDetailsCache>(keys.detailKey, (current) => {
      if (!current?.roomDetails || current.roomDetails._id !== presence.roomId) return current
      return {
        ...current,
        roomDetails: {
          ...current.roomDetails,
          liveGuests: presence.liveGuests,
          uniqueGuests: presence.uniqueGuests,
          peakConcurrentGuests: presence.peakConcurrentGuests,
        },
      }
    })
  }

  queryClient.setQueryData<ActiveRoomSummaryCache>(keys.activeSummaryKey, (current) => {
    if (!current?.activeRoom || current.activeRoom._id !== presence.roomId) return current
    return {
      ...current,
      activeRoom: {
        ...current.activeRoom,
        liveGuests: presence.liveGuests,
        uniqueGuests: presence.uniqueGuests,
        peakConcurrentGuests: presence.peakConcurrentGuests,
      },
    }
  })
}
