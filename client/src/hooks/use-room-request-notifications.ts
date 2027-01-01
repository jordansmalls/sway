import { useCallback, useEffect, useRef, useState } from "react"

import type { SongRequest } from "@/api/types"
import { isDemoExperience } from "@/lib/demo-session"
import {
  createRequestNotificationBurstController,
  DEFAULT_APP_TITLE,
  formatRoomTabTitle,
  isPageUnfocused,
  showDesktopNotification,
  type RequestNotificationBurstController,
} from "@/lib/browser-notifications"

type UseRoomRequestNotificationsOptions = {
  roomId: string
  roomName?: string
  active: boolean
  browserNotificationsEnabled: boolean
}

/**
 * Manages away-from-tab request attention for RoomAdmin (DJs and moderators):
 * 1. Tracks an unread request count in `document.title` whenever requests arrive
 *    while the tab is hidden or another app (e.g., Serato/VirtualDJ/Rekordbox) is focused.
 * 2. Fires burst-protected desktop browser notifications when enabled.
 */
export function useRoomRequestNotifications({
  roomId,
  roomName,
  active,
  browserNotificationsEnabled,
}: UseRoomRequestNotificationsOptions) {
  const [unreadState, setUnreadState] = useState<{ roomId: string; count: number }>({
    roomId: "",
    count: 0,
  })
  const unreadCount = active && roomId && unreadState.roomId === roomId ? unreadState.count : 0
  const originalTitleRef = useRef<string>(
    typeof document !== "undefined" && document.title ? document.title : DEFAULT_APP_TITLE
  )
  const activeNotificationRef = useRef<Notification | null>(null)
  const controllerRef = useRef<RequestNotificationBurstController | null>(null)

  const closeActiveNotification = useCallback(() => {
    try {
      activeNotificationRef.current?.close()
    } catch {
      // Ignore already-closed notification errors.
    }
    activeNotificationRef.current = null
  }, [])

  // Keep a room-scoped burst controller while this room is active.
  useEffect(() => {
    if (!roomId || !active || isDemoExperience()) {
      controllerRef.current?.reset()
      controllerRef.current = null
      closeActiveNotification()
      return
    }

    const controller = createRequestNotificationBurstController({
      roomId,
      emit: (payload) => {
        // Re-check focus right before emitting a delayed trailing burst summary.
        if (!isPageUnfocused()) return
        activeNotificationRef.current = showDesktopNotification(
          payload,
          activeNotificationRef.current
        )
      },
    })
    controllerRef.current = controller

    return () => {
      controller.reset()
      if (controllerRef.current === controller) {
        controllerRef.current = null
      }
      closeActiveNotification()
    }
  }, [active, closeActiveNotification, roomId])

  // Clear pending notifications when the user disables browser alerts.
  useEffect(() => {
    if (!browserNotificationsEnabled) {
      controllerRef.current?.reset()
      closeActiveNotification()
    }
  }, [browserNotificationsEnabled, closeActiveNotification])

  // Reset unread count & burst state as soon as the user returns to the Sway tab.
  useEffect(() => {
    const clearAttentionState = () => {
      if (isPageUnfocused()) return
      setUnreadState((current) =>
        current.count === 0 ? current : { roomId: current.roomId, count: 0 }
      )
      controllerRef.current?.reset()
      closeActiveNotification()
    }

    window.addEventListener("focus", clearAttentionState)
    document.addEventListener("visibilitychange", clearAttentionState)

    return () => {
      window.removeEventListener("focus", clearAttentionState)
      document.removeEventListener("visibilitychange", clearAttentionState)
    }
  }, [closeActiveNotification])

  // Reflect room name + unread count in the browser tab title while on RoomAdmin.
  useEffect(() => {
    if (typeof document === "undefined") return
    document.title = formatRoomTabTitle(roomName, unreadCount, originalTitleRef.current)
  }, [roomName, unreadCount])

  // Restore original document title when leaving RoomAdmin.
  useEffect(() => {
    const fallbackTitle = originalTitleRef.current
    return () => {
      if (typeof document !== "undefined") {
        document.title = fallbackTitle
      }
    }
  }, [])

  const notifyIncomingRequest = useCallback(
    (request: SongRequest) => {
      if (!active || !roomId || isDemoExperience()) return
      if (!isPageUnfocused()) return

      setUnreadState((current) => ({
        roomId,
        count: current.roomId === roomId ? current.count + 1 : 1,
      }))

      if (!browserNotificationsEnabled) return
      controllerRef.current?.notify({
        id: request._id,
        title: request.track.title,
        artist: request.track.artist,
        albumArtUrl: request.track.albumArtUrl,
      })
    },
    [active, browserNotificationsEnabled, roomId]
  )

  return {
    unreadCount,
    notifyIncomingRequest,
  }
}
