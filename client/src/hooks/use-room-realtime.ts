import { useEffect, useEffectEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"

import { roomKeys } from "@/api/rooms"
import { removeRequestFromRoomCache, requestKeys, upsertRequestInRoomCache } from "@/api/requests"
import type { Room, SongRequest } from "@/api/types"
import { applyPresenceToRoomCaches } from "@/lib/room-presence"
import {
  joinRoom,
  onReconnect,
  onRequestCreated,
  onRequestDeleted,
  onRequestPlayed,
  onRequestPlaying,
  onRequestUpdated,
  onRoomEnded,
  onRoomPresence,
  onRoomUpdated,
  type RoomPresencePayload,
  type RoomRole,
} from "@/lib/socket"

type RoomDetailsCache = {
  success: true
  message?: string
  roomDetails: Room
}

type RoomRealtimeOptions = {
  role?: RoomRole
  onRequestCreated?: (request: SongRequest) => void
  onRequestPlaying?: (request: SongRequest) => void
  onRoomEnded?: () => void
  onPresenceChange?: (presence: RoomPresencePayload) => void
}

/**
 * Joins a room's live channel and keeps its room and request caches in sync with
 * socket events. Call once per page; the callbacks are for page-specific side effects.
 */
export function useRoomRealtime(roomId: string, roomCode: string, options: RoomRealtimeOptions = {}) {
  const queryClient = useQueryClient()
  const role = options.role ?? "guest"
  const handleRequestCreated = useEffectEvent((request: SongRequest) => options.onRequestCreated?.(request))
  const handleRequestPlaying = useEffectEvent((request: SongRequest) => options.onRequestPlaying?.(request))
  const handleRoomEnded = useEffectEvent(() => options.onRoomEnded?.())
  const handlePresenceChange = useEffectEvent((presence: RoomPresencePayload) =>
    options.onPresenceChange?.(presence)
  )

  useEffect(() => {
    if (!roomId) return

    const invalidateRoom = () => queryClient.invalidateQueries({ queryKey: roomKeys.detail(roomCode) })
    const invalidateRequests = () => {
      queryClient.invalidateQueries({ queryKey: requestKeys.byRoom(roomId) })
      queryClient.invalidateQueries({ queryKey: roomKeys.requests(roomCode) })
    }
    const syncRequest = (request: SongRequest) => {
      upsertRequestInRoomCache(queryClient, request)
    }
    const forThisRoom = (callback: (request: SongRequest) => void) =>
      ({ roomId: eventRoomId, request }: { roomId: string; request: SongRequest }) => {
        if (eventRoomId === roomId) callback(request)
      }

    const unsubscribes = [
      joinRoom(roomId, role),
      onReconnect(() => { invalidateRoom(); invalidateRequests() }),
      onRoomUpdated(({ roomId: eventRoomId, room }) => {
        if (eventRoomId !== roomId) return
        const detailKey = roomKeys.detail(roomCode)
        const existing = queryClient.getQueryData<RoomDetailsCache>(detailKey)
        if (!existing?.roomDetails) {
          invalidateRoom()
          return
        }
        queryClient.setQueryData<RoomDetailsCache>(detailKey, (current) => {
          if (!current?.roomDetails) return current
          return {
            ...current,
            roomDetails: {
              ...current.roomDetails,
              ...(room.roomName !== undefined ? { roomName: room.roomName } : {}),
              ...(room.roomDescription !== undefined ? { roomDescription: room.roomDescription } : {}),
              ...(room.allowExplicit !== undefined ? { allowExplicit: room.allowExplicit } : {}),
            },
          }
        })
      }),
      onRoomEnded(({ roomId: eventRoomId }) => {
        if (eventRoomId !== roomId) return
        invalidateRoom()
        handleRoomEnded()
      }),
      onRoomPresence((presence) => {
        if (presence.roomId !== roomId) return
        applyPresenceToRoomCaches(queryClient, presence, {
          detailKey: roomCode ? roomKeys.detail(roomCode) : undefined,
          activeSummaryKey: roomKeys.activeSummary(),
        })
        handlePresenceChange(presence)
      }),
      onRequestCreated(forThisRoom((request) => { syncRequest(request); handleRequestCreated(request) })),
      onRequestUpdated(forThisRoom(syncRequest)),
      onRequestPlaying(forThisRoom((request) => { syncRequest(request); handleRequestPlaying(request) })),
      onRequestPlayed(forThisRoom(syncRequest)),
      onRequestDeleted(({ roomId: eventRoomId, requestId }) => {
        if (eventRoomId && eventRoomId !== roomId) return
        removeRequestFromRoomCache(queryClient, roomId, requestId)
      }),
    ]

    return () => unsubscribes.forEach((unsubscribe) => unsubscribe())
  }, [queryClient, role, roomCode, roomId])
}
