import type {
  DeepInsightsReportDTO,
  DeepInsightsScorecard,
} from "@/api/deep-insights"

export function formatCooldownRemaining(remainingMs: number): string {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    return "Available now"
  }

  const totalMinutes = Math.ceil(remainingMs / 60_000)
  const days = Math.floor(totalMinutes / (60 * 24))
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60)
  const minutes = totalMinutes % 60

  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
  }
  return `${Math.max(1, minutes)}m`
}

export function formatDurationMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes) || minutes <= 0) {
    return "—"
  }
  const rounded = Math.round(minutes)
  if (rounded < 60) return `${rounded}m`
  const hrs = Math.floor(rounded / 60)
  const mins = rounded % 60
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`
}

export function formatSignedDelta(delta: number, suffix = ""): string {
  if (!Number.isFinite(delta) || delta === 0) return `0${suffix}`
  return delta > 0 ? `+${delta}${suffix}` : `${delta}${suffix}`
}

export function getScoreTier(score: number): {
  label: string
  tone: "emerald" | "indigo" | "amber" | "muted"
} {
  if (score >= 80) return { label: "Elite", tone: "emerald" }
  if (score >= 60) return { label: "Strong", tone: "indigo" }
  if (score >= 35) return { label: "Building", tone: "amber" }
  return { label: "Baseline", tone: "muted" }
}

export function buildRadarData(scorecard: DeepInsightsScorecard) {
  return [
    { axis: "Crowd Sync", score: scorecard.crowdSync },
    { axis: "Exploration", score: scorecard.exploration },
    { axis: "Engagement", score: scorecard.engagement },
    { axis: "Consistency", score: scorecard.consistency },
    { axis: "Curation", score: scorecard.curation },
  ]
}

export function buildDossierExportPayload(
  report: DeepInsightsReportDTO,
  username?: string | null
) {
  return {
    exportedAt: new Date().toISOString(),
    reportId: report._id,
    generatedAt: report.generatedAt,
    dj: username ?? null,
    aiStatus: report.aiStatus,
    aiModel: report.aiModel,
    window: report.window,
    synthesis: report.synthesis,
    metrics: report.metrics,
  }
}
