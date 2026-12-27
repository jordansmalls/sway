import { describe, expect, it } from "bun:test"

import type { DeepInsightsMetrics } from "../src/api/deep-insights"
import {
  buildDossierExportPayload,
  buildRadarData,
  formatCooldownRemaining,
  formatDurationMinutes,
  formatSignedDelta,
  getScoreTier,
} from "../src/components/insights/deep-insights-helpers"

describe("deep-insights-helpers", () => {
  it("formats remaining weekly cooldown accurately across days, hours, and minutes", () => {
    expect(formatCooldownRemaining(0)).toBe("Available now")
    expect(formatCooldownRemaining(-5000)).toBe("Available now")
    expect(formatCooldownRemaining(45 * 60_000)).toBe("45m")
    expect(formatCooldownRemaining((3 * 60 + 20) * 60_000)).toBe("3h 20m")
    expect(formatCooldownRemaining((2 * 24 + 5) * 60 * 60_000)).toBe("2d 5h")
    expect(formatCooldownRemaining(7 * 24 * 60 * 60_000)).toBe("7d")
  })

  it("formats duration minutes cleanly", () => {
    expect(formatDurationMinutes(null)).toBe("—")
    expect(formatDurationMinutes(0)).toBe("—")
    expect(formatDurationMinutes(42)).toBe("42m")
    expect(formatDurationMinutes(120)).toBe("2h")
    expect(formatDurationMinutes(145)).toBe("2h 25m")
  })

  it("formats signed deltas and classifies score tiers", () => {
    expect(formatSignedDelta(12)).toBe("+12")
    expect(formatSignedDelta(-4, "%")).toBe("-4%")
    expect(formatSignedDelta(0, " pts")).toBe("0 pts")

    expect(getScoreTier(86).label).toBe("Elite")
    expect(getScoreTier(68).label).toBe("Strong")
    expect(getScoreTier(40).label).toBe("Building")
    expect(getScoreTier(12).label).toBe("Baseline")
  })

  it("builds 5-axis radar data and export payload", () => {
    const radar = buildRadarData({
      crowdSync: 82,
      exploration: 74,
      engagement: 68,
      consistency: 60,
      curation: 79,
      overall: 73,
    })
    expect(radar).toHaveLength(5)
    expect(radar[0]).toEqual({ axis: "Crowd Sync", score: 82 })

    const exported = buildDossierExportPayload(
      {
        _id: "rep-1",
        userId: "user-1",
        version: 1,
        generatedAt: "2026-12-26T18:00:00.000Z",
        window: {
          periodStart: null,
          periodEnd: "2026-12-26T18:00:00.000Z",
          recentDays: 30,
          totalRoomsAnalyzed: 3,
          totalRequestsAnalyzed: 40,
          totalVotesAnalyzed: 120,
        },
        metrics: {} as DeepInsightsMetrics,
        aiStatus: "ready",
        aiInsight: null,
        synthesis: {
          headline: "Test",
          archetypeNarrative: "Test",
          keyDiscoveries: [],
          blindSpots: [],
          nextSetPlaybook: [],
          bookingPitch: "Pitch",
        },
        aiModel: "gpt-5-mini",
        aiError: null,
      },
      "dj_test"
    )
    expect(exported.reportId).toBe("rep-1")
    expect(exported.dj).toBe("dj_test")
    expect(exported.aiModel).toBe("gpt-5-mini")
  })
})
