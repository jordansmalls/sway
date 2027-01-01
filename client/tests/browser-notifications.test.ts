import { beforeEach, describe, expect, it } from "bun:test"
import {
  BROWSER_NOTIFICATIONS_CHANGE_EVENT,
  BROWSER_NOTIFICATIONS_STORAGE_KEY,
  buildGroupedRequestNotification,
  buildSingleRequestNotification,
  BURST_WINDOW_MS,
  createRequestNotificationBurstController,
  DEFAULT_APP_TITLE,
  DEFAULT_NOTIFICATION_ICON,
  formatRoomTabTitle,
  getBrowserNotificationPermission,
  isBrowserNotificationSupported,
  isPageUnfocused,
  QUIET_RESET_MS,
  resetBrowserNotificationRuntimeSupport,
  RUSH_SUMMARY_INTERVAL_MS,
  showDesktopNotification,
  type BrowserNotificationPayload,
  type RequestNotificationSummary,
} from "../src/lib/browser-notifications"

const makeRequest = (n: number, albumArtUrl?: string): RequestNotificationSummary => ({
  id: `req-${n}`,
  title: `Track ${n}`,
  artist: `Artist ${n}`,
  ...(albumArtUrl ? { albumArtUrl } : {}),
})

function createControlledClock(startMs = 10_000) {
  let clock = startMs
  let nextTimerId = 1
  const timers = new Map<number, { fireAt: number; cb: () => void }>()

  return {
    now: () => clock,
    setClock: (ms: number) => {
      clock = ms
    },
    advanceBy: (deltaMs: number) => {
      clock += deltaMs
      for (const [id, entry] of [...timers.entries()]) {
        if (entry.fireAt <= clock) {
          timers.delete(id)
          entry.cb()
        }
      }
    },
    advanceTo: (targetMs: number) => {
      clock = targetMs
      for (const [id, entry] of [...timers.entries()]) {
        if (entry.fireAt <= clock) {
          timers.delete(id)
          entry.cb()
        }
      }
    },
    schedule: (cb: () => void, delayMs: number) => {
      const id = nextTimerId++
      timers.set(id, { fireAt: clock + delayMs, cb })
      return id as unknown as ReturnType<typeof setTimeout>
    },
    cancel: (handle: ReturnType<typeof setTimeout>) => {
      timers.delete(handle as unknown as number)
    },
  }
}

describe("browser-notifications helpers", () => {
  beforeEach(() => {
    resetBrowserNotificationRuntimeSupport()
  })

  it("reports unsupported when notifications cannot be displayed in the current browser or context", () => {
    class FakeDesktopNotification {
      static permission: NotificationPermission = "granted"
    }

    // Supported desktop secure context
    expect(
      isBrowserNotificationSupported({
        isSecureContext: true,
        navigator: { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Chrome/130.0.0.0" },
        Notification: FakeDesktopNotification,
      })
    ).toBe(true)

    // Insecure HTTP context (e.g. LAN IP)
    expect(
      isBrowserNotificationSupported({
        isSecureContext: false,
        navigator: { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Chrome/130.0.0.0" },
        Notification: FakeDesktopNotification,
      })
    ).toBe(false)
    expect(
      getBrowserNotificationPermission({
        isSecureContext: false,
        Notification: FakeDesktopNotification,
      })
    ).toBe("unsupported")

    // Android Chrome (even when Notification exists and permission === 'granted')
    expect(
      isBrowserNotificationSupported({
        isSecureContext: true,
        navigator: { userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130.0.0.0 Mobile" },
        Notification: FakeDesktopNotification,
      })
    ).toBe(false)
    expect(
      isBrowserNotificationSupported({
        isSecureContext: true,
        navigator: { userAgentData: { platform: "Android" } },
        Notification: FakeDesktopNotification,
      })
    ).toBe(false)

    // iOS and iPadOS (including desktop-UA iPad with multi-touch)
    expect(
      isBrowserNotificationSupported({
        isSecureContext: true,
        navigator: { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" },
        Notification: FakeDesktopNotification,
      })
    ).toBe(false)
    expect(
      isBrowserNotificationSupported({
        isSecureContext: true,
        navigator: {
          userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
          platform: "MacIntel",
          maxTouchPoints: 5,
        },
        Notification: FakeDesktopNotification,
      })
    ).toBe(false)

    // Missing Notification constructor (standard iOS Safari tab)
    expect(isBrowserNotificationSupported({ isSecureContext: true })).toBe(false)
  })

  it("detects when the tab is hidden OR another desktop app has focus", () => {
    expect(isPageUnfocused({ hidden: true, visibilityState: "hidden", hasFocus: () => false })).toBe(true)
    expect(isPageUnfocused({ hidden: true, visibilityState: "hidden", hasFocus: () => true })).toBe(true)
    // Browser visible on a second screen while Serato/VirtualDJ/Rekordbox is focused
    expect(isPageUnfocused({ hidden: false, visibilityState: "visible", hasFocus: () => false })).toBe(true)
    // Actively focused on Sway
    expect(isPageUnfocused({ hidden: false, visibilityState: "visible", hasFocus: () => true })).toBe(false)
  })

  it("formats browser tab title with and without unread counts", () => {
    expect(formatRoomTabTitle("Friday Rooftop", 0)).toBe("Friday Rooftop · Sway")
    expect(formatRoomTabTitle("Friday Rooftop", 4)).toBe("(4) Friday Rooftop · Sway")
    expect(formatRoomTabTitle("  Friday Rooftop  ", -2)).toBe("Friday Rooftop · Sway")
    expect(formatRoomTabTitle(undefined, 0)).toBe(DEFAULT_APP_TITLE)
    expect(formatRoomTabTitle(undefined, 2)).toBe(`(2) ${DEFAULT_APP_TITLE}`)
  })

  it("builds toast-aligned heading and description for single, grouped, and periodic summary notifications", () => {
    const single = buildSingleRequestNotification("room-1", {
      id: "r1",
      title: "Dancing Queen",
      artist: "ABBA",
      albumArtUrl: "https://cdn.example/abba.jpg",
    })
    expect(single).toEqual({
      title: "New Song Request!",
      body: "Dancing Queen by ABBA was just requested.",
      icon: "https://cdn.example/abba.jpg",
      tag: "sway-room-requests-room-1",
    })

    const pair = buildGroupedRequestNotification("room-1", [makeRequest(1), makeRequest(2)])
    expect(pair.title).toBe("2 New Song Requests!")
    expect(pair.body).toBe("Track 1 by Artist 1 and Track 2 by Artist 2 were just requested.")
    expect(pair.icon).toBe(DEFAULT_NOTIFICATION_ICON)

    const many = buildGroupedRequestNotification("room-1", [
      makeRequest(1),
      makeRequest(2),
      makeRequest(3),
      makeRequest(4),
      makeRequest(5),
    ])
    expect(many.title).toBe("5 New Song Requests!")
    expect(many.body).toBe("Track 1 by Artist 1, Track 2 by Artist 2, and 3 more were just requested.")

    const belowThresholdSummary = buildGroupedRequestNotification(
      "room-1",
      [makeRequest(1), makeRequest(2)],
      { summary: true, totalUnread: 14 }
    )
    expect(belowThresholdSummary.title).toBe("14 Requests Waiting!")
    expect(belowThresholdSummary.body).toBe(
      "2 new (Track 1 by Artist 1 and Track 2 by Artist 2). Open Sway when you're ready to review."
    )

    const atThresholdSummary = buildGroupedRequestNotification(
      "room-1",
      [makeRequest(15)],
      { summary: true, totalUnread: 15 }
    )
    expect(atThresholdSummary.title).toBe("15+ Requests Waiting!")
    expect(atThresholdSummary.body).toBe(
      "Latest: Track 15 by Artist 15. Open Sway when you're ready to review."
    )
  })

  it("coalesces bursts and switches to periodic summaries instead of pausing indefinitely", () => {
    const fake = createControlledClock(10_000)
    const emitted: BrowserNotificationPayload[] = []

    const controller = createRequestNotificationBurstController({
      roomId: "room-abc",
      now: fake.now,
      schedule: fake.schedule,
      cancel: fake.cancel,
      emit: (payload) => emitted.push(payload),
    })

    // 1. First request fires immediately (leading edge).
    controller.notify(makeRequest(1))
    expect(emitted).toHaveLength(1)
    expect(emitted[0].title).toBe("New Song Request!")

    // 2. Burst of 4 more requests inside the 60s window buffers without extra banners.
    fake.advanceBy(5_000)
    controller.notify(makeRequest(2))
    fake.advanceBy(5_000)
    controller.notify(makeRequest(3))
    fake.advanceBy(5_000)
    controller.notify(makeRequest(4))
    fake.advanceBy(5_000)
    controller.notify(makeRequest(5))
    expect(emitted).toHaveLength(1)
    expect(controller.getPendingCount()).toBe(4)

    // 3. When the 60s window closes, one grouped trailing summary fires.
    fake.advanceTo(10_000 + BURST_WINDOW_MS)
    expect(emitted).toHaveLength(2)
    expect(emitted[1].title).toBe("4 New Song Requests!")
    expect(controller.getPendingCount()).toBe(0)
    expect(controller.isInPeriodicSummary()).toBe(false)

    // 4. Another rush inside window #2 -> triggers alert #3 and enters periodic summary mode.
    for (let i = 6; i <= 16; i += 1) {
      fake.advanceBy(2_000)
      controller.notify(makeRequest(i))
    }
    expect(emitted).toHaveLength(2)
    fake.advanceTo(10_000 + BURST_WINDOW_MS * 2)
    expect(emitted).toHaveLength(3)
    expect(emitted[2].title).toBe("15+ Requests Waiting!")
    expect(controller.isInPeriodicSummary()).toBe(true)

    // 5. Continued rush does NOT pause indefinitely: it buffers and emits periodic summaries every 5 min.
    fake.advanceBy(30_000)
    controller.notify(makeRequest(17))
    fake.advanceBy(60_000)
    controller.notify(makeRequest(18))
    // Not yet 5 minutes since alert #3 (130_000)
    expect(emitted).toHaveLength(3)
    expect(controller.getPendingCount()).toBe(2)

    // At 130_000 + RUSH_SUMMARY_INTERVAL_MS, periodic summary #1 fires.
    fake.advanceTo(10_000 + BURST_WINDOW_MS * 2 + RUSH_SUMMARY_INTERVAL_MS)
    expect(emitted).toHaveLength(4)
    expect(emitted[3].title).toBe("15+ Requests Waiting!")
    expect(emitted[3].body).toBe(
      "2 new (Track 17 by Artist 17 and Track 18 by Artist 18). Open Sway when you're ready to review."
    )
    expect(controller.isInPeriodicSummary()).toBe(true)

    // Another wave inside the next 5-minute interval emits periodic summary #2.
    fake.advanceBy(45_000)
    controller.notify(makeRequest(19))
    fake.advanceTo(10_000 + BURST_WINDOW_MS * 2 + RUSH_SUMMARY_INTERVAL_MS * 2)
    expect(emitted).toHaveLength(5)
    expect(emitted[4].title).toBe("15+ Requests Waiting!")
    expect(emitted[4].body).toBe(
      "Latest: Track 19 by Artist 19. Open Sway when you're ready to review."
    )

    // 6. After a quiet gap (2 minutes with nothing pending), cadence resets to leading-edge.
    fake.advanceBy(QUIET_RESET_MS)
    controller.notify(makeRequest(20))
    expect(controller.isInPeriodicSummary()).toBe(false)
    expect(emitted).toHaveLength(6)
    expect(emitted[5].title).toBe("New Song Request!")

    // 7. Reset (user refocuses tab) cancels pending trailing flush and zeroes totalUnseen.
    fake.advanceBy(5_000)
    controller.notify(makeRequest(21))
    expect(controller.getPendingCount()).toBe(1)
    controller.reset()
    expect(controller.getTotalUnseen()).toBe(0)
    fake.advanceBy(BURST_WINDOW_MS)
    expect(emitted).toHaveLength(6)
  })

  it("handles requests spaced 60-120s apart (between burst window and quiet reset)", () => {
    const fake = createControlledClock(0)
    const emitted: BrowserNotificationPayload[] = []

    const controller = createRequestNotificationBurstController({
      roomId: "room-steady",
      now: fake.now,
      schedule: fake.schedule,
      cancel: fake.cancel,
      emit: (payload) => emitted.push(payload),
    })

    // t = 0s: leading-edge alert #1
    controller.notify(makeRequest(1))
    expect(emitted).toHaveLength(1)
    expect(emitted[0].title).toBe("New Song Request!")

    // t = 90s (60s <= 90s < 120s): past burst window, under quiet reset -> immediate alert #2
    fake.advanceTo(90_000)
    controller.notify(makeRequest(2))
    expect(emitted).toHaveLength(2)
    expect(emitted[1].title).toBe("New Song Request!")
    expect(controller.isInPeriodicSummary()).toBe(false)

    // t = 180s (another 90s gap): hits 3rd consecutive alert -> transitions to periodic summary mode
    fake.advanceTo(180_000)
    controller.notify(makeRequest(3))
    expect(emitted).toHaveLength(3)
    expect(emitted[2].title).toBe("3 Requests Waiting!")
    expect(emitted[2].body).toBe("Latest: Track 3 by Artist 3. Open Sway when you're ready to review.")
    expect(controller.isInPeriodicSummary()).toBe(true)

    // t = 270s, 360s, 450s (all spaced 90s apart): buffered under the 5-min periodic interval
    fake.advanceTo(270_000)
    controller.notify(makeRequest(4))
    fake.advanceTo(360_000)
    controller.notify(makeRequest(5))
    fake.advanceTo(450_000)
    controller.notify(makeRequest(6))
    expect(emitted).toHaveLength(3)
    expect(controller.getPendingCount()).toBe(3)

    // t = 480s (180s + 300s): periodic summary fires with all 3 buffered requests
    fake.advanceTo(180_000 + RUSH_SUMMARY_INTERVAL_MS)
    expect(emitted).toHaveLength(4)
    expect(emitted[3].title).toBe("6 Requests Waiting!")
    expect(emitted[3].body).toBe(
      "3 new (Track 4 by Artist 4, Track 5 by Artist 5, and 1 more). Open Sway when you're ready to review."
    )

    // Quiet gap >= 120s after the 480s summary exits periodic summary mode
    fake.advanceTo(480_000 + QUIET_RESET_MS)
    controller.notify(makeRequest(7))
    expect(controller.isInPeriodicSummary()).toBe(false)
    expect(emitted).toHaveLength(5)
    expect(emitted[4].title).toBe("New Song Request!")
  })

  it("calculates the 15+ threshold from cumulative unseen requests since last focus reset", () => {
    const fake = createControlledClock(0)
    const emitted: BrowserNotificationPayload[] = []

    const controller = createRequestNotificationBurstController({
      roomId: "room-count",
      now: fake.now,
      schedule: fake.schedule,
      cancel: fake.cancel,
      emit: (payload) => emitted.push(payload),
    })

    // Window 1 leading edge: 1 request (cumulative = 1)
    controller.notify(makeRequest(1))
    // Window 1 buffered: 4 requests (cumulative = 5)
    for (let i = 2; i <= 5; i += 1) {
      fake.advanceBy(2_000)
      controller.notify(makeRequest(i))
    }
    fake.advanceTo(BURST_WINDOW_MS)
    expect(emitted[1].title).toBe("4 New Song Requests!")

    // Window 2 buffered: 9 requests (cumulative = 1 + 4 + 9 = 14, strictly below 15)
    for (let i = 6; i <= 14; i += 1) {
      fake.advanceBy(2_000)
      controller.notify(makeRequest(i))
    }
    fake.advanceTo(BURST_WINDOW_MS * 2)
    expect(controller.getTotalUnseen()).toBe(14)
    expect(emitted[2].title).toBe("14 Requests Waiting!")

    // 1 single additional request pushes cumulative totalUnseen to 15 -> heading flips to 15+
    fake.advanceBy(10_000)
    controller.notify(makeRequest(15))
    expect(controller.getTotalUnseen()).toBe(15)
    fake.advanceTo(BURST_WINDOW_MS * 2 + RUSH_SUMMARY_INTERVAL_MS)
    expect(emitted[3].title).toBe("15+ Requests Waiting!")
    expect(emitted[3].body).toBe(
      "Latest: Track 15 by Artist 15. Open Sway when you're ready to review."
    )

    // A quiet gap resets burst cadence without erasing cumulative unseen count while still unfocused
    fake.advanceBy(QUIET_RESET_MS)
    controller.notify(makeRequest(16))
    expect(controller.getTotalUnseen()).toBe(16)
    expect(emitted[4].title).toBe("New Song Request!")

    // Only focusing Sway (reset) clears totalUnseen back to 0
    controller.reset()
    expect(controller.getTotalUnseen()).toBe(0)
    for (let i = 17; i <= 19; i += 1) {
      fake.advanceBy(90_000)
      controller.notify(makeRequest(i))
    }
    expect(controller.getTotalUnseen()).toBe(3)
    expect(emitted[emitted.length - 1].title).toBe("3 Requests Waiting!")
  })

  it("flushes stale pending requests together if background timers were throttled", () => {
    let clock = 1_000
    const emitted: BrowserNotificationPayload[] = []

    const controller = createRequestNotificationBurstController({
      roomId: "room-throttled",
      now: () => clock,
      // Simulate a throttled browser timer that never fires on time
      schedule: () => 1 as unknown as ReturnType<typeof setTimeout>,
      cancel: () => {},
      emit: (payload) => emitted.push(payload),
    })

    controller.notify(makeRequest(1))
    clock += 10_000
    controller.notify(makeRequest(2))
    expect(emitted).toHaveLength(1)

    // Clock jumps past windowMs before the scheduled timer ever ran
    clock += BURST_WINDOW_MS
    controller.notify(makeRequest(3))
    expect(emitted).toHaveLength(2)
    expect(emitted[1].title).toBe("2 New Song Requests!")
    expect(emitted[1].body).toBe("Track 2 by Artist 2 and Track 3 by Artist 3 were just requested.")
  })

  it("handles desktop Notification construction safely and disables alerts if runtime construction throws", () => {
    const originalWindow = globalThis.window
    let focused = false
    let closedPrevious = false
    let closedCurrent = false

    class FakeNotification {
      static permission: NotificationPermission = "granted"
      title: string
      options: NotificationOptions
      onclick: (() => void) | null = null

      constructor(title: string, options: NotificationOptions) {
        this.title = title
        this.options = options
      }

      close() {
        closedCurrent = true
      }
    }

    try {
      ;(globalThis as unknown as { window: unknown }).window = {
        isSecureContext: true,
        Notification: FakeNotification,
        focus: () => {
          focused = true
        },
      }

      const previous = {
        close: () => {
          closedPrevious = true
        },
      } as unknown as Notification

      const created = showDesktopNotification(
        {
          title: "New Song Request!",
          body: "One More Time by Daft Punk was just requested.",
          icon: DEFAULT_NOTIFICATION_ICON,
          tag: "sway-room-requests-1",
        },
        previous
      )

      expect(closedPrevious).toBe(true)
      expect(created).not.toBeNull()
      ;(created as unknown as FakeNotification).onclick?.()
      expect(focused).toBe(true)
      expect(closedCurrent).toBe(true)

      // Simulate an environment where `new Notification()` throws at runtime (e.g. Illegal constructor)
      const stored = new Map<string, string>([[BROWSER_NOTIFICATIONS_STORAGE_KEY, "true"]])
      let dispatchedEventName: string | null = null
      class ThrowingNotification {
        static permission: NotificationPermission = "granted"
        constructor() {
          throw new TypeError("Failed to construct 'Notification': Illegal constructor.")
        }
      }
      ;(globalThis as unknown as { window: unknown }).window = {
        isSecureContext: true,
        Notification: ThrowingNotification,
        localStorage: {
          getItem: (key: string) => stored.get(key) ?? null,
          setItem: (key: string, value: string) => {
            stored.set(key, value)
          },
        },
        dispatchEvent: (event: Event) => {
          dispatchedEventName = event.type
          return true
        },
        focus: () => {},
      }

      const failed = showDesktopNotification({
        title: "New Song Request!",
        body: "Test",
        icon: DEFAULT_NOTIFICATION_ICON,
        tag: "sway-room-requests-1",
      })
      expect(failed).toBeNull()
      // UI support flag latches off, stored preference is cleared, and change event fires.
      expect(isBrowserNotificationSupported()).toBe(false)
      expect(stored.get(BROWSER_NOTIFICATIONS_STORAGE_KEY)).toBe("false")
      expect(dispatchedEventName).toBe(BROWSER_NOTIFICATIONS_CHANGE_EVENT)
    } finally {
      ;(globalThis as unknown as { window: unknown }).window = originalWindow
    }
  })
})
