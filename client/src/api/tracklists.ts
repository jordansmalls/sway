import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { apiClient } from "@/api/client"

export type TracklistVisibility = "private" | "public"

export type TracklistTrackInput = {
  title: string
  artist: string
  bpm?: number | null
  key?: string | null
  note?: string | null
  spotifyTrackId?: string | null
  spotifyLink?: string | null
  albumArtUrl?: string | null
}

export type TracklistTrack = TracklistTrackInput & {
  bpm: number | null
  key: string | null
  note: string | null
  spotifyTrackId: string | null
  spotifyLink: string | null
  albumArtUrl: string | null
  position: number
}

export type TracklistOwner = { _id: string; username: string | null }

export type TracklistSummary = {
  _id: string
  title: string
  description: string
  visibility: TracklistVisibility
  trackCount: number
  coverArtUrl: string | null
  createdAt: string
  updatedAt: string
}

export type PublicTracklistSummary = TracklistSummary & { owner: TracklistOwner }

export type RoomTracklistSummary = {
  _id: string
  roomId: string
  roomCode: string
  title: string
  description: string
  trackCount: number
  totalVotes: number
  coverArtUrl: string | null
  createdAt: string
  updatedAt: string
}

export type Tracklist = TracklistSummary & {
  owner: TracklistOwner
  tracks: TracklistTrack[]
  isOwner: boolean
}

export type CreateTracklistInput = {
  title: string
  description?: string
  visibility?: TracklistVisibility
  tracks?: TracklistTrackInput[]
}

export type UpdateTracklistInput = {
  tracklistId: string
  title?: string
  description?: string
  visibility?: TracklistVisibility
  tracks?: TracklistTrackInput[]
}

export type PublicTracklistsParams = { q?: string; username?: string }

type TracklistResponse = { success: true; tracklist: Tracklist }
type TracklistsResponse = { success: true; tracklists: TracklistSummary[] }
type RoomTracklistsResponse = { success: true; roomTracklists: RoomTracklistSummary[] }
type PublicTracklistsResponse = { success: true; tracklists: PublicTracklistSummary[] }
type DeleteTracklistResponse = { success: true; deletedTracklistId: string }

export const tracklistKeys = {
  all: ["tracklists"] as const,
  mine: () => [...tracklistKeys.all, "mine"] as const,
  rooms: () => [...tracklistKeys.all, "rooms"] as const,
  public: (params: PublicTracklistsParams = {}) =>
    [...tracklistKeys.all, "public", params] as const,
  detail: (id: string) => [...tracklistKeys.all, "detail", id] as const,
}

export async function getMyTracklists() {
  const { data } = await apiClient.get<TracklistsResponse>("/api/tracklists")
  return data
}

export async function getMyRoomTracklists() {
  const { data } = await apiClient.get<RoomTracklistsResponse>("/api/tracklists/rooms")
  return data
}

export async function getPublicTracklists(params: PublicTracklistsParams = {}) {
  const { data } = await apiClient.get<PublicTracklistsResponse>("/api/tracklists/public", { params })
  return data
}

export async function getTracklist(id: string) {
  const { data } = await apiClient.get<TracklistResponse>(`/api/tracklists/${encodeURIComponent(id)}`)
  return data
}

export async function createTracklist(input: CreateTracklistInput) {
  const { data } = await apiClient.post<TracklistResponse>("/api/tracklists", input)
  return data
}

export async function updateTracklist({ tracklistId, ...input }: UpdateTracklistInput) {
  const { data } = await apiClient.patch<TracklistResponse>(`/api/tracklists/${encodeURIComponent(tracklistId)}`, input)
  return data
}

export async function deleteTracklist(tracklistId: string) {
  const { data } = await apiClient.delete<DeleteTracklistResponse>(`/api/tracklists/${encodeURIComponent(tracklistId)}`)
  return data
}

export function useMyTracklistsQuery(options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: tracklistKeys.mine(), queryFn: getMyTracklists, enabled: options.enabled })
}

export function useMyRoomTracklistsQuery(options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: tracklistKeys.rooms(), queryFn: getMyRoomTracklists, enabled: options.enabled })
}

export function usePublicTracklistsQuery(
  params: PublicTracklistsParams = {},
  options: { enabled?: boolean } = {}
) {
  return useQuery({
    queryKey: tracklistKeys.public(params),
    queryFn: () => getPublicTracklists(params),
    enabled: options.enabled,
  })
}

export function useTracklistDetailQuery(id: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: tracklistKeys.detail(id),
    queryFn: () => getTracklist(id),
    enabled: Boolean(id) && options.enabled !== false,
  })
}

function useInvalidateTracklistLists() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: tracklistKeys.mine() })
    void queryClient.invalidateQueries({ queryKey: [...tracklistKeys.all, "public"] })
  }
}

export function useCreateTracklistMutation() {
  const queryClient = useQueryClient()
  const invalidateLists = useInvalidateTracklistLists()
  return useMutation({
    mutationFn: createTracklist,
    onSuccess: (data) => {
      queryClient.setQueryData(tracklistKeys.detail(data.tracklist._id), data)
      invalidateLists()
    },
  })
}

export function useUpdateTracklistMutation() {
  const queryClient = useQueryClient()
  const invalidateLists = useInvalidateTracklistLists()
  return useMutation({
    mutationFn: updateTracklist,
    onSuccess: (data) => {
      queryClient.setQueryData(tracklistKeys.detail(data.tracklist._id), data)
      invalidateLists()
    },
  })
}

export function useDeleteTracklistMutation() {
  const queryClient = useQueryClient()
  const invalidateLists = useInvalidateTracklistLists()
  return useMutation({
    mutationFn: deleteTracklist,
    onSuccess: (data) => {
      queryClient.removeQueries({ queryKey: tracklistKeys.detail(data.deletedTracklistId) })
      invalidateLists()
    },
  })
}
