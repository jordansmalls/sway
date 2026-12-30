import { useCallback, useEffect, useEffectEvent, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "@/lib/toast"

import { appendModeratorMessageToCache, moderatorKeys } from "@/api/moderators"
import { patchRequestBoothMetaInCache } from "@/api/requests"
import type {
  BoothMemberPresence,
  BoothMemberStatus,
  ModeratorMessage,
} from "@/api/types"
import { isDemoExperience } from "@/lib/demo-session"
import {
  connectSocket,
  emitBoothStatus,
  joinModeratorChannel,
  onModeratorInviteReceived,
  onModeratorRevoked,
  onReconnect,
  onRequestBoothMeta,
  onRoomBoothPresence,
  onRoomChatMessage,
  onRoomModeratorsUpdated,
} from "@/lib/socket"

/**
 * Keeps a signed-in user's moderated-room cache updated in real time for live
 * invites and revocations across the authenticated app shell.
 */
export function useModeratorUserNotifications(enabled: boolean) {
  const queryClient = useQueryClient()

  useEffect(() => {
    if (!enabled || isDemoExperience()) return

    connectSocket()

    const unsubscribes = [
      onModeratorInviteReceived((payload) => {
        queryClient.invalidateQueries({ queryKey: moderatorKeys.myRooms() })
        toast.info("Room moderator invite", {
          flaggedTitle: "Ready to Moderate?",
          description: `${payload.hostUsername ? `@${payload.hostUsername}` : "A DJ"} invited you to moderate ${payload.roomName}.`,
          flaggedDescription: `${payload.hostUsername ? `@${payload.hostUsername}` : "A DJ"} invited you to moderate ${payload.roomName}.`,
        })
      }),
      onModeratorRevoked(() => {
        queryClient.invalidateQueries({ queryKey: moderatorKeys.myRooms() })
      }),
    ]

    return () => {
      unsubscribes.forEach((unsubscribe) => unsubscribe())
    }
  }, [enabled, queryClient])
}

type RoomModeratorRealtimeOptions = {
  enabled?: boolean
  onChatMessage?: (message: ModeratorMessage) => void
  onRevoked?: () => void
}

/**
 * Joins a room's private moderator channel (host + accepted moderators only)
 * for live team updates, booth chat messages, and instant access revocation.
 */
export function useRoomModeratorRealtime(
  roomId: string,
  options: RoomModeratorRealtimeOptions = {}
) {
  const queryClient = useQueryClient()
  const enabled = options.enabled ?? true
  const [boothMembers, setBoothMembers] = useState<BoothMemberPresence[]>([])
  const handleChatMessage = useEffectEvent((message: ModeratorMessage) =>
    options.onChatMessage?.(message)
  )
  const handleRevoked = useEffectEvent(() => options.onRevoked?.())

  const setMyStatus = useCallback(
    (status: BoothMemberStatus) => {
      if (!enabled || !roomId) return
      emitBoothStatus(roomId, status)
    },
    [enabled, roomId]
  )

  useEffect(() => {
    if (!enabled || !roomId || isDemoExperience()) {
      return
    }

    const unsubscribes = [
      joinModeratorChannel(roomId),
      onReconnect(() => {
        queryClient.invalidateQueries({ queryKey: moderatorKeys.byRoom(roomId) })
        queryClient.invalidateQueries({ queryKey: moderatorKeys.messages(roomId) })
      }),
      onRoomModeratorsUpdated(({ roomId: eventRoomId }) => {
        if (eventRoomId !== roomId) return
        queryClient.invalidateQueries({ queryKey: moderatorKeys.byRoom(roomId) })
        queryClient.invalidateQueries({ queryKey: moderatorKeys.myRooms() })
      }),
      onRoomBoothPresence(({ roomId: eventRoomId, members }) => {
        if (eventRoomId !== roomId) return
        setBoothMembers(members)
      }),
      onRequestBoothMeta((meta) => {
        if (meta.roomId !== roomId) return
        patchRequestBoothMetaInCache(queryClient, meta)
      }),
      onRoomChatMessage((message) => {
        if (message.roomId !== roomId) return
        appendModeratorMessageToCache(queryClient, message)
        handleChatMessage(message)
      }),
      onModeratorRevoked(({ roomId: eventRoomId }) => {
        if (eventRoomId !== roomId) return
        queryClient.invalidateQueries({ queryKey: moderatorKeys.myRooms() })
        handleRevoked()
      }),
    ]

    return () => {
      unsubscribes.forEach((unsubscribe) => unsubscribe())
      setBoothMembers([])
    }
  }, [enabled, queryClient, roomId])

  return { boothMembers, setMyStatus }
}
