import type { User, UserFeatureFlags } from "@/api/types"

export type FeatureFlagName = keyof UserFeatureFlags

const ENV_FLAG_KEYS: Record<FeatureFlagName, string> = {
  moderators: "VITE_FEATURE_MODERATORS",
  toastDescriptions: "VITE_FEATURE_TOAST_DESCRIPTIONS",
  recapShareCard: "VITE_FEATURE_RECAP_SHARE_CARD",
}

let cachedUserFlags: UserFeatureFlags | null = null

export function syncFeatureFlagsSnapshot(flags?: UserFeatureFlags | null): void {
  cachedUserFlags = flags ?? null
}

function readLocalOverride(flag: FeatureFlagName): boolean | null {
  try {
    if (typeof window === "undefined") return null
    const raw = window.localStorage?.getItem(`sway:ff:${flag}`)
    if (raw === "1" || raw === "true") return true
    if (raw === "0" || raw === "false") return false
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
  return null
}

function readEnvFlag(flag: FeatureFlagName): boolean {
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env
  const val = env?.[ENV_FLAG_KEYS[flag]]
  return val === "true" || val === "1" || val === true
}

export function isFeatureEnabled(
  flag: FeatureFlagName,
  user?: Pick<User, "featureFlags"> | null
): boolean {
  const localOverride = readLocalOverride(flag)
  if (localOverride !== null) return localOverride

  if (user?.featureFlags && typeof user.featureFlags[flag] === "boolean") {
    return Boolean(user.featureFlags[flag])
  }

  if (cachedUserFlags && typeof cachedUserFlags[flag] === "boolean") {
    return Boolean(cachedUserFlags[flag])
  }

  return readEnvFlag(flag)
}

export function hasModeratorsFeature(
  user?: Pick<User, "featureFlags"> | null
): boolean {
  return Boolean(user?.featureFlags?.moderators)
}

export function hasToastDescriptionsFeature(
  user?: Pick<User, "featureFlags"> | null
): boolean {
  return isFeatureEnabled("toastDescriptions", user)
}

export function hasRecapShareCardFeature(
  user?: Pick<User, "featureFlags"> | null
): boolean {
  return isFeatureEnabled("recapShareCard", user)
}
