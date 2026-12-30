import type { QueryClient } from "@tanstack/react-query"
import type { RequestBoothMeta, RequestStatus, SongRequest } from "./types"

export type RequestsResponse = { success: true; requests: SongRequest[] }
export type RequestAction = "vote" | "playing" | "played" | "delete" | "undo-playing"
export type RequestScope = "active" | "all"
export type UpsertRequestOptions = { authoritative?: boolean }

const LOCAL_SUBMISSION_TTL_MS = 15_000

type LocalRequestSubmission = {
  token: number
  roomId: string
  spotifyTrackId: string
  requestId?: string
  expiresAt: number
}

let nextLocalSubmissionToken = 1
const localRequestSubmissions: LocalRequestSubmission[] = []

function pruneExpiredLocalSubmissions(now: number) {
  for (let index = localRequestSubmissions.length - 1; index >= 0; index -= 1) {
    if (localRequestSubmissions[index].expiresAt <= now) {
      localRequestSubmissions.splice(index, 1)
    }
  }
}

export function trackLocalRequestSubmission(
  roomId: string,
  spotifyTrackId: string,
  now = Date.now()
) {
  pruneExpiredLocalSubmissions(now)
  const token = nextLocalSubmissionToken++
  localRequestSubmissions.push({
    token,
    roomId,
    spotifyTrackId,
    expiresAt: now + LOCAL_SUBMISSION_TTL_MS,
  })
  return token
}

export function attachLocalRequestId(token: number, requestId: string) {
  const entry = localRequestSubmissions.find((item) => item.token === token)
  if (entry) {
    entry.requestId = requestId
  }
}

export function clearLocalRequestSubmission(token: number) {
  const index = localRequestSubmissions.findIndex((item) => item.token === token)
  if (index !== -1) {
    localRequestSubmissions.splice(index, 1)
  }
}

export function consumeLocalRequestSubmission(
  roomId: string,
  request: Pick<SongRequest, "_id" | "track">,
  now = Date.now()
) {
  pruneExpiredLocalSubmissions(now)
  const index = localRequestSubmissions.findIndex(
    (item) =>
      item.roomId === roomId &&
      (item.requestId === request._id ||
        (!item.requestId && item.spotifyTrackId === request.track.spotifyTrackId))
  )
  if (index === -1) return false
  localRequestSubmissions.splice(index, 1)
  return true
}

export function resetLocalRequestSubmissions() {
  localRequestSubmissions.length = 0
}

export const requestKeys = {
  all: ["requests"] as const,
  byRoom: (roomId: string, scope?: RequestScope) =>
    scope === "active"
      ? (["requests", "room", roomId, "active"] as const)
      : (["requests", "room", roomId] as const),
  detail: (requestId: string) => ["requests", "detail", requestId] as const,
  filter: (roomId: string, status?: RequestStatus) =>
    ["requests", "room", roomId, "filter", status ?? "all"] as const,
}

const isActiveStatus = (status: RequestStatus) => status === "pending" || status === "playing"

function isRoomRequestsQueryKey(key: readonly unknown[]): boolean {
  return (
    key[0] === "requests" &&
    key[1] === "room" &&
    typeof key[2] === "string" &&
    (key.length === 3 || (key.length === 4 && (key[3] === "active" || key[3] === "all")))
  )
}

function isActiveScopeKey(key: readonly unknown[]): boolean {
  return key.length === 4 && key[3] === "active"
}

function isStaleRequestUpdate(existing: SongRequest, incoming: SongRequest): boolean {
  const existingTime = Date.parse(existing.updatedAt)
  const incomingTime = Date.parse(incoming.updatedAt)
  return Number.isFinite(existingTime) && Number.isFinite(incomingTime) && incomingTime < existingTime
}

export function getSongRequestRoomId(request: SongRequest) {
  return typeof request.roomId === "string" ? request.roomId : request.roomId._id
}

export function sortRequestsForQueue(requests: SongRequest[]) {
  return [...requests].sort((a, b) =>
    b.votes - a.votes || Date.parse(a.createdAt) - Date.parse(b.createdAt) || a._id.localeCompare(b._id)
  )
}

export function upsertRequestInRoomCache(
  queryClient: QueryClient,
  request: SongRequest,
  options?: UpsertRequestOptions
) {
  const roomId = getSongRequestRoomId(request)
  const allKey = requestKeys.byRoom(roomId)
  const activeKey = requestKeys.byRoom(roomId, "active")
  const allData = queryClient.getQueryData<RequestsResponse>(allKey)
  const activeData = queryClient.getQueryData<RequestsResponse>(activeKey)

  const existingInAll = allData?.requests.find((item) => item._id === request._id)
  const existingInActive = activeData?.requests.find((item) => item._id === request._id)

  if (!options?.authoritative) {
    if (existingInAll && isStaleRequestUpdate(existingInAll, request)) return
    if (existingInActive && isStaleRequestUpdate(existingInActive, request)) return
  }

  const preservedHasVoted = request.hasVoted ?? existingInAll?.hasVoted ?? existingInActive?.hasVoted
  const preservedBoothNote =
    request.boothNote !== undefined
      ? request.boothNote
      : (existingInAll?.boothNote ?? existingInActive?.boothNote)
  const preservedBoothNoteBy =
    request.boothNoteBy !== undefined
      ? request.boothNoteBy
      : (existingInAll?.boothNoteBy ?? existingInActive?.boothNoteBy)
  const preservedBoothFlagged =
    request.boothFlagged !== undefined
      ? request.boothFlagged
      : (existingInAll?.boothFlagged ?? existingInActive?.boothFlagged)
  const merged: SongRequest = {
    ...request,
    hasVoted: preservedHasVoted,
    ...(preservedBoothNote !== undefined ? { boothNote: preservedBoothNote } : {}),
    ...(preservedBoothNoteBy !== undefined ? { boothNoteBy: preservedBoothNoteBy } : {}),
    ...(preservedBoothFlagged !== undefined ? { boothFlagged: preservedBoothFlagged } : {}),
  }

  if (allData !== undefined || (activeData === undefined && !queryClient.getQueryState(activeKey))) {
    queryClient.setQueryData<RequestsResponse>(allKey, (current) => ({
      success: true,
      requests: sortRequestsForQueue([
        ...(current?.requests ?? []).filter((item) => item._id !== request._id),
        merged,
      ]),
    }))
  }

  if (activeData !== undefined) {
    queryClient.setQueryData<RequestsResponse>(activeKey, (current) => {
      if (!current) return current
      const withoutTarget = current.requests.filter((item) => item._id !== request._id)
      if (!isActiveStatus(merged.status)) {
        return withoutTarget.length === current.requests.length
          ? current
          : { ...current, requests: withoutTarget }
      }
      return {
        ...current,
        requests: sortRequestsForQueue([...withoutTarget, merged]),
      }
    })
  }
}

export function removeRequestFromRoomCache(queryClient: QueryClient, roomId: string, requestId: string) {
  for (const key of [requestKeys.byRoom(roomId), requestKeys.byRoom(roomId, "active")] as const) {
    queryClient.setQueryData<RequestsResponse>(key, (current) => current && ({
      ...current, requests: current.requests.filter((item) => item._id !== requestId),
    }))
  }
}

export function patchRequestBoothMetaInCache(
  queryClient: QueryClient,
  meta: RequestBoothMeta
) {
  for (const key of [requestKeys.byRoom(meta.roomId), requestKeys.byRoom(meta.roomId, "active")] as const) {
    queryClient.setQueryData<RequestsResponse>(key, (current) => {
      if (!current) return current
      let changed = false
      const requests = current.requests.map((item) => {
        if (item._id !== meta.requestId) return item
        changed = true
        return {
          ...item,
          boothNote: meta.boothNote,
          boothNoteBy: meta.boothNoteBy,
          boothFlagged: meta.boothFlagged,
        }
      })
      return changed ? { ...current, requests } : current
    })
  }
}

export function removeRequestFromCaches(queryClient: QueryClient, requestId: string) {
  for (const [key] of queryClient.getQueriesData<RequestsResponse>({ queryKey: ["requests", "room"] })) {
    if (!isRoomRequestsQueryKey(key)) continue
    queryClient.setQueryData<RequestsResponse>(key, (current) => current && ({
      ...current, requests: current.requests.filter((item) => item._id !== requestId),
    }))
  }
}

// Save only the rows touched by this action, so a failed action cannot undo
// a successful change to another song while both requests are in flight.
export function optimisticallyUpdateRequest(queryClient: QueryClient, requestId: string, action: RequestAction) {
  const now = new Date().toISOString()
  const rollbacks: (() => void)[] = []
  for (const [key, data] of queryClient.getQueriesData<RequestsResponse>({ queryKey: ["requests", "room"] })) {
    if (!isRoomRequestsQueryKey(key) || !data?.requests.some((item) => item._id === requestId)) continue
    const target = data.requests.find((item) => item._id === requestId)
    // A replay creates or promotes a different row; keep history until the server responds.
    if (action === "playing" && target?.status === "played") continue
    if (action === "undo-playing" && target?.status !== "playing") continue
    const activeOnly = isActiveScopeKey(key)
    const before = data.requests
    const rawNext = action === "undo-playing"
      ? before.flatMap((item): SongRequest[] => {
          if (item._id === requestId) {
            return target?.replayOf
              ? []
              : [{ ...item, status: "pending", playedAt: null, completedAt: null }]
          }
          if (target?.playedAt && item.status === "played" && item.completedAt === target.playedAt) {
            const trackRequeued = before.some((other) =>
              other._id !== requestId && other._id !== item._id
              && other.track.spotifyTrackId === item.track.spotifyTrackId
              && (other.status === "pending" || other.status === "playing")
            )
            if (!trackRequeued) {
              return [{ ...item, status: "playing", completedAt: null }]
            }
          }
          return [item]
        })
      : before.flatMap((item): SongRequest[] => {
          if (item._id === requestId) {
            if (action === "delete") return []
            if (action === "vote") return [item.hasVoted ? item : { ...item, votes: item.votes + 1, hasVoted: true }]
            if (action === "playing") return [{ ...item, status: "playing", playedAt: now, completedAt: null }]
            return [{ ...item, status: "played", playedAt: item.playedAt ?? now, completedAt: now }]
          }
          if (action === "playing" && item.status === "playing") {
            return [{ ...item, status: "played", completedAt: now }]
          }
          return [item]
        })
    const next = activeOnly ? rawNext.filter((item) => isActiveStatus(item.status)) : rawNext
    queryClient.setQueryData(key, { ...data, requests: sortRequestsForQueue(next) })
    const changed = before.filter((item) => next.find((row) => row._id === item._id) !== item)
    rollbacks.push(() => queryClient.setQueryData<RequestsResponse>(key, (current) => {
      if (!current) return current
      let restored = [...current.requests]
      for (const original of changed) {
        const optimistic = next.find((item) => item._id === original._id)
        const present = restored.find((item) => item._id === original._id)
        if (!optimistic && !present) restored.push(original)
        else if (optimistic && present) {
          const row = { ...present }
          // Preserve fields that have since changed through another action.
          if (present.votes === optimistic.votes) {
            row.votes = original.votes
            row.hasVoted = original.hasVoted
          }
          if (present.status === optimistic.status && present.playedAt === optimistic.playedAt && present.completedAt === optimistic.completedAt) {
            row.status = original.status
            row.playedAt = original.playedAt
            row.completedAt = original.completedAt
          }
          restored = restored.map((item) => item._id === row._id ? row : item)
        }
      }
      return { ...current, requests: sortRequestsForQueue(restored) }
    }))
  }
  return () => rollbacks.forEach((rollback) => rollback())
}
