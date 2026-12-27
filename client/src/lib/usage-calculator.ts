import type {
  AiFeatureAllowanceItem,
  PlanCatalogItem,
  QuotaStatus,
} from "@/api/usage"
import type { PlanId } from "@/api/types"

export type WindowWorkloadInput = {
  plannedInsights: number
  plannedDeepInsights?: number
  plannedSetlists: number
  plannedCrowdBreakdowns: number
  plannedRoomsMonthly: number
}

export type WindowEstimateResult = {
  totalCreditsNeeded: number
  estimatedTokens: number
  fitsCurrentWindow: boolean
  fitsRemainingBudget: boolean
  windowLimit: number | null
  remainingAfterPlan: number | null
  percentOfWindowLimit: number
  recommendedPlanId: PlanId
  recommendedPlanName: string
}

export function calculateWindowEstimate(
  input: WindowWorkloadInput,
  features: AiFeatureAllowanceItem[],
  currentWindowLimit: number | null,
  currentCreditsRemaining: number | null,
  plans: PlanCatalogItem[]
): WindowEstimateResult {
  const costOf = (key: AiFeatureAllowanceItem["key"], fallback: number) =>
    features.find((item) => item.key === key)?.creditsPerRun ?? fallback
  const tokensOf = (key: AiFeatureAllowanceItem["key"], fallback: number) =>
    features.find((item) => item.key === key)?.estimatedTokensPerRun ?? fallback

  const insights = Math.max(0, Math.round(input.plannedInsights))
  const deepInsights = Math.max(0, Math.round(input.plannedDeepInsights ?? 0))
  const setlists = Math.max(0, Math.round(input.plannedSetlists))
  const crowd = Math.max(0, Math.round(input.plannedCrowdBreakdowns))
  const roomsMonthly = Math.max(0, Math.round(input.plannedRoomsMonthly))

  const totalCreditsNeeded =
    insights * costOf("recap_ai_insight", 10) +
    deepInsights * costOf("deep_weekly_insight", 15) +
    setlists * costOf("ai_setlist_builder", 5) +
    crowd * costOf("ai_crowd_pulse", 15)

  const estimatedTokens =
    insights * tokensOf("recap_ai_insight", 1200) +
    deepInsights * tokensOf("deep_weekly_insight", 2200) +
    setlists * tokensOf("ai_setlist_builder", 700) +
    crowd * tokensOf("ai_crowd_pulse", 1800)

  const totalInsightRuns = insights + deepInsights

  const fitsCurrentWindow =
    currentWindowLimit === null || totalCreditsNeeded <= currentWindowLimit
  const fitsRemainingBudget =
    currentCreditsRemaining === null ||
    totalCreditsNeeded <= currentCreditsRemaining

  const remainingAfterPlan =
    currentCreditsRemaining === null
      ? null
      : currentCreditsRemaining - totalCreditsNeeded

  const percentOfWindowLimit =
    currentWindowLimit === null || currentWindowLimit <= 0
      ? 0
      : Math.min(100, Math.round((totalCreditsNeeded / currentWindowLimit) * 100))

  // Recommend the lowest tier that comfortably supports the planned monthly rooms,
  // monthly insights, and 7-day rolling AI credit load.
  const tierOrder: Record<PlanId, number> = { free: 0, pro: 1, studio: 2 }
  const orderedPlans = [...plans].sort(
    (a, b) => (tierOrder[a.id] ?? 99) - (tierOrder[b.id] ?? 99)
  )
  const matchingPlan =
    orderedPlans.find((plan) => {
      const fitsRooms =
        plan.limits.roomsPerCycle === null ||
        roomsMonthly <= plan.limits.roomsPerCycle
      const fitsInsights =
        plan.limits.aiInsightsPerCycle === null ||
        totalInsightRuns <= plan.limits.aiInsightsPerCycle
      const fitsCredits =
        plan.limits.aiCreditsPerWindow === null ||
        totalCreditsNeeded <= plan.limits.aiCreditsPerWindow
      return fitsRooms && fitsInsights && fitsCredits
    }) ?? orderedPlans[orderedPlans.length - 1]

  return {
    totalCreditsNeeded,
    estimatedTokens,
    fitsCurrentWindow,
    fitsRemainingBudget,
    windowLimit: currentWindowLimit,
    remainingAfterPlan,
    percentOfWindowLimit,
    recommendedPlanId: matchingPlan?.id ?? "studio",
    recommendedPlanName: matchingPlan?.name ?? "Studio",
  }
}

export function formatMonthlyPrice(cents: number | null): string {
  if (cents === null) return "Pricing TBA"
  if (cents <= 0) return "Free"
  const dollars = cents / 100
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`
}

export function formatResetCountdown(daysRemaining: number): string {
  if (daysRemaining <= 0) return "Resets today"
  if (daysRemaining === 1) return "Resets tomorrow"
  return `Resets in ${daysRemaining} days`
}

export function formatRefreshHours(hours: number | null): string {
  if (hours === null) return "Full window available"
  if (hours < 24) return `Next credits free up in ~${hours}h`
  const days = Math.floor(hours / 24)
  const remHours = hours % 24
  return remHours > 0
    ? `Next credits free up in ${days}d ${remHours}h`
    : `Next credits free up in ${days}d`
}

export function formatCompactCountdown(
  targetIso: string | null,
  nowMs: number = Date.now()
): string | null {
  if (!targetIso) return null
  const targetMs = Date.parse(targetIso)
  if (!Number.isFinite(targetMs)) return null
  const diffMs = Math.max(0, targetMs - nowMs)
  const totalMinutes = Math.ceil(diffMs / 60_000)
  if (totalMinutes <= 0) return "Resetting"
  const days = Math.floor(totalMinutes / (60 * 24))
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
  }
  return `${minutes}m`
}

export function formatUsageEventLabel(type: string): string {
  switch (type) {
    case "room_created":
      return "Room created"
    case "ai_recap_insight":
      return "AI recap insight"
    case "ai_deep_weekly_insight":
      return "Weekly deep insights"
    case "ai_setlist_builder":
      return "AI setlist suggestions"
    case "ai_crowd_pulse":
      return "AI crowd vibe breakdown"
    default:
      return type
  }
}

export function getQuotaIndicatorClass(status: QuotaStatus): string {
  if (status === "exceeded") return "bg-destructive"
  if (status === "warning") return "bg-amber-500"
  return "bg-emerald-500 dark:bg-chart-1"
}

export function getQuotaBadgeClass(status: QuotaStatus): string {
  if (status === "exceeded") {
    return "border-destructive/30 bg-destructive/10 text-destructive"
  }
  if (status === "warning") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
  }
  return "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
}
