import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"

import { apiClient } from "@/api/client"
import { roomKeys } from "@/api/rooms"
import type {
  ApiMessageResponse,
  ModeratedActiveRoom,
  ModeratedPastRoom,
  ModeratorInvite,
  ModeratorMessage,
  RoomModerator,
} from "@/api/types"

export type ModeratedRoomsResponse = {
  success: true
  invites: ModeratorInvite[]
  activeRooms: ModeratedActiveRoom[]
  pastRooms: ModeratedPastRoom[]
}

export type RoomModeratorsResponse = {
  success: true
  viewerRole: "owner" | "moderator"
  host: {
    userId: string
    username: string | null
  }
  moderators: RoomModerator[]
}

export type InviteModeratorResponse = {
  success: true
  message: string
  moderator: RoomModerator
}

export type AcceptInviteResponse = {
  success: true
  message: string
  roomCode: string
  roomId: string
}

export type ModeratorMessagesResponse = {
  success: true
  messages: ModeratorMessage[]
}

export type SendModeratorMessageResponse = {
  success: true
  chatMessage: ModeratorMessage
}

export const moderatorKeys = {
  all: ["moderators"] as const,
  myRooms: () => [...moderatorKeys.all, "my-rooms"] as const,
  byRoom: (roomId: string) => [...moderatorKeys.all, "room", roomId] as const,
  messages: (roomId: string) => [...moderatorKeys.all, "messages", roomId] as const,
}

export async function getModeratedRooms() {
  const { data } = await apiClient.get<ModeratedRoomsResponse>("/api/rooms/moderated")
  return data
}

export async function getRoomModerators(roomId: string) {
  const { data } = await apiClient.get<RoomModeratorsResponse>(
    `/api/rooms/${encodeURIComponent(roomId)}/moderators`
  )
  return data
}

export async function inviteRoomModerator(input: { roomId: string; username: string }) {
  const { data } = await apiClient.post<InviteModeratorResponse>(
    `/api/rooms/${encodeURIComponent(input.roomId)}/moderators/invite`,
    { username: input.username }
  )
  return data
}

export async function acceptModeratorInvite(roomId: string) {
  const { data } = await apiClient.post<AcceptInviteResponse>(
    `/api/rooms/${encodeURIComponent(roomId)}/moderators/accept`
  )
  return data
}

export async function declineModeratorInvite(roomId: string) {
  const { data } = await apiClient.post<ApiMessageResponse>(
    `/api/rooms/${encodeURIComponent(roomId)}/moderators/decline`
  )
  return data
}

export async function removeRoomModerator(input: { roomId: string; moderatorUserId: string }) {
  const { data } = await apiClient.delete<ApiMessageResponse>(
    `/api/rooms/${encodeURIComponent(input.roomId)}/moderators/${encodeURIComponent(input.moderatorUserId)}`
  )
  return data
}

export async function getModeratorMessages(roomId: string) {
  const { data } = await apiClient.get<ModeratorMessagesResponse>(
    `/api/rooms/${encodeURIComponent(roomId)}/messages`
  )
  return data
}

export async function sendModeratorMessage(input: { roomId: string; body: string }) {
  const { data } = await apiClient.post<SendModeratorMessageResponse>(
    `/api/rooms/${encodeURIComponent(input.roomId)}/messages`,
    { body: input.body }
  )
  return data
}

export function appendModeratorMessageToCache(
  queryClient: QueryClient,
  message: ModeratorMessage
) {
  const key = moderatorKeys.messages(message.roomId)
  queryClient.setQueryData<ModeratorMessagesResponse>(key, (current) => {
    if (!current) return { success: true, messages: [message] }
    if (current.messages.some((m) => m._id === message._id)) return current
    return {
      ...current,
      messages: [...current.messages, message],
    }
  })
}

export function useModeratedRoomsQuery(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: moderatorKeys.myRooms(),
    queryFn: getModeratedRooms,
    enabled: options?.enabled ?? true,
  })
}

export function useRoomModeratorsQuery(roomId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: moderatorKeys.byRoom(roomId),
    queryFn: () => getRoomModerators(roomId),
    enabled: (options?.enabled ?? true) && roomId.length > 0,
  })
}

export function useInviteModeratorMutation(roomId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (username: string) => inviteRoomModerator({ roomId, username }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: moderatorKeys.byRoom(roomId) })
    },
  })
}

export function useAcceptModeratorInviteMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: acceptModeratorInvite,
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: moderatorKeys.myRooms() })
      queryClient.invalidateQueries({ queryKey: roomKeys.detail(data.roomCode) })
    },
  })
}

export function useDeclineModeratorInviteMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: declineModeratorInvite,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: moderatorKeys.myRooms() })
    },
  })
}

export function useRemoveModeratorMutation(roomId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (moderatorUserId: string) =>
      removeRoomModerator({ roomId, moderatorUserId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: moderatorKeys.byRoom(roomId) })
      queryClient.invalidateQueries({ queryKey: moderatorKeys.myRooms() })
    },
  })
}

export function useModeratorMessagesQuery(roomId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: moderatorKeys.messages(roomId),
    queryFn: () => getModeratorMessages(roomId),
    enabled: (options?.enabled ?? true) && roomId.length > 0,
  })
}

export function useSendModeratorMessageMutation(roomId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: string) => sendModeratorMessage({ roomId, body }),
    onSuccess: ({ chatMessage }) => {
      appendModeratorMessageToCache(queryClient, chatMessage)
    },
  })
}
