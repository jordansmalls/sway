import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"

import { analyticsKeys } from "@/api/analytics"
import { apiClient } from "@/api/client"
import { roomKeys } from "@/api/rooms"
import type {
  ApiMessageResponse,
  CreateRequestTrack,
  RequestBoothMeta,
  RequestStatus,
  SongRequest,
  SpotifyTrack,
} from "@/api/types"

import {
  attachLocalRequestId,
  clearLocalRequestSubmission,
  requestKeys,
  optimisticallyUpdateRequest,
  patchRequestBoothMetaInCache,
  removeRequestFromCaches,
  trackLocalRequestSubmission,
  upsertRequestInRoomCache,
  type RequestAction,
  type RequestScope,
  type RequestsResponse,
} from "./request-cache"
export {
  consumeLocalRequestSubmission,
  requestKeys,
  getSongRequestRoomId,
  sortRequestsForQueue,
  upsertRequestInRoomCache,
  patchRequestBoothMetaInCache,
  removeRequestFromRoomCache,
  type RequestScope,
  type UpsertRequestOptions,
} from "./request-cache"

type RequestResponse = {
  success: true
  message?: string
  changed?: boolean
  alreadyVoted?: boolean
  alreadyQueued?: boolean
  request: SongRequest
  demoted?: SongRequest[]
}

export type UndoPlayingResponse = {
  success: true
  message: string
  changed: boolean
  deleted: boolean
  request: SongRequest | null
  removedRequestId?: string
  restored: SongRequest | null
}

export type CreateRequestInput = {
  track: CreateRequestTrack
  roomId: string
  requestedBy?: string
}

export type RequestIdInput = {
  requestId: string
}

export type FilterRequestsInput = {
  roomId: string
  status?: RequestStatus
}

export async function createRequest(input: CreateRequestInput) {
  const { data } = await apiClient.post<RequestResponse>(
    "/api/requests",
    input
  )
  return data
}

export function createRequestTrackFromSpotifyTrack(
  track: Pick<SpotifyTrack, "id" | "name" | "artist" | "albumImage"> & {
    uri?: string
    duration_ms?: number
  }
): CreateRequestTrack {
  const spotifyURI = track.uri ?? `spotify:track:${track.id}`

  return {
    id: track.id,
    name: track.name,
    spotifyTrackId: track.id,
    title: track.name,
    artist: track.artist,
    albumImage: track.albumImage,
    albumArtUrl: track.albumImage,
    spotifyLink: `https://open.spotify.com/track/${track.id}`,
    spotifyURI,
    spotifyUri: spotifyURI,
    uri: spotifyURI,
    duration_ms: track.duration_ms,
  }
}

export async function upvoteRequest(input: RequestIdInput) {
  const { data } = await apiClient.put<RequestResponse>(
    "/api/requests/vote",
    input
  )
  return data
}

export async function markRequestPlaying({ requestId }: RequestIdInput) {
  const { data } = await apiClient.put<RequestResponse>(
    `/api/requests/${encodeURIComponent(requestId)}/mark-playing`,
    { requestId }
  )
  return data
}

export async function markRequestPlayed({ requestId }: RequestIdInput) {
  const { data } = await apiClient.put<RequestResponse>(
    `/api/requests/${encodeURIComponent(requestId)}/mark-played`,
    { requestId }
  )
  return data
}

export async function undoRequestPlaying({ requestId }: RequestIdInput) {
  const { data } = await apiClient.put<UndoPlayingResponse>(
    `/api/requests/${encodeURIComponent(requestId)}/undo-playing`,
    { requestId }
  )
  return data
}

export async function removeRequest({ requestId }: RequestIdInput) {
  const { data } = await apiClient.delete<ApiMessageResponse>(
    `/api/requests/${encodeURIComponent(requestId)}/delete`,
    { data: { requestId } }
  )
  return data
}

export async function getRequestsByRoom(roomId: string, scope?: RequestScope) {
  const { data } = await apiClient.get<RequestsResponse>(
    `/api/requests/${encodeURIComponent(roomId)}/requests`,
    scope === "active" ? { params: { scope } } : undefined
  )
  return data
}

export async function getRequestDetails(requestId: string) {
  const { data } = await apiClient.get<RequestResponse>(
    `/api/requests/${encodeURIComponent(requestId)}`
  )
  return data
}

export async function filterRequests({ roomId, status }: FilterRequestsInput) {
  const { data } = await apiClient.get<RequestsResponse>(
    `/api/requests/${encodeURIComponent(roomId)}/filter`,
    { params: { status } }
  )
  return data
}

function useInvalidateDjSummaries() {
  const queryClient = useQueryClient()
  return async () => {
    // Only the last in-flight mutation refreshes DJ summary/analytics views.
    if (queryClient.isMutating({ mutationKey: requestKeys.all }) > 1) return
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: analyticsKeys.all }),
      queryClient.invalidateQueries({ queryKey: roomKeys.activeSummary() }),
    ])
  }
}

export function useCreateRequestMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: requestKeys.all,
    mutationFn: createRequest,
    onMutate: async (input) => {
      const submissionToken = trackLocalRequestSubmission(
        input.roomId,
        input.track.spotifyTrackId || input.track.id
      )
      await queryClient.cancelQueries({ queryKey: requestKeys.all })
      const cachedRequests =
        queryClient.getQueryData<RequestsResponse>(requestKeys.byRoom(input.roomId))?.requests ??
        queryClient.getQueryData<RequestsResponse>(requestKeys.byRoom(input.roomId, "active"))?.requests
      const existing = cachedRequests?.find(
        (item) => item.track.spotifyTrackId === input.track.id && ["pending", "playing"].includes(item.status)
      )
      return {
        rollback: existing ? optimisticallyUpdateRequest(queryClient, existing._id, "vote") : undefined,
        submissionToken,
      }
    },
    onError: (_error, _input, context) => {
      if (context?.submissionToken !== undefined) {
        clearLocalRequestSubmission(context.submissionToken)
      }
      context?.rollback?.()
    },
    onSuccess: (data, _input, context) => {
      if (context?.submissionToken !== undefined) {
        if (data.alreadyQueued) {
          clearLocalRequestSubmission(context.submissionToken)
        } else {
          attachLocalRequestId(context.submissionToken, data.request._id)
        }
      }
      upsertRequestInRoomCache(queryClient, data.request, { authoritative: true })
    },
  })
}

function useRequestActionMutation<T extends RequestResponse | ApiMessageResponse>(
  mutationFn: (input: RequestIdInput) => Promise<T>,
  action: RequestAction,
  options?: { invalidateDjSummaries?: boolean }
) {
  const queryClient = useQueryClient()
  const invalidateDjSummaries = useInvalidateDjSummaries()
  return useMutation({
    mutationKey: requestKeys.all,
    mutationFn,
    onMutate: async ({ requestId }) => {
      await queryClient.cancelQueries({ queryKey: requestKeys.all })
      return optimisticallyUpdateRequest(queryClient, requestId, action)
    },
    onError: (_error, _input, rollback) => rollback?.(),
    onSuccess: (data, variables) => {
      if (action === "delete") {
        removeRequestFromCaches(queryClient, variables.requestId)
        return
      }
      if ("request" in data) {
        upsertRequestInRoomCache(queryClient, data.request, { authoritative: true })
        if ("demoted" in data && Array.isArray(data.demoted)) {
          for (const demoted of data.demoted) {
            upsertRequestInRoomCache(queryClient, demoted, { authoritative: true })
          }
        }
      }
    },
    onSettled: options?.invalidateDjSummaries ? invalidateDjSummaries : undefined,
  })
}

export function useUpvoteRequestMutation() {
  return useRequestActionMutation(upvoteRequest, "vote", { invalidateDjSummaries: false })
}

export function useMarkRequestPlayingMutation() {
  return useRequestActionMutation(markRequestPlaying, "playing", { invalidateDjSummaries: true })
}

export function useMarkRequestPlayedMutation() {
  return useRequestActionMutation(markRequestPlayed, "played", { invalidateDjSummaries: true })
}

export function useUndoRequestPlayingMutation() {
  const queryClient = useQueryClient()
  const invalidateDjSummaries = useInvalidateDjSummaries()
  return useMutation({
    mutationKey: requestKeys.all,
    mutationFn: undoRequestPlaying,
    onMutate: async ({ requestId }) => {
      await queryClient.cancelQueries({ queryKey: requestKeys.all })
      return optimisticallyUpdateRequest(queryClient, requestId, "undo-playing")
    },
    onError: (_error, _input, rollback) => rollback?.(),
    onSuccess: (data) => {
      if (data.removedRequestId) removeRequestFromCaches(queryClient, data.removedRequestId)
      if (data.request) upsertRequestInRoomCache(queryClient, data.request, { authoritative: true })
      if (data.restored) upsertRequestInRoomCache(queryClient, data.restored, { authoritative: true })
    },
    onSettled: invalidateDjSummaries,
  })
}

export function useRemoveRequestMutation() {
  return useRequestActionMutation(removeRequest, "delete", { invalidateDjSummaries: true })
}

export type UpdateRequestBoothMetaInput = {
  requestId: string
  boothNote?: string | null
  boothFlagged?: boolean
}

type UpdateRequestBoothMetaResponse = {
  success: true
  boothMeta: RequestBoothMeta
}

export async function updateRequestBoothMeta({
  requestId,
  ...body
}: UpdateRequestBoothMetaInput) {
  const { data } = await apiClient.put<UpdateRequestBoothMetaResponse>(
    `/api/requests/${encodeURIComponent(requestId)}/booth-note`,
    body
  )
  return data
}

export function useUpdateRequestBoothMetaMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: updateRequestBoothMeta,
    onSuccess: ({ boothMeta }) => {
      patchRequestBoothMetaInCache(queryClient, boothMeta)
    },
  })
}

export type RequestsByRoomQueryOptions = {
  scope?: RequestScope
}

export function useRequestsByRoomQuery(
  roomId: string,
  options?: RequestsByRoomQueryOptions
) {
  const scope = options?.scope
  return useQuery({
    queryKey: requestKeys.byRoom(roomId, scope),
    queryFn: () => getRequestsByRoom(roomId, scope),
    enabled: roomId.length > 0,
  })
}

export function useRequestDetailsQuery(requestId: string) {
  return useQuery({
    queryKey: requestKeys.detail(requestId),
    queryFn: () => getRequestDetails(requestId),
    enabled: requestId.length > 0,
  })
}

export function useFilterRequestsQuery({ roomId, status }: FilterRequestsInput) {
  return useQuery({
    queryKey: requestKeys.filter(roomId, status),
    queryFn: () => filterRequests({ roomId, status }),
    enabled: roomId.length > 0,
  })
}
