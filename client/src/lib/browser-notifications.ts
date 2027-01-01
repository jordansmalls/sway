export const BURST_WINDOW_MS = 60_000
export const MAX_CONSECUTIVE_ALERTS = 3
export const RUSH_SUMMARY_INTERVAL_MS = 300_000
export const QUIET_RESET_MS = 120_000
export const RUSH_CAP_DISPLAY_THRESHOLD = 15

export const BROWSER_NOTIFICATIONS_STORAGE_KEY = "sway-browser-notifications-enabled"
export const BROWSER_NOTIFICATIONS_CHANGE_EVENT = "sway-browser-notifications-change"
export const DEFAULT_NOTIFICATION_ICON = "/brand/sway-logo-black.png"
export const DEFAULT_APP_TITLE = "Sway - Live Song Request System"

export type BrowserNotificationPermission = NotificationPermission | "unsupported"

export type RequestNotificationSummary = {
  id: string
  title: string
  artist: string
  albumArtUrl?: string
}

export type BrowserNotificationPayload = {
  title: string
  body: string
  icon: string
  tag: string
}

type NotificationNavigatorLike = {
  userAgent?: string
  platform?: string
  maxTouchPoints?: number
  userAgentData?: {
    platform?: string
  }
}

type NotificationWindowLike = {
  isSecureContext?: boolean
  navigator?: NotificationNavigatorLike
  Notification?: {
    permission: NotificationPermission
    requestPermission?: () => Promise<NotificationPermission>
  }
  dispatchEvent?: (event: Event) => boolean
  localStorage?: Pick<Storage, "getItem" | "setItem">
}

type FocusDocumentLike = {
  hidden?: boolean
  visibilityState?: DocumentVisibilityState
  hasFocus?: () => boolean
}

let runtimeDirectNotificationUnsupported = false

/**
 * Direct `new Notification()` cannot display alerts on Android browsers or iOS/iPadOS
 * (Android Chrome throws `Illegal constructor`, iOS Safari tabs lack Notification, and
 * iOS Home Screen PWAs require `ServiceWorkerRegistration.showNotification()`).
 */
function isMobileDirectNotificationUnsupported(nav?: NotificationNavigatorLike): boolean {
  if (!nav) return false
  const uaPlatform = nav.userAgentData?.platform?.toLowerCase()
  if (uaPlatform === "android" || uaPlatform === "ios") return true
  if (typeof nav.userAgent === "string" && /android|iphone|ipad|ipod/i.test(nav.userAgent)) {
    return true
  }
  // iPadOS Safari reports a desktop Mac UA with multi-touch points > 1.
  if (nav.platform === "MacIntel" && typeof nav.maxTouchPoints === "number" && nav.maxTouchPoints > 1) {
    return true
  }
  return false
}

export function resetBrowserNotificationRuntimeSupport(): void {
  runtimeDirectNotificationUnsupported = false
}

export function markBrowserNotificationsRuntimeUnsupported(
  win: NotificationWindowLike | undefined = typeof window !== "undefined" ? window : undefined
): void {
  runtimeDirectNotificationUnsupported = true
  writeBrowserNotificationsPreference(false, win?.localStorage)
  if (typeof win?.dispatchEvent === "function" && typeof Event === "function") {
    win.dispatchEvent(new Event(BROWSER_NOTIFICATIONS_CHANGE_EVENT))
  }
}

/**
 * Checks whether direct desktop `new Notification()` alerts can actually be displayed
 * in this environment. Returns false for insecure HTTP contexts, missing/non-constructible
 * Notification APIs, Android/iOS/iPadOS browsers (which require a Service Worker or lack
 * tab notifications), or any environment that has already failed at runtime.
 */
export function isBrowserNotificationSupported(
  win: NotificationWindowLike | undefined = typeof window !== "undefined" ? window : undefined
): boolean {
  if (runtimeDirectNotificationUnsupported) return false
  if (!win || typeof win.Notification !== "function") return false
  if (win.isSecureContext === false) return false
  if (isMobileDirectNotificationUnsupported(win.navigator)) return false
  return true
}

export function getBrowserNotificationPermission(
  win: NotificationWindowLike | undefined = typeof window !== "undefined" ? window : undefined
): BrowserNotificationPermission {
  if (!isBrowserNotificationSupported(win) || !win?.Notification) {
    return "unsupported"
  }
  return win.Notification.permission
}

export function readBrowserNotificationsPreference(
  storage: Pick<Storage, "getItem"> | null | undefined =
    typeof window !== "undefined" ? window.localStorage : undefined
): boolean {
  try {
    return storage?.getItem(BROWSER_NOTIFICATIONS_STORAGE_KEY) === "true"
  } catch {
    return false
  }
}

export function writeBrowserNotificationsPreference(
  enabled: boolean,
  storage: Pick<Storage, "setItem"> | null | undefined =
    typeof window !== "undefined" ? window.localStorage : undefined
): void {
  try {
    storage?.setItem(BROWSER_NOTIFICATIONS_STORAGE_KEY, enabled ? "true" : "false")
  } catch {
    // Ignore storage quota/privacy-mode errors.
  }
}

/**
 * Returns true when the tab is hidden OR when another application (e.g., Serato,
 * VirtualDJ, Rekordbox) or browser window currently holds OS focus.
 */
export function isPageUnfocused(
  doc: FocusDocumentLike | undefined = typeof document !== "undefined" ? document : undefined
): boolean {
  if (!doc) return false
  if (doc.hidden || doc.visibilityState === "hidden") return true
  if (typeof doc.hasFocus === "function" && !doc.hasFocus()) return true
  return false
}

export function formatRoomTabTitle(
  roomName: string | undefined,
  unreadCount: number,
  fallbackTitle: string = DEFAULT_APP_TITLE
): string {
  const trimmedName = roomName?.trim()
  const baseTitle = trimmedName ? `${trimmedName} · Sway` : fallbackTitle
  const safeCount = Math.max(0, Math.floor(unreadCount))
  if (safeCount <= 0) return baseTitle
  return `(${safeCount}) ${baseTitle}`
}

function getRoomNotificationTag(roomId: string): string {
  return `sway-room-requests-${roomId}`
}

function formatTrackPreviewList(requests: RequestNotificationSummary[]): string {
  if (requests.length === 0) return ""
  if (requests.length === 1) {
    return `${requests[0].title} by ${requests[0].artist}`
  }
  if (requests.length === 2) {
    return `${requests[0].title} by ${requests[0].artist} and ${requests[1].title} by ${requests[1].artist}`
  }
  const remaining = requests.length - 2
  return `${requests[0].title} by ${requests[0].artist}, ${requests[1].title} by ${requests[1].artist}, and ${remaining} more`
}

export function buildSingleRequestNotification(
  roomId: string,
  request: RequestNotificationSummary
): BrowserNotificationPayload {
  return {
    title: "New Song Request!",
    body: `${request.title} by ${request.artist} was just requested.`,
    icon: request.albumArtUrl || DEFAULT_NOTIFICATION_ICON,
    tag: getRoomNotificationTag(roomId),
  }
}

export function buildGroupedRequestNotification(
  roomId: string,
  requests: RequestNotificationSummary[],
  options: { summary?: boolean; totalUnread?: number } = {}
): BrowserNotificationPayload {
  if (requests.length === 1 && !options.summary) {
    return buildSingleRequestNotification(roomId, requests[0])
  }

  const preview = formatTrackPreviewList(requests)

  if (options.summary) {
    const total = Math.max(options.totalUnread ?? requests.length, requests.length)
    const heading =
      total >= RUSH_CAP_DISPLAY_THRESHOLD
        ? `${RUSH_CAP_DISPLAY_THRESHOLD}+ Requests Waiting!`
        : `${total} Requests Waiting!`

    const body = !preview
      ? "Open Sway when you're ready to review your queue."
      : requests.length === 1
        ? `Latest: ${preview}. Open Sway when you're ready to review.`
        : `${requests.length} new (${preview}). Open Sway when you're ready to review.`

    return {
      title: heading,
      body,
      icon: DEFAULT_NOTIFICATION_ICON,
      tag: getRoomNotificationTag(roomId),
    }
  }

  return {
    title: `${requests.length} New Song Requests!`,
    body: `${preview} were just requested.`,
    icon: DEFAULT_NOTIFICATION_ICON,
    tag: getRoomNotificationTag(roomId),
  }
}

type TimerHandle = ReturnType<typeof setTimeout>

export type RequestNotificationBurstControllerOptions = {
  roomId: string
  emit: (payload: BrowserNotificationPayload) => void
  windowMs?: number
  maxConsecutiveAlerts?: number
  summaryIntervalMs?: number
  quietResetMs?: number
  now?: () => number
  schedule?: (callback: () => void, delayMs: number) => TimerHandle
  cancel?: (handle: TimerHandle) => void
}

export type RequestNotificationBurstController = {
  notify: (request: RequestNotificationSummary) => void
  reset: () => void
  getPendingCount: () => number
  getTotalUnseen: () => number
  isInPeriodicSummary: () => boolean
}

/**
 * Leading-edge immediate notification + 60s coalescing window + periodic rush summary.
 *
 * - Quiet sets: the first request fires immediately.
 * - Bursts (e.g., QR code rush): follow-up requests inside the 60s window buffer
 *   into a single grouped alert when the window closes.
 * - Sustained activity: after `maxConsecutiveAlerts` consecutive alerts without a
 *   `quietResetMs` (2-minute) lull or tab focus, backs off to periodic summaries
 *   every `summaryIntervalMs` (5 minutes) instead of pausing indefinitely.
 * - Cumulative unseen count (`totalUnseen`) tracks all requests received since the
 *   user last focused Sway and drives the `15+ Requests Waiting!` summary heading.
 */
export function createRequestNotificationBurstController(
  options: RequestNotificationBurstControllerOptions
): RequestNotificationBurstController {
  const {
    roomId,
    emit,
    windowMs = BURST_WINDOW_MS,
    maxConsecutiveAlerts = MAX_CONSECUTIVE_ALERTS,
    summaryIntervalMs = RUSH_SUMMARY_INTERVAL_MS,
    quietResetMs = QUIET_RESET_MS,
    now = () => Date.now(),
    schedule = (cb, ms) => setTimeout(cb, ms),
    cancel = (handle) => clearTimeout(handle),
  } = options

  let lastAlertAt: number | null = null
  let lastRequestAt: number | null = null
  let consecutiveAlerts = 0
  let inPeriodicSummary = false
  let totalUnseen = 0
  let pending: RequestNotificationSummary[] = []
  let timer: TimerHandle | null = null

  const clearTimer = () => {
    if (timer !== null) {
      cancel(timer)
      timer = null
    }
  }

  const emitBatch = (batch: RequestNotificationSummary[], currentNow: number) => {
    const nextConsecutive = consecutiveAlerts + 1
    const useSummary = inPeriodicSummary || nextConsecutive >= maxConsecutiveAlerts

    if (useSummary) {
      inPeriodicSummary = true
      emit(
        buildGroupedRequestNotification(roomId, batch, {
          summary: true,
          totalUnread: totalUnseen,
        })
      )
    } else if (batch.length === 1) {
      emit(buildSingleRequestNotification(roomId, batch[0]))
    } else {
      emit(buildGroupedRequestNotification(roomId, batch))
    }

    lastAlertAt = currentNow
    consecutiveAlerts = nextConsecutive
  }

  const flush = () => {
    timer = null
    if (pending.length === 0) return
    const batch = pending
    pending = []
    emitBatch(batch, now())
  }

  const reset = () => {
    clearTimer()
    lastAlertAt = null
    lastRequestAt = null
    consecutiveAlerts = 0
    inPeriodicSummary = false
    totalUnseen = 0
    pending = []
  }

  const notify = (request: RequestNotificationSummary) => {
    const currentNow = now()

    // After enough quiet time with nothing buffered, reset the burst cadence
    // (while keeping `totalUnseen` accurate until the user returns to Sway).
    const lastActivityAt =
      lastRequestAt !== null && lastAlertAt !== null
        ? Math.max(lastRequestAt, lastAlertAt)
        : (lastRequestAt ?? lastAlertAt)
    if (
      lastActivityAt !== null &&
      pending.length === 0 &&
      currentNow - lastActivityAt >= quietResetMs
    ) {
      clearTimer()
      lastAlertAt = null
      consecutiveAlerts = 0
      inPeriodicSummary = false
    }

    lastRequestAt = currentNow
    totalUnseen += 1

    const activeWindowMs = inPeriodicSummary ? summaryIntervalMs : windowMs

    if (lastAlertAt === null || currentNow - lastAlertAt >= activeWindowMs) {
      clearTimer()
      const batch = pending.length > 0 ? [...pending, request] : [request]
      pending = []
      emitBatch(batch, currentNow)
      return
    }

    pending.push(request)
    if (timer === null) {
      const delayMs = Math.max(0, lastAlertAt + activeWindowMs - currentNow)
      timer = schedule(flush, delayMs)
    }
  }

  return {
    notify,
    reset,
    getPendingCount: () => pending.length,
    getTotalUnseen: () => totalUnseen,
    isInPeriodicSummary: () => inPeriodicSummary,
  }
}

export function showDesktopNotification(
  payload: BrowserNotificationPayload,
  previous?: Notification | null
): Notification | null {
  if (typeof window === "undefined" || !isBrowserNotificationSupported(window)) {
    return null
  }
  if (window.Notification.permission !== "granted") {
    return null
  }

  try {
    previous?.close()
  } catch {
    // Ignore already-closed notification errors.
  }

  try {
    const notification = new window.Notification(payload.title, {
      body: payload.body,
      icon: payload.icon,
      tag: payload.tag,
    })
    notification.onclick = () => {
      window.focus()
      notification.close()
    }
    return notification
  } catch {
    // E.g. Android Chrome throws TypeError ("Illegal constructor") on direct `new Notification()`.
    // Disable the alerts toggle immediately so the UI never displays "On" when alerts can't show.
    markBrowserNotificationsRuntimeUnsupported(window)
    return null
  }
}
