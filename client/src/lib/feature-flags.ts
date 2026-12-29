import type { User } from "@/api/types"

export function hasModeratorsFeature(
  user?: Pick<User, "featureFlags"> | null
): boolean {
  return Boolean(user?.featureFlags?.moderators)
}
