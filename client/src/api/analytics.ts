import { useQuery } from "@tanstack/react-query"

import { apiClient } from "@/api/client"

type TotalRoomsHostedResponse = {
  success: true
  roomsHosted: number
}

type TotalRequestsReceivedResponse = {
  success: true
  requestsReceived: number
}

type TotalRequestsPlayedResponse = {
  success: true
  requestsPlayed: number
}

type MostPlayedArtistsResponse = {
  success: true
  artists: AnalyticsArtist[]
}

type AnalyticsSongsResponse = {
  success: true
  songs: AnalyticsSong[]
}

export type RecommendationSource = "personal" | "global" | "popular"

export type RecommendedTrack = {
  spotifyTrackId: string
  title: string
  artist: string
  albumArtUrl?: string
  spotifyLink?: string
  // Undefined for tracks Sway has no stored flag for (legacy requests, curated fallback)
  explicit?: boolean
  playCount: number
}

type RecommendedTracksResponse = {
  success: true
  source: RecommendationSource
  tracks: RecommendedTrack[]
}

type GlobalTopItemsResponse<T> = {
  success: true
  cached: boolean
  data: T[]
}

type GlobalRequestsResponse = {
  success: true
  message: string
  totalRequests: number
}

type GlobalRoomsResponse = {
  success: true
  message: string
  totalRooms: number
}

export type AnalyticsArtist = {
  artist: string
  playCount: number
}

export type AnalyticsSong = {
  spotifyTrackId: string
  title: string
  artist: string
  albumArtUrl: string
  spotifyLink: string
  spotifyURI: string
  explicit?: boolean
  requestCount: number
  playCount: number
  totalVotes: number
  latestRequestedAt: string
  latestPlayedAt: string | null
}

export type AnalyticsCrateOverlap = {
  hasLibrary: boolean
  matchedPlayedCount: number
  totalPlayedCount: number
  percentage: number | null
}

export type AnalyticsTotals = {
  roomsHosted: number
  requestsReceived: number
  requestsPlayed: number
  totalDurationMs?: number
  totalMinutesPlayed?: number
  trackedPlayedCount?: number
  crateOverlap?: AnalyticsCrateOverlap
}

export function formatAnalyticsPlaytime(
  totals?: Pick<AnalyticsTotals, "totalMinutesPlayed" | "totalDurationMs">
): string {
  const durationMs =
    typeof totals?.totalDurationMs === "number" &&
    Number.isFinite(totals.totalDurationMs) &&
    totals.totalDurationMs > 0
      ? totals.totalDurationMs
      : 0

  const rawMinutes =
    typeof totals?.totalMinutesPlayed === "number" &&
    Number.isFinite(totals.totalMinutesPlayed) &&
    totals.totalMinutesPlayed > 0
      ? totals.totalMinutesPlayed
      : durationMs > 0
        ? Math.round(durationMs / 60_000)
        : 0

  if (rawMinutes <= 0) {
    return durationMs > 0 ? "< 1 min" : "0 min"
  }

  const roundedMinutes = Math.round(rawMinutes)
  if (roundedMinutes < 60) {
    return `${roundedMinutes} min`
  }

  const hours = Math.floor(roundedMinutes / 60)
  const remainingMinutes = roundedMinutes % 60
  return remainingMinutes > 0 ? `${hours}h ${remainingMinutes}m` : `${hours}h`
}

export type AnalyticsSummaryResponse = {
  success: true
  totals: AnalyticsTotals
  mostPlayedArtists: AnalyticsArtist[]
  mostRequestedSongs: AnalyticsSong[]
  mostPlayedSongs: AnalyticsSong[]
  mostUpvotedSongs: AnalyticsSong[]
}

export type RequestActivityRange = "7d" | "30d" | "90d" | "6m" | "1y" | "all"

export type RequestActivityPoint = {
  date: string
  requestsReceived: number
  requestsPlayed: number
}

type RequestActivityResponse = {
  success: true
  range: RequestActivityRange
  interval: "day" | "week" | "month"
  data: RequestActivityPoint[]
}

export type AttendanceSummary = {
  totalUniqueGuests: number
  averageGuestsPerRoom: number
  highestPeakConcurrent: number
  engagementRate: number
  requestsPerGuest: number
  trackedRooms: number
}

export type RoomAttendancePoint = {
  _id: string
  roomName: string
  roomCode: string
  active: boolean
  createdAt: string
  liveGuests: number
  uniqueGuests: number
  peakConcurrentGuests: number
  requestsReceived: number
  requestsPlayed: number
  totalVotes: number
  engagedGuests: number
  requestsPerGuest: number
}

export type AttendanceAnalyticsResponse = {
  success: true
  summary: AttendanceSummary
  rooms: RoomAttendancePoint[]
}

export type GlobalTrack = {
  _id?: string | { title?: string; artist?: string; spotifyTrackId?: string }
  spotifyTrackId?: string
  title?: string
  name?: string
  artist?: string
  albumArtUrl?: string
  spotifyLink?: string
  requestCount?: number
  playCount?: number
  totalVotes?: number
  latestRequestedAt?: string
  latestPlayedAt?: string | null
  totalRequests?: number
  totalSongRequests?: number
  count?: number
}

export type GlobalArtist = {
  _id?: string
  artist?: string
  name?: string
  requestCount?: number
  totalVotes?: number
  totalRequests?: number
  totalSongRequests?: number
  count?: number
}

export type GlobalTotals = {
  totalRequests: number
  totalRooms: number
}

export const analyticsKeys = {
  all: ["analytics"] as const,
  global: () => [...analyticsKeys.all, "global"] as const,
  globalTracks: () => [...analyticsKeys.global(), "tracks"] as const,
  globalPlayedTracks: () => [...analyticsKeys.global(), "tracks", "played"] as const,
  globalArtists: () => [...analyticsKeys.global(), "artists"] as const,
  globalRequests: () => [...analyticsKeys.global(), "requests"] as const,
  globalRooms: () => [...analyticsKeys.global(), "rooms"] as const,
  globalTotals: () => [...analyticsKeys.global(), "totals"] as const,
  byUser: (userId: string) => [...analyticsKeys.all, userId] as const,
  summary: (userId: string) => [...analyticsKeys.byUser(userId), "summary"] as const,
  totalRoomsHosted: (userId: string) =>
    [...analyticsKeys.byUser(userId), "total-rooms-hosted"] as const,
  totalRequestsReceived: (userId: string) =>
    [...analyticsKeys.byUser(userId), "total-requests-received"] as const,
  totalRequestsPlayed: (userId: string) =>
    [...analyticsKeys.byUser(userId), "total-requests-played"] as const,
  totals: (userId: string) => [...analyticsKeys.byUser(userId), "totals"] as const,
  requestActivity: (userId: string, range: RequestActivityRange) =>
    [...analyticsKeys.byUser(userId), "request-activity", range] as const,
  attendance: (userId: string) =>
    [...analyticsKeys.byUser(userId), "attendance"] as const,
  mostPlayedArtists: (userId: string) =>
    [...analyticsKeys.byUser(userId), "most-played-artists"] as const,
  mostRequestedSongs: (userId: string) =>
    [...analyticsKeys.byUser(userId), "most-requested-songs"] as const,
  mostPlayedSongs: (userId: string) =>
    [...analyticsKeys.byUser(userId), "most-played-songs"] as const,
  mostUpvotedSongs: (userId: string) =>
    [...analyticsKeys.byUser(userId), "most-upvoted-songs"] as const,
  recommendedTracks: (userId: string) =>
    [...analyticsKeys.byUser(userId), "recommended-tracks"] as const,
}

function analyticsPath(userId: string, endpoint: string) {
  return `/api/analytics/${encodeURIComponent(userId)}/${endpoint}`
}

export async function getGlobalTracks() {
  const { data } =
    await apiClient.get<GlobalTopItemsResponse<GlobalTrack>>(
      "/api/global/tracks"
    )
  return data
}

export async function getGlobalPlayedTracks() {
  const { data } = await apiClient.get<GlobalTopItemsResponse<GlobalTrack>>(
    "/api/global/tracks/played"
  )
  return data
}

export async function getGlobalArtists() {
  const { data } =
    await apiClient.get<GlobalTopItemsResponse<GlobalArtist>>(
      "/api/global/artists"
    )
  return data
}

export async function getGlobalRequests() {
  const { data } =
    await apiClient.get<GlobalRequestsResponse>("/api/global/requests")
  return data
}

export async function getGlobalRooms() {
  const { data } =
    await apiClient.get<GlobalRoomsResponse>("/api/global/rooms")
  return data
}

export async function getGlobalTotals(): Promise<GlobalTotals> {
  const [requests, rooms] = await Promise.all([
    getGlobalRequests(),
    getGlobalRooms(),
  ])

  return {
    totalRequests: requests.totalRequests,
    totalRooms: rooms.totalRooms,
  }
}

export async function getAnalyticsSummary(
  userId: string
): Promise<AnalyticsSummaryResponse> {
  const { data } = await apiClient.get<AnalyticsSummaryResponse>(
    analyticsPath(userId, "summary")
  )
  return data
}

export async function getTotalRoomsHosted(userId: string) {
  const { data } = await apiClient.get<TotalRoomsHostedResponse>(
    analyticsPath(userId, "total-rooms-hosted")
  )
  return data
}

export async function getTotalRequestsReceived(userId: string) {
  const { data } = await apiClient.get<TotalRequestsReceivedResponse>(
    analyticsPath(userId, "total-requests-received")
  )
  return data
}

export async function getTotalRequestsPlayed(userId: string) {
  const { data } = await apiClient.get<TotalRequestsPlayedResponse>(
    analyticsPath(userId, "total-requests-played")
  )
  return data
}

export async function getAnalyticsTotals(
  userId: string
): Promise<AnalyticsTotals> {
  const [roomsHosted, requestsReceived, requestsPlayed] = await Promise.all([
    getTotalRoomsHosted(userId),
    getTotalRequestsReceived(userId),
    getTotalRequestsPlayed(userId),
  ])

  return {
    roomsHosted: roomsHosted.roomsHosted,
    requestsReceived: requestsReceived.requestsReceived,
    requestsPlayed: requestsPlayed.requestsPlayed,
  }
}

export async function getRequestActivity(
  userId: string,
  range: RequestActivityRange = "30d"
) {
  const { data } = await apiClient.get<RequestActivityResponse>(
    analyticsPath(userId, "request-activity"),
    { params: { range } }
  )
  return data
}

export async function getAttendanceAnalytics(userId: string) {
  const { data } = await apiClient.get<AttendanceAnalyticsResponse>(
    analyticsPath(userId, "attendance")
  )
  return data
}

export async function getMostPlayedArtists(userId: string) {
  const { data } = await apiClient.get<MostPlayedArtistsResponse>(
    analyticsPath(userId, "most-played-artists")
  )
  return data
}

export async function getMostRequestedSongs(userId: string) {
  const { data } = await apiClient.get<AnalyticsSongsResponse>(
    analyticsPath(userId, "most-requested-songs")
  )
  return data
}

export async function getMostPlayedSongs(userId: string) {
  const { data } = await apiClient.get<AnalyticsSongsResponse>(
    analyticsPath(userId, "most-played-songs")
  )
  return data
}

export async function getMostUpvotedSongs(userId: string) {
  const { data } = await apiClient.get<AnalyticsSongsResponse>(
    analyticsPath(userId, "most-upvoted-songs")
  )
  return data
}

export async function getRecommendedTracks(userId: string) {
  const { data } = await apiClient.get<RecommendedTracksResponse>(
    analyticsPath(userId, "recommended-tracks")
  )
  return data
}

export function useAnalyticsSummaryQuery(userId: string) {
  return useQuery({
    queryKey: analyticsKeys.summary(userId),
    queryFn: () => getAnalyticsSummary(userId),
    enabled: userId.length > 0,
  })
}

export function useTotalRoomsHostedQuery(userId: string) {
  return useQuery({
    queryKey: analyticsKeys.totalRoomsHosted(userId),
    queryFn: () => getTotalRoomsHosted(userId),
    enabled: userId.length > 0,
  })
}

export function useGlobalTracksQuery() {
  return useQuery({
    queryKey: analyticsKeys.globalTracks(),
    queryFn: getGlobalTracks,
  })
}

export function useGlobalPlayedTracksQuery() {
  return useQuery({
    queryKey: analyticsKeys.globalPlayedTracks(),
    queryFn: getGlobalPlayedTracks,
  })
}

export function useGlobalArtistsQuery() {
  return useQuery({
    queryKey: analyticsKeys.globalArtists(),
    queryFn: getGlobalArtists,
  })
}

export function useGlobalRequestsQuery() {
  return useQuery({
    queryKey: analyticsKeys.globalRequests(),
    queryFn: getGlobalRequests,
  })
}

export function useGlobalRoomsQuery() {
  return useQuery({
    queryKey: analyticsKeys.globalRooms(),
    queryFn: getGlobalRooms,
  })
}

export function useGlobalTotalsQuery() {
  return useQuery({
    queryKey: analyticsKeys.globalTotals(),
    queryFn: getGlobalTotals,
  })
}

export function useTotalRequestsReceivedQuery(userId: string) {
  return useQuery({
    queryKey: analyticsKeys.totalRequestsReceived(userId),
    queryFn: () => getTotalRequestsReceived(userId),
    enabled: userId.length > 0,
  })
}

export function useTotalRequestsPlayedQuery(userId: string) {
  return useQuery({
    queryKey: analyticsKeys.totalRequestsPlayed(userId),
    queryFn: () => getTotalRequestsPlayed(userId),
    enabled: userId.length > 0,
  })
}

export function useAnalyticsTotalsQuery(userId: string) {
  return useQuery({
    queryKey: analyticsKeys.totals(userId),
    queryFn: () => getAnalyticsTotals(userId),
    enabled: userId.length > 0,
  })
}

export function useRequestActivityQuery(
  userId: string,
  range: RequestActivityRange = "30d"
) {
  return useQuery({
    queryKey: analyticsKeys.requestActivity(userId, range),
    queryFn: () => getRequestActivity(userId, range),
    enabled: userId.length > 0,
  })
}

export function useAttendanceAnalyticsQuery(userId: string) {
  return useQuery({
    queryKey: analyticsKeys.attendance(userId),
    queryFn: () => getAttendanceAnalytics(userId),
    enabled: userId.length > 0,
  })
}

export function useMostPlayedArtistsQuery(userId: string) {
  return useQuery({
    queryKey: analyticsKeys.mostPlayedArtists(userId),
    queryFn: () => getMostPlayedArtists(userId),
    enabled: userId.length > 0,
  })
}

export function useMostRequestedSongsQuery(userId: string) {
  return useQuery({
    queryKey: analyticsKeys.mostRequestedSongs(userId),
    queryFn: () => getMostRequestedSongs(userId),
    enabled: userId.length > 0,
  })
}

export function useMostPlayedSongsQuery(userId: string) {
  return useQuery({
    queryKey: analyticsKeys.mostPlayedSongs(userId),
    queryFn: () => getMostPlayedSongs(userId),
    enabled: userId.length > 0,
  })
}

export function useMostUpvotedSongsQuery(userId: string) {
  return useQuery({
    queryKey: analyticsKeys.mostUpvotedSongs(userId),
    queryFn: () => getMostUpvotedSongs(userId),
    enabled: userId.length > 0,
  })
}

export function useRecommendedTracksQuery(userId: string) {
  return useQuery({
    queryKey: analyticsKeys.recommendedTracks(userId),
    queryFn: () => getRecommendedTracks(userId),
    enabled: userId.length > 0,
  })
}
