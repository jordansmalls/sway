import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { apiClient } from "@/api/client"
import type { PlanId } from "@/api/types"

export type UsageChartRange = "7d" | "14d" | "30d"
export type QuotaStatus = "ok" | "warning" | "exceeded"
export type AiFeatureKey =
  | "recap_ai_insight"
  | "deep_weekly_insight"
  | "ai_setlist_builder"
  | "ai_crowd_pulse"
export type UsageEventType =
  | "room_created"
  | "ai_recap_insight"
  | "ai_deep_weekly_insight"
  | "ai_setlist_builder"
  | "ai_crowd_pulse"
export type UsageEventStatus = "completed" | "blocked" | "failed"

export type PlanLimits = {
  roomsPerCycle: number | null
  maxActiveRooms: number
  aiInsightsPerCycle: number | null
  aiCreditsPerWindow: number | null
  aiWindowDays: number
}

export type PlanCatalogItem = {
  id: PlanId
  name: string
  tagline: string
  priceMonthlyCents: number | null
  badge: string | null
  stripePriceId: string | null
  limits: PlanLimits
  highlights: string[]
  isCurrent: boolean
}

export type BillingInfo = {
  status: "active" | "trialing" | "past_due" | "canceled"
  provider: "none" | "stripe"
  cancelAtPeriodEnd: boolean
  currentPeriodStart: string | null
  currentPeriodEnd: string | null
  paymentsEnabled: boolean
}

export type BillingWindowInfo = {
  start: string
  end: string
  daysTotal: number
  daysElapsed: number
  daysRemaining: number
  percentElapsed: number
  source: "billing_period" | "calendar_month"
}

export type AiRollingWindowInfo = {
  days: number
  hours: number
  start: string
  end: string
  nextCreditRefreshAt: string | null
  refreshInHours: number | null
}

export type QuotaMetric = {
  used: number
  limit: number | null
  remaining: number | null
  percentUsed: number
  unlimited: boolean
  status: QuotaStatus
}

export type RoomQuotaMetric = QuotaMetric & {
  activeRooms: number
  maxActiveRooms: number
}

export type AiCreditsQuotaMetric = QuotaMetric & {
  tokensUsed: number
  inputTokens: number
  outputTokens: number
  dailyAverage: number
  projectedWindowTotal: number
  projectedToExceed: boolean
}

export type AiFeatureAllowanceItem = {
  key: AiFeatureKey
  label: string
  description: string
  creditsPerRun: number
  estimatedTokensPerRun: number
  status: "live" | "coming_soon"
  runsUsedInWindow: number
  creditsUsedInWindow: number
  remainingRunsInWindow: number | null
}

export type DailyUsageBucket = {
  date: string
  roomsCreated: number
  insightsCreated: number
  aiCreditsUsed: number
  tokensUsed: number
}

export type RecentUsageEventItem = {
  id: string
  type: UsageEventType
  category: "rooms" | "ai"
  credits: number
  tokensTotal: number
  model: string | null
  resourceId: string | null
  resourceLabel: string | null
  status: UsageEventStatus
  planAtEvent: PlanId
  createdAt: string
}

export type AccountUsageSummary = {
  plan: Omit<PlanCatalogItem, "isCurrent">
  billing: BillingInfo
  billingWindow: BillingWindowInfo
  aiWindow: AiRollingWindowInfo
  quotas: {
    rooms: RoomQuotaMetric
    aiInsights: QuotaMetric
    aiCredits: AiCreditsQuotaMetric
  }
  featureAllowance: AiFeatureAllowanceItem[]
  range: UsageChartRange
  dailySeries: DailyUsageBucket[]
  recentEvents: RecentUsageEventItem[]
  plans: PlanCatalogItem[]
}

type AccountUsageSummaryResponse = {
  success: true
  usage: AccountUsageSummary
}

type AccountPlansResponse = {
  success: true
  currentPlanId: PlanId
  paymentsEnabled: boolean
  plans: PlanCatalogItem[]
}

export const usageKeys = {
  all: ["usage"] as const,
  summary: (range: UsageChartRange) => [...usageKeys.all, "summary", range] as const,
  plans: () => [...usageKeys.all, "plans"] as const,
}

export async function getAccountUsageSummary(range: UsageChartRange = "30d") {
  const { data } = await apiClient.get<AccountUsageSummaryResponse>(
    "/api/usage/summary",
    { params: { range } }
  )
  return data
}

export async function getAccountPlans() {
  const { data } = await apiClient.get<AccountPlansResponse>("/api/usage/plans")
  return data
}

export function useAccountUsageQuery(
  range: UsageChartRange = "30d",
  options?: { enabled?: boolean }
) {
  return useQuery({
    queryKey: usageKeys.summary(range),
    queryFn: () => getAccountUsageSummary(range),
    enabled: options?.enabled ?? true,
    placeholderData: keepPreviousData,
  })
}

export function useAccountPlansQuery(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: usageKeys.plans(),
    queryFn: getAccountPlans,
    enabled: options?.enabled ?? true,
  })
}
