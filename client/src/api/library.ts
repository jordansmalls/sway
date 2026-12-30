import { useMemo } from "react"
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query"

import { analyticsKeys } from "@/api/analytics"
import { apiClient } from "@/api/client"
import type { SongRequest } from "@/api/types"

export type LibraryImportSource =
  | "serato"
  | "rekordbox"
  | "virtualdj"
  | "csv"
  | "m3u"
  | "mixed"
  | "tracklist"

export type CrateSource =
  | "serato_crate"
  | "serato_library"
  | "rekordbox_playlist"
  | "rekordbox_library"
  | "rekordbox_xml"
  | "virtualdj_crate"
  | "virtualdj_library"
  | "csv"
  | "m3u"
  | "tracklist"

export interface ImportedTrackInput {
  title: string
  artist?: string
  album?: string | null
  genre?: string | null
  bpm?: number | null
  musicalKey?: string | null
  camelotKey?: string | null
  year?: number | null
  durationSeconds?: number | null
  label?: string | null
  remixer?: string | null
  comment?: string | null
  grouping?: string | null
  fileExtension?: string | null
  sourcePathHash?: string | null
  addedAt?: string | null
}

export interface ImportedCrateInput {
  name: string
  parentPath?: string[]
  source?: CrateSource
  sourceFileName?: string | null
  tracks: ImportedTrackInput[]
}

export interface LibraryImportPayload {
  source?: LibraryImportSource
  replaceExisting?: boolean
  skippedAudioFiles?: number
  fileNames?: string[]
  crates: ImportedCrateInput[]
}

export interface BpmRange {
  min: number
  max: number
}

export interface GenreCount {
  genre: string
  count: number
  percentage?: number
}

export interface KeyCount {
  key: string
  count: number
}

export interface ArtistSummary {
  artist: string
  count?: number
  trackCount?: number
  crateCount?: number
}

export interface LibraryImportRecord {
  _id: string
  source: LibraryImportSource
  status: "scanning" | "completed" | "failed"
  replaceExisting: boolean
  fileNames: string[]
  crateCount: number
  trackCount: number
  uniqueTrackCount: number
  connectionCount: number
  skippedAudioFiles: number
  importedAt: string
  summary?: {
    topGenres: Array<{ genre: string; count: number }>
    topArtists: Array<{ artist: string; count: number }>
    avgBpm: number | null
    bpmRange: BpmRange | null
  }
}

export interface LibraryCrateSummary {
  _id: string
  name: string
  slug: string
  parentPath: string[]
  source: CrateSource
  sourceFileName: string | null
  trackCount: number
  uniqueTrackCount: number
  avgBpm: number | null
  bpmRange: BpmRange | null
  topGenres: Array<{ genre: string; count: number }>
  topKeys: Array<{ key: string; count: number }>
  topArtists: Array<{ artist: string; count: number }>
  importedAt: string
}

export interface CrateTrackItem {
  _id: string
  position: number
  fingerprint: string
  title: string
  artist: string
  album: string | null
  genre: string | null
  bpm: number | null
  musicalKey: string | null
  camelotKey: string | null
  year: number | null
  durationSeconds: number | null
  label: string | null
  remixer: string | null
  fileExtension: string | null
}

export interface BridgeTrackItem {
  fingerprint: string
  title: string
  artist: string
  genre: string | null
  bpm: number | null
  camelotKey: string | null
  crateCount: number
  crateNames: string[]
}

export interface ConnectionTrackRef {
  fingerprint: string
  title: string
  artist: string
  genre: string | null
  bpm: number | null
  camelotKey: string | null
}

export interface TrackConnectionItem {
  pairKey: string
  trackA: ConnectionTrackRef
  trackB: ConnectionTrackRef
  sharedCrateCount: number
  weight: number
}

export interface BpmBucket {
  bucket: string
  min: number
  max: number | null
  count: number
}

export interface DecadeBucket {
  decade: string
  count: number
}

export interface LibraryTrends {
  overview: {
    totalCrates: number
    totalTracks: number
    uniqueTracks: number
    totalConnections: number
    avgBpm: number | null
    bpmRange: BpmRange | null
    lastImportedAt: string | null
    importCount: number
  }
  topGenres: Array<{ genre: string; count: number; percentage: number }>
  topArtists: Array<{ artist: string; trackCount: number; crateCount: number }>
  bpmDistribution: BpmBucket[]
  keyDistribution: Array<{ camelotKey: string; count: number }>
  decadeDistribution: DecadeBucket[]
  bridgeTracks: BridgeTrackItem[]
  topConnections: TrackConnectionItem[]
  recentImports: LibraryImportRecord[]
}

export interface LibraryMatchTrackQuery {
  id: string
  title: string
  artist: string
}

export interface LibraryMatchAnchorTrack {
  title: string
  artist: string
  bpm?: number | null
  key?: string | null
  camelotKey?: string | null
}

export type LibraryMixBridgeSuggestion = {
  title: string
  artist: string
  bpm: number | null
  camelotKey: string | null
  sharedCrateCount: number
  reason: string
}

export type LibraryMixFit = {
  bpmDelta: number | null
  effectiveBpmDelta?: number | null
  bpmPercentDelta?: number | null
  bpmRelation?: "direct" | "half_time" | "double_time" | null
  camelotCompatibility:
    | "exact"
    | "adjacent"
    | "relative"
    | "energy_boost"
    | "clash"
    | "unknown"
  sharedCrateCount: number
  score: number | null
  isMixableNow?: boolean
  bridgeSuggestions?: LibraryMixBridgeSuggestion[]
}

export interface LibraryMatchEntry {
  inCrate: boolean
  bpm: number | null
  camelotKey: string | null
  musicalKey: string | null
  genre: string | null
  crateNames: string[]
  mixFit?: LibraryMixFit
}

export type LibraryMatchItem = LibraryMatchEntry

export interface LibraryMatchResponse {
  success: true
  hasLibrary: boolean
  matches: Record<string, LibraryMatchEntry>
}

export interface LibraryImportResponse {
  success: true
  import: LibraryImportRecord
  crates: LibraryCrateSummary[]
  trends: LibraryTrends
}

export interface LibraryTrendsResponse {
  success: true
  trends: LibraryTrends
}

export interface LibraryCratesResponse {
  success: true
  crates: LibraryCrateSummary[]
}

export interface LibraryCrateDetailResponse {
  success: true
  crate: LibraryCrateSummary
  tracks: CrateTrackItem[]
  pagination: {
    page: number
    limit: number
    total: number
    totalPages: number
  }
}

export interface DeleteCrateResponse {
  success: true
  deletedCrateId: string
}

export interface ClearLibraryResponse {
  success: true
  deletedCrates: number
  deletedTracks: number
  deletedConnections: number
}

export const libraryKeys = {
  all: ["library"] as const,
  trends: () => [...libraryKeys.all, "trends"] as const,
  crates: (q?: string) => [...libraryKeys.all, "crates", q ?? ""] as const,
  crateDetail: (
    crateId: string,
    params?: { page?: number; limit?: number; q?: string }
  ) =>
    [
      ...libraryKeys.all,
      "crate",
      crateId,
      params?.page ?? 1,
      params?.limit ?? 50,
      params?.q ?? "",
    ] as const,
  matchAll: () => [...libraryKeys.all, "match"] as const,
  matchCache: (anchorKey?: string) =>
    anchorKey
      ? ([...libraryKeys.all, "match", "cache", anchorKey] as const)
      : ([...libraryKeys.all, "match", "cache"] as const),
  match: (trackSignature: string, anchorKey?: string) =>
    anchorKey
      ? ([...libraryKeys.all, "match", "batch", anchorKey, trackSignature] as const)
      : ([...libraryKeys.all, "match", "batch", trackSignature] as const),
}

export async function importLibrary(
  payload: LibraryImportPayload
): Promise<LibraryImportResponse> {
  const { data } = await apiClient.post<LibraryImportResponse>(
    "/api/library/import",
    payload
  )
  return data
}

export async function getLibraryTrends(): Promise<LibraryTrendsResponse> {
  const { data } = await apiClient.get<LibraryTrendsResponse>(
    "/api/library/trends"
  )
  return data
}

export async function getLibraryCrates(
  q?: string
): Promise<LibraryCratesResponse> {
  const { data } = await apiClient.get<LibraryCratesResponse>(
    "/api/library/crates",
    q ? { params: { q } } : undefined
  )
  return data
}

export async function getLibraryCrateDetail(
  crateId: string,
  params?: { page?: number; limit?: number; q?: string }
): Promise<LibraryCrateDetailResponse> {
  const { data } = await apiClient.get<LibraryCrateDetailResponse>(
    `/api/library/crates/${encodeURIComponent(crateId)}`,
    params ? { params } : undefined
  )
  return data
}

export async function matchLibraryTracks(
  tracks: LibraryMatchTrackQuery[],
  anchorTrack?: LibraryMatchAnchorTrack | null
): Promise<LibraryMatchResponse> {
  const payload: {
    tracks: LibraryMatchTrackQuery[]
    anchorTrack?: LibraryMatchAnchorTrack & { includeMixRadar: true }
  } = { tracks }

  if (anchorTrack && anchorTrack.title.trim()) {
    payload.anchorTrack = { ...anchorTrack, includeMixRadar: true }
  }

  const { data } = await apiClient.post<LibraryMatchResponse>(
    "/api/library/match",
    payload
  )
  return data
}

export async function deleteLibraryCrate(
  crateId: string
): Promise<DeleteCrateResponse> {
  const { data } = await apiClient.delete<DeleteCrateResponse>(
    `/api/library/crates/${encodeURIComponent(crateId)}`
  )
  return data
}

export async function clearLibrary(): Promise<ClearLibraryResponse> {
  const { data } = await apiClient.delete<ClearLibraryResponse>("/api/library")
  return data
}

export function useLibraryTrendsQuery(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: libraryKeys.trends(),
    queryFn: getLibraryTrends,
    enabled: options?.enabled ?? true,
  })
}

export function useLibraryCratesQuery(
  q?: string,
  options?: { enabled?: boolean }
) {
  return useQuery({
    queryKey: libraryKeys.crates(q),
    queryFn: () => getLibraryCrates(q),
    enabled: options?.enabled ?? true,
  })
}

export function useLibraryCrateDetailQuery(
  crateId: string,
  params?: { page?: number; limit?: number; q?: string },
  options?: { enabled?: boolean }
) {
  return useQuery({
    queryKey: libraryKeys.crateDetail(crateId, params),
    queryFn: () => getLibraryCrateDetail(crateId, params),
    enabled: crateId.length > 0 && (options?.enabled ?? true),
  })
}

const MAX_LIBRARY_MATCH_BATCH_SIZE = 100

const EMPTY_LIBRARY_MATCH_ENTRY: LibraryMatchEntry = {
  inCrate: false,
  bpm: null,
  camelotKey: null,
  musicalKey: null,
  genre: null,
  crateNames: [],
}

export interface LibraryMatchCacheState {
  hasLibrary: boolean | null
  entries: Record<string, LibraryMatchEntry>
}

const libraryMatchCacheVersions = new WeakMap<QueryClient, number>()

function getLibraryMatchCacheVersion(queryClient: QueryClient): number {
  return libraryMatchCacheVersions.get(queryClient) ?? 0
}

function bumpLibraryMatchCacheVersion(queryClient: QueryClient): number {
  const next = getLibraryMatchCacheVersion(queryClient) + 1
  libraryMatchCacheVersions.set(queryClient, next)
  return next
}

export function getLibraryMatchTrackKey(
  track: Pick<LibraryMatchTrackQuery, "title" | "artist">
): string {
  const normalizedTitle = track.title.trim().toLowerCase()
  const normalizedArtist = (track.artist || "").trim().toLowerCase()
  return `${normalizedTitle}::${normalizedArtist}`
}

export function getLibraryMatchAnchorKey(
  anchorTrack?: LibraryMatchAnchorTrack | null
): string | undefined {
  if (!anchorTrack || !anchorTrack.title.trim()) {
    return undefined
  }
  return getLibraryMatchTrackKey(anchorTrack)
}

export function readLibraryMatchCache(
  queryClient: QueryClient,
  anchorTrack?: LibraryMatchAnchorTrack | null
): LibraryMatchCacheState {
  const anchorKey = getLibraryMatchAnchorKey(anchorTrack)
  const state = queryClient.getQueryState<LibraryMatchCacheState>(
    libraryKeys.matchCache(anchorKey)
  )
  if (state && !state.isInvalidated && state.data) {
    return state.data
  }
  if (anchorKey) {
    const baseState = queryClient.getQueryState<LibraryMatchCacheState>(
      libraryKeys.matchCache()
    )
    if (
      baseState &&
      !baseState.isInvalidated &&
      baseState.data?.hasLibrary === false
    ) {
      return { hasLibrary: false, entries: {} }
    }
  }
  return { hasLibrary: null, entries: {} }
}

function writeLibraryMatchCache(
  queryClient: QueryClient,
  nextState: LibraryMatchCacheState,
  anchorKey?: string
) {
  const cacheKey = libraryKeys.matchCache(anchorKey)
  queryClient.setQueryDefaults(cacheKey, { gcTime: Infinity })
  queryClient.setQueryData<LibraryMatchCacheState>(cacheKey, nextState)
  if (nextState.hasLibrary === false && anchorKey) {
    const baseKey = libraryKeys.matchCache()
    queryClient.setQueryDefaults(baseKey, { gcTime: Infinity })
    queryClient.setQueryData<LibraryMatchCacheState>(baseKey, {
      hasLibrary: false,
      entries: {},
    })
  }
}

export function invalidateLibraryMatchCache(queryClient: QueryClient) {
  bumpLibraryMatchCacheVersion(queryClient)
  queryClient.removeQueries({
    queryKey: libraryKeys.matchCache(),
    exact: false,
  })
  queryClient.removeQueries({
    queryKey: libraryKeys.matchAll(),
    type: "inactive",
  })
  queryClient.invalidateQueries({
    queryKey: libraryKeys.matchAll(),
    type: "active",
  })
}

export function getPartialCachedLibraryMatchResponse(
  queryClient: QueryClient,
  tracks: LibraryMatchTrackQuery[],
  anchorTrack?: LibraryMatchAnchorTrack | null
): LibraryMatchResponse | undefined {
  if (tracks.length === 0) {
    return undefined
  }

  const cache = readLibraryMatchCache(queryClient, anchorTrack)
  if (cache.hasLibrary === false) {
    return {
      success: true,
      hasLibrary: false,
      matches: {},
    }
  }

  if (cache.hasLibrary !== true) {
    return undefined
  }

  const matches: Record<string, LibraryMatchEntry> = {}
  let matchedCount = 0

  for (const track of tracks) {
    const key = getLibraryMatchTrackKey(track)
    if (Object.prototype.hasOwnProperty.call(cache.entries, key)) {
      matches[track.id] = cache.entries[key]
      matchedCount += 1
    }
  }

  if (matchedCount === 0) {
    return undefined
  }

  return {
    success: true,
    hasLibrary: true,
    matches,
  }
}

function buildMatchesForTracks(
  tracks: LibraryMatchTrackQuery[],
  entries: Record<string, LibraryMatchEntry>
): Record<string, LibraryMatchEntry> {
  const matches: Record<string, LibraryMatchEntry> = {}
  for (const track of tracks) {
    const key = getLibraryMatchTrackKey(track)
    matches[track.id] = Object.prototype.hasOwnProperty.call(entries, key)
      ? entries[key]
      : EMPTY_LIBRARY_MATCH_ENTRY
  }
  return matches
}

export async function fetchIncrementalLibraryMatches(
  queryClient: QueryClient,
  tracks: LibraryMatchTrackQuery[],
  fetcher: (
    batch: LibraryMatchTrackQuery[],
    anchorTrack?: LibraryMatchAnchorTrack | null
  ) => Promise<LibraryMatchResponse> = matchLibraryTracks,
  anchorTrack?: LibraryMatchAnchorTrack | null
): Promise<LibraryMatchResponse> {
  const anchorKey = getLibraryMatchAnchorKey(anchorTrack)
  const effectiveAnchor = anchorKey ? anchorTrack : undefined
  const initialCache = readLibraryMatchCache(queryClient, effectiveAnchor)

  if (tracks.length === 0) {
    return {
      success: true,
      hasLibrary: initialCache.hasLibrary === true,
      matches: {},
    }
  }

  if (initialCache.hasLibrary === false) {
    return {
      success: true,
      hasLibrary: false,
      matches: {},
    }
  }

  const uncachedTracks: LibraryMatchTrackQuery[] = []
  const seenUncachedKeys = new Set<string>()

  for (const track of tracks) {
    const key = getLibraryMatchTrackKey(track)
    const isCached =
      initialCache.hasLibrary === true &&
      Object.prototype.hasOwnProperty.call(initialCache.entries, key)
    if (!isCached && !seenUncachedKeys.has(key)) {
      seenUncachedKeys.add(key)
      uncachedTracks.push(track)
    }
  }

  if (uncachedTracks.length === 0 && initialCache.hasLibrary === true) {
    return {
      success: true,
      hasLibrary: true,
      matches: buildMatchesForTracks(tracks, initialCache.entries),
    }
  }

  const startVersion = getLibraryMatchCacheVersion(queryClient)
  const fetchedEntries: Record<string, LibraryMatchEntry> = {}

  for (
    let offset = 0;
    offset < uncachedTracks.length;
    offset += MAX_LIBRARY_MATCH_BATCH_SIZE
  ) {
    const batch = uncachedTracks.slice(
      offset,
      offset + MAX_LIBRARY_MATCH_BATCH_SIZE
    )
    const response = effectiveAnchor
      ? await fetcher(batch, effectiveAnchor)
      : await fetcher(batch)

    if (!response.hasLibrary) {
      if (getLibraryMatchCacheVersion(queryClient) === startVersion) {
        writeLibraryMatchCache(
          queryClient,
          {
            hasLibrary: false,
            entries: {},
          },
          anchorKey
        )
      }
      return {
        success: true,
        hasLibrary: false,
        matches: {},
      }
    }

    for (const track of batch) {
      const key = getLibraryMatchTrackKey(track)
      fetchedEntries[key] =
        response.matches[track.id] ?? EMPTY_LIBRARY_MATCH_ENTRY
    }
  }

  const latestCache = readLibraryMatchCache(queryClient, effectiveAnchor)
  const mergedEntries: Record<string, LibraryMatchEntry> = {
    ...(latestCache.hasLibrary === true ? latestCache.entries : {}),
    ...fetchedEntries,
  }

  if (getLibraryMatchCacheVersion(queryClient) === startVersion) {
    writeLibraryMatchCache(
      queryClient,
      {
        hasLibrary: true,
        entries: mergedEntries,
      },
      anchorKey
    )
  }

  return {
    success: true,
    hasLibrary: true,
    matches: buildMatchesForTracks(tracks, mergedEntries),
  }
}

export interface UseLibraryMatchQueryOptions {
  enabled?: boolean
  anchorTrack?: LibraryMatchAnchorTrack | null
}

export function useLibraryMatchQuery(
  tracks: LibraryMatchTrackQuery[],
  optionsOrEnabled?: UseLibraryMatchQueryOptions | boolean,
  anchorTrackArg?: LibraryMatchAnchorTrack | null
) {
  const queryClient = useQueryClient()
  const enabledOption =
    typeof optionsOrEnabled === "boolean"
      ? optionsOrEnabled
      : optionsOrEnabled?.enabled
  const anchorTrack =
    typeof optionsOrEnabled === "boolean"
      ? anchorTrackArg
      : (optionsOrEnabled?.anchorTrack ?? anchorTrackArg)
  const enabled = tracks.length > 0 && enabledOption !== false

  const anchorKey = getLibraryMatchAnchorKey(anchorTrack)

  const trackSignature = useMemo(
    () =>
      tracks
        .map((t) => `${t.id}:${getLibraryMatchTrackKey(t)}`)
        .sort()
        .join("|"),
    [tracks]
  )

  return useQuery({
    queryKey: libraryKeys.match(trackSignature, anchorKey),
    queryFn: () =>
      fetchIncrementalLibraryMatches(
        queryClient,
        tracks,
        matchLibraryTracks,
        anchorTrack
      ),
    enabled,
    staleTime: 1000 * 60 * 5,
    placeholderData: () =>
      enabled
        ? getPartialCachedLibraryMatchResponse(queryClient, tracks, anchorTrack)
        : undefined,
  })
}

export const HIGH_VOTE_THRESHOLD = 3
export const HIGH_VOTE_FALLBACK_THRESHOLD = 2

export interface AdminQueueFilters {
  mixableNow: boolean
  inCrates: boolean
  highVotes: boolean
  boothFlagged: boolean
}

export const DEFAULT_ADMIN_QUEUE_FILTERS: AdminQueueFilters = {
  mixableNow: false,
  inCrates: false,
  highVotes: false,
  boothFlagged: false,
}

export function hasActiveAdminQueueFilters(
  filters: AdminQueueFilters
): boolean {
  return (
    filters.mixableNow ||
    filters.inCrates ||
    filters.highVotes ||
    filters.boothFlagged
  )
}

export function getEffectiveHighVoteThreshold(
  requests: ReadonlyArray<Pick<SongRequest, "votes">>
): number {
  let hasPrimary = false
  let hasFallback = false
  for (const request of requests) {
    if (request.votes >= HIGH_VOTE_THRESHOLD) {
      hasPrimary = true
      break
    }
    if (request.votes >= HIGH_VOTE_FALLBACK_THRESHOLD) {
      hasFallback = true
    }
  }
  if (hasPrimary) return HIGH_VOTE_THRESHOLD
  if (hasFallback) return HIGH_VOTE_FALLBACK_THRESHOLD
  return HIGH_VOTE_THRESHOLD
}

export function filterAdminQueueRequests<
  T extends Pick<SongRequest, "_id" | "status" | "votes" | "boothFlagged">,
>(
  requests: ReadonlyArray<T>,
  filters: AdminQueueFilters,
  matches?: Record<string, LibraryMatchEntry>
): T[] {
  if (!hasActiveAdminQueueFilters(filters)) {
    return [...requests]
  }

  const highVoteThreshold = filters.highVotes
    ? getEffectiveHighVoteThreshold(requests)
    : HIGH_VOTE_THRESHOLD

  return requests.filter((request) => {
    if (filters.mixableNow) {
      if (request.status !== "pending") return false
      if (matches?.[request._id]?.mixFit?.isMixableNow !== true) return false
    }
    if (filters.inCrates) {
      if (matches?.[request._id]?.inCrate !== true) return false
    }
    if (filters.highVotes) {
      if (request.votes < highVoteThreshold) return false
    }
    if (filters.boothFlagged) {
      if (!request.boothFlagged) return false
    }
    return true
  })
}

export interface AdminQueueFilterCounts {
  mixableNow: number
  inCrates: number
  highVotes: number
  boothFlagged: number
}

export function countAdminQueueFilters<
  T extends Pick<SongRequest, "_id" | "status" | "votes" | "boothFlagged">,
>(
  requests: ReadonlyArray<T>,
  matches?: Record<string, LibraryMatchEntry>
): AdminQueueFilterCounts {
  const highVoteThreshold = getEffectiveHighVoteThreshold(requests)
  let mixableNow = 0
  let inCrates = 0
  let highVotes = 0
  let boothFlagged = 0

  for (const request of requests) {
    const match = matches?.[request._id]
    if (request.status === "pending" && match?.mixFit?.isMixableNow === true) {
      mixableNow += 1
    }
    if (match?.inCrate === true) {
      inCrates += 1
    }
    if (request.votes >= highVoteThreshold) {
      highVotes += 1
    }
    if (request.boothFlagged) {
      boothFlagged += 1
    }
  }

  return { mixableNow, inCrates, highVotes, boothFlagged }
}

export function useImportLibraryMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: importLibrary,
    onSuccess: (data) => {
      queryClient.setQueryData<LibraryTrendsResponse>(libraryKeys.trends(), {
        success: true,
        trends: data.trends,
      })
      invalidateLibraryMatchCache(queryClient)
      queryClient.invalidateQueries({ queryKey: libraryKeys.all })
      queryClient.invalidateQueries({ queryKey: analyticsKeys.all })
    },
  })
}

export function useDeleteLibraryCrateMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: deleteLibraryCrate,
    onSuccess: () => {
      invalidateLibraryMatchCache(queryClient)
      queryClient.invalidateQueries({ queryKey: libraryKeys.all })
      queryClient.invalidateQueries({ queryKey: analyticsKeys.all })
    },
  })
}

export function useClearLibraryMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: clearLibrary,
    onSuccess: () => {
      invalidateLibraryMatchCache(queryClient)
      queryClient.invalidateQueries({ queryKey: libraryKeys.all })
      queryClient.invalidateQueries({ queryKey: analyticsKeys.all })
    },
  })
}
