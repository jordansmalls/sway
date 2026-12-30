import axios from "axios"
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"

import type { AnalyticsSong, AnalyticsTotals } from "@/api/analytics"
import { apiClient } from "@/api/client"
import type {
  AccountRole,
  ApiMessageResponse,
  DoNotPlayList,
  Room,
  User,
} from "@/api/types"
import { syncFeatureFlagsSnapshot } from "@/lib/feature-flags"
import { identifyPostHogUser, resetPostHogUser } from "@/lib/posthog"
import { disconnectSocket } from "@/lib/socket"

type UserResponse = {
  success: true
  message?: string
  user: User
}

type CurrentUserResponse = {
  success: true
  user: User
}

type ActiveRoomResponse = {
  success: true
  activeRoom: Room | null
}

type ActiveRoomStatusResponse = {
  success: true
  hasActiveRoom: boolean
}

type InactiveRoomsResponse = {
  success: true
  inactiveRooms: (Room & {
    uniqueGuests: number
    peakConcurrentGuests: number
    requestsPlayed: number
    requestsTotal: number
  })[]
}

type fetchUserIdResponse = {
  success: true
  userId: string
}

export type PublicProfileResponse = {
  success: true
  user: {
    _id: string
    username: string
    createdAt: string
  }
  totals: AnalyticsTotals
  songs: {
    mostRequested: AnalyticsSong[]
    mostPlayed: AnalyticsSong[]
    mostUpvoted: AnalyticsSong[]
  }
}

export type UpdateProfileInput = {
  username?: string
  email?: string
  // Required by the server when the email changes.
  currentPassword?: string
  accountRole?: AccountRole
}

export type UpdatePasswordInput = {
  currentPassword: string
  newPassword: string
}

export const userKeys = {
  all: ["users"] as const,
  me: () => [...userKeys.all, "me"] as const,
  defaultDoNotPlay: () => [...userKeys.all, "do-not-play"] as const,
  activeRoom: (userId: string) =>
    [...userKeys.all, userId, "rooms", "active"] as const,
  userId: (username: string) => [...userKeys.all, username, "id"] as const,
  publicProfile: (username: string) =>
    [...userKeys.all, username, "profile"] as const,
  activeRoomStatus: (userId: string) =>
    [...userKeys.all, userId, "has-active-room"] as const,
  inactiveRooms: (userId: string) =>
    [...userKeys.all, userId, "inactive-rooms"] as const,
}

export async function getCurrentUser() {
  const { data } = await apiClient.get<CurrentUserResponse>("/api/users/me")
  if (data.user) {
    syncFeatureFlagsSnapshot(data.user.featureFlags)
    identifyPostHogUser(data.user)
  } else {
    syncFeatureFlagsSnapshot(null)
  }
  return data
}

export async function updateProfile(input: UpdateProfileInput) {
  const { data } = await apiClient.put<UserResponse>(
    "/api/users/profile",
    input
  )
  return data
}

export async function updatePassword(input: UpdatePasswordInput) {
  const { data } = await apiClient.post<ApiMessageResponse>(
    "/api/users/password",
    input
  )
  return data
}

export async function deleteAccount() {
  const { data } = await apiClient.delete<ApiMessageResponse>(
    "/api/users/profile"
  )
  return data
}

export async function getActiveRoom(userId: string) {
  const { data } = await apiClient.get<ActiveRoomResponse>(
    `/api/users/${encodeURIComponent(userId)}/rooms/active`
  )
  return data
}

export async function getActiveRoomStatus(userId: string) {
  const { data } = await apiClient.get<ActiveRoomStatusResponse>(
    `/api/users/${encodeURIComponent(userId)}/has-active-room`
  )
  return data
}

export async function getInactiveRooms(userId: string) {
  const { data } = await apiClient.get<InactiveRoomsResponse>(
    `/api/users/${encodeURIComponent(userId)}/inactive`
  )
  return data
}

export async function fetchUserId(username: string) {
  const { data } = await apiClient.get<fetchUserIdResponse>(
    `/api/users/${encodeURIComponent(username)}/id`
  )
  return data
}

export async function getPublicProfile(
  username: string
): Promise<PublicProfileResponse> {
  const { data } = await apiClient.get<PublicProfileResponse>(
    `/api/users/${encodeURIComponent(username)}/profile`
  )
  return data
}

export function useCurrentUserQuery() {
  return useQuery({
    queryKey: userKeys.me(),
    queryFn: getCurrentUser,
    retry: false,
    staleTime: 1000 * 60 * 5,
  })
}

/** The signed-in user, read from the cached `/users/me` query (the single source of truth). */
export function useCurrentUser() {
  return useCurrentUserQuery().data?.user ?? null
}

/** Drops everything tied to the old session: live room channels and all cached server data. */
export function clearSession(queryClient: QueryClient) {
  resetPostHogUser()
  disconnectSocket()
  queryClient.clear()
}

export function useUpdateProfileMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: updateProfile,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: userKeys.all })
    },
  })
}

export function useUpdatePasswordMutation() {
  return useMutation({
    mutationFn: updatePassword,
  })
}

type ToggleFeatureFlagResponse = {
  success: true
  enabled: boolean
  message: string
  user: User
}

type DefaultDoNotPlayResponse = {
  success: true
  doNotPlay: DoNotPlayList
}

type UpdateDefaultDoNotPlayResponse = {
  success: true
  message: string
  doNotPlay: DoNotPlayList
}

export async function getDefaultDoNotPlay() {
  const { data } = await apiClient.get<DefaultDoNotPlayResponse>(
    "/api/users/do-not-play"
  )
  return data
}

export async function updateDefaultDoNotPlay(doNotPlay: DoNotPlayList) {
  const { data } = await apiClient.put<UpdateDefaultDoNotPlayResponse>(
    "/api/users/do-not-play",
    {
      doNotPlay,
      tracks: doNotPlay.tracks,
      artists: doNotPlay.artists,
    }
  )
  return data
}

export function useDefaultDoNotPlayQuery(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: userKeys.defaultDoNotPlay(),
    queryFn: getDefaultDoNotPlay,
    enabled: options?.enabled ?? true,
  })
}

export function useUpdateDefaultDoNotPlayMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: updateDefaultDoNotPlay,
    onSuccess: (data) => {
      queryClient.setQueryData(userKeys.defaultDoNotPlay(), {
        success: true,
        doNotPlay: data.doNotPlay,
      })
      queryClient.invalidateQueries({ queryKey: userKeys.me() })
    },
  })
}

export async function toggleFeatureFlag(code: string) {
  const { data } = await apiClient.post<ToggleFeatureFlagResponse>(
    "/api/users/feature-flags/toggle",
    { code }
  )
  return data
}

export function useToggleFeatureFlagMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: toggleFeatureFlag,
    onSuccess: ({ user }) => {
      syncFeatureFlagsSnapshot(user.featureFlags)
      disconnectSocket()
      queryClient.setQueryData(userKeys.me(), { success: true, user })
      queryClient.invalidateQueries({ queryKey: userKeys.all })
    },
  })
}

export function useDeleteAccountMutation() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: deleteAccount,
    onSuccess: () => {
      syncFeatureFlagsSnapshot(null)
      clearSession(queryClient)
    },
  })
}

export function useActiveRoomQuery(
  userId: string,
  options?: { enabled?: boolean }
) {
  return useQuery({
    queryKey: userKeys.activeRoom(userId),
    queryFn: () => getActiveRoom(userId),
    enabled: (options?.enabled ?? true) && userId.length > 0,
  })
}

export function useActiveRoomStatusQuery(userId: string) {
  return useQuery({
    queryKey: userKeys.activeRoomStatus(userId),
    queryFn: () => getActiveRoomStatus(userId),
    enabled: userId.length > 0,
  })
}

export function useInactiveRoomsQuery(userId: string) {
  return useQuery({
    queryKey: userKeys.inactiveRooms(userId),
    queryFn: () => getInactiveRooms(userId),
    enabled: userId.length > 0,
  })
}

export function useFetchUserIdQuery(username: string) {
  return useQuery({
    queryKey: userKeys.userId(username),
    queryFn: () => fetchUserId(username),
    enabled: username.length > 0,
  })
}

export function usePublicProfileQuery(username: string) {
  return useQuery({
    queryKey: userKeys.publicProfile(username),
    queryFn: () => getPublicProfile(username),
    enabled: username.length > 0,
    retry: (failureCount, error) =>
      !(axios.isAxiosError(error) && error.response?.status === 404) && failureCount < 1,
  })
}
