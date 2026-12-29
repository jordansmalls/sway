import { describe, expect, it } from "bun:test"
import { QueryClient } from "@tanstack/react-query"

import {
  appendModeratorMessageToCache,
  moderatorKeys,
  type ModeratorMessagesResponse,
} from "../src/api/moderators"
import {
  patchRequestBoothMetaInCache,
  requestKeys,
  upsertRequestInRoomCache,
  type RequestsResponse,
} from "../src/api/request-cache"
import type { ModeratorMessage, SongRequest } from "../src/api/types"

const makeMessage = (overrides: Partial<ModeratorMessage> = {}): ModeratorMessage => ({
  _id: "msg-1",
  roomId: "room-1",
  senderId: "user-1",
  senderUsername: "host_dj",
  senderRole: "owner",
  body: "Play this next",
  createdAt: "2026-12-26T20:00:00.000Z",
  ...overrides,
})

describe("appendModeratorMessageToCache", () => {
  it("initializes cache when empty and appends new messages in order", () => {
    const queryClient = new QueryClient()
    const first = makeMessage({ _id: "m1", body: "First" })
    const second = makeMessage({ _id: "m2", body: "Second", senderRole: "moderator" })

    appendModeratorMessageToCache(queryClient, first)
    appendModeratorMessageToCache(queryClient, second)

    const cached = queryClient.getQueryData<ModeratorMessagesResponse>(
      moderatorKeys.messages("room-1")
    )
    expect(cached?.messages.map((m) => m._id)).toEqual(["m1", "m2"])
  })

  it("deduplicates messages with the same _id (optimistic POST + socket echo)", () => {
    const queryClient = new QueryClient()
    const msg = makeMessage({ _id: "m1", body: "Taking a break" })

    appendModeratorMessageToCache(queryClient, msg)
    appendModeratorMessageToCache(queryClient, msg)

    const cached = queryClient.getQueryData<ModeratorMessagesResponse>(
      moderatorKeys.messages("room-1")
    )
    expect(cached?.messages).toHaveLength(1)
  })
})

describe("booth request metadata cache helpers", () => {
  const makeRequest = (overrides: Partial<SongRequest> = {}): SongRequest => ({
    _id: "req-1",
    roomId: "room-1",
    status: "pending",
    votes: 3,
    playedAt: null,
    completedAt: null,
    createdAt: "2026-12-26T20:00:00.000Z",
    updatedAt: "2026-12-26T20:00:00.000Z",
    track: {
      spotifyTrackId: "sp-1",
      title: "Track One",
      artist: "Artist One",
      spotifyLink: "https://open.spotify.com/track/sp-1",
      spotifyURI: "spotify:track:sp-1",
    },
    ...overrides,
  })

  it("patches private booth note & priority flag and preserves them through public vote updates", () => {
    const queryClient = new QueryClient()
    const key = requestKeys.byRoom("room-1")
    queryClient.setQueryData<RequestsResponse>(key, {
      success: true,
      requests: [makeRequest()],
    })

    patchRequestBoothMetaInCache(queryClient, {
      roomId: "room-1",
      requestId: "req-1",
      boothNote: "VIP table shoutout",
      boothNoteBy: "mc_assist",
      boothFlagged: true,
    })

    // Simulate a public socket upvote update that omits private booth fields.
    upsertRequestInRoomCache(
      queryClient,
      makeRequest({ votes: 4, updatedAt: "2026-12-26T20:01:00.000Z" })
    )

    const updated = queryClient.getQueryData<RequestsResponse>(key)?.requests[0]
    expect(updated?.votes).toBe(4)
    expect(updated?.boothNote).toBe("VIP table shoutout")
    expect(updated?.boothNoteBy).toBe("mc_assist")
    expect(updated?.boothFlagged).toBe(true)
  })
})
