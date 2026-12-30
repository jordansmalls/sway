import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { analyticsKeys } from "@/api/analytics"
import { apiClient } from "@/api/client"
import { tracklistKeys } from "@/api/tracklists"
import type {
  ApiMessageResponse,
  DoNotPlayList,
  QueueRequest,
  RequestStatus,
  RequestTrack,
  Room,
  RoomRecap,
} from "@/api/types"
import { userKeys } from "@/api/users"
import { usageKeys } from "@/api/usage"

type CreateRoomResponse = {
  success: true
  message: string
  newRoom: Room
}

type UpdateRoomResponse = {
  success: true
  message: string
  updatedRoom: Room
}

type GoLiveRoomResponse = {
  success: true
  message: string
  room: Room
}

type JoinRoomResponse = {
  success: true
  roomDetails: Pick<
    Room,
    | "_id"
    | "roomName"
    | "roomDescription"
    | "roomCode"
    | "allowExplicit"
    | "liveGuests"
    | "createdAt"
  >
}

type DeleteRoomResponse = {
  success: true
  message: string
  room: Room
}

type RoomDetailsResponse = {
  success: true
  message: string
  roomDetails: Room
}

type RoomRequestsResponse = {
  success: true
  message?: string
  data: QueueRequest[]
}

type RoomRecapResponse = {
  success: true
  recap: RoomRecap
}

type LatestRoomsResponse = {
  success: true
  latestRooms: Pick<
    Room,
    "_id" | "roomName" | "roomCode" | "active" | "createdAt" | "updatedAt"
  >[]
}

export type ActiveRoomSummary = Pick<
  Room,
  "_id" | "roomName" | "roomDescription" | "roomCode" | "roomCreator" | "active" | "allowExplicit" | "scheduledAt" | "createdAt" | "updatedAt"
> & {
  liveGuests: number
  uniqueGuests: number
  peakConcurrentGuests: number
  requestsReceived: number
  requestsPlayed: number
  requestsWaiting: number
  totalVotes: number
  recentRequests: {
    _id: string
    status: RequestStatus
    votes: number
    track: RequestTrack
    createdAt: string
  }[]
}

type ActiveRoomSummaryResponse = {
  success: true
  activeRoom: ActiveRoomSummary | null
}

export type CreateRoomInput = {
  roomName: string
  roomDescription: string
  allowExplicit?: boolean
  preEventMode?: boolean
  scheduledAt?: string | null
  crateOnlyMode?: boolean
  acceptingRequests?: boolean
  maxPendingPerGuest?: number
  doNotPlay?: DoNotPlayList
  useDefaultDoNotPlay?: boolean
}

export type UpdateRoomInput = {
  roomId: string
  roomName?: string
  roomDescription?: string
  allowExplicit?: boolean
  preEventMode?: boolean
  scheduledAt?: string | null
  crateOnlyMode?: boolean
  acceptingRequests?: boolean
  maxPendingPerGuest?: number
  doNotPlay?: DoNotPlayList
}

export type JoinRoomInput = {
  roomCode: string
}

export type EndRoomInput = {
  roomId: string
}

export type DeleteRoomInput = {
  roomId: string
}

export const roomKeys = {
  all: ["rooms"] as const,
  detail: (roomCode: string) => [...roomKeys.all, "detail", roomCode] as const,
  recent: () => [...roomKeys.all, "recent"] as const,
  activeSummary: () => [...roomKeys.all, "active", "summary"] as const,
  requests: (roomCode: string) =>
    [...roomKeys.all, roomCode, "requests"] as const,
  playedSpotify: (roomCode: string) =>
    [...roomKeys.all, roomCode, "spotify", "played"] as const,
  recap: (roomCode: string) =>
    [...roomKeys.all, roomCode, "recap"] as const,
}

export async function createRoom(input: CreateRoomInput) {
  const { data } = await apiClient.post<CreateRoomResponse>("/api/rooms", input)
  return data
}

export async function updateRoom({
  roomId,
  ...input
}: UpdateRoomInput) {
  const { data } = await apiClient.put<UpdateRoomResponse>(
    `/api/rooms/${encodeURIComponent(roomId)}`,
    input
  )
  return data
}

export async function goLiveRoom(roomId: string) {
  const { data } = await apiClient.post<GoLiveRoomResponse>(
    `/api/rooms/${encodeURIComponent(roomId)}/go-live`
  )
  return data
}

export async function joinRoom(input: JoinRoomInput) {
  const { data } = await apiClient.post<JoinRoomResponse>(
    "/api/rooms/join",
    input
  )
  return data
}

export async function endRoom(input: EndRoomInput) {
  const { data } = await apiClient.put<ApiMessageResponse>(
    "/api/rooms/end",
    input
  )
  return data
}

export async function deleteRoom({ roomId }: DeleteRoomInput) {
  const { data } = await apiClient.delete<DeleteRoomResponse>(
    `/api/rooms/${encodeURIComponent(roomId)}`
  )
  return data
}

export async function getRoomDetails(roomCode: string) {
  const { data } = await apiClient.get<RoomDetailsResponse>(
    `/api/rooms/${encodeURIComponent(roomCode)}`
  )
  return data
}

export async function getLatestRooms() {
  const { data } = await apiClient.get<LatestRoomsResponse>("/api/rooms/recent")
  return data
}

export async function getActiveRoomSummary() {
  const { data } = await apiClient.get<ActiveRoomSummaryResponse>(
    "/api/rooms/active/summary"
  )
  return data
}

export async function getRoomRequests(roomCode: string) {
  const { data } = await apiClient.get<RoomRequestsResponse>(
    `/api/rooms/${encodeURIComponent(roomCode)}/fetch/requests`
  )
  return data
}

export async function getPlayedSpotifyRequests(roomCode: string) {
  const { data } = await apiClient.get<RoomRequestsResponse>(
    `/api/rooms/${encodeURIComponent(roomCode)}/fetch/spotify/played`
  )
  return data
}

export async function getRoomRecap(roomCode: string) {
  const { data } = await apiClient.get<RoomRecapResponse>(
    `/api/rooms/${encodeURIComponent(roomCode)}/recap`
  )
  return data
}

export async function generateRoomRecapAi(roomCode: string) {
  const { data } = await apiClient.post<RoomRecapResponse>(
    `/api/rooms/${encodeURIComponent(roomCode)}/recap/ai`
  )
  return data
}

export function useCreateRoomMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: createRoom,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: analyticsKeys.all })
      queryClient.invalidateQueries({ queryKey: roomKeys.all })
      queryClient.invalidateQueries({ queryKey: userKeys.all })
      queryClient.invalidateQueries({ queryKey: usageKeys.all })
    },
  })
}

export function useUpdateRoomMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: updateRoom,
    onSuccess: (data) => {
      queryClient.setQueryData(roomKeys.detail(data.updatedRoom.roomCode), {
        success: true,
        message: data.message,
        roomDetails: data.updatedRoom,
      })
      queryClient.invalidateQueries({ queryKey: analyticsKeys.all })
      queryClient.invalidateQueries({ queryKey: roomKeys.all })
      queryClient.invalidateQueries({ queryKey: userKeys.all })
      queryClient.invalidateQueries({ queryKey: tracklistKeys.rooms() })
    },
  })
}

export function useGoLiveRoomMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: goLiveRoom,
    onSuccess: (data) => {
      if (data.room?.roomCode) {
        queryClient.setQueryData(roomKeys.detail(data.room.roomCode), {
          success: true,
          message: data.message,
          roomDetails: data.room,
        })
      }
      queryClient.invalidateQueries({ queryKey: analyticsKeys.all })
      queryClient.invalidateQueries({ queryKey: roomKeys.all })
      queryClient.invalidateQueries({ queryKey: userKeys.all })
      queryClient.invalidateQueries({ queryKey: tracklistKeys.rooms() })
    },
  })
}

export function useJoinRoomMutation() {
  return useMutation({
    mutationFn: joinRoom,
  })
}

export function useEndRoomMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: endRoom,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: analyticsKeys.all })
      queryClient.invalidateQueries({ queryKey: roomKeys.all })
      queryClient.invalidateQueries({ queryKey: userKeys.all })
      queryClient.invalidateQueries({ queryKey: tracklistKeys.rooms() })
      queryClient.invalidateQueries({ queryKey: usageKeys.all })
    },
  })
}

export function useDeleteRoomMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: deleteRoom,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: analyticsKeys.all })
      queryClient.invalidateQueries({ queryKey: roomKeys.all })
      queryClient.invalidateQueries({ queryKey: userKeys.all })
      queryClient.invalidateQueries({ queryKey: tracklistKeys.rooms() })
      queryClient.invalidateQueries({ queryKey: usageKeys.all })
    },
  })
}

export function useGenerateRoomRecapAiMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: generateRoomRecapAi,
    onSuccess: (_data, roomCode) => {
      queryClient.invalidateQueries({ queryKey: roomKeys.recap(roomCode) })
      queryClient.invalidateQueries({ queryKey: usageKeys.all })
    },
  })
}

export function useRoomDetailsQuery(roomCode: string) {
  return useQuery({
    queryKey: roomKeys.detail(roomCode),
    queryFn: () => getRoomDetails(roomCode),
    enabled: roomCode.length > 0,
  })
}

export function useLatestRoomsQuery(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: roomKeys.recent(),
    queryFn: getLatestRooms,
    enabled: options?.enabled ?? true,
  })
}

export function useActiveRoomSummaryQuery(options?: {
  enabled?: boolean
}) {
  return useQuery({
    queryKey: roomKeys.activeSummary(),
    queryFn: getActiveRoomSummary,
    enabled: options?.enabled ?? true,
    refetchInterval: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
}

export function useRoomRequestsQuery(roomCode: string) {
  return useQuery({
    queryKey: roomKeys.requests(roomCode),
    queryFn: () => getRoomRequests(roomCode),
    enabled: roomCode.length > 0,
  })
}

export function usePlayedSpotifyRequestsQuery(
  roomCode: string,
  options?: { enabled?: boolean }
) {
  return useQuery({
    queryKey: roomKeys.playedSpotify(roomCode),
    queryFn: () => getPlayedSpotifyRequests(roomCode),
    enabled: (options?.enabled ?? true) && roomCode.length > 0,
  })
}

export function useRoomRecapQuery(
  roomCode: string,
  options?: { enabled?: boolean }
) {
  return useQuery({
    queryKey: roomKeys.recap(roomCode),
    queryFn: () => getRoomRecap(roomCode),
    enabled: (options?.enabled ?? true) && roomCode.length > 0,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.recap.aiStatus === "pending" ? 2500 : false,
  })
}
