import { describe, expect, test } from "bun:test"

import type { AiFeatureAllowanceItem, PlanCatalogItem } from "@/api/usage"
import {
  calculateWindowEstimate,
  formatCompactCountdown,
  formatMonthlyPrice,
  formatRefreshHours,
  formatResetCountdown,
  formatUsageEventLabel,
  getQuotaIndicatorClass,
} from "@/lib/usage-calculator"

const features: AiFeatureAllowanceItem[] = [
  {
    key: "recap_ai_insight",
    label: "AI Room Recap Insights",
    description: "Post-set vibe summary",
    creditsPerRun: 10,
    estimatedTokensPerRun: 1200,
    status: "live",
    runsUsedInWindow: 1,
    creditsUsedInWindow: 10,
    remainingRunsInWindow: 2,
  },
  {
    key: "ai_setlist_builder",
    label: "AI Setlist Suggestions",
    description: "Smart transition ideas",
    creditsPerRun: 5,
    estimatedTokensPerRun: 700,
    status: "coming_soon",
    runsUsedInWindow: 0,
    creditsUsedInWindow: 0,
    remainingRunsInWindow: 4,
  },
  {
    key: "ai_crowd_pulse",
    label: "AI Crowd Vibe Breakdown",
    description: "Deep crowd energy analysis",
    creditsPerRun: 15,
    estimatedTokensPerRun: 1800,
    status: "coming_soon",
    runsUsedInWindow: 0,
    creditsUsedInWindow: 0,
    remainingRunsInWindow: 1,
  },
]

const plans: PlanCatalogItem[] = [
  {
    id: "free",
    name: "Free",
    tagline: "Free tier",
    priceMonthlyCents: 0,
    badge: null,
    stripePriceId: null,
    limits: {
      roomsPerCycle: 5,
      maxActiveRooms: 1,
      aiInsightsPerCycle: 3,
      aiCreditsPerWindow: 30,
      aiWindowDays: 7,
    },
    highlights: [],
    isCurrent: true,
  },
  {
    id: "pro",
    name: "Pro",
    tagline: "Pro tier",
    priceMonthlyCents: null,
    badge: "Popular",
    stripePriceId: null,
    limits: {
      roomsPerCycle: 30,
      maxActiveRooms: 1,
      aiInsightsPerCycle: 25,
      aiCreditsPerWindow: 250,
      aiWindowDays: 7,
    },
    highlights: [],
    isCurrent: false,
  },
  {
    id: "studio",
    name: "Studio",
    tagline: "Studio tier",
    priceMonthlyCents: null,
    badge: "High Volume",
    stripePriceId: null,
    limits: {
      roomsPerCycle: null,
      maxActiveRooms: 1,
      aiInsightsPerCycle: 100,
      aiCreditsPerWindow: 1000,
      aiWindowDays: 7,
    },
    highlights: [],
    isCurrent: false,
  },
]

describe("usage-calculator", () => {
  test("calculates AI window credit load, token estimate, and plan fit", () => {
    const estimate = calculateWindowEstimate(
      {
        plannedInsights: 2,
        plannedSetlists: 2,
        plannedCrowdBreakdowns: 0,
        plannedRoomsMonthly: 4,
      },
      features,
      30,
      20,
      plans
    )

    expect(estimate.totalCreditsNeeded).toBe(30)
    expect(estimate.estimatedTokens).toBe(3800)
    expect(estimate.fitsCurrentWindow).toBe(true)
    expect(estimate.fitsRemainingBudget).toBe(false)
    expect(estimate.remainingAfterPlan).toBe(-10)
    expect(estimate.percentOfWindowLimit).toBe(100)
    expect(estimate.recommendedPlanId).toBe("free")
  })

  test("recommends Pro or Studio when workload exceeds lower tier room or AI caps", () => {
    const proWorkload = calculateWindowEstimate(
      {
        plannedInsights: 8,
        plannedSetlists: 4,
        plannedCrowdBreakdowns: 2,
        plannedRoomsMonthly: 12,
      },
      features,
      30,
      20,
      plans
    )
    expect(proWorkload.totalCreditsNeeded).toBe(130)
    expect(proWorkload.recommendedPlanId).toBe("pro")

    const studioWorkload = calculateWindowEstimate(
      {
        plannedInsights: 20,
        plannedSetlists: 10,
        plannedCrowdBreakdowns: 10,
        plannedRoomsMonthly: 45,
      },
      features,
      30,
      20,
      plans
    )
    expect(studioWorkload.recommendedPlanId).toBe("studio")
  })

  test("accounts for Weekly Deep Insights credits, tokens, and monthly insight cap", () => {
    const withDeepFeature: AiFeatureAllowanceItem[] = [
      ...features,
      {
        key: "deep_weekly_insight",
        label: "Weekly Deep Insights Dossier",
        description: "Weekly briefing",
        creditsPerRun: 15,
        estimatedTokensPerRun: 2200,
        status: "live",
        runsUsedInWindow: 0,
        creditsUsedInWindow: 0,
        remainingRunsInWindow: 1,
      },
    ]

    const estimate = calculateWindowEstimate(
      {
        plannedInsights: 1,
        plannedDeepInsights: 1,
        plannedSetlists: 1,
        plannedCrowdBreakdowns: 0,
        plannedRoomsMonthly: 4,
      },
      withDeepFeature,
      30,
      30,
      plans
    )

    expect(estimate.totalCreditsNeeded).toBe(30)
    expect(estimate.estimatedTokens).toBe(4100)
    expect(estimate.fitsCurrentWindow).toBe(true)
    expect(estimate.recommendedPlanId).toBe("free")
  })

  test("formats prices, reset countdowns, refresh hours, and event labels", () => {
    expect(formatMonthlyPrice(null)).toBe("Pricing TBA")
    expect(formatMonthlyPrice(0)).toBe("Free")
    expect(formatMonthlyPrice(1200)).toBe("$12")
    expect(formatMonthlyPrice(1250)).toBe("$12.50")

    expect(formatResetCountdown(0)).toBe("Resets today")
    expect(formatResetCountdown(1)).toBe("Resets tomorrow")
    expect(formatResetCountdown(12)).toBe("Resets in 12 days")

    expect(formatRefreshHours(null)).toBe("Full window available")
    expect(formatRefreshHours(6)).toBe("Next credits free up in ~6h")
    expect(formatRefreshHours(48)).toBe("Next credits free up in 2d")
    expect(formatRefreshHours(54)).toBe("Next credits free up in 2d 6h")

    expect(formatUsageEventLabel("room_created")).toBe("Room created")
    expect(formatUsageEventLabel("ai_recap_insight")).toBe("AI recap insight")
    expect(formatUsageEventLabel("ai_deep_weekly_insight")).toBe("Weekly deep insights")
    expect(getQuotaIndicatorClass("exceeded")).toBe("bg-destructive")
    expect(getQuotaIndicatorClass("warning")).toBe("bg-amber-500")

    const now = Date.parse("2026-06-01T12:00:00.000Z")
    expect(formatCompactCountdown(null, now)).toBeNull()
    expect(formatCompactCountdown("2026-06-08T09:00:00.000Z", now)).toBe("6d 21h")
    expect(formatCompactCountdown("2026-06-02T08:34:00.000Z", now)).toBe("20h 34m")
    expect(formatCompactCountdown("2026-06-01T12:45:00.000Z", now)).toBe("45m")
  })
})
