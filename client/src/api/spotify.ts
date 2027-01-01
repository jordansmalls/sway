import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query"

import { apiClient } from "@/api/client"
import type { SpotifyTrack, SpotifyTrackDetails } from "@/api/types"
import { isDemoExperience } from "@/lib/demo-session"

// Avoid the demo room's five-second polling without changing real-room defaults.
const demoCatalogOptions = {
  staleTime: 60_000,
  refetchInterval: false,
  refetchOnWindowFocus: false,
  retry: false,
} as const

type SearchTracksResponse = {
  success: true
  tracks: SpotifyTrack[]
}

type TrackDetailsResponse = {
  success: true
  track: SpotifyTrackDetails
}

type ArtistTopTracksResponse = {
  success: true
  tracks: SpotifyTrack[]
}

export type VibeSearchRequest = {
  prompt: string
  roomId?: string
  allowExplicit?: boolean
}

export type VibeSearchResponse = {
  success: true
  tracks: SpotifyTrack[]
  queries: string[]
  cached: boolean
  allowExplicit: boolean
  filteredExplicitCount: number
  remaining: number
  limit: number
}

export const spotifyKeys = {
  all: ["spotify"] as const,
  search: (query: string) => [...spotifyKeys.all, "search", query] as const,
  track: (id: string) => [...spotifyKeys.all, "tracks", id] as const,
  artistTopTracks: (id: string) =>
    [...spotifyKeys.all, "artists", id, "top-tracks"] as const,
}

export async function searchTracks(query: string) {
  const { data } = await apiClient.get<SearchTracksResponse>(
    "/api/spotify/search",
    { params: { q: query } }
  )
  return data
}

export async function getTrackDetails(id: string) {
  const { data } = await apiClient.get<TrackDetailsResponse>(
    `/api/spotify/tracks/${encodeURIComponent(id)}`
  )
  return data
}

export async function getArtistTopTracks(id: string) {
  const { data } = await apiClient.get<ArtistTopTracksResponse>(
    `/api/spotify/artists/${encodeURIComponent(id)}/top-tracks`
  )
  return data
}

export async function vibeSearchTracks(payload: VibeSearchRequest) {
  const { data } = await apiClient.post<VibeSearchResponse>(
    "/api/spotify/vibe-search",
    payload
  )
  return data
}

export function useSearchTracksQuery(query: string) {
  const hasQuery = query.trim().length > 0
  return useQuery({
    queryKey: spotifyKeys.search(query),
    queryFn: () => searchTracks(query),
    enabled: hasQuery,
    // Keep prior results mounted while typing/refetching so quick mobile taps aren't lost.
    placeholderData: hasQuery ? keepPreviousData : undefined,
    ...(isDemoExperience() ? demoCatalogOptions : {}),
  })
}

export function useTrackDetailsQuery(id: string) {
  return useQuery({
    queryKey: spotifyKeys.track(id),
    queryFn: () => getTrackDetails(id),
    enabled: id.length > 0,
    ...(isDemoExperience() ? demoCatalogOptions : {}),
  })
}

export function useArtistTopTracksQuery(id: string) {
  return useQuery({
    queryKey: spotifyKeys.artistTopTracks(id),
    queryFn: () => getArtistTopTracks(id),
    enabled: id.length > 0,
  })
}

export function useVibeSearchMutation() {
  return useMutation({
    mutationFn: vibeSearchTracks,
  })
}
