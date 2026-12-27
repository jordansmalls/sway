import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { apiClient } from "@/api/client"
import type { PlanId } from "@/api/types"
import { usageKeys } from "@/api/usage"

export type DeepInsightsAiStatus = "ready" | "failed" | "disabled" | "limit_reached"

export interface DeepInsightsAiAllowance {
  allowed: boolean
  feature: "deep_weekly_insight"
  plan: PlanId
  creditsRequired: number
  creditsUsed: number
  creditsLimit: number | null
  creditsRemaining: number | null
  insightsUsed: number
  insightsLimit: number | null
  insightsRemaining: number | null
  resetAt: string
  reason?: string
}

export type MomentumLabel =
  | "Surging"
  | "Growing"
  | "Steady"
  | "Cooling"
  | "Just Getting Started"

export type ResponseStyle =
  | "Instant Responder"
  | "Strategic Weaver"
  | "Slow Burn Builder"
  | "Not Enough Data"

export type ChronoProfile =
  | "Late-Night Headliner"
  | "Prime-Time Driver"
  | "Sunset Selector"
  | "Daytime Groover"
  | "Emerging Schedule"

export type ConsensusBiasLabel =
  | "Crowd-First Selector"
  | "Balanced Tastemaker"
  | "Instinct-Led Curator"
  | "Emerging Style"

export interface DeepInsightsTrackItem {
  spotifyTrackId: string
  title: string
  artist: string
  albumArtUrl?: string
  spotifyLink?: string
  requestCount: number
  playCount: number
  totalVotes: number
  roomCount: number
  releaseYear?: number | null
}

export interface DeepInsightsArtistEfficiency {
  artist: string
  requestCount: number
  playCount: number
  totalVotes: number
  playRate: number
}

export interface DeepInsightsDayBucket {
  dayIndex: number
  day: string
  roomsHosted: number
  requestsReceived: number
  requestsPlayed: number
  playRate: number
}

export interface DeepInsightsHourBucket {
  hour: number
  label: string
  requestsReceived: number
  requestsPlayed: number
}

export interface DeepInsightsSetPhase {
  phase: "warmup" | "rising" | "peak" | "closing"
  label: string
  windowLabel: string
  requestsReceived: number
  requestsPlayed: number
  requestShare: number
  playRate: number
  avgVotes: number
  averageReleaseYear: number | null
}

export interface DeepInsightsRoomHighlight {
  roomId: string
  roomName: string
  roomCode: string
  date: string
  metricValue: number
  metricLabel: string
}

export interface DeepInsightsRoomPerformance {
  roomId: string
  roomName: string
  roomCode: string
  date: string
  active: boolean
  durationMinutes: number | null
  uniqueGuests: number
  peakConcurrentGuests: number
  requestsReceived: number
  requestsPlayed: number
  playRate: number
  totalVotes: number
  votesPerRequest: number
  requestsPerHour: number | null
  energyScore: number
}

export interface DeepInsightsDecadeBucket {
  decade: string
  requestCount: number
  playCount: number
  playRate: number
  share: number
}

export interface DeepInsightsCrateGapItem {
  title: string
  artist: string
  spotifyTrackId: string
  spotifyLink?: string
  albumArtUrl?: string
  requestCount: number
  totalVotes: number
}

export interface DeepInsightsArchetype {
  id: string
  title: string
  tagline: string
  reason: string
}

export interface DeepInsightsScorecard {
  crowdSync: number
  exploration: number
  engagement: number
  consistency: number
  curation: number
  overall: number
}

export interface DeepInsightsMomentum {
  recentRooms: number
  priorRooms: number
  roomsDelta: number
  recentRequests: number
  priorRequests: number
  requestsDelta: number
  recentGuests: number
  priorGuests: number
  guestsDelta: number
  recentPlayRate: number
  priorPlayRate: number
  playRateDelta: number
  label: MomentumLabel
}

export interface DeepInsightsMetrics {
  overview: {
    roomsHosted: number
    completedRooms: number
    requestsReceived: number
    requestsPlayed: number
    requestsRejected: number
    totalVotes: number
    uniqueGuests: number
    uniqueTracks: number
    uniqueArtists: number
    hoursOfMusicPlayed: number
    playRate: number
    rejectionRate: number
    avgRequestsPerRoom: number
    avgVotesPerRequest: number
    avgGuestsPerRoom: number
    crowdParticipationRate: number
    momentum: DeepInsightsMomentum
    archetype: DeepInsightsArchetype
    scorecard: DeepInsightsScorecard
  }
  habits: {
    signatureDay: string | null
    dayOfWeek: DeepInsightsDayBucket[]
    peakHourUtc: number | null
    peakHourLabel: string | null
    chronoProfile: ChronoProfile
    hourlyCurve: DeepInsightsHourBucket[]
    decisionTiming: {
      sampleSize: number
      medianMinutesToPlay: number | null
      p75MinutesToPlay: number | null
      fastestDropMinutes: number | null
      slowestDropMinutes: number | null
      responseStyle: ResponseStyle
    }
    cadence: {
      avgDaysBetweenRooms: number | null
      currentStreakWeeks: number
      longestStreakWeeks: number
      avgRoomDurationMinutes: number | null
      longestRoomMinutes: number | null
      shortestRoomMinutes: number | null
    }
    explicitPolicy: {
      cleanRoomsCount: number
      explicitAllowedRoomsCount: number
      explicitTrackShare: number
      explicitPlayRate: number
      cleanPlayRate: number
    }
    replays: {
      replayRequestsCount: number
      multiRoomTracksCount: number
      topReplayedTracks: DeepInsightsTrackItem[]
    }
  }
  events: {
    setPhases: DeepInsightsSetPhase[]
    highlights: {
      biggestCrowdRoom: DeepInsightsRoomHighlight | null
      highestEnergyRoom: DeepInsightsRoomHighlight | null
      mostInSyncRoom: DeepInsightsRoomHighlight | null
      longestSetRoom: DeepInsightsRoomHighlight | null
    }
    roomPerformance: DeepInsightsRoomPerformance[]
  }
  experiences: {
    consensus: {
      highVoteRequestsCount: number
      highVotePlayRate: number
      singleVoteRequestsCount: number
      singleVotePlayRate: number
      biasLabel: ConsensusBiasLabel
      missedAnthems: DeepInsightsTrackItem[]
      hiddenGemsChampioned: DeepInsightsTrackItem[]
    }
    guestRetention: {
      totalUniqueVisitors: number
      returningVisitors: number
      returnRate: number
      maxRoomsByOneGuest: number
      avgDwellMinutes: number | null
      activeVotersCount: number
      avgVotesPerActiveGuest: number
      powerVotersCount: number
    }
    eraProfile: {
      listeningAge: number | null
      averageReleaseYear: number | null
      sweetSpotDecade: string | null
      comment: string | null
      decades: DeepInsightsDecadeBucket[]
    }
    signatureOpeners: DeepInsightsTrackItem[]
    signatureClosers: DeepInsightsTrackItem[]
  }
  musicDna: {
    artistConcentrationTop5: number
    oneHitArtistsShare: number
    mostReliableArtists: DeepInsightsArtistEfficiency[]
    mostSkippedArtists: DeepInsightsArtistEfficiency[]
    provenAnthems: DeepInsightsTrackItem[]
    risingDemand: DeepInsightsTrackItem[]
    crateBridge: {
      hasLibrary: boolean
      totalCrates: number
      uniqueLibraryTracks: number
      matchedRequestCount: number
      libraryOverlapRate: number
      playedInCrateRate: number
      avgCrateBpm: number | null
      dominantCamelotKey: string | null
      topCrateGenres: Array<{ genre: string; count: number }>
      crateGaps: DeepInsightsCrateGapItem[]
      tracklistCount: number
    }
  }
}

export interface DeepInsightsDiscovery {
  category: "Habits" | "Events" | "Experiences" | "Music DNA" | "Crate Strategy"
  title: string
  insight: string
  impact: "high" | "medium"
}

export interface DeepInsightsPlaybookStep {
  step: string
  rationale: string
}

export interface DeepInsightsAiSynthesis {
  headline: string
  archetypeNarrative: string
  keyDiscoveries: DeepInsightsDiscovery[]
  blindSpots: string[]
  nextSetPlaybook: DeepInsightsPlaybookStep[]
  bookingPitch: string
}

export interface DeepInsightsReportDTO {
  _id: string
  userId: string
  version: number
  generatedAt: string
  window: {
    periodStart: string | null
    periodEnd: string
    recentDays: number
    totalRoomsAnalyzed: number
    totalRequestsAnalyzed: number
    totalVotesAnalyzed: number
  }
  metrics: DeepInsightsMetrics
  aiStatus: DeepInsightsAiStatus
  aiInsight: DeepInsightsAiSynthesis | null
  synthesis: DeepInsightsAiSynthesis
  aiModel: string | null
  aiError: string | null
}

export interface DeepInsightsHistoryItem {
  _id: string
  generatedAt: string
  headline: string
  archetypeTitle: string
  overallScore: number
  roomsAnalyzed: number
  requestsAnalyzed: number
  aiStatus: DeepInsightsAiStatus
}

export interface DeepInsightsCooldownState {
  enforced: boolean
  cooldownDays: number
  canGenerate: boolean
  lastGeneratedAt: string | null
  nextAvailableAt: string | null
  remainingMs: number
}

export interface DeepInsightsOverviewResponse {
  success: true
  latestReport: DeepInsightsReportDTO | null
  history: DeepInsightsHistoryItem[]
  cooldown: DeepInsightsCooldownState
  aiConfigured: boolean
  aiAllowance?: DeepInsightsAiAllowance
}

export interface DeepInsightsSingleResponse {
  success: true
  report: DeepInsightsReportDTO
}

export interface GenerateDeepInsightsResponse {
  success: true
  report: DeepInsightsReportDTO
  cooldown: DeepInsightsCooldownState
  aiConfigured: boolean
  aiAllowance?: DeepInsightsAiAllowance
}

export const deepInsightsKeys = {
  all: (userId: string) => ["analytics", userId, "deep-insights"] as const,
  overview: (userId: string) => [...deepInsightsKeys.all(userId), "overview"] as const,
  report: (userId: string, reportId: string) =>
    [...deepInsightsKeys.all(userId), "report", reportId] as const,
}

export async function getDeepInsightsOverview(userId: string) {
  const { data } = await apiClient.get<DeepInsightsOverviewResponse>(
    `/api/analytics/${encodeURIComponent(userId)}/deep-insights`
  )
  return data
}

export async function getDeepInsightsReport(userId: string, reportId: string) {
  const { data } = await apiClient.get<DeepInsightsSingleResponse>(
    `/api/analytics/${encodeURIComponent(userId)}/deep-insights/${encodeURIComponent(reportId)}`
  )
  return data
}

export async function generateDeepInsights(userId: string) {
  const { data } = await apiClient.post<GenerateDeepInsightsResponse>(
    `/api/analytics/${encodeURIComponent(userId)}/deep-insights/generate`
  )
  return data
}

export function useDeepInsightsQuery(userId: string) {
  return useQuery({
    queryKey: deepInsightsKeys.overview(userId),
    queryFn: () => getDeepInsightsOverview(userId),
    enabled: userId.length > 0,
  })
}

export function useDeepInsightsReportQuery(userId: string, reportId: string | null) {
  return useQuery({
    queryKey: deepInsightsKeys.report(userId, reportId ?? ""),
    queryFn: () => getDeepInsightsReport(userId, reportId!),
    enabled: userId.length > 0 && Boolean(reportId),
  })
}

export function useGenerateDeepInsightsMutation(userId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: () => generateDeepInsights(userId),
    onSuccess: (response) => {
      queryClient.setQueryData<DeepInsightsOverviewResponse>(
        deepInsightsKeys.overview(userId),
        (prev) => {
          const newHistoryItem: DeepInsightsHistoryItem = {
            _id: response.report._id,
            generatedAt: response.report.generatedAt,
            headline: response.report.synthesis.headline,
            archetypeTitle: response.report.metrics.overview.archetype.title,
            overallScore: response.report.metrics.overview.scorecard.overall,
            roomsAnalyzed: response.report.window.totalRoomsAnalyzed,
            requestsAnalyzed: response.report.window.totalRequestsAnalyzed,
            aiStatus: response.report.aiStatus,
          }
          const existingHistory = prev?.history ?? []
          const deduped = [
            newHistoryItem,
            ...existingHistory.filter((item) => item._id !== newHistoryItem._id),
          ].slice(0, 16)

          return {
            success: true,
            latestReport: response.report,
            history: deduped,
            cooldown: response.cooldown,
            aiConfigured: response.aiConfigured,
            aiAllowance: response.aiAllowance ?? prev?.aiAllowance,
          }
        }
      )
      queryClient.setQueryData<DeepInsightsSingleResponse>(
        deepInsightsKeys.report(userId, response.report._id),
        { success: true, report: response.report }
      )
      // Refresh sidebar & /usage depleting bars immediately after generating.
      void queryClient.invalidateQueries({ queryKey: usageKeys.all })
    },
  })
}
