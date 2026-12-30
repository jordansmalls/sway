import { ExternalLink, Layers, Music2 } from "lucide-react"
import { Link } from "react-router-dom"

import type { RoomTracklistSummary } from "@/api/tracklists"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { isSafeHttpUrl } from "@/lib/tracklist-draft"

type Props = {
  roomTracklist: RoomTracklistSummary
  onOpen: () => void
}

function hostedLabel(date: string) {
  const value = new Date(date)
  return Number.isNaN(value.getTime())
    ? "Past room"
    : `Hosted ${value.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`
}

export function RoomTracklistCard({ roomTracklist, onOpen }: Props) {
  const coverArtUrl = isSafeHttpUrl(roomTracklist.coverArtUrl) ? roomTracklist.coverArtUrl : null

  return (
    <Card
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          onOpen()
        }
      }}
      className="group cursor-pointer gap-0 bg-card py-0 transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="relative aspect-[2.3/1] overflow-hidden bg-gradient-to-br from-indigo-500/20 via-violet-500/10 to-cyan-400/15">
        {coverArtUrl ? (
          <img
            src={coverArtUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full items-center justify-center">
            <Music2 className="size-10 text-primary/50" />
          </div>
        )}
        <Badge variant="secondary" className="absolute left-3 top-3 bg-background/90 backdrop-blur">
          <Layers />
          Past Room
        </Badge>
        <Badge
          variant="secondary"
          className="absolute right-3 top-3 bg-background/90 font-mono text-[10px] backdrop-blur"
        >
          {roomTracklist.roomCode}
        </Badge>
      </div>
      <CardHeader className="gap-2 px-4 pb-2 pt-4">
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="min-w-0 truncate text-base font-semibold">{roomTracklist.title}</CardTitle>
        </div>
        <p className="line-clamp-2 min-h-10 text-sm text-muted-foreground">
          {roomTracklist.description || "Played tracks from your Sway room."}
        </p>
      </CardHeader>
      <CardContent className="flex items-center justify-between gap-3 px-4 pb-4 pt-2 text-xs text-muted-foreground">
        <div className="min-w-0">
          <span>
            {roomTracklist.trackCount} {roomTracklist.trackCount === 1 ? "track" : "tracks"}
          </span>
          {roomTracklist.totalVotes > 0 ? (
            <span>
              {" "}
              · {roomTracklist.totalVotes} {roomTracklist.totalVotes === 1 ? "vote" : "votes"}
            </span>
          ) : null}
          <span className="mt-1 block">{hostedLabel(roomTracklist.createdAt)}</span>
        </div>
        <Link
          to={`/${roomTracklist.roomCode}/tracklist`}
          onClick={(event) => event.stopPropagation()}
          className="inline-flex shrink-0 items-center gap-1 font-medium text-primary hover:underline"
        >
          Full page
          <ExternalLink className="size-3" />
        </Link>
      </CardContent>
    </Card>
  )
}
