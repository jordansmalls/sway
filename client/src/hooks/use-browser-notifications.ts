import { useCallback, useEffect, useState } from "react"

import {
  BROWSER_NOTIFICATIONS_CHANGE_EVENT,
  BROWSER_NOTIFICATIONS_STORAGE_KEY,
  getBrowserNotificationPermission,
  isBrowserNotificationSupported,
  readBrowserNotificationsPreference,
  writeBrowserNotificationsPreference,
  type BrowserNotificationPermission,
} from "@/lib/browser-notifications"

export type ToggleBrowserNotificationsResult =
  | "enabled"
  | "disabled"
  | "denied"
  | "dismissed"
  | "unsupported"

export function useBrowserNotifications() {
  const [supported, setSupported] = useState<boolean>(() =>
    isBrowserNotificationSupported()
  )
  const [permission, setPermission] = useState<BrowserNotificationPermission>(() =>
    getBrowserNotificationPermission()
  )
  const [preferenceEnabled, setPreferenceEnabled] = useState<boolean>(() =>
    readBrowserNotificationsPreference()
  )

  useEffect(() => {
    const syncEnvironment = () => {
      setSupported(isBrowserNotificationSupported())
      setPermission(getBrowserNotificationPermission())
    }
    const syncPreference = (event?: Event) => {
      if (
        event instanceof StorageEvent &&
        event.key !== null &&
        event.key !== BROWSER_NOTIFICATIONS_STORAGE_KEY
      ) {
        return
      }
      setPreferenceEnabled(readBrowserNotificationsPreference())
      syncEnvironment()
    }

    window.addEventListener("storage", syncPreference)
    window.addEventListener(BROWSER_NOTIFICATIONS_CHANGE_EVENT, syncPreference)
    window.addEventListener("focus", syncEnvironment)
    document.addEventListener("visibilitychange", syncEnvironment)

    return () => {
      window.removeEventListener("storage", syncPreference)
      window.removeEventListener(BROWSER_NOTIFICATIONS_CHANGE_EVENT, syncPreference)
      window.removeEventListener("focus", syncEnvironment)
      document.removeEventListener("visibilitychange", syncEnvironment)
    }
  }, [])

  const enabled = supported && permission === "granted" && preferenceEnabled

  const setPreference = useCallback((next: boolean) => {
    writeBrowserNotificationsPreference(next)
    setPreferenceEnabled(next)
    window.dispatchEvent(new Event(BROWSER_NOTIFICATIONS_CHANGE_EVENT))
  }, [])

  const disable = useCallback(() => {
    setPreference(false)
  }, [setPreference])

  const enable = useCallback(async (): Promise<ToggleBrowserNotificationsResult> => {
    if (!isBrowserNotificationSupported()) {
      setSupported(false)
      setPermission("unsupported")
      return "unsupported"
    }

    const currentPermission = window.Notification.permission
    setSupported(true)
    setPermission(currentPermission)

    if (currentPermission === "denied") {
      return "denied"
    }

    if (currentPermission === "granted") {
      setPreference(true)
      return "enabled"
    }

    try {
      const nextPermission = await window.Notification.requestPermission()
      setPermission(nextPermission)
      if (nextPermission === "granted") {
        setPreference(true)
        return "enabled"
      }
      return nextPermission === "denied" ? "denied" : "dismissed"
    } catch {
      return "unsupported"
    }
  }, [setPreference])

  const toggle = useCallback(async (): Promise<ToggleBrowserNotificationsResult> => {
    if (enabled) {
      disable()
      return "disabled"
    }
    return enable()
  }, [disable, enable, enabled])

  return {
    supported,
    permission,
    enabled,
    enable,
    disable,
    toggle,
  }
}
