import posthog from "posthog-js"
import { isDemoExperience } from "@/lib/demo-session"

const posthogKey = (
  import.meta.env.VITE_POSTHOG_KEY ||
  import.meta.env.VITE_POSTHOG_PROJECT_TOKEN ||
  ""
).trim()
const configuredHost = (import.meta.env.VITE_POSTHOG_HOST || "")
  .trim()
  .replace(/\/$/, "")
const isDefaultUsHost =
  !configuredHost || configuredHost === "https://us.i.posthog.com"
const posthogHost =
  import.meta.env.PROD && isDefaultUsHost
    ? "/_relay"
    : configuredHost || "https://us.i.posthog.com"
const posthogUiHost = configuredHost.includes("eu.i.posthog.com")
  ? "https://eu.posthog.com"
  : "https://us.posthog.com"

let initialized = false
let lastIdentifiedUserId: string | null = null

export function initPostHog() {
  if (initialized || !posthogKey || typeof window === "undefined") return
  posthog.init(posthogKey, {
    api_host: posthogHost,
    ui_host: posthogUiHost,
    person_profiles: "identified_only",
    capture_pageview: "history_change",
    capture_pageleave: true,
    capture_exceptions: true,
    session_recording: {
      maskAllInputs: false,
      maskInputOptions: {
        password: true,
      },
    },
  })
  initialized = true
  // Self-heal browsers previously identified as a throwaway sandbox user.
  if (
    !isDemoExperience() &&
    posthog.get_distinct_id?.()?.startsWith("demo-user-")
  ) {
    posthog.reset()
  }
}

export function identifyPostHogUser(user: {
  _id: string
  username?: string | null
}) {
  if (
    !initialized ||
    !user._id ||
    isDemoExperience() ||
    user._id.startsWith("demo-") ||
    lastIdentifiedUserId === user._id
  ) {
    return
  }
  lastIdentifiedUserId = user._id
  posthog.identify(
    user._id,
    user.username ? { username: user.username } : undefined
  )
}

export function resetPostHogUser() {
  lastIdentifiedUserId = null
  if (!initialized) return
  posthog.reset()
}

export function captureClientException(
  error: unknown,
  properties?: Record<string, unknown>
) {
  if (!initialized) return
  posthog.captureException(error, properties)
}

export function getPostHogCorrelationHeaders(): Record<string, string> {
  if (!initialized) return {}
  const headers: Record<string, string> = {}
  const distinctId = posthog.get_distinct_id?.()
  const sessionId = posthog.get_session_id?.()
  if (distinctId) headers["X-PostHog-Distinct-Id"] = distinctId
  if (sessionId) headers["X-PostHog-Session-Id"] = sessionId
  return headers
}
