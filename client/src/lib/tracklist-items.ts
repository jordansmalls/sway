import type { RoomTracklistSummary, TracklistSummary } from "@/api/tracklists"

export type MyTracklistFilter = "all" | "created" | "rooms"

export type MyTracklistItem =
  | { kind: "created"; key: string; updatedAt: string; tracklist: TracklistSummary }
  | { kind: "room"; key: string; updatedAt: string; roomTracklist: RoomTracklistSummary }

function timestampMs(value: string): number {
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? 0 : ms
}

export function mergeMyTracklists(
  created: TracklistSummary[],
  rooms: RoomTracklistSummary[],
  filter: MyTracklistFilter = "all",
): MyTracklistItem[] {
  const items: MyTracklistItem[] = []

  if (filter === "all" || filter === "created") {
    for (const tracklist of created) {
      items.push({
        kind: "created",
        key: `created:${tracklist._id}`,
        updatedAt: tracklist.updatedAt,
        tracklist,
      })
    }
  }

  if (filter === "all" || filter === "rooms") {
    for (const roomTracklist of rooms) {
      items.push({
        kind: "room",
        key: `room:${roomTracklist._id}`,
        updatedAt: roomTracklist.updatedAt,
        roomTracklist,
      })
    }
  }

  return items.sort((a, b) => timestampMs(b.updatedAt) - timestampMs(a.updatedAt))
}
