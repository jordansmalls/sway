import { useMemo } from "react"
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query"

import { analyticsKeys } from "@/api/analytics"
import { apiClient } from "@/api/client"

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

export interface LibraryMatchEntry {
  inCrate: boolean
  bpm: number | null
  camelotKey: string | null
  musicalKey: string | null
  genre: string | null
  crateNames: string[]
}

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
  matchCache: () => [...libraryKeys.all, "match", "cache"] as const,
  match: (trackSignature: string) =>
    [...libraryKeys.all, "match", "batch", trackSignature] as const,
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
  tracks: LibraryMatchTrackQuery[]
): Promise<LibraryMatchResponse> {
  const { data } = await apiClient.post<LibraryMatchResponse>(
    "/api/library/match",
    { tracks }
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

export function readLibraryMatchCache(
  queryClient: QueryClient
): LibraryMatchCacheState {
  const state = queryClient.getQueryState<LibraryMatchCacheState>(
    libraryKeys.matchCache()
  )
  if (!state || state.isInvalidated || !state.data) {
    return { hasLibrary: null, entries: {} }
  }
  return state.data
}

function writeLibraryMatchCache(
  queryClient: QueryClient,
  nextState: LibraryMatchCacheState
) {
  const cacheKey = libraryKeys.matchCache()
  queryClient.setQueryDefaults(cacheKey, { gcTime: Infinity })
  queryClient.setQueryData<LibraryMatchCacheState>(cacheKey, nextState)
}

export function invalidateLibraryMatchCache(queryClient: QueryClient) {
  bumpLibraryMatchCacheVersion(queryClient)
  queryClient.removeQueries({
    queryKey: libraryKeys.matchCache(),
    exact: true,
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
  tracks: LibraryMatchTrackQuery[]
): LibraryMatchResponse | undefined {
  if (tracks.length === 0) {
    return undefined
  }

  const cache = readLibraryMatchCache(queryClient)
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
    batch: LibraryMatchTrackQuery[]
  ) => Promise<LibraryMatchResponse> = matchLibraryTracks
): Promise<LibraryMatchResponse> {
  const initialCache = readLibraryMatchCache(queryClient)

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
    const response = await fetcher(batch)

    if (!response.hasLibrary) {
      if (getLibraryMatchCacheVersion(queryClient) === startVersion) {
        writeLibraryMatchCache(queryClient, {
          hasLibrary: false,
          entries: {},
        })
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

  const latestCache = readLibraryMatchCache(queryClient)
  const mergedEntries: Record<string, LibraryMatchEntry> = {
    ...(latestCache.hasLibrary === true ? latestCache.entries : {}),
    ...fetchedEntries,
  }

  if (getLibraryMatchCacheVersion(queryClient) === startVersion) {
    writeLibraryMatchCache(queryClient, {
      hasLibrary: true,
      entries: mergedEntries,
    })
  }

  return {
    success: true,
    hasLibrary: true,
    matches: buildMatchesForTracks(tracks, mergedEntries),
  }
}

export function useLibraryMatchQuery(
  tracks: LibraryMatchTrackQuery[],
  options?: { enabled?: boolean }
) {
  const queryClient = useQueryClient()
  const enabled = tracks.length > 0 && options?.enabled !== false

  const trackSignature = useMemo(
    () =>
      tracks
        .map((t) => `${t.id}:${getLibraryMatchTrackKey(t)}`)
        .sort()
        .join("|"),
    [tracks]
  )

  return useQuery({
    queryKey: libraryKeys.match(trackSignature),
    queryFn: () => fetchIncrementalLibraryMatches(queryClient, tracks),
    enabled,
    staleTime: 1000 * 60 * 5,
    placeholderData: () =>
      enabled
        ? getPartialCachedLibraryMatchResponse(queryClient, tracks)
        : undefined,
  })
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
