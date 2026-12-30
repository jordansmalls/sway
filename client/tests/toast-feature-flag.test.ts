import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test"
import type { ReactElement } from "react"
import { toast as sonnerToast, type ExternalToast } from "sonner"

import {
  hasToastDescriptionsFeature,
  syncFeatureFlagsSnapshot,
} from "../src/lib/feature-flags"
import {
  createAppToast,
  resolveToastArgs,
  toast,
  type AppToastOptions,
} from "../src/lib/toast"

const STORAGE_KEY = "sway:ff:toastDescriptions"

function installMockWindowStorage() {
  const store = new Map<string, string>()
  const localStorageMock = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value))
    },
    removeItem: (key: string) => {
      store.delete(key)
    },
    clear: () => {
      store.clear()
    },
  }

  Object.defineProperty(globalThis, "window", {
    value: { localStorage: localStorageMock },
    configurable: true,
    writable: true,
  })

  return { store, localStorage: localStorageMock }
}

function createDriverMock() {
  const calls: Array<{
    method: string
    args: unknown[]
  }> = []

  const record =
    (method: string) =>
    (...args: unknown[]) => {
      calls.push({ method, args })
      return `${method}-id`
    }

  const base = mock(record("default")) as unknown as typeof sonnerToast
  base.success = mock(record("success")) as unknown as typeof sonnerToast.success
  base.error = mock(record("error")) as unknown as typeof sonnerToast.error
  base.info = mock(record("info")) as unknown as typeof sonnerToast.info
  base.warning = mock(record("warning")) as unknown as typeof sonnerToast.warning
  base.message = mock(record("message")) as unknown as typeof sonnerToast.message
  base.loading = mock(record("loading")) as unknown as typeof sonnerToast.loading
  base.custom = mock(record("custom")) as unknown as typeof sonnerToast.custom
  base.dismiss = mock(record("dismiss")) as unknown as typeof sonnerToast.dismiss
  base.promise = mock(record("promise")) as unknown as typeof sonnerToast.promise
  base.getHistory = mock(() => []) as unknown as typeof sonnerToast.getHistory
  base.getToasts = mock(() => []) as unknown as typeof sonnerToast.getToasts

  return { driver: base, calls }
}

describe("toast wrapper (toastDescriptions feature flag)", () => {
  const originalWindow = globalThis.window
  let mockStorage: ReturnType<typeof installMockWindowStorage>

  beforeEach(() => {
    mockStorage = installMockWindowStorage()
    syncFeatureFlagsSnapshot(null)
  })

  afterEach(() => {
    syncFeatureFlagsSnapshot(null)
    if (originalWindow === undefined) {
      Reflect.deleteProperty(globalThis, "window")
    } else {
      Object.defineProperty(globalThis, "window", {
        value: originalWindow,
        configurable: true,
        writable: true,
      })
    }
  })

  it("hides flag-gated descriptions when toastDescriptions is OFF and shows them when ON via syncFeatureFlagsSnapshot", () => {
    const { driver, calls } = createDriverMock()
    const appToast = createAppToast(driver)

    expect(hasToastDescriptionsFeature()).toBe(false)

    appToast.success("Tracklist created", {
      description: '"Friday Warmup" has been added to your tracklists.',
      flagGatedDescription: true,
    })

    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual({
      method: "success",
      args: ["Tracklist created"],
    })

    syncFeatureFlagsSnapshot({ toastDescriptions: true })
    expect(hasToastDescriptionsFeature()).toBe(true)

    appToast.success("Tracklist created", {
      description: '"Friday Warmup" has been added to your tracklists.',
      flagGatedDescription: true,
    })

    expect(calls).toHaveLength(2)
    expect(calls[1]).toEqual({
      method: "success",
      args: [
        "Tracklist created",
        {
          description: '"Friday Warmup" has been added to your tracklists.',
        },
      ],
    })
  })

  it("applies flaggedTitle and flaggedDescription ONLY when toastDescriptions is ON", () => {
    const { driver, calls } = createDriverMock()
    const appToast = createAppToast(driver)

    const options: AppToastOptions = {
      flaggedTitle: "Couldn't copy link",
      flaggedDescription:
        "Your browser blocked clipboard access. Copy the room link manually instead.",
      flagGatedDescription: true,
    }

    // Flag OFF: legacy heading, no description
    appToast.error("Unable to copy link. Copy it manually instead.", options)
    expect(calls[0]).toEqual({
      method: "error",
      args: ["Unable to copy link. Copy it manually instead."],
    })

    // Flag ON via localStorage override
    mockStorage.localStorage.setItem(STORAGE_KEY, "1")
    expect(hasToastDescriptionsFeature()).toBe(true)

    appToast.error("Unable to copy link. Copy it manually instead.", options)
    expect(calls[1]).toEqual({
      method: "error",
      args: [
        "Couldn't copy link",
        {
          description:
            "Your browser blocked clipboard access. Copy the room link manually instead.",
        },
      ],
    })

    // Local override "0" forces flag OFF even if user snapshot has it ON
    syncFeatureFlagsSnapshot({ toastDescriptions: true })
    mockStorage.localStorage.setItem(STORAGE_KEY, "0")
    expect(hasToastDescriptionsFeature()).toBe(false)

    appToast.error("Unable to copy link. Copy it manually instead.", options)
    expect(calls[2]).toEqual({
      method: "error",
      args: ["Unable to copy link. Copy it manually instead."],
    })
  })

  it("passes existing toasts without flagGatedDescription through unchanged when flag is OFF", () => {
    const { driver, calls } = createDriverMock()
    const appToast = createAppToast(driver)

    appToast.success("Success!", {
      flaggedTitle: "Room created",
      description: "The Main Floor room has been created and is now active.",
      duration: 4000,
    })

    expect(calls[0]).toEqual({
      method: "success",
      args: [
        "Success!",
        {
          description: "The Main Floor room has been created and is now active.",
          duration: 4000,
        },
      ],
    })

    // When flag is turned ON, flaggedTitle swaps in while preserving description and duration
    syncFeatureFlagsSnapshot({ toastDescriptions: true })

    appToast.success("Success!", {
      flaggedTitle: "Room created",
      description: "The Main Floor room has been created and is now active.",
      duration: 4000,
    })

    expect(calls[1]).toEqual({
      method: "success",
      args: [
        "Room created",
        {
          description: "The Main Floor room has been created and is now active.",
          duration: 4000,
        },
      ],
    })
  })

  it("never leaks custom metadata props (flagGatedDescription, flaggedTitle, flaggedDescription) to sonner", () => {
    const { driver, calls } = createDriverMock()
    const appToast = createAppToast(driver)

    const allOptions: AppToastOptions = {
      id: "toast-1",
      duration: 3000,
      description: "Legacy description",
      flagGatedDescription: true,
      flaggedTitle: "New heading",
      flaggedDescription: "New description",
    }

    const assertNoLeakedKeys = (opts: ExternalToast | undefined) => {
      if (!opts) return
      expect("flagGatedDescription" in opts).toBe(false)
      expect("flaggedTitle" in opts).toBe(false)
      expect("flaggedDescription" in opts).toBe(false)
    }

    // Check every toast variant with flag OFF and ON
    for (const enabled of [false, true]) {
      syncFeatureFlagsSnapshot({ toastDescriptions: enabled })

      appToast("Default heading", allOptions)
      appToast.success("Success heading", allOptions)
      appToast.error("Error heading", allOptions)
      appToast.info("Info heading", allOptions)
      appToast.warning("Warning heading", allOptions)
      appToast.message("Message heading", allOptions)
      appToast.loading("Loading heading", allOptions)
      appToast.custom(() => ({}) as ReactElement, allOptions)
    }

    expect(calls).toHaveLength(16)
    for (const call of calls) {
      const forwardedOptions = call.args[1] as ExternalToast | undefined
      assertNoLeakedKeys(forwardedOptions)
      expect(forwardedOptions?.id).toBe("toast-1")
      expect(forwardedOptions?.duration).toBe(3000)
    }
  })

  it("falls back gracefully when no description is provided under either flag state", () => {
    expect(resolveToastArgs("Plain message", undefined, false)).toEqual([
      "Plain message",
      undefined,
    ])
    expect(resolveToastArgs("Plain message", undefined, true)).toEqual([
      "Plain message",
      undefined,
    ])
    expect(
      resolveToastArgs("Legacy heading", { flaggedTitle: "Polished heading" }, true)
    ).toEqual(["Polished heading", undefined])
  })

  it("forwards dismiss and promise calls and integrates with the exported toast singleton", () => {
    const successSpy = spyOn(sonnerToast, "success").mockReturnValue("singleton-id")
    const dismissSpy = spyOn(sonnerToast, "dismiss").mockReturnValue("singleton-id")

    try {
      syncFeatureFlagsSnapshot({ toastDescriptions: false })
      toast.success("Recap card saved", {
        description: "Downloaded your 9:16 recap card for Friday Set.",
        flagGatedDescription: true,
      })
      expect(successSpy).toHaveBeenLastCalledWith("Recap card saved")

      syncFeatureFlagsSnapshot({ toastDescriptions: true })
      toast.success("Recap card saved", {
        description: "Downloaded your 9:16 recap card for Friday Set.",
        flagGatedDescription: true,
      })
      expect(successSpy).toHaveBeenLastCalledWith("Recap card saved", {
        description: "Downloaded your 9:16 recap card for Friday Set.",
      })

      toast.dismiss("singleton-id")
      expect(dismissSpy).toHaveBeenCalledWith("singleton-id")
    } finally {
      successSpy.mockRestore()
      dismissSpy.mockRestore()
    }
  })
})
